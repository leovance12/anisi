// Pause-based segmentation, same tuning as the tested v1.2 decoder:
// energy threshold 0.012 per 4096-sample block, cut after 0.5 s of silence (once > 1 s of speech) or at 18 s.
// No partial results. A 'flush' message emits whatever speech is buffered (used when the user stops the mic).
const BLOCK = 4096;
class AnisiVadProcessor extends AudioWorkletProcessor {
 constructor() {
  super();
  this.buf = [];
  this.voiced = false;
  this.silent = 0;
  this.samples = 0;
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
  if (en > 0.012) { this.voiced = true; this.silent = 0; this.port.postMessage({ type: 'voice' }); }
  else this.silent += x.length / sampleRate;
  if (this.voiced) {
   this.buf.push(x); this.samples += x.length;
   const dur = this.samples / sampleRate;
   if ((this.silent > 0.5 && dur > 1) || dur > 18) this.emit();
  }
 }
}
registerProcessor('anisi-vad-processor', AnisiVadProcessor);
