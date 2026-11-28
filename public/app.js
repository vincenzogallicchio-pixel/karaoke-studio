import { PitchPlayer, renderMp3, renderPcm } from './engine.js';
import { recordKaraoke, canFastRender, fastRenderKaraoke } from './karaoke-video.js';
// Karaoke Studio - frontend (vanilla JS, no build step)
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const api = async (url, opts = {}) => {
  const r = await fetch(url, { headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}, ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Errore ${r.status}`);
  return j;
};
const fmt = t => {
  if (t == null || isNaN(t)) return '--:--';
  const m = Math.floor(t / 60), s = t % 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};
const fmtShort = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
function toast(msg, err = false) {
  const el = $('#toast');
  el.textContent = msg; el.className = 'toast' + (err ? ' err' : ''); el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), err ? 5000 : 2600);
}

// ---------------- Router ----------------
function route() {
  const m = location.hash.match(/^#\/song\/([\w-]+)/);
  $('#view-library').hidden = !!m;
  $('#view-studio').hidden = !m;
  if (m) openSong(m[1]); else { closeSong(); loadLibrary(); }
}
window.addEventListener('hashchange', route);

// ---------------- Library ----------------
let allSongs = [];
async function loadLibrary() {
  try { allSongs = await api('/api/songs'); } catch (e) { toast(e.message, true); }
  renderSongs();
}
function renderSongs() {
  const q = $('#search').value.toLowerCase();
  const list = allSongs.filter(s => `${s.title} ${s.artist}`.toLowerCase().includes(q));
  $('#empty').hidden = allSongs.length > 0;
  const hues = ['#ff4d8d,#7c5cff', '#7c5cff,#18c8c1', '#ff8a4d,#ff4d8d', '#18c8c1,#4d8dff', '#ffb84d,#ff4d6a'];
  $('#songs').innerHTML = list.map((s, i) => `
    <article class="card song" data-id="${s.id}">
      <div class="cover" style="background:linear-gradient(135deg,${hues[[...s.id].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length]})">
        ${s.hasThumb ? `<img class="thumb" src="/api/songs/${s.id}/thumb" alt="" loading="lazy" onerror="this.remove()">` : ''}
        <span class="badge">${s.hasVideo ? 'VIDEO' : 'AUDIO'}</span>${s.hasVideo ? '🎬' : '🎵'}
      </div>
      <button class="del" title="Elimina" data-del="${s.id}">✕</button>
      <div class="info">
        <div class="t">${esc(s.title || 'Senza titolo')}</div>
        <div class="a">${esc(s.artist || '—')}</div>
        <div class="meta"><span>${fmtShort(s.duration || 0)}</span><span>${s.lines} versi</span>${s.semitones ? `<span>${s.semitones > 0 ? '+' : ''}${s.semitones} st</span>` : ''}</div>
      </div>
    </article>`).join('');
}
$('#search').addEventListener('input', renderSongs);
$('#songs').addEventListener('click', async e => {
  const del = e.target.closest('[data-del]');
  if (del) {
    e.stopPropagation();
    if (!confirm('Eliminare questo brano?')) return;
    await api(`/api/songs/${del.dataset.del}`, { method: 'DELETE' });
    return loadLibrary();
  }
  const card = e.target.closest('.song');
  if (card) location.hash = `#/song/${card.dataset.id}`;
});

$('#form-url').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'Download…';
  try {
    const mode = e.target.querySelector('input[name=mode]:checked').value;
    const s = await api('/api/import', { method: 'POST', body: JSON.stringify({ url: $('#url').value, mode }) });
    toast(s.lyrics.length ? `Importato con ${s.lyrics.length} righe di sottotitoli` : 'Importato! Ora aggiungi il testo');
    location.hash = `#/song/${s.id}`;
  } catch (err) {
    toast(err.message, true);
    if (/cookie/i.test(err.message)) $('#dlg-cookies').showModal();
  }
  btn.disabled = false; btn.textContent = 'Importa';
});

