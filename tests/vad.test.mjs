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

test('a pause chunk keeps at most one block of the silence after the voice (v1.5.2)', () => {
 const p = new Proc();
 feed(p, noise(2, 0.002));
 feed(p, noise(3, 0.08, 7));
 feed(p, noise(1.5, 0.002, 3));
 const c = chunks(p);
 assert.equal(c.length, 1);
 // 3 s of voice (+ the two blocks it straddles) + one block before and one after, never the whole 0.5 s pause
 assert.ok(c[0] <= 3 + 4 * 4096 / SR + 0.01 && c[0] >= 2.9, 'chunk length ' + c[0]);
});

test('unbroken recitation is cut at about 6 s, at the quietest block, with an overlap (v1.5.2)', () => {
 const p = new Proc();
 feed(p, noise(1, 0.002));
 // loud "words" with a softer gap every 0.8 s, never quiet enough to be a pause
 for (let k = 0; k < 20; k++) { feed(p, noise(0.55, 0.1, 10 + k)); feed(p, noise(0.26, 0.04, 40 + k)); }
 const m = p.sent.filter((x) => x.type === 'chunk');
 assert.ok(m.length >= 2, 'expected forced cuts, got ' + m.length);
 assert.ok(m.every((x) => x.forced), 'cuts during speech are marked forced');
 const secs = m.map((x) => x.samples.length / SR);
 assert.ok(secs.every((s) => s >= 4 && s <= 6.3), 'chunk lengths ' + secs);
 assert.ok(m.every((x) => x.thr > 0), 'each chunk carries the voice threshold');
});

test('flush after a forced cut is not marked forced', () => {
 const p = new Proc();
 feed(p, noise(7, 0.1, 3));
 p.flush();
 const m = p.sent.filter((x) => x.type === 'chunk');
 assert.ok(m.length === 2 && m[0].forced && !m[1].forced);
 // the second chunk starts 1.5 s before the cut
 assert.ok(m[1].samples.length / SR >= 1.5);
});

test('partial copies are posted about every 0.8 s while speaking, never judged as chunks (v1.5.3)', () => {
 const p = new Proc();
 feed(p, noise(1, 0.002));
 feed(p, noise(4, 0.08, 11));
 const parts = p.sent.filter((m) => m.type === 'partial');
 assert.ok(parts.length >= 3 && parts.length <= 5, 'partials ' + parts.length);
 const lens = parts.map((m) => m.samples.length);
 assert.ok(lens.every((n, i) => i === 0 || n > lens[i - 1]), 'each partial covers more of the utterance');
 assert.equal(chunks(p).length, 0);
});
