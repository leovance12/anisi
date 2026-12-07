// Engine tests: run with `node --test tests/`. No dependencies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { words, norm, align, letterParts, lev, fbank, TOKENS } from '../core.js';

// Same settings the app uses (app.js)
const OPT = { hi: 0.99, lo: 0.25, hiLong: 0.8, longLen: 6, minHyp: 0.5, edge: true };
const states = (r) => r.map((x) => x.state).join(',');
const FATIHA2 = words('الحمد لله رب العالمين');

test('normalisation keeps letters only and unifies alif/hamza forms', () => {
 assert.equal(norm('ٱلرَّحْمَٰنِ'), 'الرحمن');
 assert.equal(norm('إِيَّاكَ'), 'اياك');
 assert.equal(norm('ٱلصَّلَوٰةَ'), 'الصلوه');
 assert.equal(norm('شَيْءٍ'), 'شي');
});

test('the Qalun final ya (ے) is read as a ya', () => {
 assert.equal(norm('فِے'), 'في');
 assert.equal(norm('اَ۬لذِے'), 'الذي');
 assert.equal(norm('شَےْءٖ'), 'شي');
});

test('every word of both texts keeps at least one letter', () => {
 for (const f of ['6-haf.json', '5-qal.json']) {
  const t = JSON.parse(readFileSync(new URL('../' + f, import.meta.url)));
  for (const s of Object.keys(t)) for (const a of t[s]) for (const w of a.split(/\s+/)) {
   if (/[\u0621-\u064A\u0671-\u06D3]/.test(w) && !norm(w)) assert.fail(f + ' ' + s + ': ' + w);
  }
 }
});

test('a perfect reading is fully accepted', () => {
 assert.equal(states(align(FATIHA2, 'الحمد لله رب العالمين', OPT)), 'ok,ok,ok,ok');
});

test('a partial reading leaves the rest pending', () => {
 assert.equal(states(align(FATIHA2, 'الحمد لله رب', OPT)), 'ok,ok,ok,pending');
});

test('a skipped word stops the credit after it', () => {
 const r = align(FATIHA2, 'الحمد رب العالمين', OPT);
 assert.equal(states(r), 'ok,repeat,pending,pending');
 assert.equal(r[1].skipped, true);
});

test('a changed case ending is not tolerated on long words', () => {
 // العالمين read as العالمون: the difference sits in the last two letters
 const r = align(FATIHA2, 'الحمد لله رب العالمون', OPT);
 assert.equal(r[3].state, 'repeat');
 assert.equal(r[3].kind, 'wrong');
 assert.equal(r[3].heard, 'العالمون');
 assert.deepEqual(r[3].hits, [1, 1, 1, 1, 1, 1, 0, 1]);
});

test('a dropped conjunction و/ف is never tolerated', () => {
 const w = words('بالغيب ويقيمون الصلوه');
 const r = align(w, 'بالغيب يقيمون الصلوه', OPT);
 assert.equal(r[1].state, 'repeat');
 assert.equal(r[1].kind, 'wrong');
});

test('one misheard letter inside a long word is still tolerated', () => {
 const w = words('والمستغفرين بالاسحار');
 assert.equal(align(w, 'والمستقفرين بالاسحار', OPT)[0].state, 'ok');
});

test('the final letter before a pause may be misheard once (edge rule)', () => {
 const w = words('ذلك الكتاب لا ريب');
 const r = align(w, 'ذلك الكتاب لا ريد', OPT);
 assert.equal(r[3].state, 'ok');
 assert.equal(r[3].edge, true);
});

test('a wrong two-letter word is flagged', () => {
 assert.equal(align(FATIHA2, 'الحمد لله رد', OPT)[2].state, 'repeat');
});

test('noise is ignored', () => {
 const r = align(FATIHA2, 'ذهب ذهب ذهب', OPT);
 assert.equal(r.noise, true);
 assert.equal(states(r), 'pending,pending,pending,pending');
});

test('repeating the last words before continuing does not cause errors', () => {
 const all = words('الحمد لله رب العالمين الرحمن الرحيم ملك يوم الدين');
 // the reciter already did 4 words, then starts again from the beginning and adds one new word
 const hyp = 'الحمد لله رب العالمين الرحمن';
 const r = align(all, hyp, { ...OPT, ctx: 4 });
 assert.equal(r.length, 5);
 assert.equal(states(r), 'ok,pending,pending,pending,pending');
 // without context the same chunk is thrown away as noise and the new word is lost
 assert.equal(align(all.slice(4), hyp, OPT).noise, true);
});

test('only repeating already-recited words is reported as such', () => {
 const all = words('الحمد لله رب العالمين الرحمن الرحيم');
 const r = align(all, 'رب العالمين', { ...OPT, ctx: 4 });
 assert.equal(r.ctxOnly, true);
 assert.equal(states(r), 'pending,pending');
});

