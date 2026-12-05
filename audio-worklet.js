// Pause-based segmentation: cut after 0.5 s of silence (once > 1 s of speech) or at 18 s.
// The voice threshold follows the room: 3x the background level, kept between 0.006 and 0.035 RMS per 4096-sample block
// (0.012, the value tuned in v1.2, until there is a reading). The background is the quietest block of the last 6 s
// (minimum statistics): pauses between phrases reveal it, and the 0.035 cap means even a long unbroken recitation stays
// above the threshold. In a quiet room soft recitation is heard; in a noisy one the noise no longer keeps the detector
// "voiced" until the 18 s limit.
// No partial results. A 'flush' message emits whatever speech is buffered (used when the user stops the mic).
const BLOCK = 4096;
const T_MIN = 0.006, T_MAX = 0.035, T_START = 0.012;
// for the first second the reading may itself be speech, so it never makes the threshold stricter than T_START
export function voiceThreshold(recent, warm) { if (!recent.length) return T_START; const t = Math.min(T_MAX, Math.max(T_MIN, Math.min(...recent) * 3)); return warm ? t : Math.min(T_START, t); }
class AnisiVadProcessor extends AudioWorkletProcessor {
 constructor() {
  super();
  this.buf = [];
  this.voiced = false;
  this.silent = 0;
  this.samples = 0;
  this.block = new Float32Array(BLOCK);
  this.blockIdx = 0;
  this.recent = []; // RMS of the last blocks, for the background estimate
  this.keep = Math.ceil(6 * sampleRate / BLOCK);
  this.port.onmessage = (e) => { if (e.data && e.data.type === 'flush') this.flush(); };
 }
 process(inputs) {
  const input = inputs[0];
  if (!input || !input[0]) return true;
  const ch = input[0];
  for (let i = 0; i < ch.length; i++) {
   this.block[this.blockIdx++] = ch[i];
   if (this.blockIdx === BLOCK) {
    this.handleBlock(this.block);
    this.block = new Float32Array(BLOCK);
    this.blockIdx = 0;
   }
  }
  return true;
 }
 emit() {
  const out = new Float32Array(this.samples);
  let o = 0;
  for (const b of this.buf) { out.set(b, o); o += b.length; }
  this.buf = []; this.samples = 0; this.voiced = false; this.silent = 0;
  this.port.postMessage({ type: 'chunk', samples: out, sampleRate }, [out.buffer]);
 }
 flush() {
  // include the partially filled block so the last syllables are not lost
  if (this.voiced && this.blockIdx > 0) {
   const rest = this.block.slice(0, this.blockIdx);
   this.buf.push(rest); this.samples += rest.length;
  }
  this.blockIdx = 0;
  if (this.voiced && this.samples / sampleRate > 0.4) this.emit();
  else { this.buf = []; this.samples = 0; this.voiced = false; this.silent = 0; }
  this.port.postMessage({ type: 'flushed' });
 }
 handleBlock(x) {
  let en = 0;
  for (let i = 0; i < x.length; i++) en += x[i] * x[i];
  en = Math.sqrt(en / x.length);
  this.recent.push(en); if (this.recent.length > this.keep) this.recent.shift();
  this.seen = (this.seen || 0) + 1;
  const thr = voiceThreshold(this.recent, this.seen * BLOCK >= sampleRate);
  this.port.postMessage({ type: 'level', v: Math.min(1, en / (thr * 4)) });
  if (en > thr) { this.voiced = true; this.silent = 0; this.port.postMessage({ type: 'voice' }); }
  else this.silent += x.length / sampleRate;
  if (this.voiced) {
   this.buf.push(x); this.samples += x.length;
   const dur = this.samples / sampleRate;
   if ((this.silent > 0.5 && dur > 1) || dur > 18) this.emit();
  }
 }
}
registerProcessor('anisi-vad-processor', AnisiVadProcessor);
