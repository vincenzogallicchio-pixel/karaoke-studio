// Records a karaoke video (lyrics on an animated background, or over the original video)
// in real time from a canvas + the pitch-shifted audio, using MediaRecorder.

const W = 1280, H = 720, FPS = 30;

export function pickFormat() {
  const types = [
    ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'mp4'],
    ['video/mp4;codecs=avc1,mp4a', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
    ['video/webm', 'webm'],
  ];
  if (typeof MediaRecorder === 'undefined') return null;
  for (const [mime, ext] of types) if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  return null;
}

function wrapLines(ctx, text, maxW) {
  const words = String(text).split(/\s+/);
  const out = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { out.push(line); line = w; } else line = test;
  }
  if (line) out.push(line);
  return out;
}

function drawBackground(ctx, t, videoEl) {
  if (videoEl && videoEl.readyState >= 2) {
    // cover-fit the original video, then darken the bottom for readability
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const s = Math.max(W / vw, H / vh);
    ctx.drawImage(videoEl, (W - vw * s) / 2, (H - vh * s) / 2, vw * s, vh * s);
    const g = ctx.createLinearGradient(0, H * 0.35, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.8)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    return;
  }
  ctx.fillStyle = '#0b0b18'; ctx.fillRect(0, 0, W, H);
  const blobs = [
    [0.15 + 0.05 * Math.sin(t * 0.21), 0.25 + 0.06 * Math.cos(t * 0.17), 'rgba(255,77,141,.55)'],
    [0.85 + 0.05 * Math.cos(t * 0.19), 0.3 + 0.07 * Math.sin(t * 0.23), 'rgba(124,92,255,.55)'],
    [0.5 + 0.08 * Math.sin(t * 0.13), 1.05, 'rgba(24,200,193,.45)'],
  ];
  for (const [x, y, c] of blobs) {
    const g = ctx.createRadialGradient(x * W, y * H, 0, x * W, y * H, W * 0.55);
    g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
}

export function drawFrame(ctx, t, timed, meta, videoEl) {
  drawBackground(ctx, t, videoEl);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const font = (px, w = 800) => `${w} ${px}px "Plus Jakarta Sans", system-ui, sans-serif`;

  let k = -1;
  for (let i = 0; i < timed.length; i++) { if (timed[i].t <= t) k = i; else break; }
  const cur = timed[k], nx = timed[k + 1], nx2 = timed[k + 2];
  const centerY = videoEl ? H * 0.74 : H * 0.5;

  // intro title before the first line
  if (k === -1) {
    const first = timed[0]?.t ?? Infinity;
    if (t < Math.min(first - 1, 8)) {
      ctx.fillStyle = '#fff'; ctx.font = font(64);
      ctx.fillText(meta.title || '', W / 2, H * 0.44);
      ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = font(34, 600);
      ctx.fillText(meta.artist || '', W / 2, H * 0.54);
      if (meta.semis) { ctx.font = font(24, 600); ctx.fillText(`Tonalità ${meta.semis > 0 ? '+' : ''}${meta.semis}`, W / 2, H * 0.62); }
    }
  }

  // current line with progressive fill
  if (cur) {
    ctx.font = font(60);
    const lines = wrapLines(ctx, cur.text || '♪', W * 0.86);
    const end = nx ? nx.t : cur.t + 5;
    const dur = Math.min(end - cur.t, 12);
    const p = Math.max(0, Math.min(1, (t - cur.t) / (dur * 0.92)));
    const total = lines.reduce((a, l) => a + ctx.measureText(l).width, 0);
    let filled = p * total;
    lines.forEach((l, i) => {
      const y = centerY - (lines.length - 1) * 36 + i * 72;
      const w = ctx.measureText(l).width;
      const x0 = W / 2 - w / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 16;
      ctx.fillStyle = '#ffffff'; ctx.fillText(l, W / 2, y);
      ctx.restore();
      const fw = Math.max(0, Math.min(w, filled));
      filled -= w;
      if (fw > 0) {
        ctx.save();
        ctx.beginPath(); ctx.rect(x0, y - 50, fw, 100); ctx.clip();
        ctx.fillStyle = '#ffe066'; ctx.fillText(l, W / 2, y);
        ctx.restore();
      }
    });
  }

  // upcoming lines
  const nextY = centerY + (videoEl ? 70 : 110);
  [[nx, 40, .75], [nx2, 32, .4]].forEach(([l, px, a], i) => {
    if (!l) return;
    ctx.fillStyle = `rgba(255,255,255,${a})`; ctx.font = font(px, 700);
    ctx.fillText(wrapLines(ctx, l.text || '♪', W * 0.86)[0], W / 2, nextY + i * 54);
  });

  // countdown dots
  const upcoming = nx || (k === -1 ? timed[0] : null);
  if (upcoming) {
    const remain = upcoming.t - t;
    const gapOk = k === -1 || t > cur.t + 5;
    if (remain > 0 && remain <= 3 && gapOk) {
      const n = Math.ceil(remain);
      ctx.fillStyle = '#ffe066';
      for (let i = 0; i < n; i++) { ctx.beginPath(); ctx.arc(W / 2 + (i - (n - 1) / 2) * 30, 50, 9, 0, Math.PI * 2); ctx.fill(); }
    }
  }
}

/**
 * Plays the song from the start and records it.
 * player: PitchPlayer; timed: sorted [{t,text}]; returns { promise, cancel }
 */
export function recordKaraoke({ player, timed, meta, videoEl, onProgress }) {
  const fmt = pickFormat();
  if (!fmt) throw new Error('Il tuo browser non supporta la registrazione video. Prova con Chrome o Safari aggiornati.');
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(FPS);
  player.recordStream().getAudioTracks().forEach(tr => stream.addTrack(tr));
  const rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 192_000 });
  const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  let raf, cancelled = false, done;

  const promise = new Promise((resolve, reject) => {
    done = () => {
      cancelAnimationFrame(raf);
      player.removeEventListener('ended', done);
      if (rec.state !== 'inactive') rec.stop();
    };
    rec.onstop = () => {
      if (cancelled) return reject(new Error('Annullato'));
      resolve({ blob: new Blob(chunks, { type: fmt.mime.split(';')[0] }), ext: fmt.ext });
    };
    rec.onerror = e => reject(e.error || new Error('Errore di registrazione'));
  });

  const tick = () => {
    const t = player.currentTime;
    drawFrame(ctx, t, timed, meta, videoEl);
    onProgress?.(t / player.duration);
    if (!player.paused && t >= player.duration - 0.05) return done();
    raf = requestAnimationFrame(tick);
  };

  (async () => {
    player.pause();
    player.currentTime = 0;
    if (videoEl) { videoEl.currentTime = 0; }
    drawFrame(ctx, 0, timed, meta, videoEl);
    rec.start(1000);
    player.addEventListener('ended', done);
    await player.play();
    tick();
  })();

  return {
    promise,
    cancel: () => { cancelled = true; player.pause(); done(); },
  };
}