test('context does not hide a mistake in the new words', () => {
 const all = words('الحمد لله رب العالمين الرحمن الرحيم ملك يوم الدين');
 const r = align(all, 'العالمين الرحمن الرحيم ملك يوم', { ...OPT, ctx: 4 });
 assert.equal(states(r), 'ok,ok,ok,ok,pending');
 const r2 = align(all, 'العالمين الرحمن الرحيم ملب يوم', { ...OPT, ctx: 4 });
 assert.equal(r2[2].state, 'repeat');
 assert.equal(r2[2].kind, 'wrong');
});

test('letterParts maps every written piece to its letter', () => {
 const raw = 'ٱلرَّحْمَٰنِ';
 const parts = letterParts(raw);
 assert.equal(parts.map((p) => p.t).join(''), raw.normalize('NFC'));
 const ks = parts.filter((p) => p.k >= 0).map((p) => p.k);
 assert.deepEqual(ks, [0, 1, 2, 3, 4, 5]);
 assert.equal(parts.filter((p) => p.k >= 0).length, norm(raw).length);
});

test('letterParts agrees with norm() on the whole Hafs and Qalun texts', () => {
 for (const f of ['6-haf.json', '5-qal.json']) {
  const t = JSON.parse(readFileSync(new URL('../' + f, import.meta.url)));
  for (const s of Object.keys(t)) for (const a of t[s]) for (const w of words(a)) {
   const n = letterParts(w.raw).filter((p) => p.k >= 0).length;
   if (n !== w.key.length) assert.fail(f + ' ' + s + ': ' + w.raw);
  }
 }
});

test('levenshtein and features stay sane', () => {
 assert.equal(lev('رب', 'رب'), 0);
 assert.equal(lev('كتاب', 'كتب'), 1);
 const { T, data } = fbank(new Float32Array(16000));
 assert.equal(T, 100);
 assert.ok(data.every(Number.isFinite));
 assert.equal(TOKENS.length, 31);
});

test('fit finds a transcript anywhere inside a text', async () => {
 const { fit } = await import('../core.js');
 assert.equal(fit('الحمدللهربالعالمين', 'للهرب'), 1);
 assert.ok(fit('الحمدللهربالعالمين', 'قلهواللهاحد') < 0.5);
 assert.equal(fit('abc', ''), 0);
});

test('drift into a similar verse is detected (Hafs 2:3 / 8:3)', async () => {
 const { driftTo } = await import('../core.js');
 const t = JSON.parse(readFileSync(new URL('../6-haf.json', import.meta.url)));
 const L = (s, a) => words(t[s][a - 1]).map((w) => w.key).join('');
 // 2:3 continues "ويقيمون الصلوة..." after "الذين يؤمنون بالغيب"; 8:3 is "الذين يقيمون الصلوة..."
 const exp = words(t[2][2]).slice(3).map((w) => w.key).join('');
 const others = [{ ref: [8, 3], text: L(8, 3) }, { ref: [27, 3], text: L(27, 3) }];
 const d = driftTo(exp, others, 'الذين يقيمون الصلوه ومما رزقنهم ينفقون');
 assert.ok(d, 'reading the wording of 8:3 is a drift');
 assert.deepEqual(d.ref, [8, 3]);
 // the correct continuation is not a drift, even though 8:3 shares most of it
 assert.equal(driftTo(exp, others, 'ويقيمون الصلوه ومما رزقنهم ينفقون'), null);
});

test('drift needs clear evidence', async () => {
 const { driftTo } = await import('../core.js');
 assert.equal(driftTo('الحمدلله', [{ ref: [1, 1], text: 'الحمدلله' }], 'الحمد'), null); // too short
 assert.equal(driftTo('ربالعالمين', [{ ref: [9, 9], text: 'ربالعالمين' }], 'ربالعالمين'), null); // fits both equally
});

// v1.5.2: letters the model emits over the silence after the last word are dropped
import { dropSilentTail } from '../core.js';
test('dropSilentTail drops only letters with no voice near them, at the end', () => {
 const T = 100, wave = new Float32Array(T * 640);
 for (let i = 0; i < 50 * 640; i++) wave[i] = (i % 2 ? 0.1 : -0.1); // voice in frames 0..49, silence after
 const raw = 'عليهم غير';
 const frames = [10, 14, 18, 22, 40, 52, 70, 74, 78];
 const g = { text: raw, raw, frames };
 assert.equal(dropSilentTail(g, wave, T, 0.02), 'عليهم');
 // a letter just after the voice (CTC peaks trail the sound) is kept
 assert.equal(dropSilentTail({ text: 'عليهم', raw: 'عليهم', frames: [10, 20, 30, 45, 53] }, wave, T, 0.02), 'عليهم');
 // nothing to do without a threshold
 assert.equal(dropSilentTail(g, wave, T, 0), raw);
});