// --- YouTube cookies
async function refreshCookies() {
  try {
    const c = await api('/api/settings/cookies');
    $('#cookie-state').textContent = c.present ? 'attivi ✓' : 'non impostati';
  } catch { $('#cookie-state').textContent = '?'; }
}
$('#btn-cookies').onclick = () => $('#dlg-cookies').showModal();
$('#cookie-file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    await api('/api/settings/cookies', { method: 'POST', body: await f.text(), headers: { 'Content-Type': 'text/plain' } });
    toast('Cookie salvati: riprova l\'import'); $('#dlg-cookies').close();
  } catch (err) { toast(err.message, true); }
  e.target.value = ''; refreshCookies();
});
$('#cookie-del').onclick = async () => { await api('/api/settings/cookies', { method: 'DELETE' }); toast('Cookie rimossi'); refreshCookies(); };
refreshCookies();

async function uploadFile(file) {
  if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  const drop = $('#drop h3'); const old = drop.textContent; drop.textContent = '⏳ Caricamento…';
  try {
    const s = await api('/api/upload', { method: 'POST', body: fd });
    location.hash = `#/song/${s.id}`;
  } catch (err) { toast(err.message, true); }
  drop.textContent = old;
}
$('#file').addEventListener('change', e => uploadFile(e.target.files[0]));
const dropEl = $('#drop');
['dragenter', 'dragover'].forEach(ev => dropEl.addEventListener(ev, e => { e.preventDefault(); dropEl.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => dropEl.addEventListener(ev, e => { e.preventDefault(); dropEl.classList.remove('over'); }));
dropEl.addEventListener('drop', e => uploadFile(e.dataTransfer.files[0]));

// ---------------- Studio ----------------
const audio = new PitchPlayer(), video = $('#video');
let song = null, lyrics = [], timed = [], tapIndex = 0, saveTimer, raf;

function closeSong() {
  recording?.cancel();
  audio.pause(); video.pause(); cancelAnimationFrame(raf); song = null;
}

async function openSong(id) {
  if (song?.id === id) return;
  closeSong();
  try { song = await api(`/api/songs/${id}`); } catch (e) { toast(e.message, true); location.hash = '#/'; return; }
  $('#s-title').value = song.title || '';
  $('#s-artist').value = song.artist || '';
  lyrics = (song.lyrics || []).map(l => ({ t: l.t, text: l.text }));
  $('#lyrics-text').value = lyrics.map(l => l.text).join('\n');
  $('#stage').classList.toggle('has-video', !!song.hasVideo);
  video.hidden = !song.hasVideo;
  video.src = song.hasVideo ? `/api/songs/${id}/media` : '';
  $('#exp-mp4').hidden = !song.hasVideo;
  $('#exp-lrc').href = `/api/songs/${id}/lrc`;
  setKeyUI(song.semitones || 0);
  loadAudio(song.semitones || 0);
  resetTapIndex();
  renderLines();
  $('#save-state').textContent = '';
  switchTab(lyrics.length ? 'sync' : 'text');
  loop();
}

// --- audio / pitch (real-time in the browser: changing key is instant)
let loadToken = 0;
async function loadAudio(semis) {
  const my = ++loadToken;
  $('#busy').hidden = false;
  $('#busy-text').textContent = 'Caricamento audio…';
  audio.semitones = semis;
  try {
    await audio.load([`/api/songs/${song.id}/media`, `/api/songs/${song.id}/audio?semitones=0`]);
    if (my !== loadToken) return;
    $('#t-dur').textContent = fmtShort(audio.duration);
  } catch (e) {
    if (my === loadToken) toast('Errore nel caricamento audio', true);
  }
  if (my === loadToken) $('#busy').hidden = true;
}
let keyTimer;
function setKeyUI(n) {
  $('#key').value = n;
  $('#key-val').textContent = (n > 0 ? '+' : '') + n;
}
function changeKey(n) {
  n = Math.max(-12, Math.min(12, n));
  setKeyUI(n);
  audio.semitones = n; // immediate
  song.semitones = n;
  clearTimeout(keyTimer);
  keyTimer = setTimeout(() => save({ semitones: n }), 500);
}
$('#key').addEventListener('input', e => changeKey(+e.target.value));
$('#key-down').onclick = () => changeKey(+$('#key').value - 1);
$('#key-up').onclick = () => changeKey(+$('#key').value + 1);
$('#key-reset').onclick = () => changeKey(0);

const exportName = (n, ext) => {
  const base = [song.artist, song.title].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, '').trim() || 'brano';
  return `${base}${n ? ` (${n > 0 ? '+' : ''}${n})` : ''}.${ext}`;
};
async function exportMp3() {
  if (!audio.buffer) return toast('Audio non ancora caricato', true);
  const n = +$('#key').value, btn = $('#exp-mp3');
  btn.disabled = true;
  try {
    const blob = await renderMp3(audio.buffer, n, p => (btn.textContent = `Esporto… ${Math.round(p * 100)}%`));
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: exportName(n, 'mp3') });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast('MP3 pronto ✓');
  } catch (e) { toast('Export non riuscito: ' + e.message, true); }
  btn.disabled = false; btn.textContent = 'Esporta MP3';
}
function exportMp4() {
  const n = +$('#key').value;
  toast('Preparo l\'MP4 sul server: può richiedere qualche minuto, il download partirà da solo', false);
  location.href = `/api/songs/${song.id}/export?format=mp4&semitones=${n}`;
}
let recording = null;
function downloadBlob(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 120000);
}
async function exportVideo() {
  if (!audio.buffer) return toast('Audio non ancora caricato', true);
  rebuildTimed();
  if (!timed.length && !confirm('Il testo non è sincronizzato: il video non mostrerà le parole. Continuare?')) return;
  const n = +$('#key').value;
  const btn = $('#exp-video');
  const meta = { title: song.title, artist: song.artist, semis: n };
  const setText = t => ($('#rec-text').textContent = t);
  btn.disabled = true;
  $('#rec-bar').hidden = false;
  $('#stage').scrollIntoView({ block: 'center', behavior: 'smooth' });
  audio.pause();

  // 1) fast offline encoding (audio-only songs, browsers with WebCodecs)
  if (!song.hasVideo && await canFastRender()) {
    const ac = new AbortController();
    recording = { cancel: () => ac.abort() };
    try {
      setText('Preparo l\'audio…');
      const pcm = await renderPcm(audio.buffer, n, p => setText(`Preparo l'audio… ${Math.round(p * 100)}%`));
      if (ac.signal.aborted) throw new Error('Annullato');
      const blob = await fastRenderKaraoke({ pcm, timed, meta, signal: ac.signal, onProgress: p => setText(`Creo il video… ${Math.round(p * 100)}%`) });
      downloadBlob(blob, exportName(n, 'mp4'));
      toast('Video MP4 pronto ✓');
      recording = null; btn.disabled = false; $('#rec-bar').hidden = true;
      return;
    } catch (e) {
      recording = null;
      if (e.message === 'Annullato') { btn.disabled = false; $('#rec-bar').hidden = true; return; }
      console.warn('Fast render failed, falling back to real time', e);
    }
  }

  // 2) fallback: real-time recording
  try {
    recording = recordKaraoke({
      player: audio, timed, videoEl: song.hasVideo ? video : null, meta,
      onProgress: p => setText(`Registrazione video ${Math.round(p * 100)}% · tieni questa scheda aperta e in primo piano`),
    });
    const { blob, ext } = await recording.promise;
    downloadBlob(blob, exportName(n, ext));
    toast(ext === 'mp4' ? 'Video MP4 pronto ✓' : 'Video pronto ✓ (formato WebM: il tuo browser non registra MP4)');
  } catch (e) { if (e.message !== 'Annullato') toast('Export video non riuscito: ' + e.message, true); }
  recording = null;
  btn.disabled = false;
  $('#rec-bar').hidden = true;
}
$('#exp-video').onclick = exportVideo;
$('#rec-stop').onclick = () => recording?.cancel();
$('#exp-mp3').onclick = exportMp3;
$('#exp-mp4').onclick = exportMp4;

