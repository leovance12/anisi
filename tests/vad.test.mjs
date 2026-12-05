// Voice segmentation tests: loads audio-worklet.js with a minimal AudioWorklet stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const SR = 16000;
let Proc = null;
globalThis.sampleRate = SR;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage: (m) => this.sent.push(m) }; this.sent = []; } };
globalThis.registerProcessor = (name, cls) => { Proc = cls; };
await import('../audio-worklet.js');

// deterministic pseudo-noise with a given RMS
function noise(sec, rms, seed = 1) {
 const n = Math.round(sec * SR), x = new Float32Array(n);
 let s = seed;
 for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; x[i] = ((s / 0x7fffffff) * 2 - 1) * rms * Math.sqrt(3); }
 return x;
}
function feed(p, x) { for (let i = 0; i < x.length; i += 128) p.process([[x.subarray(i, i + 128)]]); }
const chunks = (p) => p.sent.filter((m) => m.type === 'chunk').map((m) => m.samples.length / SR);

test('speech in a quiet room is cut at the pause', () => {
 const p = new Proc();
 feed(p, noise(2, 0.002));
 feed(p, noise(3, 0.08, 7));
 feed(p, noise(1.5, 0.002, 3));
 const c = chunks(p);
 assert.equal(c.length, 1);
 assert.ok(c[0] > 2.5 && c[0] < 4.5, 'chunk length ' + c[0]);
});

test('steady background noise above the old fixed threshold does not trap the detector', () => {
 // 0.02 RMS is above 0.012, so the v1.4 detector stayed "voiced" and only cut every 18 s
 const p = new Proc();
 feed(p, noise(8, 0.02));
 feed(p, noise(3, 0.15, 5));
 feed(p, noise(2, 0.02, 9));
 const c = chunks(p);
 assert.ok(c.length >= 1);
 const last = c[c.length - 1];
 assert.ok(last < 8, 'speech chunk should end at the pause, got ' + last + ' s');
});

test('soft recitation in a very quiet room is still heard', () => {
 // 0.009 RMS is below the old 0.012 threshold
 const p = new Proc();
 feed(p, noise(3, 0.0008));
 feed(p, noise(2.5, 0.009, 4));
 feed(p, noise(1.5, 0.0008, 6));
 assert.equal(chunks(p).length, 1);
});

test('soft recitation right from the first second is not lost', () => {
 const p = new Proc();
 feed(p, noise(2.5, 0.014, 8));
 feed(p, noise(1.5, 0.0008, 6));
 assert.equal(chunks(p).length, 1);
});

test('flush returns the speech still buffered', () => {
 const p = new Proc();
 feed(p, noise(1, 0.002));
 feed(p, noise(1.2, 0.08, 2));
 p.flush();
 assert.equal(chunks(p).length, 1);
 assert.ok(p.sent.some((m) => m.type === 'flushed'));
});

test('level messages stay within 0..1', () => {
 const p = new Proc();
 feed(p, noise(1, 0.5));
 const lv = p.sent.filter((m) => m.type === 'level').map((m) => m.v);
 assert.ok(lv.length > 0 && lv.every((v) => v >= 0 && v <= 1));
});
