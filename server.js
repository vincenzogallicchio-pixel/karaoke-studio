// Karaoke Studio - server
// Node + Express. Uses ffmpeg (rubberband) for key shift and yt-dlp for imports.
const express = require('express');
const multer = require('multer');
const { nanoid } = require('nanoid');
const { spawn } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const SONGS_DIR = path.join(DATA_DIR, 'songs');
const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 300);
const APP_PASSWORD = process.env.APP_PASSWORD || '';

fs.mkdirSync(SONGS_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '2mb' }));

// Optional single-password protection (HTTP Basic), useful once online.
if (APP_PASSWORD) {
  app.use((req, res, next) => {
    if (req.path === '/healthz') return next(); // health check for the host, no auth
    const h = req.headers.authorization || '';
    const [, b64] = h.split(' ');
    const pass = b64 ? Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':') : '';
    if (pass === APP_PASSWORD) return next();
    res.set('WWW-Authenticate', 'Basic realm="Karaoke Studio"').status(401).send('Password richiesta');
  });
}

app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- helpers ----------
const AUDIO_EXT = ['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.aac', '.opus', '.webm'];
const VIDEO_EXT = ['.mp4', '.mkv', '.mov', '.webm', '.avi'];

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { ...opts });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('error', reject);
    p.on('close', code => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exit ${code}: ${err.slice(-800)}`))));
  });
}

const songDir = id => {
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) throw Object.assign(new Error('id non valido'), { status: 400 });
  return path.join(SONGS_DIR, id);
};
async function readMeta(id) {
  return JSON.parse(await fsp.readFile(path.join(songDir(id), 'meta.json'), 'utf8'));
}
async function writeMeta(id, meta) {
  meta.updatedAt = new Date().toISOString();
  await fsp.writeFile(path.join(songDir(id), 'meta.json'), JSON.stringify(meta, null, 2));
}
const clampSemis = s => Math.max(-12, Math.min(12, Math.round(Number(s) || 0)));
const safeName = s => (s || 'brano').replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().slice(0, 80) || 'brano';

async function probe(file) {
  const { out } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file]);
  const j = JSON.parse(out);
  return {
    duration: Number(j.format?.duration || 0),
    hasVideo: (j.streams || []).some(s => s.codec_type === 'video'),
  };
}

function pitchFilter(semis) {
  if (!semis) return null;
  const ratio = Math.pow(2, semis / 12).toFixed(6);
  // rubberband keeps tempo while shifting pitch; formant preservation keeps voices natural
  return `rubberband=pitch=${ratio}:formant=preserved`;
}

// Build (and cache) an mp3 preview of the audio at a given key shift.
const inflight = new Map();
async function ensureAudio(id, semis) {
  const dir = songDir(id);
  const meta = await readMeta(id);
  const out = path.join(dir, `audio_${semis}.mp3`);
  if (fs.existsSync(out)) return out;
  const key = `${id}:${semis}`;
  if (!inflight.has(key)) {
    const tmp = out + '.tmp.mp3';
    const args = ['-y', '-i', path.join(dir, meta.source), '-vn'];
    const f = pitchFilter(semis);
    if (f) args.push('-af', f);
    args.push('-c:a', 'libmp3lame', '-b:a', '192k', tmp);
    inflight.set(key, run(FFMPEG, args).then(() => fsp.rename(tmp, out)).finally(() => inflight.delete(key)));
  }
  await inflight.get(key);
  return out;
}

// LRC <-> lines
function parseLrc(text) {
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    const lyric = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!tags.length) continue;
    for (const t of tags) lines.push({ t: Number(t[1]) * 60 + Number(t[2].replace(':', '.')), text: lyric });
  }
  return lines.sort((a, b) => a.t - b.t);
}

function vttToLines(vtt) {
  const lines = [];
  const blocks = vtt.split(/\r?\n\r?\n/);
  let last = '';
  for (const b of blocks) {
    const m = b.match(/(\d{2}):(\d{2}):(\d{2})\.(\d{3})\s+-->/);
    if (!m) continue;
    const t = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
    const body = b.split(/\r?\n/).slice(b.split(/\r?\n/).findIndex(l => l.includes('-->')) + 1)
      .join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!body || body === last) continue;
    // auto-captions repeat the previous line as prefix; keep only the new part
    const text = last && body.startsWith(last) ? body.slice(last.length).trim() : body;
    last = body;
    if (text) lines.push({ t, text: text.replace(/^\[.*\]$/, '♪') });
  }
  return lines;
}

// ---------- API ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      req.songId = req.songId || nanoid(10);
      const d = path.join(SONGS_DIR, req.songId);
      fs.mkdirSync(d, { recursive: true });
      cb(null, d);
    },
    filename: (req, file, cb) => cb(null, 'source' + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, AUDIO_EXT.includes(ext) || VIDEO_EXT.includes(ext));
  },
});

const wrap = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e);
  res.status(e.status || 500).json({ error: e.message });
});

app.get('/api/songs', wrap(async (req, res) => {
  const ids = await fsp.readdir(SONGS_DIR).catch(() => []);
  const songs = [];
  for (const id of ids) {
    try {
      const m = await readMeta(id);
      songs.push({ id, title: m.title, artist: m.artist, duration: m.duration, hasVideo: m.hasVideo, hasThumb: m.hasVideo || fs.existsSync(path.join(SONGS_DIR, id, 'thumb.jpg')), lines: (m.lyrics || []).length, semitones: m.semitones || 0, updatedAt: m.updatedAt });
    } catch { /* skip incomplete */ }
  }
  songs.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  res.json(songs);
}));

app.post('/api/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw Object.assign(new Error('Formato non supportato'), { status: 400 });
  const id = req.songId;
  const info = await probe(req.file.path);
  const base = path.parse(req.file.originalname).name;
  const [artist, title] = base.includes(' - ') ? base.split(' - ', 2) : ['', base];
  const meta = { id, title: (req.body.title || title).trim(), artist: (req.body.artist || artist).trim(), source: path.basename(req.file.path), origin: 'upload', ...info, semitones: 0, lyrics: [], createdAt: new Date().toISOString() };
  await writeMeta(id, meta);
  res.json(meta);
}));

app.post('/api/import', wrap(async (req, res) => {
  const { url, mode = 'video' } = req.body || {};
  if (!/^https?:\/\//i.test(url || '')) throw Object.assign(new Error('URL non valido'), { status: 400 });
  const id = nanoid(10);
  const dir = path.join(SONGS_DIR, id);
  await fsp.mkdir(dir, { recursive: true });
  const args = ['--no-playlist', '--restrict-filenames', '-o', path.join(dir, 'source.%(ext)s'),
    '--write-thumbnail', '--convert-thumbnails', 'jpg', '-o', 'thumbnail:' + path.join(dir, 'thumb.%(ext)s'),
    '--ignore-errors', '--sleep-subtitles', '1', '--write-info-json', '--write-subs', '--write-auto-subs', '--sub-langs', 'it,en,it-orig,en-orig', '--sub-format', 'vtt', '--convert-subs', 'vtt',
    '--max-filesize', `${MAX_UPLOAD_MB}M`,
    // YouTube needs a JS runtime to unlock the real audio/video formats: use this Node binary
    '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github'];
  if (mode === 'audio') args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  else args.push('-f', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/bv*+ba/b', '--merge-output-format', 'mp4');
  // YouTube often blocks cloud servers: pass the user's browser cookies if available.
  // Copy to a temp file because yt-dlp rewrites the cookie file and secret files are read-only.
  const cookieSrc = cookieFiles().find(f => fs.existsSync(f));
  const cookieTmp = cookieSrc ? path.join(require('os').tmpdir(), `ytc-${id}.txt`) : null;
  if (cookieSrc) { await fsp.copyFile(cookieSrc, cookieTmp); args.push('--cookies', cookieTmp); }
  args.push(url);
  try {
    // --ignore-errors: subtitle failures (e.g. HTTP 429 on captions) must not stop the media download
    let log = '';
    try { log = (await run(YTDLP, args)).err; } catch (e) { log = e.message; }
    const got = (await fsp.readdir(dir)).some(f => /^source\.(mp3|mp4|m4a|webm|mkv|opus|ogg)$/.test(f));
    if (!got) throw new Error(log);
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true });
    const msg = e.message.split('\n').filter(l => /ERROR/.test(l)).join(' ');
    if (/Requested format is not available/i.test(msg)) {
      throw Object.assign(new Error('YouTube non ha fornito i formati audio/video (blocco anti-bot parziale). Riprova tra qualche minuto, aggiorna i cookie, oppure scarica il file e caricalo.'), { status: 502 });
    }
    if (/429|Too Many Requests/i.test(msg)) {
      throw Object.assign(new Error('YouTube sta limitando le richieste dal server (troppe richieste). Aspetta 15-30 minuti e riprova, oppure carica il file a mano.'), { status: 429 });
    }
    if (/not a bot|Sign in to confirm/i.test(msg)) {
      throw Object.assign(new Error(cookieSrc
        ? 'YouTube blocca il server anche con i cookie: esportali di nuovo (scadono) oppure carica il file a mano.'
        : 'YouTube blocca il download dal server. Carica i cookie del tuo browser (🍪 Cookie YouTube) e riprova.'), { status: 502, code: 'YT_BOT' });
    }
    throw Object.assign(new Error('Download non riuscito: ' + msg.slice(0, 300)), { status: 502 });
  } finally {
    if (cookieTmp) fsp.rm(cookieTmp, { force: true }).catch(() => {});
  }
  const files = await fsp.readdir(dir);
  const source = files.find(f => /^source\.[a-z0-9]+$/.test(f));
  if (!source) throw new Error('File scaricato non trovato');
  let info = {};
  try { info = JSON.parse(await fsp.readFile(path.join(dir, files.find(f => f.endsWith('.info.json'))), 'utf8')); } catch {}
  let lyrics = [];
  const vtt = files.find(f => f.endsWith('.vtt') && !/live_chat/.test(f));
  if (vtt) lyrics = vttToLines(await fsp.readFile(path.join(dir, vtt), 'utf8'));
  const meta = { id, title: info.track || info.title || 'Brano importato', artist: info.artist || info.uploader || '', source, origin: url, ...(await probe(path.join(dir, source))), semitones: 0, lyrics, createdAt: new Date().toISOString() };
  await writeMeta(id, meta);
  res.json(meta);
}));

// ---- YouTube cookies (Netscape cookies.txt) ----
const COOKIE_FILE = path.join(DATA_DIR, 'cookies.txt');
const cookieFiles = () => [COOKIE_FILE, process.env.YTDLP_COOKIES_FILE || '/etc/secrets/cookies.txt'];
app.get('/api/settings/cookies', wrap(async (req, res) => {
  const f = cookieFiles().find(x => fs.existsSync(x));
  res.json({ present: !!f, source: f === COOKIE_FILE ? 'app' : f ? 'server' : null });
}));
app.post('/api/settings/cookies', express.text({ type: '*/*', limit: '2mb' }), wrap(async (req, res) => {
  const text = String(req.body || '');
  if (!/\t(TRUE|FALSE)\t/.test(text) || !/youtube\.com/.test(text)) {
    throw Object.assign(new Error('Il file non sembra un cookies.txt di YouTube (formato Netscape).'), { status: 400 });
  }
  const body = text.startsWith('# Netscape') ? text : '# Netscape HTTP Cookie File\n' + text;
  await fsp.writeFile(COOKIE_FILE, body, { mode: 0o600 });
  res.json({ present: true, source: 'app' });
}));
app.delete('/api/settings/cookies', wrap(async (req, res) => {
  await fsp.rm(COOKIE_FILE, { force: true });
  res.json({ ok: true });
}));

app.get('/api/songs/:id', wrap(async (req, res) => res.json(await readMeta(req.params.id))));

app.put('/api/songs/:id', wrap(async (req, res) => {
  const meta = await readMeta(req.params.id);
  const b = req.body || {};
  if (typeof b.title === 'string') meta.title = b.title.slice(0, 200);
  if (typeof b.artist === 'string') meta.artist = b.artist.slice(0, 200);
  if (b.semitones !== undefined) meta.semitones = clampSemis(b.semitones);
  if (Array.isArray(b.lyrics)) meta.lyrics = b.lyrics.slice(0, 2000).map(l => ({ t: l.t === null || l.t === undefined ? null : Math.max(0, Number(l.t) || 0), text: String(l.text || '').slice(0, 500) }));
  await writeMeta(req.params.id, meta);
  res.json(meta);
}));

app.delete('/api/songs/:id', wrap(async (req, res) => {
  await fsp.rm(songDir(req.params.id), { recursive: true, force: true });
  res.json({ ok: true });
}));

// original media (for video picture)
app.get('/api/songs/:id/media', wrap(async (req, res) => {
  const meta = await readMeta(req.params.id);
  res.sendFile(path.join(songDir(req.params.id), meta.source));
}));

// pitch-shifted audio preview
// cover image: YouTube thumbnail if imported, otherwise a frame from the video (generated once)
app.get('/api/songs/:id/thumb', wrap(async (req, res) => {
  const dir = songDir(req.params.id);
  const out = path.join(dir, 'thumb.jpg');
  if (!fs.existsSync(out)) {
    const meta = await readMeta(req.params.id);
    if (!meta.hasVideo) return res.status(404).end();
    const at = Math.max(0, Math.min(30, (meta.duration || 0) * 0.15));
    await run(FFMPEG, ['-y', '-ss', String(at), '-i', path.join(dir, meta.source), '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', out + '.tmp.jpg']);
    await fsp.rename(out + '.tmp.jpg', out);
  }
  res.set('Cache-Control', 'public, max-age=86400').sendFile(out);
}));

app.get('/api/songs/:id/audio', wrap(async (req, res) => {
  const file = await ensureAudio(req.params.id, clampSemis(req.query.semitones));
  res.sendFile(file);
}));

app.post('/api/lrc/parse', wrap(async (req, res) => res.json(parseLrc(req.body?.text || ''))));

app.get('/api/songs/:id/lrc', wrap(async (req, res) => {
  const m = await readMeta(req.params.id);
  const fmt = t => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  const body = [`[ti:${m.title}]`, `[ar:${m.artist}]`, ...m.lyrics.filter(l => l.t !== null).sort((a, b) => a.t - b.t).map(l => `[${fmt(l.t)}]${l.text}`)].join('\n');
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(safeName(m.title))}.lrc"`).type('text/plain').send(body);
}));