// ---------- Fast path: offline encoding with WebCodecs (much faster than real time) ----------
export async function canFastRender() {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const vids = [['avc1.4d0028', 'avc'], ['avc1.42001f', 'avc'], ['vp09.00.31.08', 'vp9']];
  let video = null;
  for (const [codec, mux] of vids) {
    try {
      const cfg = { codec, width: W, height: H, bitrate: 3_500_000, framerate: FPS };
      if ((await VideoEncoder.isConfigSupported(cfg)).supported) { video = { cfg, mux }; break; }
    } catch {}
  }
  if (!video) return null;
  return { video };
}

async function pickAudio(sampleRate) {
  const auds = [['mp4a.40.2', 'aac', sampleRate], ['opus', 'opus', 48000]];
  for (const [codec, mux, sr] of auds) {
    try {
      const cfg = { codec, sampleRate: sr, numberOfChannels: 2, bitrate: 192_000 };
      if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux };
    } catch {}
  }
  return null;
}

function resample(src, fromSr, toSr) {
  if (fromSr === toSr) return src;
  const ratio = fromSr / toSr, out = new Float32Array(Math.floor(src.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio, i0 = x | 0, f = x - i0;
    out[i] = src[i0] * (1 - f) + (src[i0 + 1] ?? src[i0]) * f;
  }
  return out;
}

/**
 * pcm: {L, R, sampleRate, length} already pitch-shifted. Returns Blob (video/mp4).
 */
export async function fastRenderKaraoke({ pcm, timed, meta, onProgress, signal }) {
  const { Muxer, ArrayBufferTarget } = await import('./vendor/mp4-muxer.js');
  const caps = await canFastRender();
  const aud = await pickAudio(pcm.sampleRate);
  if (!caps || !aud) throw new Error('fast-unsupported');
  const duration = pcm.length / pcm.sampleRate;

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: caps.video.mux, width: W, height: H, frameRate: FPS },
    audio: { codec: aud.mux, numberOfChannels: 2, sampleRate: aud.cfg.sampleRate },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  let err = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => (err = e) });
  venc.configure({ ...caps.video.cfg, latencyMode: 'quality' });
  const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => (err = e) });
  aenc.configure(aud.cfg);

  // audio: feed in 1s planar chunks
  const sr = aud.cfg.sampleRate;
  const L = resample(pcm.L, pcm.sampleRate, sr), R = resample(pcm.R, pcm.sampleRate, sr);
  for (let off = 0; off < L.length; off += sr) {
    const n = Math.min(sr, L.length - off);
    const data = new Float32Array(n * 2);
    data.set(L.subarray(off, off + n), 0); data.set(R.subarray(off, off + n), n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(off / sr * 1e6), data });
    aenc.encode(ad); ad.close();
  }

  // video: draw every frame on a canvas and encode
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = canvas.getContext('2d');
  const frames = Math.ceil(duration * FPS);
  let lastYield = performance.now();
  for (let i = 0; i < frames; i++) {
    if (signal?.aborted) { try { venc.close(); aenc.close(); } catch {} throw new Error('Annullato'); }
    if (err) throw err;
    const t = i / FPS;
    drawFrame(ctx, t, timed, meta, null);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / FPS) });
    venc.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();
    while (venc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 1));
    if (performance.now() - lastYield > 60) { onProgress?.(i / frames); await new Promise(r => setTimeout(r)); lastYield = performance.now(); }
  }
  await venc.flush(); await aenc.flush();
  if (err) throw err;
  muxer.finalize();
  onProgress?.(1);
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}