// --- transport
const togglePlay = () => { if (recording) return; audio.paused ? audio.play() : audio.pause(); };
$('#btn-play').onclick = togglePlay;
audio.addEventListener('play', () => { $('#btn-play').textContent = '❚❚'; if (song?.hasVideo) video.play().catch(() => {}); });
audio.addEventListener('pause', () => { $('#btn-play').textContent = '▶'; video.pause(); });
audio.addEventListener('seeked', () => { if (song?.hasVideo) video.currentTime = audio.currentTime; });
$('#seek').addEventListener('input', e => { if (audio.duration && !recording) audio.currentTime = (e.target.value / 1000) * audio.duration; });
$('#vol').addEventListener('input', e => (audio.volume = e.target.value));
$('#btn-fs').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('#stage').requestFullscreen());

// --- lyrics rendering
function rebuildTimed() {
  timed = lyrics.map((l, i) => ({ ...l, i })).filter(l => l.t != null).sort((a, b) => a.t - b.t);
}
function currentIdx(t) {
  let lo = -1;
  for (let k = 0; k < timed.length; k++) { if (timed[k].t <= t) lo = k; else break; }
  return lo;
}
let lastActive = -2;
function loop() {
  raf = requestAnimationFrame(loop);
  if (!song) return;
  const t = audio.currentTime || 0;
  if (song.hasVideo && !audio.paused && Math.abs(video.currentTime - t) > 0.2) video.currentTime = t;
  $('#t-cur').textContent = fmtShort(t);
  if (audio.duration && document.activeElement !== $('#seek')) $('#seek').value = (t / audio.duration) * 1000;

  const k = currentIdx(t);
  const cur = timed[k], nx = timed[k + 1], nx2 = timed[k + 2], pv = timed[k - 1];
  const setL = (id, l) => { const el = $(id); const txt = l ? l.text || '♪' : ''; if (el.textContent !== txt) el.textContent = txt; };
  setL('#l-prev', pv); setL('#l-cur', cur); setL('#l-next', nx); setL('#l-next2', nx2);
  if (!cur && !nx && !timed.length) $('#l-cur').textContent = lyrics.length ? 'Sincronizza il testo per vederlo qui ✨' : 'Aggiungi il testo nella scheda "Testo" →';
  if (cur) {
    const end = nx ? nx.t : cur.t + 5;
    const dur = Math.min(end - cur.t, 12);
    const p = Math.max(0, Math.min(1, (t - cur.t) / (dur * 0.92)));
    $('#l-cur').style.setProperty('--p', (p * 100).toFixed(1) + '%');
  } else $('#l-cur').style.setProperty('--p', '0%');

  // countdown before first / after long gaps
  const upcoming = nx || (k === -1 ? timed[0] : null);
  const gapStart = cur ? (cur.t + 5) : 0;
  const cd = $('#countdown');
  const remain = upcoming ? upcoming.t - t : 99;
  if (upcoming && remain > 0 && remain <= 3 && (k === -1 || t > gapStart)) {
    const n = Math.ceil(remain);
    if (cd.childElementCount !== n) cd.innerHTML = '<i></i>'.repeat(n);
    cd.hidden = false;
  } else cd.hidden = true;

  // highlight in editor
  const activeI = cur ? cur.i : -1;
  if (activeI !== lastActive) {
    lastActive = activeI;
    $$('#lines li').forEach(li => li.classList.toggle('active', +li.dataset.i === activeI));
    const li = $(`#lines li[data-i="${activeI}"]`);
    if (li && !audio.paused) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// --- editor
function resetTapIndex() {
  const i = lyrics.findIndex(l => l.t == null);
  tapIndex = i === -1 ? lyrics.length : i;
}
function renderLines() {
  rebuildTimed();
  lastActive = -2;
  $('#lines').innerHTML = lyrics.map((l, i) => `
    <li data-i="${i}" class="${i === tapIndex ? 'next-tap' : ''}">
      <button class="ts ${l.t == null ? 'unset' : ''}" data-act="seek" title="Vai a questo punto">${fmt(l.t)}</button>
      <input class="txt" value="${esc(l.text)}" data-act="text">
      <span class="acts">
        <button data-act="now" title="Imposta al tempo attuale">⏱</button>
        <button data-act="minus" title="−0,1s">−</button>
        <button data-act="plus" title="+0,1s">+</button>
        <button data-act="del" title="Elimina">✕</button>
      </span>
    </li>`).join('');
}
function commit() { rebuildTimed(); save({ lyrics }); }

$('#lines').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const i = +b.closest('li').dataset.i, l = lyrics[i];
  const act = b.dataset.act;
  if (act === 'seek') { if (l.t != null) audio.currentTime = Math.max(0, l.t - 0.5); tapIndex = i; renderLines(); return; }
  if (act === 'now') l.t = +audio.currentTime.toFixed(2);
  if (act === 'minus' && l.t != null) l.t = Math.max(0, +(l.t - 0.1).toFixed(2));
  if (act === 'plus' && l.t != null) l.t = +(l.t + 0.1).toFixed(2);
  if (act === 'del') { lyrics.splice(i, 1); resetTapIndex(); }
  renderLines(); commit();
});
$('#lines').addEventListener('input', e => {
  if (e.target.dataset.act !== 'text') return;
  lyrics[+e.target.closest('li').dataset.i].text = e.target.value;
  commit();
});
$('#add-line').onclick = () => { lyrics.push({ t: null, text: '' }); resetTapIndex(); renderLines(); commit(); $('#lines li:last-child .txt').focus(); };

