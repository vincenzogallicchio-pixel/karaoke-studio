// In-browser player with real-time pitch shifting (SoundTouch), plus offline MP3 render.
// Exposes an <audio>-like interface so the UI code stays simple.
import { SoundTouch, SimpleFilter, WebAudioBufferSource, getWebAudioNode } from './vendor/soundtouch.js';

const BUF = 4096;

export class PitchPlayer extends EventTarget {
  constructor() {
    super();
    this.ctx = null;
    this.buffer = null;
    this._semis = 0;
    this._vol = 1;
    this._pos = 0;          // seconds, when paused
    this._startCtx = 0;     // ctx time when playback (re)started
    this._startPos = 0;     // position at that moment
    this.paused = true;
    this._loadId = 0;
  }

  _ensureCtx() {
    if (this.ctx) return;
    // iOS: play even with the silent switch on
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this._vol;
    this.gain.connect(this.ctx.destination);
  }

  async load(urls) {
    const myId = ++this._loadId;
    this.pause();
    this.buffer = null;
    this._pos = 0;
    this._ensureCtx();
    let lastErr;
    for (const url of urls) {
      try {
        const r = await fetch(url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.arrayBuffer();
        const buf = await new Promise((res, rej) => this.ctx.decodeAudioData(data, res, rej));
        if (myId !== this._loadId) return false;
        this._setBuffer(buf);
        this.dispatchEvent(new Event('loadedmetadata'));
        return true;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Audio non decodificabile');
  }

  _setBuffer(buf) {
    this.buffer = buf;
    this.st = new SoundTouch();
    this.st.pitchSemitones = this._semis;
    this.filter = new SimpleFilter(new WebAudioBufferSource(buf), this.st, () => this._ended());
    this.node = getWebAudioNode(this.ctx, this.filter, () => {}, BUF);
  }

  get duration() { return this.buffer ? this.buffer.duration : NaN; }

  get currentTime() {
    if (this.paused || !this.ctx) return this._pos;
    // subtract the processing latency so lyrics match what you hear
    const lat = BUF / this.ctx.sampleRate + (this.ctx.outputLatency || this.ctx.baseLatency || 0);
    const t = this._startPos + (this.ctx.currentTime - this._startCtx) - lat;
    return Math.max(this._startPos, Math.min(t, this.duration || t));
  }
  set currentTime(t) {
    if (!this.buffer) return;
    t = Math.max(0, Math.min(Number(t) || 0, this.duration - 0.05));
    this.filter.sourcePosition = Math.floor(t * this.buffer.sampleRate);
    this._pos = this._startPos = t;
    if (!this.paused) this._startCtx = this.ctx.currentTime + BUF / this.ctx.sampleRate;
    this.dispatchEvent(new Event('seeked'));
  }

  set semitones(n) { this._semis = n; if (this.st) this.st.pitchSemitones = n; }
  get semitones() { return this._semis; }

  set volume(v) { this._vol = +v; if (this.gain) this.gain.gain.value = this._vol; }
  get volume() { return this._vol; }

  async play() {
    if (!this.buffer || !this.paused) return;
    this._ensureCtx();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this._pos >= this.duration - 0.1) this._pos = 0;
    this.filter.sourcePosition = Math.floor(this._pos * this.buffer.sampleRate);
    this._startPos = this._pos;
    this._startCtx = this.ctx.currentTime + BUF / this.ctx.sampleRate;
    this.node.connect(this.gain);
    if (this.recDest) this.node.connect(this.recDest);
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }

  // Audio stream for recording (independent from the volume slider)
  recordStream() {
    this._ensureCtx();
    if (!this.recDest) this.recDest = this.ctx.createMediaStreamDestination();
    return this.recDest.stream;
  }

  pause() {
    if (this.paused) return;
    this._pos = this.currentTime;
    try { this.node.disconnect(); } catch {}
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }

  _ended() {
    if (this.paused) return;
    this.pause();
    this._pos = 0;
    this.dispatchEvent(new Event('ended'));
  }
}

// Render the whole song at a key shift to planar PCM (Float32 L/R).
export async function renderPcm(buffer, semis, onProgress = () => {}) {
  const st = new SoundTouch();
  st.pitchSemitones = semis;
  const filter = new SimpleFilter(new WebAudioBufferSource(buffer), st, () => {});
  const total = buffer.length;
  const L = new Float32Array(total + 16384), R = new Float32Array(total + 16384);
  const CH = 16384, inter = new Float32Array(CH * 2);
  let pos = 0, n, lastYield = performance.now();
  while ((n = filter.extract(inter, CH)) > 0) {
    n = Math.min(n, L.length - pos);
    for (let i = 0; i < n; i++) { L[pos + i] = inter[2 * i]; R[pos + i] = inter[2 * i + 1]; }
    pos += n;
    if (n <= 0) break;
    if (performance.now() - lastYield > 50) { onProgress(Math.min(1, pos / total)); await new Promise(r => setTimeout(r)); lastYield = performance.now(); }
  }
  onProgress(1);
  return { L: L.subarray(0, pos), R: R.subarray(0, pos), sampleRate: buffer.sampleRate, length: pos };
}

// Render the whole song at a key shift and encode it to MP3, off the main UI as much as possible.
export async function renderMp3(buffer, semis, onProgress = () => {}) {
  const { Mp3Encoder } = await import('./vendor/lamejs.js');
  const sr = buffer.sampleRate;
  const st = new SoundTouch();
  st.pitchSemitones = semis;
  const filter = new SimpleFilter(new WebAudioBufferSource(buffer), st, () => {});
  const enc = new Mp3Encoder(2, sr, 192);
  const CH = 8192;
  const inter = new Float32Array(CH * 2);
  const L = new Int16Array(CH), R = new Int16Array(CH);
  const chunks = [];
  const total = buffer.length;
  const toI16 = v => (v > 1 ? 32767 : v < -1 ? -32768 : (v * 32767) | 0);
  let produced = 0, n, lastYield = performance.now();
  while ((n = filter.extract(inter, CH)) > 0) {
    for (let i = 0; i < n; i++) { L[i] = toI16(inter[2 * i]); R[i] = toI16(inter[2 * i + 1]); }
    const out = enc.encodeBuffer(L.subarray(0, n), R.subarray(0, n));
    if (out.length) chunks.push(new Uint8Array(out));
    produced += n;
    if (performance.now() - lastYield > 50) {
      onProgress(Math.min(1, produced / total));
      await new Promise(r => setTimeout(r));
      lastYield = performance.now();
    }
  }
  const end = enc.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  onProgress(1);
  return new Blob(chunks, { type: 'audio/mpeg' });
}