// Export: mp3 (audio) or mp4 (video with shifted audio, optional burned-in lyrics)
app.get('/api/songs/:id/export', wrap(async (req, res) => {
  const id = req.params.id;
  const meta = await readMeta(id);
  const dir = songDir(id);
  const semis = clampSemis(req.query.semitones ?? meta.semitones);
  const format = req.query.format === 'mp4' && meta.hasVideo ? 'mp4' : 'mp3';
  const tag = semis === 0 ? '' : ` (${semis > 0 ? '+' : ''}${semis})`;
  const name = `${safeName([meta.artist, meta.title].filter(Boolean).join(' - '))}${tag}.${format}`;
  const out = path.join(dir, `export_${semis}.${format}`);
  if (format === 'mp3') {
    await fsp.copyFile(await ensureAudio(id, semis), out);
  } else if (!fs.existsSync(out)) {
    const audio = await ensureAudio(id, semis);
    await run(FFMPEG, ['-y', '-i', path.join(dir, meta.source), '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out + '.tmp.mp4']);
    await fsp.rename(out + '.tmp.mp4', out);
  }
  res.download(out, name);
}));

app.get('/api/health', async (req, res) => {
  const check = async (bin, a) => run(bin, a).then(() => true).catch(() => false);
  res.json({ ffmpeg: await check(FFMPEG, ['-version']), ytdlp: await check(YTDLP, ['--version']) });
});

app.use((err, req, res, next) => res.status(err.status || 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `File troppo grande (max ${MAX_UPLOAD_MB} MB)` : err.message }));

app.listen(PORT, '0.0.0.0', () => console.log(`Karaoke Studio su http://localhost:${PORT}`));