function tap() {
  if (tapIndex >= lyrics.length) return toast('Tutti i versi sono sincronizzati 🎉');
  if (audio.paused) audio.play();
  lyrics[tapIndex].t = +audio.currentTime.toFixed(2);
  tapIndex++;
  renderLines(); commit();
  $(`#lines li[data-i="${tapIndex}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
$('#btn-tap').onclick = tap;
$('#btn-sync-start').onclick = () => {
  if (lyrics.some(l => l.t != null) && !confirm('Cancellare tutti i tempi e ricominciare?')) return;
  lyrics.forEach(l => (l.t = null));
  tapIndex = 0; audio.currentTime = 0;
  renderLines(); commit();
  audio.play();
  toast('Premi Invio all\'inizio di ogni verso');
};
$$('[data-shift]').forEach(b => (b.onclick = () => {
  const d = +b.dataset.shift;
  lyrics.forEach(l => { if (l.t != null) l.t = Math.max(0, +(l.t + d).toFixed(2)); });
  renderLines(); commit();
}));

$('#apply-text').onclick = () => {
  const rows = $('#lyrics-text').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  // keep existing timings by position when the text is just edited
  lyrics = rows.map((text, i) => ({ t: lyrics[i]?.t ?? null, text }));
  resetTapIndex(); renderLines(); commit();
  switchTab('sync');
  toast(`${rows.length} versi pronti: ora sincronizzali`);
};
$('#lrc-file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  const parsed = await api('/api/lrc/parse', { method: 'POST', body: JSON.stringify({ text: await f.text() }) });
  if (!parsed.length) return toast('Nessuna riga sincronizzata trovata nel file', true);
  lyrics = parsed;
  $('#lyrics-text').value = lyrics.map(l => l.text).join('\n');
  resetTapIndex(); renderLines(); commit(); switchTab('sync');
  toast(`Importati ${parsed.length} versi`);
  e.target.value = '';
});

function switchTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-body').forEach(b => (b.hidden = b.dataset.body !== name));
  if (name === 'text') $('#lyrics-text').value = lyrics.map(l => l.text).join('\n');
}
$$('.tab').forEach(t => (t.onclick = () => switchTab(t.dataset.tab)));

['#s-title', '#s-artist'].forEach(sel => $(sel).addEventListener('input', () => save({ title: $('#s-title').value, artist: $('#s-artist').value })));

let pending = {};
function save(patch) {
  if (!song) return;
  Object.assign(pending, patch);
  $('#save-state').textContent = 'Salvataggio…';
  clearTimeout(saveTimer);
  const id = song.id;
  saveTimer = setTimeout(async () => {
    const body = pending; pending = {};
    try { await api(`/api/songs/${id}`, { method: 'PUT', body: JSON.stringify(body) }); $('#save-state').textContent = 'Salvato ✓'; }
    catch (e) { $('#save-state').textContent = ''; toast(e.message, true); }
  }, 600);
}

// --- keyboard
document.addEventListener('keydown', e => {
  if (!song || recording) return;
  const typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement.type !== 'range';
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'Enter') { e.preventDefault(); tap(); }
  else if (e.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
  else if (e.key === 'ArrowRight') audio.currentTime += 5;
});

route();
