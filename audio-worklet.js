// Pause-based segmentation: cut after 0.5 s of silence (once > 1 s of speech), or, when the reciter does not pause,
// at about 6 s (v1.5.2; was 18 s, which made the words appear very late on a phone).
// The voice threshold follows the room: 3x the background level, kept between 0.006 and 0.035 RMS per 4096-sample block
// (0.012, the value tuned in v1.2, until there is a reading). The background is the quietest block of the last 6 s
// (minimum statistics): pauses between phrases reveal it, and the 0.035 cap means even a long unbroken recitation stays
// above the threshold. In a quiet room soft recitation is heard; in a noisy one the noise no longer keeps the detector
// "voiced" until the time limit.
// v1.5.2:
// - the silence after the last voiced block is trimmed to one block (0.26 s) before the chunk is sent. The model tends
//   to "finish" a verse it knows by heart over silence it is given (صراط الذين أنعمت عليهم -> غير المغضوب عليهم...),
//   so it is never given more than a breath of it.
// - one block before the first voiced one is kept, so the first letter is not cut off.
// - a cut forced by the time limit is made at the quietest block of the last 2 s (most likely between two words),
//   is marked `forced`, and the next chunk starts 1.5 s earlier, so a word split by the cut is heard whole again.
// v1.5.3: while the reciter speaks, a 'partial' copy of the utterance so far (up to its last voiced block) is posted
// every 0.8 s, so the app can show words one by one before the pause. Only 'chunk' messages are judged.
// A 'flush' message emits whatever speech is buffered (used when the user stops the mic).
// Segmenter is plain JS so the ScriptProcessor fallback in app.js and the tests use exactly the same logic.
const BLOCK = 4096;
const T_MIN = 0.006, T_MAX = 0.035, T_START = 0.012;
export const MAX_SEC = 6, OVERLAP_SEC = 1.5, PAUSE_SEC = 0.5, SEARCH_SEC = 2, PARTIAL_SEC = 0.8;
// for the first second the reading may itself be speech, so it never makes the threshold stricter than T_START
export function voiceThreshold(recent, warm) { if (!recent.length) return T_START; const t = Math.min(T_MAX, Math.max(T_MIN, Math.min(...recent) * 3)); return warm ? t : Math.min(T_START, t); }

export class Segmenter {
 // post(msg, transfer) receives {type:'level'|'voice'|'chunk', ...}
 constructor(rate, post) {
  this.rate = rate; this.post = post;
  this.blocks = []; this.ens = []; // buffered blocks of the current utterance and their RMS
  this.voiced = false; this.silent = 0; this.lastVoiced = -1; // index in blocks of the last voiced block
  this.prev = null; this.prevEn = 0; // block before speech started (pre-roll)
  this.recent = []; this.keep = Math.ceil(6 * rate / BLOCK); this.seen = 0; this.thr = T_START;
 }
 dur() { let n = 0; for (const b of this.blocks) n += b.length; return n / this.rate; }
 reset() { this.blocks = []; this.ens = []; this.voiced = false; this.silent = 0; this.lastVoiced = -1; this.sinceP = 0; }
 partial() {
  const bl = this.blocks.slice(0, this.lastVoiced + 2); let n = 0; for (const b of bl) n += b.length;
  if (n / this.rate < 1) return;
  const out = new Float32Array(n); let o = 0; for (const b of bl) { out.set(b, o); o += b.length; }
  this.post({ type: 'partial', samples: out, sampleRate: this.rate, thr: this.thr }, [out.buffer]);
 }
 send(blocks, forced) {
  let n = 0; for (const b of blocks) n += b.length;
  const out = new Float32Array(n); let o = 0;
  for (const b of blocks) { out.set(b, o); o += b.length; }
  this.post({ type: 'chunk', samples: out, sampleRate: this.rate, forced: !!forced, thr: this.thr }, [out.buffer]);
 }
 // pause or flush: send up to one block after the last voiced one
 emitPause() {
  const end = Math.min(this.blocks.length, this.lastVoiced + 2);
  this.send(this.blocks.slice(0, end), false);
  this.reset();
 }
 // time limit: cut at the quietest recent block, keep an overlap for the next chunk
 emitForced() {
  const bs = Math.round(this.rate / BLOCK * SEARCH_SEC), minKeep = Math.ceil(this.rate / BLOCK); // at least ~1 s sent
  let c = this.blocks.length - 1, cv = Infinity;
  for (let k = Math.max(minKeep, this.blocks.length - bs); k < this.blocks.length; k++) if (this.ens[k] < cv) { cv = this.ens[k]; c = k; }
  this.send(this.blocks.slice(0, c + 1), true);
  const ov = Math.round(this.rate / BLOCK * OVERLAP_SEC), from = Math.max(0, c + 1 - ov);
  this.blocks = this.blocks.slice(from); this.ens = this.ens.slice(from);
  this.lastVoiced = Math.max(-1, this.lastVoiced - from);
 }
 flush() {
  if (this.voiced && this.dur() > 0.4) this.emitPause();
  else this.reset();
 }
 // partial: the trailing part of a block (flush), already counted as audio
 push(x, partial) {
  if (partial) { if (this.voiced && x.length) { this.blocks.push(x); this.ens.push(0); this.lastVoiced = this.blocks.length - 1; } return; }
  let en = 0;
  for (let i = 0; i < x.length; i++) en += x[i] * x[i];
  en = Math.sqrt(en / x.length);
  this.recent.push(en); if (this.recent.length > this.keep) this.recent.shift();
  this.seen++;
  const thr = this.thr = voiceThreshold(this.recent, this.seen * BLOCK >= this.rate);
  this.post({ type: 'level', v: Math.min(1, en / (thr * 4)) });
  if (en > thr) {
   if (!this.voiced && this.prev) { this.blocks.push(this.prev); this.ens.push(this.prevEn); }
   this.voiced = true; this.silent = 0; this.post({ type: 'voice' });
  } else this.silent += x.length / this.rate;
  if (this.voiced) {
   this.blocks.push(x); this.ens.push(en);
   if (en > thr) this.lastVoiced = this.blocks.length - 1;
   const dur = this.dur();
   this.sinceP = (this.sinceP || 0) + x.length / this.rate;
   if (this.silent > PAUSE_SEC && dur > 1) this.emitPause();
   else if (dur > MAX_SEC) { this.emitForced(); this.sinceP = 0; }
   else if (this.sinceP >= PARTIAL_SEC && en > thr) { this.sinceP = 0; this.partial(); }
  } else { this.prev = x; this.prevEn = en; }
 }
}

if (typeof AudioWorkletProcessor !== 'undefined' && typeof registerProcessor !== 'undefined') {
 class AnisiVadProcessor extends AudioWorkletProcessor {
  constructor() {
   super();
   this.seg = new Segmenter(sampleRate, (m, tr) => this.port.postMessage(m, tr || []));
   this.block = new Float32Array(BLOCK);
   this.blockIdx = 0;
   this.port.onmessage = (e) => { if (e.data && e.data.type === 'flush') this.flush(); };
  }
  process(inputs) {
   const input = inputs[0];
   if (!input || !input[0]) return true;
   const ch = input[0];
   for (let i = 0; i < ch.length; i++) {
    this.block[this.blockIdx++] = ch[i];
    if (this.blockIdx === BLOCK) {
     this.seg.push(this.block);
     this.block = new Float32Array(BLOCK);
     this.blockIdx = 0;
    }
   }
   return true;
  }
  flush() {
   // include the partially filled block so the last syllables are not lost
   if (this.blockIdx > 0) this.seg.push(this.block.slice(0, this.blockIdx), true);
   this.blockIdx = 0;
   this.seg.flush();
   this.port.postMessage({ type: 'flushed' });
  }
 }
 registerProcessor('anisi-vad-processor', AnisiVadProcessor);
}
