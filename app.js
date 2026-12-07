import { logprobs, greedy, dropSilentTail, words, align, letterParts, driftTo } from './core.js';

const $ = id => document.getElementById(id);
const APP_VERSION = '1.5.3';
const HI = 0.99, LO = 0.25, WINDOW = 30; // tuned on Husary Qalun (v1.2): reveal only on exact letter match
const HI_LONG = 0.8, LONG_LEN = 6, MIN_HYP = 0.5, CTX_WORDS = 8; // v1.4.7: words of 6+ letters tolerate one wrong letter; a chunk that barely fits the expected words is ignored as noise
const AR_DIG = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const VNUM_TAIL = /[\s\u00a0]*[\u0660-\u0669]+\s*$/;
let READY = false, HIDE = true, logged = 0, sessT0 = 0, errW = -1, SC = null, VK = [], OFF = null;
let lastAct = 0, hintIdx = -1, lastCur = -1;
let PROV = new Set(), finalsQueued = 0, partialBusy = false, gen = 0; // v1.5.3: words shown while the reciter is still speaking
let texts = {}, W = [], WD = [], FLAGS = [], VS = [], FV = 0, MS = new Set(), cursor = 0, state = [];
let ctx = null, stream = null, proc = null, workletNode = null, listening = false, wakeLock = null;
let worker = null, ortFallback = null, sessFallback = null, inferId = 0, modelReady = false, modelLoading = null, flushFallback = null, inferChain = Promise.resolve();
const pendingInfer = new Map();
const DEBUG = /[?&]debug\b/.test(location.search);

const NAMES = ['الفاتحة','البقرة','آل عمران','النساء','المائدة','الأنعام','الأعراف','الأنفال','التوبة','يونس','هود','يوسف','الرعد','إبراهيم','الحجر','النحل','الإسراء','الكهف','مريم','طه','الأنبياء','الحج','المؤمنون','النور','الفرقان','الشعراء','النمل','القصص','العنكبوت','الروم','لقمان','السجدة','الأحزاب','سبأ','فاطر','يس','الصافات','ص','الزمر','غافر','فصلت','الشورى','الزخرف','الدخان','الجاثية','الأحقاف','محمد','الفتح','الحجرات','ق','الذاريات','الطور','النجم','القمر','الرحمن','الواقعة','الحديد','المجادلة','الحشر','الممتحنة','الصف','الجمعة','المنافقون','التغابن','الطلاق','التحريم','الملك','القلم','الحاقة','المعارج','نوح','الجن','المزمل','المدثر','القيامة','الإنسان','المرسلات','النبأ','النازعات','عبس','التكوير','الانفطار','المطففين','الانشقاق','البروج','الطارق','الأعلى','الغاشية','الفجر','البلد','الشمس','الليل','الضحى','الشرح','التين','العلق','القدر','البينة','الزلزلة','العاديات','القارعة','التكاثر','العصر','الهمزة','الفيل','قريش','الماعون','الكوثر','الكافرون','النصر','المسد','الإخلاص','الفلق','الناس'];
NAMES.forEach((n, i) => {
 const o = document.createElement('option');
 o.value = i + 1; o.textContent = (i + 1) + ' - ' + n;
 $('sura').appendChild(o);
});
$('sura').value = 1;

const IN_WEBVIEW = !!window.AnisiNative || /; wv\)/.test(navigator.userAgent);
let swUpdating = false;
function toast(t, ms) {
 let n = document.getElementById('upd');
 if (!n) { n = document.createElement('div'); n.id = 'upd'; document.body.appendChild(n); }
 n.textContent = t; n.className = 'on';
 if (ms) setTimeout(() => { if (n.textContent === t) n.className = ''; }, ms);
 return n;
}
function showUpdate(sw) {
 const n = toast('يتوفر تحديث جديد للتطبيق. ');
 const b = document.createElement('button'); b.textContent = 'حدّث الآن';
 b.onclick = () => { swUpdating = true; sw.postMessage({ type: 'SKIP_WAITING' }); };
 n.appendChild(b);
}
function swCacheHeavy() {
 const c = navigator.serviceWorker && navigator.serviceWorker.controller;
 if (c && modelReady) c.postMessage({ type: 'CACHE_HEAVY' });
}
function registerSW() {
 navigator.serviceWorker.addEventListener('controllerchange', () => { if (swUpdating) location.reload(); else swCacheHeavy(); });
 navigator.serviceWorker.register('./sw.js').then((reg) => {
  const watch = (sw) => sw.addEventListener('statechange', () => {
   if (sw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(sw);
   else if (sw.state === 'redundant' && !navigator.serviceWorker.controller) toast('تعذّر تجهيز العمل بلا إنترنت. ستُعاد المحاولة عند الفتح القادم.', 6000);
  });
  if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
  if (reg.installing) watch(reg.installing);
  reg.addEventListener('updatefound', () => reg.installing && watch(reg.installing));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
 }).catch((e) => console.warn('service worker', e));
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
 // Inside the APK WebView the shell/assets are served by the app itself (shouldInterceptRequest); a service worker there
 // would re-download the 33 MB model over the network and bypass the bundled copy, so it is skipped and any old one removed.
 if (IN_WEBVIEW) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
 else registerSW();
}

function ls(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
function setls(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
// Verse numbering differs between the riwayat (Qalun 6214 verses, Hafs 6236), so per-verse records carry the riwaya: "haf|2:5".
const vkey = (r, k) => r + '|' + k;
const splitVkey = (k) => { const i = k.indexOf('|'); return i < 0 ? [null, k] : [k.slice(0, i), k.slice(i + 1)]; };
function prefixKeys(o, r) { const out = {}; for (const [k, v] of Object.entries(o || {})) { const [kr, kk] = splitVkey(k); const nk = vkey(kr || r, kk); if (v && typeof v === 'object') out[nk] = { ok: (out[nk]?.ok || 0) + (v.ok || 0), bad: (out[nk]?.bad || 0) + (v.bad || 0) }; else out[nk] = (out[nk] || 0) + v; } return out; }
(function migrateKeys() {
 // v1.4 and older stored "2:5" without the riwaya: those records belong to the riwaya the user had chosen
 const r = ls('anisi_riw', 'haf') === 'qal' ? 'qal' : 'haf';
 for (const name of ['anisi_mistakes', 'anisi_stats']) {
  const o = ls(name, {});
  if (Object.keys(o).some(k => k.indexOf('|') < 0)) setls(name, prefixKeys(o, r));
 }
})();

function applyTheme(dark) {
 document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
 const meta = document.querySelector('meta[name="theme-color"]');
 if (meta) meta.setAttribute('content', dark ? '#0C1411' : '#0F5A46');
}
function applyFsize(px) {
 document.documentElement.style.setProperty('--ayah-size', px + 'px');
 if ($('fsize-val')) $('fsize-val').textContent = px;
}
function fsPreview() {
 const el = $('fs-prev'); if (!el) return;
 const t = texts[$('riwaya').value] && texts[$('riwaya').value][1] && texts[$('riwaya').value][1][0];
 el.textContent = t ? t.replace(/[\s\u00a0]*[\u0660-\u0669]+\s*$/, '') : '';
}
const initDark = ls('anisi_dark', false);
$('s-dark').checked = initDark;
applyTheme(initDark);
$('s-dark').onchange = () => { const d = $('s-dark').checked; setls('anisi_dark', d); applyTheme(d); };
$('h-dark-btn').onclick = () => { const d = !$('s-dark').checked; $('s-dark').checked = d; setls('anisi_dark', d); applyTheme(d); };
$('h-riw-pill').onclick = () => show('set');

const initFsize = ls('anisi_fsize', 28);
$('s-fsize').value = initFsize;
applyFsize(initFsize);
$('s-fsize').oninput = () => { const v = +$('s-fsize').value; setls('anisi_fsize', v); applyFsize(v); };

const verdicts = ls('verdicts', []);
const upd = () => $('count').textContent = verdicts.length + ' حكماً محفوظاً';
upd();
function setStatus(t) { $('status').textContent = t; }

function failPending(err) {
 for (const p of pendingInfer.values()) { clearTimeout(p.timer); p.reject(err); }
 pendingInfer.clear();
}
function dropWorker(w) {
 try { w.terminate(); } catch (e) {}
 if (worker === w) { worker = null; modelReady = false; }
}

function initModelWorker() {
 return new Promise((resolve, reject) => {
  let settled = false, w;
  try { w = new Worker('./asr-worker.js', { type: 'module' }); } catch (err) { reject(err); return; }
  w.onmessage = (e) => {
   const m = e.data;
   if (m.type === 'ready') { worker = w; settled = true; resolve(); }
   else if (m.type === 'progress') { if (!listening) setStatus('جارٍ تحميل النموذج… ' + m.pct + '%'); }
   else if (m.type === 'error') { dropWorker(w); if (!settled) { settled = true; reject(new Error(m.message)); } }
   else if (m.type === 'result' || m.type === 'infer_error') {
    const p = pendingInfer.get(m.id);
    if (!p) return; // late answer for a request that already timed out
    pendingInfer.delete(m.id); clearTimeout(p.timer);
    if (m.type === 'result') p.resolve(m.text); else p.reject(new Error(m.message));
   }
  };
  w.onerror = () => {
   dropWorker(w);
   const err = new Error('worker_failed');
   if (!settled) { settled = true; reject(err); } else failPending(err);
  };
  w.postMessage({ type: 'init' });
 });
}

async function initModelFallback() {
 if (sessFallback) return;
 ortFallback = await import('./11-ort.wasm.min.mjs');
 ortFallback.env.wasm.wasmPaths = {
  mjs: new URL('./9-ort-wasm-simd-threaded.mjs', import.meta.url).href,
  wasm: new URL('./10-ort-wasm-simd-threaded.wasm', import.meta.url).href
 };
 ortFallback.env.wasm.numThreads = 1;
 const { loadModelBytes } = await import('./model-loader.js');
 const model = await loadModelBytes((pct) => { if (!listening) setStatus('جارٍ تحميل النموذج… ' + pct + '%'); });
 sessFallback = await ortFallback.InferenceSession.create(model, { executionProviders: ['wasm'] });
}

// One load at a time. Used at startup, and again if the worker dies or hangs.
function ensureModel() {
 if (modelReady) return Promise.resolve();
 if (modelLoading) return modelLoading;
 modelLoading = (async () => {
  if (!listening) setStatus('جارٍ تحميل النموذج…');
  if (!sessFallback) { try { await initModelWorker(); } catch (e) { await initModelFallback(); } }
  modelReady = true;
  $('start').disabled = false;
  if (!listening) setStatus('جاهز. اضغط الميكروفون وابدأ القراءة.');
  swCacheHeavy();
 })().finally(() => { modelLoading = null; });
 return modelLoading;
}

const INFER_TIMEOUT_MS = 60000;
async function runInference(wave, thr) {
 await ensureModel();
 if (worker) {
  // own the buffer: transferring a subarray's buffer would detach the caller's whole array
  const own = (wave.byteOffset === 0 && wave.byteLength === wave.buffer.byteLength) ? wave : wave.slice();
  const w = worker;
  return new Promise((resolve, reject) => {
   const id = ++inferId;
   const timer = setTimeout(() => {
    pendingInfer.delete(id);
    dropWorker(w); // hung: kill it, the next chunk reloads the model
    reject(new Error('infer_timeout'));
   }, INFER_TIMEOUT_MS);
   pendingInfer.set(id, { resolve, reject, timer });
   w.postMessage({ type: 'infer', id, wave: own, thr }, [own.buffer]);
  });
 }
 const { lp, T } = await logprobs(ortFallback, sessFallback, wave);
 return dropSilentTail(greedy(lp, T), wave, T, thr);
}

async function loadTexts() {
 for (const r of ['qal', 'haf']) texts[r] = await (await fetch({ qal: '5-qal.json', haf: '6-haf.json' }[r])).json();
 try { SC = await (await fetch('scopes_qal.json')).json(); } catch (e) { SC = null; }
 await loadExtra();
 fsPreview();
}

async function init() {
 $('start').disabled = true;
 try { await loadTexts(); }
 catch (e) { setStatus('تعذر تحميل النصوص. تحقق من الاتصال ثم أعد فتح التطبيق.'); return; }
 fillUnits();
 READY = true; // texts, reader and tests no longer wait for the model
 applyRiwaya();
 restoreLast();
 if (location.hash === '#tests') show('tests', false);
 try { await ensureModel(); }
 catch (e) { setStatus('تعذر تحميل نموذج التعرف. اضغط الميكروفون لإعادة المحاولة.'); $('start').disabled = false; }
}

function resetRange() { const n = texts[$('riwaya').value][$('sura').value].length; $('from').value = 1; $('to').value = n; $('from').max = n; $('to').max = n; }
function clampRange() { const n = texts[$('riwaya').value][$('sura').value].length; let f = Math.min(n, Math.max(1, +$('from').value || 1)), t = Math.min(n, Math.max(f, +$('to').value || n)); $('from').value = f; $('to').value = t; }
function offs() { if (OFF) return OFF; OFF = [0]; for (let k = 1; k <= 114; k++) OFF[k] = OFF[k - 1] + texts.qal[k].length; return OFF; }
function loc(id) { const o = offs(); let lo = 1, hi = 114; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (o[m - 1] < id) lo = m; else hi = m - 1; } return [lo, id - o[lo - 1]]; }
function scopeMode() { return $('riwaya').value === 'qal' && SC ? $('scope').value : 'custom'; }

function fillUnits() {
 const m = $('scope').value, u = $('unit'); u.innerHTML = '';
 const lab = { thumn: 'الثمن', rub: 'الربع', hizb: 'الحزب' }[m];
 if (!lab || !SC) { u.style.display = 'none'; }
 else {
  u.style.display = '';
  SC[m].forEach((id, k) => {
   const [s, a] = loc(id);
   const o = document.createElement('option');
   o.value = k; o.textContent = lab + ' ' + (k + 1) + ' - ' + NAMES[s - 1] + ' ' + a;
   u.appendChild(o);
  });
 }
 const free = m === 'custom' || !SC || $('riwaya').value !== 'qal';
 $('sura').disabled = !(free || m === 'sura');
 $('from').disabled = !free; $('to').disabled = !free;
 scSync();
}

function load() {
 const r = $('riwaya').value, m = scopeMode();
 MS = new Set(); W = []; VS = []; VK = [];
 if (m === 'thumn' || m === 'rub' || m === 'hizb') {
  const k = +$('unit').value, a = SC[m][k], e = (SC[m][k + 1] || SC.end + 1) - 1;
  for (let id = a; id <= e; id++) { const [s, v] = loc(id); VK.push(s + ':' + v); VS.push(W.length); W.push(...words(texts.qal[s][v - 1])); }
  FV = 0;
 } else {
  const s = $('sura').value, ay = texts[r][s];
  if (m === 'sura') { $('from').value = 1; $('to').value = ay.length; }
  const f = Math.max(1, +$('from').value) - 1, t = Math.min(ay.length, +$('to').value);
  FV = f;
  ay.slice(f, t).forEach((a, q) => { VK.push(s + ':' + (f + 1 + q)); VS.push(W.length); W.push(...words(a)); });
 }
 PROV = new Set();
 state = W.map(() => 'hidden'); WD = W.map(() => null); FLAGS = W.map(() => 0); cursor = 0; logged = 0;
 render(); showErr(-1); saveLast(); updRec(); homeRefresh();
}

let built = -1, SP = [], PC = [], PT = [];
function verseOf(i) { let j = 0; for (let k = 0; k < VS.length; k++) if (VS[k] <= i) j = k; return j; }
function cls(i) { return 'w ' + (state[i] === 'hidden' && PROV.has(i) ? 'ok prov' : (state[i] === 'hidden' && !HIDE) ? 'show' : state[i]); }
function render() {
 const box = $('text');
 const lastOk = (() => { for (let k = Math.min(cursor, W.length) - 1; k >= 0; k--) { if (state[k] === 'ok') return k; if (state[k] !== 'hidden') break; } return -1; })();
 const upd = (i) => { const e = SP[i]; const cn = cls(i) + (i === errW ? ' errfocus' : '') + (i === hintIdx ? ' hintw' : '') + (i === lastOk ? ' curw' : ''); const d = WD[i], diff = (state[i] === 'repeat' || state[i] === 'mark') && d && d.hits && d.hits.length; const tx = diff ? 'd' + d.hits.join('') : 't'; if (PC[i] !== cn) { e.className = cn; PC[i] = cn; } if (PT[i] !== tx) { paintWord(e, W[i].raw, diff ? d.hits : null); PT[i] = tx; } };
 const cnt = () => { const okN = state.filter(x => x === 'ok').length, c = $('r-count'); if (c) c.textContent = AR_DIG(okN) + '/' + AR_DIG(W.length); const pf = $('r-prog'); if (pf) pf.style.width = (W.length ? okN * 100 / W.length : 0) + '%'; };
 if (built === W) { W.forEach((w, i) => upd(i)); cnt(); return; }
 parkErr(); built = W; SP = []; PC = []; PT = []; box.innerHTML = ''; let pg = null, para = null, nv = 0;
 const riw = $('riwaya').value;
 W.forEach((w, i) => {
  const vk = VS.indexOf(i);
  if (vk >= 0) {
   const p = VK[vk].split(':');
   if (vk === 0 || p[1] === '1') {
    const ban = document.createElement('div'); ban.className = 'sbanner';
    ban.innerHTML = bannerSvg() + '<span class="sb-t">سورة ' + NAMES[+p[0] - 1] + '</span>' + bannerSvg();
    box.appendChild(ban);
    pg = document.createElement('div'); pg.className = 'mpage'; box.appendChild(pg);
    if (riw === 'haf' && p[1] === '1' && +p[0] !== 9 && +p[0] !== 1) {
     const bs = document.createElement('div'); bs.className = 'mbism'; bs.textContent = texts.haf[1][0].replace(VNUM_TAIL, ''); pg.appendChild(bs);
    }
    para = document.createElement('p'); para.className = 'mtext'; pg.appendChild(para); nv = 0;
   }
  }
  const e = document.createElement('span');
  e.className = cls(i);
  e.textContent = w.raw;
  e.onclick = () => openWord(i);
  SP.push(e); para.appendChild(e); para.appendChild(document.createTextNode(' '));
  // verse medallion after the verse's last word
  if (i + 1 === W.length || VS.indexOf(i + 1) >= 0) {
   const vkk = VK[verseOf(i)].split(':');
   const m = document.createElement('span'); m.className = 'vm'; m.textContent = AR_DIG(vkk[1]); para.appendChild(m); para.appendChild(document.createTextNode(' '));
  }
 });
 W.forEach((w, i) => upd(i)); cnt();
}
function scrollCur(i) { const e = SP[Math.min(i == null ? cursor : i, SP.length - 1)]; if (e && e.scrollIntoView) e.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
let errHome = null;
function parkErr() { const b = $('errbar'); if (!errHome) errHome = { p: b.parentNode, n: b.nextSibling };  }
// Draws a word, and when some of its letters were not heard, marks exactly those letters.
function paintWord(el, raw, hits) {
 el.textContent = '';
 if (!hits) { el.textContent = raw; return; }
 let run = '', runMiss = null;
 const flush = () => { if (!run) return; if (runMiss) { const m = document.createElement('i'); m.className = 'lx'; m.textContent = run; el.appendChild(m); } else el.appendChild(document.createTextNode(run)); run = ''; };
 for (const p of letterParts(raw)) { const miss = p.k >= 0 && !hits[p.k]; if (miss !== runMiss) { flush(); runMiss = miss; } run += p.t; }
 flush();
}
const KIND = {
 skipped: { t: 'كلمة متروكة', d: 'لم تُسمع هذه الكلمة، وسُمع ما بعدها. ربما انتقلت إلى موضع مشابه.' },
 'skipped-user': { t: 'تخطيتها', d: 'تخطيت هذه الكلمة يدوياً، فسُجّلت للمراجعة.' },
 revealed: { t: 'كشفتها', d: 'كشفت هذه الكلمة قبل قراءتها، فسُجّلت للمراجعة.' },
 wrong: { t: 'حروف مختلفة', d: 'سُمعت الكلمة بحروف تختلف عن المكتوب. الحروف المعلّمة لم تُسمع كما هي.' },
 unclear: { t: 'غير واضحة', d: 'لم تتضح الكلمة في التسجيل. أعدها بصوت أوضح.' },
 ok: { t: 'صحيحة', d: 'طابقت حروفها المكتوب.' },
 drift: { t: 'انتقال لآية مشابهة', d: 'يبدو أنك انتقلت من هذا الموضع إلى آية تشبهه (من المتشابهات). ارجع إلى الآية الصحيحة وأعدها.' }
};
// ---- mutashabihat during recitation ----
// verse "s:a" -> the passages that resemble it (each a list of [s, a]), from mutx_<riwaya>.json
const MUTIDX = {};
function mutIndex(r) {
 if (MUTIDX[r]) return MUTIDX[r];
 const m = new Map();
 for (const e of (MUT[r] || [])) {
  const segs = [e.s, ...e.m].filter(sg => sg && sg.length);
  for (const sg of segs) for (const [s, a] of sg) {
   const k = s + ':' + a, l = m.get(k) || [];
   for (const o of segs) if (o !== sg) l.push(o);
   m.set(k, l);
  }
 }
 return (MUTIDX[r] = m);
}
const segLetters = (r, sg) => sg.map(([s, a]) => (texts[r][s] && texts[r][s][a - 1]) ? words(texts[r][s][a - 1]).map(w => w.key).join('') : '').join('');
// Did the reciter read a passage similar to the one at word i instead of it? Returns {ref, text, fit} or null.
function findDrift(i, hyp) {
 const r = $('riwaya').value, v = verseOf(i), idx = mutIndex(r);
 const here = [VK[v], VK[v + 1]].filter(Boolean), seen = new Set(here), others = [];
 for (const k of here) for (const sg of (idx.get(k) || [])) {
  const key = sg.map(x => x.join(':')).join(',');
  if (sg.some(x => seen.has(x.join(':'))) || seen.has(key)) continue;
  seen.add(key); others.push({ ref: sg, text: segLetters(r, sg) });
 }
 if (!others.length) return null;
 const expected = W.slice(i, VS[v + 2] ?? W.length).map(w => w.key).join('');
 return driftTo(expected, others, hyp);
}
function flagDrift(i, d) {
 if (state[i] !== 'ok') { state[i] = 'repeat'; }
 WD[i] = { ...(WD[i] || {}), kind: 'drift', drift: d.ref };
 FLAGS[i] = Math.max(1, FLAGS[i]); logMiss(i);
 if (cursor > i) cursor = i;
}
const segRefText = (sg) => 'سورة ' + NAMES[sg[0][0] - 1] + ' · ' + (sg.length > 1 ? 'الآيات ' + AR_DIG(sg[0][1]) + '–' + AR_DIG(sg[sg.length - 1][1]) : 'الآية ' + AR_DIG(sg[0][1]));
const kindOf = (i) => state[i] === 'ok' ? 'ok' : (WD[i] && WD[i].kind) || (state[i] === 'mark' || state[i] === 'repeat' ? 'unclear' : null);
const verseRef = (i) => { const [s0, a0] = VK[verseOf(i)].split(':'); return 'سورة ' + NAMES[+s0 - 1] + ' · الآية ' + AR_DIG(a0); };
// The message sits in the bar under the page, and the exact word is outlined in place.
function showErr(p) {
 errW = p; const b = $('errbar'); parkErr();
 document.querySelectorAll('.w.errfocus').forEach(e => e.classList.remove('errfocus'));
 if (p < 0 || !W[p]) { b.style.display = 'none'; return; }
 const k = kindOf(p), d = WD[p];
 $('err-k').textContent = KIND[k] ? KIND[k].t : 'تحتاج مراجعة';
 $('err-t').textContent = '«' + W[p].raw + '»' + (k === 'drift' && d.drift ? ' — قرأت من ' + segRefText(d.drift) : d && d.heard && k === 'wrong' ? ' — سُمعت: ' + d.heard : '');
 b.style.display = 'flex';
 const sp = SP[p];
 if (sp) { sp.classList.add('errfocus'); }
}
function resetVerse(v) { const f = VS[v], t = VS[v + 1] ?? W.length; for (let k = f; k < t; k++) state[k] = 'hidden'; return f; }

// One utterance at a time, in order. Cursor and state are only touched here, so results can never overlap or arrive stale.
// forced: the chunk was cut by the time limit, not at a pause, so its last word may be cut in two (see audio-worklet.js).
function enqueue(wave, forced, thr) {
 finalsQueued++; gen++;
 const p = inferChain.then(() => handle(wave, forced, thr)).finally(() => { finalsQueued--; });
 inferChain = p.catch(() => {});
 return p;
}

// Word by word: while the reciter is still speaking, the utterance so far is transcribed and the words it matches
// exactly are shown at once. Nothing is judged here (no error, no cursor move): the chunk sent at the pause decides,
// and it replaces what was shown. The last heard word is never shown, as it may still be under way.
// Skipped when the model is busy, so it never delays the real judgement.
async function partial(wave, thr) {
 if (partialBusy || finalsQueued > 0 || !modelReady || !listening) return;
 partialBusy = true; const g = gen;
 try {
  const hyp = await runInference(wave, thr);
  if (g !== gen || finalsQueued > 0 || !listening) return;
  const base = cursor, c0 = Math.max(0, base - CTX_WORDS), ctxN = base - c0;
  const span = W.slice(c0, base + WINDOW);
  if (span.length === ctxN) return;
  const res = align(span, hyp, { hi: HI, lo: LO, hiLong: HI_LONG, longLen: LONG_LEN, minHyp: MIN_HYP, edge: false, ctx: ctxN });
  if (res.noise) return;
  let last = res.length - 1; while (last >= 0 && res[last].state === 'pending') last--;
  const next = new Set();
  for (let k = 0; k < last && res[k].state === 'ok'; k++) next.add(base + k);
  if (next.size <= PROV.size) return; // only ever grows between two judgements
  PROV = next; render(); lastAct = Date.now(); clearHint();
  const lastP = Math.max(...next); if (SP[lastP]) scrollCur(lastP);
 } catch (e) { /* a failed preview is not an error: the real chunk follows */ }
 finally { partialBusy = false; }
}

async function handle(wave, forced, thr) {
 if (!forced) setStatus('جارٍ التحليل…');
 let hyp;
 try { hyp = await runInference(wave, thr); }
 catch (err) {
  setStatus(err && err.message === 'infer_timeout' ? 'تعذر التحليل (انتهت المهلة). أعد قراءة المقطع.' : 'تعذر التحليل. أعد قراءة المقطع.');
  if (!modelReady) ensureModel().catch(() => {});
  return;
 }
 applyHyp(hyp, forced);
}
// Judges one transcript against the words at the cursor. Separate from inference so it can be exercised with ?debug.
function applyHyp(hyp, forced) {
 PROV = new Set();
 const base = cursor;
 // the words just before the cursor are context: re-reading them (common when resuming) costs nothing and is not judged again
 const c0 = Math.max(0, base - CTX_WORDS), ctxN = base - c0;
 const span = W.slice(c0, base + WINDOW);
 if (span.length === ctxN) return;
 const res = align(span, hyp, { hi: HI, lo: LO, hiLong: HI_LONG, longLen: LONG_LEN, minHyp: MIN_HYP, edge: !forced, ctx: ctxN });
 // a chunk cut by the time limit: its last heard word may be cut in two. Leave it unjudged; the next chunk starts
 // 1.5 s earlier and hears it whole (the words before it are context there, so re-hearing them costs nothing).
 if (forced && !res.noise) { let k = res.length - 1; while (k >= 0 && res[k].state === 'pending') k--; if (k >= 0 && !res[k].skipped) res[k] = { ...res[k], state: 'pending', covered: false }; }
 if (forced && res.noise) return; // mid-recitation: say nothing, the next chunk will tell
 if (res.noise) {
  // a chunk that fits none of the expected words may be a similar verse read in their place
  const d = base < W.length ? findDrift(base, hyp) : null;
  if (d) { flagDrift(base, d); render(); setStatus(KIND.drift.t + '. ارجع إلى موضعك.'); showErr(base); scrollCur(base); if ($('vib').checked) buzz(120); return; }
  setStatus('لم أتبيّن القراءة. تابع من حيث توقفت.'); return;
 }
 if (res.ctxOnly) { if (!forced) setStatus('سمعتك تعيد ما قرأت. تابع من حيث توقفت.'); return; }
 let firstRepeat = -1, lastCovered = -1, prob = -1;
 res.forEach((r, k) => {
  if (r.state === 'pending') return;
  lastCovered = k;
  const i = base + k;
  WD[i] = { kind: r.skipped ? 'skipped' : r.kind, heard: r.heard, hits: r.hits, edge: !!r.edge };
  if (r.state === 'ok') state[i] = 'ok';
  else {
   FLAGS[i]++;
   if (prob < 0) prob = i;
   if (r.state === 'repeat') { state[i] = 'repeat'; if (firstRepeat < 0) firstRepeat = k; }
   else { state[i] = 'mark'; logMiss(i); }
   if (FLAGS[i] >= 2) logMiss(i); // stumbled on the same word twice: keep the verse for review
  }
 });

 if (lastCovered < 0) { if (!forced) setStatus('لم أتبيّن القراءة. تابع من حيث توقفت.'); return; }
 // a skipped word or a wrong one: check whether the reciter moved into a similar verse
 if (prob >= 0 && WD[prob] && WD[prob].kind !== 'unclear') { const d = findDrift(prob, hyp); if (d) flagDrift(prob, d); }
 cursor = base + (firstRepeat >= 0 ? firstRepeat : lastCovered + 1);
 render();
 if (prob >= 0 && $('vib').checked) buzz(120);
 setStatus(firstRepeat >= 0 ? (KIND[kindOf(base + firstRepeat)]?.t || 'راجع') + '. أعد الكلمة المعلّمة.' : (prob >= 0 ? 'تابع، وراجع الكلمة المعلّمة لاحقاً.' : 'أحسنت. تابع.'));
 if (DEBUG) window.__lastHyp = hyp;
 showErr(prob); scrollCur(prob >= 0 ? prob : null);
 if (cursor >= W.length && listening) stopMic(true);
}

function setLevel(v) { const m = $('r-lvl'); if (m) m.style.setProperty('--lv', listening ? v.toFixed(2) : 0); }
$('err-d').onclick = () => { if (errW >= 0) openWord(errW); };
async function reqWakeLock() {
 try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
}
function relWakeLock() {
 try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) {}
}

async function startMic() {
 if (!modelReady) {
  try { await ensureModel(); } catch (e) { setStatus('تعذر تحميل نموذج التعرف. تحقق من الاتصال.'); return; }
 }
 try {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, channelCount: 1 } });
 } catch (e) { setStatus('لم يتم السماح باستخدام الميكروفون.'); return; }
 // Ask the browser for a 16 kHz context so it resamples with its own high-quality filter.
 // If the browser refuses (older Firefox), use the native rate and the low-pass resampler below.
 let src = null;
 try { ctx = new AudioContext({ sampleRate: 16000 }); src = ctx.createMediaStreamSource(stream); }
 catch (e) { try { ctx && ctx.close(); } catch (e2) {} ctx = new AudioContext(); src = ctx.createMediaStreamSource(stream); }
 let usedWorklet = false;
 if (ctx.audioWorklet) {
  try {
   await ctx.audioWorklet.addModule('./audio-worklet.js');
   workletNode = new AudioWorkletNode(ctx, 'anisi-vad-processor');
   workletNode.port.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'level') setLevel(m.v);
    else if (m.type === 'voice') lastAct = Date.now();
    else if (m.type === 'chunk') enqueue(resample(m.samples, m.sampleRate), m.forced, m.thr);
    else if (m.type === 'partial') partial(resample(m.samples, m.sampleRate), m.thr);
    else if (m.type === 'flushed' && flushFallback) { const f = flushFallback; flushFallback = null; f(); }
   };
   src.connect(workletNode);
   const mute = ctx.createGain(); mute.gain.value = 0;
   workletNode.connect(mute); mute.connect(ctx.destination);
   usedWorklet = true;
  } catch (e) { usedWorklet = false; }
 }
 if (!usedWorklet) {
  // same segmentation as the worklet (audio-worklet.js exports it for this path)
  const { Segmenter } = await import('./audio-worklet.js');
  proc = ctx.createScriptProcessor(4096, 1, 1);
  const rate = ctx.sampleRate;
  const seg = new Segmenter(rate, (m) => {
   if (m.type === 'level') setLevel(m.v);
   else if (m.type === 'voice') lastAct = Date.now();
   else if (m.type === 'chunk') enqueue(resample(m.samples, m.sampleRate), m.forced, m.thr);
   else if (m.type === 'partial') partial(resample(m.samples, m.sampleRate), m.thr);
  });
  proc.onaudioprocess = e => { seg.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  proc.flushNow = () => seg.flush();
  src.connect(proc);
  const mute = ctx.createGain(); mute.gain.value = 0;
  proc.connect(mute); mute.connect(ctx.destination);
 }
 listening = true; sessT0 = Date.now(); lastAct = Date.now(); lastCur = cursor; hintIdx = -1;
 $('start').classList.add('rec'); $('micwrap').classList.add('live');
 setStatus('أستمع… اقرأ.');
 reqWakeLock();
}

// fromHandle: called from inside the queue (auto-stop at the end of the range), so it must not wait on the queue.
async function stopMic(fromHandle) {
 if (!listening) return;
 listening = false; clearHint();
 $('start').classList.remove('rec'); $('micwrap').classList.remove('live');
 // flush whatever speech is still buffered so the last words are not lost
 if (workletNode) {
  await new Promise((res) => { flushFallback = res; setTimeout(res, 400); workletNode.port.postMessage({ type: 'flush' }); });
  flushFallback = null;
 } else if (proc && proc.flushNow) proc.flushNow();
 workletNode && workletNode.disconnect(); workletNode = null;
 proc && proc.disconnect(); proc = null;
 stream && stream.getTracks().forEach(t => t.stop()); stream = null;
 try { ctx && ctx.close(); } catch (e) {} ctx = null;
 relWakeLock(); setLevel(0);
 if (!fromHandle) { setStatus('جارٍ إنهاء التحليل…'); await inferChain; }
 if (PROV.size) { PROV = new Set(); render(); }
 setStatus('متوقف.');
 summarize();
}

// Windowed-sinc low-pass + decimation (used only when the browser could not give a 16 kHz context, and for files).
function resample(x, from) {
 if (from === 16000) return x;
 const r = from / 16000, n = Math.floor(x.length / r), o = new Float32Array(n);
 if (r < 1) { for (let i = 0; i < n; i++) { const p = i * r, a = Math.floor(p), f = p - a; o[i] = x[a] * (1 - f) + (x[a + 1] ?? x[a]) * f; } return o; }
 const fc = 0.47 / r, half = Math.ceil(8 * r);
 for (let i = 0; i < n; i++) {
  const c = i * r, c0 = Math.floor(c);
  let sum = 0, wsum = 0;
  const lo = Math.max(0, c0 - half + 1), hi = Math.min(x.length - 1, c0 + half);
  for (let j = lo; j <= hi; j++) {
   const t = j - c, a = 2 * Math.PI * fc * t;
   const h = (a === 0 ? 2 * fc : Math.sin(a) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos(Math.PI * t / half));
   sum += x[j] * h; wsum += h;
  }
  o[i] = wsum ? sum / wsum : 0;
 }
 return o;
}

$('start').onclick = () => { if (!listening) startMic(); else stopMic(); };
$('reset').onclick = load;
$('r-eye').onclick = () => { HIDE = !HIDE; setls('anisi_hide', HIDE); $('s-hide').checked = HIDE; $('r-eye').classList.toggle('off', !HIDE); $('r-eye').setAttribute('aria-pressed', String(!HIDE)); built = -1; render(); $('r-eye').classList.toggle('off', !HIDE); $('r-eye').setAttribute('aria-pressed', String(!HIDE)); };
$('r-gear').onclick = () => { $('rmenu').classList.toggle('on'); };
$('r-menu-set').onclick = () => { $('rmenu').classList.remove('on'); show('set'); };
$('r-menu-range').onclick = () => { $('rmenu').classList.remove('on'); $('r-change').click(); };
$('skip').addEventListener('click', () => $('rmenu').classList.remove('on'));
$('skip').onclick = () => { if (cursor < W.length) { state[cursor] = 'mark'; WD[cursor] = { kind: 'skipped-user' }; logMiss(cursor); cursor++; render(); } };
$('scope').onchange = () => { fillUnits(); resetRange(); load(); };
$('unit').onchange = load;
$('riwaya').onchange = () => { fsPreview(); if ($('riwaya').value !== 'qal') $('scope').value = 'custom'; fillUnits(); resetRange(); load(); };
$('sura').onchange = () => { resetRange(); load(); };
['from', 'to'].forEach(id => $(id).onchange = () => { clampRange(); load(); });

$('file').onchange = async e => {
 const f = e.target.files[0]; if (!f) return;
 let w;
 const ac = new AudioContext();
 try {
  const ab = await ac.decodeAudioData(await f.arrayBuffer());
  w = resample(ab.getChannelData(0), ab.sampleRate);
 } catch (err) { setStatus('تعذر قراءة الملف الصوتي.'); return; }
 finally { try { ac.close(); } catch (e2) {} e.target.value = ''; }
 let i = 0;
 while (i < w.length) {
  let j = Math.min(w.length, i + 16000 * 14);
  if (j < w.length) {
   let best = 1e9, bk = j;
   for (let k = j; k < Math.min(w.length - 1600, j + 16000 * 5); k += 800) {
    let en = 0; for (let q = k; q < k + 1600; q++) en += Math.abs(w[q]);
    if (en < best) { best = en; bk = k + 800; }
   }
   j = bk;
  }
  await enqueue(w.subarray(i, j));
  i = j;
 }
};

// ---- word sheet: what was expected, what was heard, which letters, and what to do about it ----
let cur = -1;
function logVerdict(i, v) {
 verdicts.push({ t: Date.now(), riwaya: $('riwaya').value, verse: VK[verseOf(i)], word_index: i, word: W[i].raw, shown_state: state[i], kind: kindOf(i), heard: (WD[i] && WD[i].heard) || '', muqri_verdict: v });
 setls('verdicts', verdicts); upd();
}
function openWord(i) {
 if (!W[i]) return;
 cur = i;
 const st = state[i], k = kindOf(i), d = WD[i] || {}, hiddenNow = st === 'hidden' && HIDE;
 $('ws-ref').textContent = verseRef(i);
 const pill = $('ws-pill');
 pill.className = 'pill ' + (st === 'ok' ? 'p-ok' : st === 'hidden' ? 'p-wait' : st === 'mark' ? 'p-bad' : 'p-rev');
 pill.textContent = st === 'hidden' ? 'لم تُقرأ بعد' : KIND[k] ? KIND[k].t : 'تحتاج مراجعة';
 const big = $('ws-word');
 if (hiddenNow) { big.textContent = '• • •'; big.classList.add('veiled'); }
 else { big.classList.remove('veiled'); paintWord(big, W[i].raw, (st === 'repeat' || st === 'mark') && d.hits && d.hits.length ? d.hits : null); }
 $('ws-desc').textContent = st === 'hidden' ? 'الكلمة مخفية لأنك لم تقرأها بعد. يمكنك كشفها إن نسيتها، وتُعلَّم حينها للمراجعة.' : KIND[k] ? KIND[k].d : '';
 const showCmp = !hiddenNow && st !== 'hidden' && (k === 'wrong' || k === 'unclear' || (st === 'ok' && d.edge));
 $('ws-cmp').style.display = showCmp ? '' : 'none';
 if (showCmp) $('ws-heard').textContent = d.heard || '—';
 const sim = k === 'drift' && d.drift && st !== 'ok';
 $('ws-sim').style.display = sim ? '' : 'none';
 if (sim) { $('ws-sim-ref').textContent = 'الآية المشابهة التي قرأت منها: ' + segRefText(d.drift); $('ws-sim-t').textContent = d.drift.map(([s, a]) => texts[$('riwaya').value][s][a - 1].replace(VNUM_TAIL, '')).join(' ۝ '); }
 $('ws-tries').textContent = FLAGS[i] > 1 ? 'تعثّرت فيها ' + AR_DIG(FLAGS[i]) + ' مرات في هذه الجلسة.' : '';
 const bad = st === 'repeat' || st === 'mark';
 $('ws-retry').style.display = bad ? '' : 'none';
 $('ws-accept').style.display = bad ? '' : 'none';
 $('ws-reveal').style.display = hiddenNow ? '' : 'none';
 $('ws-flag').style.display = st === 'ok' ? '' : 'none';
 $('wsheet').classList.add('on');
}
const closeWord = () => $('wsheet').classList.remove('on');
$('wsheet').onclick = e => { if (e.target === $('wsheet')) closeWord(); };
$('ws-close').onclick = closeWord;
$('ws-retry').onclick = () => { closeWord(); const v = verseOf(cur); cursor = resetVerse(v); render(); showErr(-1); scrollCur(); setStatus('أعد الآية من أولها.'); };
// the reciter (or teacher) is sure the word was read correctly: accept it, and record the verdict for tuning
$('ws-accept').onclick = () => {
 const i = cur; logVerdict(i, 'right'); state[i] = 'ok'; WD[i] = { ...(WD[i] || {}), kind: null, overridden: true };
 if (cursor === i) { cursor = i + 1; while (cursor < W.length && state[cursor] === 'ok') cursor++; }
 render(); if (errW === i) showErr(-1); closeWord(); setStatus('اعتُمدت الكلمة صحيحة. تابع.');
};
$('ws-flag').onclick = () => { const i = cur; logVerdict(i, 'wrong'); state[i] = 'mark'; WD[i] = { ...(WD[i] || {}), kind: 'wrong' }; FLAGS[i]++; logMiss(i); render(); closeWord(); };
$('ws-reveal').onclick = () => { const i = cur; state[i] = 'mark'; WD[i] = { kind: 'revealed' }; FLAGS[i]++; logMiss(i); if (cursor === i) cursor++; render(); closeWord(); };
$('export').onclick = () => {
 const a = document.createElement('a');
 a.href = URL.createObjectURL(new Blob([JSON.stringify(verdicts, null, 1)], { type: 'application/json' }));
 a.download = 'verdicts.json'; a.click();
};

const backupData = () => ({ riwaya: ls('anisi_riw', 'haf'), mem: ls('anisi_mem', []), mistakes: ls('anisi_mistakes', {}), sessions: ls('anisi_sessions', []), stats: ls('anisi_stats', {}), prefs: { dark: ls('anisi_dark', null), fsize: ls('anisi_fsize', null), hide: ls('anisi_hide', null), vib: ls('anisi_vib', null), remind: ls('anisi_remind', null), chime: ls('anisi_chime', null), last: ls('anisi_last', null) } });
$('bk-exp').onclick = () => {
 const data = backupData();
 const a = document.createElement('a');
 a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
 a.download = 'anisi-backup-' + localDay() + '.json'; a.click();
 $('bk-msg').textContent = 'تم تصدير النسخة الاحتياطية بنجاح.';
};
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const isKey = (k) => { const [r, kk] = splitVkey(k); return (r === null || r === 'haf' || r === 'qal') && /^\d{1,3}:\d{1,3}$/.test(kk) && +kk.split(':')[0] >= 1 && +kk.split(':')[0] <= 114; };
const cnt = (v) => Math.min(100000, Math.max(0, Math.floor(+v) || 0));
function cleanBackup(data) {
 const out = {}, br = data.riwaya === 'qal' ? 'qal' : 'haf';
 if (data.riwaya === 'haf' || data.riwaya === 'qal') out.riwaya = data.riwaya;
 if (Array.isArray(data.mem)) out.mem = data.mem.slice(0, 114).map(x => ({ s: Math.min(114, Math.max(1, +x.s || 1)), from: Math.max(1, Math.floor(+x.from) || 1), to: Math.max(1, Math.floor(+x.to) || 1) })).filter(x => x.from <= x.to);
 if (data.mistakes && typeof data.mistakes === 'object') { out.mistakes = {}; for (const [k, v] of Object.entries(data.mistakes)) if (isKey(k)) out.mistakes[k] = Math.max(1, cnt(v)); out.mistakes = prefixKeys(out.mistakes, br); }
 if (Array.isArray(data.sessions)) { const m = {}; for (const x of data.sessions) if (x && isDay(x.d)) m[x.d] = (m[x.d] || 0) + cnt(x.ok); out.sessions = Object.keys(m).sort().slice(-800).map(d => ({ d, ok: m[d] })); }
 if (data.stats && typeof data.stats === 'object') { out.stats = {}; for (const [k, v] of Object.entries(data.stats)) if (isKey(k) && v) out.stats[k] = { ok: cnt(v.ok), bad: cnt(v.bad) }; out.stats = prefixKeys(out.stats, br); }
 if (data.prefs && typeof data.prefs === 'object') {
  const p = data.prefs, o = {};
  for (const k of ['dark', 'hide', 'vib', 'remind', 'chime']) if (typeof p[k] === 'boolean') o[k] = p[k];
  if (Number.isFinite(+p.fsize) && +p.fsize >= 22 && +p.fsize <= 36) o.fsize = Math.round(+p.fsize);
  if (p.last && typeof p.last === 'object' && ['custom', 'sura', 'thumn', 'rub', 'hizb'].includes(p.last.scope)) o.last = { scope: p.last.scope, unit: String(Math.max(0, Math.floor(+p.last.unit) || 0)), sura: Math.min(114, Math.max(1, Math.floor(+p.last.sura) || 1)), from: Math.max(1, Math.floor(+p.last.from) || 1), to: Math.max(1, Math.floor(+p.last.to) || 1) };
  out.prefs = o;
 }
 return out;
}
function applyBackup(d) {
  if (d.riwaya) setls('anisi_riw', d.riwaya);
  if (d.mem) setls('anisi_mem', d.mem);
  if (d.mistakes) setls('anisi_mistakes', d.mistakes);
  if (d.sessions) setls('anisi_sessions', d.sessions);
  if (d.stats) setls('anisi_stats', d.stats);
  if (d.prefs) for (const [k, v] of Object.entries(d.prefs)) setls('anisi_' + k, v);
}
$('bk-imp').onchange = async (e) => {
 const f = e.target.files[0]; if (!f) return;
 try {
  if (f.size > 5e6) throw new Error('big');
  applyBackup(cleanBackup(JSON.parse(await f.text())));
  homeRefresh();
  $('bk-msg').textContent = 'تمت استعادة البيانات بنجاح. أعد فتح التطبيق لتطبيق الإعدادات.';
 } catch (err) { $('bk-msg').textContent = 'ملف غير صالح للاستعادة.'; }
 e.target.value = '';
};

// text code: works inside the installed app too (no file picker or download needed)
const CODE_HEAD = 'ANISI1:';
const toCode = (o) => CODE_HEAD + btoa(unescape(encodeURIComponent(JSON.stringify(o))));
const fromCode = (t) => { t = String(t || '').replace(/\s+/g, ''); const i = t.indexOf(CODE_HEAD); if (i < 0) throw new Error('head'); return JSON.parse(decodeURIComponent(escape(atob(t.slice(i + CODE_HEAD.length))))); };
$('bk-code').onclick = async () => {
 const code = toCode(backupData()); const box = $('bk-box');
 box.value = code; box.style.display = 'block'; box.focus(); box.select();
 let copied = false;
 try { await navigator.clipboard.writeText(code); copied = true; } catch (e) {}
 if (!copied) { try { copied = document.execCommand('copy'); } catch (e) {} }
 $('bk-msg').textContent = copied ? 'تم نسخ الرمز. الصقه في تطبيقك الجديد أو أرسله لنفسك في رسالة.' : 'اضغط مطولاً على الرمز لنسخه ثم الصقه في تطبيقك الجديد.';
 if (navigator.share) $('bk-share').style.display = 'block';
};
$('bk-share').onclick = () => { try { navigator.share({ text: $('bk-box').value }); } catch (e) {} };
$('bk-paste').onclick = () => { const box = $('bk-box'); box.style.display = 'block'; box.value = ''; box.focus(); $('bk-do').style.display = 'block'; $('bk-msg').textContent = 'الصق الرمز في الخانة ثم اضغط «استعادة».'; };
$('bk-do').onclick = () => {
 try {
  const d = cleanBackup(fromCode($('bk-box').value));
  if (!Object.keys(d).length) throw new Error('empty');
  applyBackup(d); homeRefresh();
  $('bk-msg').textContent = 'تمت استعادة البيانات بنجاح. أعد فتح التطبيق لتطبيق الإعدادات.';
  $('bk-box').value = ''; $('bk-box').style.display = 'none'; $('bk-do').style.display = 'none';
 } catch (err) { $('bk-msg').textContent = 'الرمز غير صالح. انسخه كاملاً من التطبيق القديم.'; }
};

function logMiss(i) {
 let j = 0; for (let k = 0; k < VS.length; k++) if (VS[k] <= i) j = k;
 const key = vkey($('riwaya').value, VK[j]); if (MS.has(key)) return; MS.add(key);
 const m = ls('anisi_mistakes', {}); m[key] = (m[key] || 0) + 1; setls('anisi_mistakes', m);
}

function buzz(ms) {
 try {
  if (window.AnisiNative && window.AnisiNative.vibrate) { window.AnisiNative.vibrate(ms); return true; }
  if (navigator.vibrate) return navigator.vibrate(ms);
 } catch (e) {}
 return false;
}
$('vib-test').onclick = () => {
 const ok = buzz(300);
 $('vib-msg').textContent = ok ? 'تم إرسال نبضة اهتزاز. إن لم تشعر بها فتأكد من تفعيل الاهتزاز في إعدادات هاتفك.' : 'هذا المتصفح لا يدعم الاهتزاز. جرّب تطبيق أندرويد (APK).';
};

function scSync() {
 const m = $('scope').value, q = $('riwaya').value === 'qal';
 document.querySelectorAll('#sc-seg button').forEach(b => {
  const u = ['hizb', 'rub', 'thumn'].includes(b.dataset.s);
  b.style.display = (u && !q) ? 'none' : '';
  b.classList.toggle('on', b.dataset.s === m);
 });
 const unit = ['hizb', 'rub', 'thumn'].includes(m) && q;
 $('g-sura').style.display = unit ? 'none' : '';
 $('g-ay').style.display = (unit || m === 'sura') ? 'none' : '';
}
document.querySelectorAll('#sc-seg button').forEach(b => b.onclick = () => { $('scope').value = b.dataset.s; $('scope').dispatchEvent(new Event('change')); });

const RN = { haf: 'حفص عن عاصم', qal: 'قالون عن نافع' };
const RSHORT = { haf: 'حفص', qal: 'قالون' };
function localDay(d) { const t = d || new Date(); return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function scopeLabel() {
 const m = scopeMode();
 if (m === 'thumn' || m === 'rub' || m === 'hizb') { const o = $('unit').selectedOptions[0]; return o ? o.textContent.split(' - ')[0] + ' (' + o.textContent.split(' - ')[1] + ')' : ''; }
 const n = NAMES[+$('sura').value - 1];
 if (m === 'sura') return 'سورة ' + n;
 return 'سورة ' + n + ' · الآيات من ' + $('from').value + ' إلى ' + $('to').value;
}
function updRec() { if (!$('r-title')) return; $('r-title').textContent = scopeLabel(); $('r-sub').textContent = RN[$('riwaya').value] || ''; }
function saveLast() { if (!READY) return; setls('anisi_last', { scope: $('scope').value, unit: $('unit').value, sura: +$('sura').value, from: +$('from').value, to: +$('to').value }); }
function restoreLast() {
 const L = ls('anisi_last', null);
 if (L && (L.scope === 'custom' || L.scope === 'sura' || $('riwaya').value === 'qal')) {
  $('scope').value = L.scope; fillUnits();
  if (L.scope === 'thumn' || L.scope === 'rub' || L.scope === 'hizb') $('unit').value = L.unit;
  $('sura').value = L.sura || 1; resetRange();
  if (L.scope === 'custom') { $('from').value = L.from; $('to').value = L.to; clampRange(); }
 } else { $('scope').value = 'custom'; fillUnits(); $('sura').value = 1; resetRange(); }
 load();
}
function applyRiwaya() {
 const r = ls('anisi_riw', null); HIDE = ls('anisi_hide', true);
 $('s-hide').checked = HIDE; $('vib').checked = ls('anisi_vib', false);
 if (r === 'haf' || r === 'qal') $('riwaya').value = r;
 else $('picker').classList.add('on');
 segSync();
}
function segSync() {
 document.querySelectorAll('#s-riw button').forEach(b => b.classList.toggle('on', b.dataset.r === $('riwaya').value));
 document.querySelectorAll('#picker .opt').forEach(b => b.classList.toggle('on', b.dataset.r === $('riwaya').value));
}
function setRiwaya(r) { $('riwaya').value = r; setls('anisi_riw', r); segSync(); fsPreview(); if (READY) { fillUnits(); restoreLastSafe(); if (curView === 'tests') tHome(); } }
function restoreLastSafe() { if ($('riwaya').value !== 'qal') $('scope').value = 'custom'; fillUnits(); $('sura').value = $('sura').value || 1; resetRange(); load(); }
document.querySelectorAll('#s-riw button').forEach(b => b.onclick = () => setRiwaya(b.dataset.r));
document.querySelectorAll('#picker .opt').forEach(b => b.onclick = () => { $('riwaya').value = b.dataset.r; segSync(); });
$('pk-go').onclick = () => { setRiwaya($('riwaya').value); $('picker').classList.remove('on'); };
$('s-hide').onchange = () => { HIDE = $('s-hide').checked; setls('anisi_hide', HIDE); built = -1; render(); };
$('vib').addEventListener('change', () => setls('anisi_vib', $('vib').checked));

let curView = 'home';
function show(v, push = true) {
 curView = v;
 document.querySelectorAll('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
 const nv = v === 'read' ? 'lib' : v;
 document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === nv));
 scrollTo(0, 0);
 if (v === 'home') homeRefresh();
 if (v === 'tests') tHome();
 if (push && location.hash !== '#' + v) history.pushState({ v }, '', '#' + v);
}
window.addEventListener('popstate', () => {
 const h = (location.hash || '#home').slice(1);
 if (['home', 'rec', 'tests', 'lib', 'set'].includes(h)) show(h, false);
});
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => show(b.dataset.v));

$('r-change').onclick = () => $('sheet').classList.add('on');
$('sh-ok').onclick = () => $('sheet').classList.remove('on');
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').classList.remove('on'); };
$('err-b').onclick = () => { if (errW < 0) return; const v = verseOf(errW); cursor = resetVerse(v); render(); showErr(-1); scrollCur(); setStatus('أعد الآية.'); };

let revWords = [];
function summarize() {
 let okC = 0, rv = [];
 state.forEach((x, i) => { if (x === 'ok') okC++; else if (x === 'mark' || x === 'repeat') rv.push(i); });
 if (okC + rv.length === 0) return;
 const sess = ls('anisi_sessions', []); const add = okC - logged;
 if (add > 0) {
  const td = localDay(), t = sess.find(x => x.d === td);
  if (t) t.ok += add; else sess.push({ d: td, ok: add });
  sess.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
  setls('anisi_sessions', sess.slice(-800)); // one row per day, so the cap is ~2 years of days and never cuts a streak
  logged = okC;
 }
 revWords = rv; const sec = sessT0 ? Math.round((Date.now() - sessT0) / 1000) : 0;
 // accuracy = words right on the first try, out of the words read
 let fixed = 0; state.forEach((x, i) => { if (x === 'ok' && FLAGS[i] > 0) fixed++; });
 const read = okC + rv.length, acc = read ? Math.round((okC - fixed) * 100 / read) : 0;
 $('sm-ring').style.setProperty('--p', acc);
 $('sm-ring').className = 'ring ' + (acc >= 95 ? 'r-hi' : acc >= 80 ? 'r-mid' : 'r-lo');
 $('sm-acc').textContent = AR_DIG(acc) + '٪';
 $('sm-h').textContent = rv.length === 0 && acc >= 95 ? 'ممتاز، بارك الله فيك' : rv.length === 0 ? 'أحسنت' : acc >= 80 ? 'جيد، بقيت كلمات قليلة' : 'تحتاج إلى مراجعة';
 $('sm-sub').textContent = scopeLabel();
 $('sm-ok').textContent = AR_DIG(okC) + '/' + AR_DIG(W.length); $('sm-fx').textContent = AR_DIG(fixed); $('sm-rv').textContent = AR_DIG(rv.length);
 $('sm-t').textContent = sec ? AR_DIG(Math.floor(sec / 60)) + ':' + AR_DIG(String(sec % 60).padStart(2, '0')) : '—';
 const list = $('sm-list'); list.innerHTML = '';
 rv.slice(0, 30).forEach(i => {
  const b = document.createElement('button'); b.className = 'erow';
  const w = document.createElement('span'); w.className = 'ew'; paintWord(w, W[i].raw, WD[i] && WD[i].hits && WD[i].hits.length ? WD[i].hits : null);
  const m = document.createElement('span'); m.className = 'em'; m.innerHTML = '<b></b><small></small>';
  m.firstChild.textContent = KIND[kindOf(i)] ? KIND[kindOf(i)].t : 'تحتاج مراجعة'; m.lastChild.textContent = verseRef(i);
  b.appendChild(w); b.appendChild(m);
  b.onclick = () => { $('summary').classList.remove('on'); scrollCur(i); openWord(i); };
  list.appendChild(b);
 });
 $('sm-lh').style.display = rv.length ? '' : 'none';
 $('sm-rev').style.display = rv.length ? 'block' : 'none';
 $('summary').classList.add('on'); homeRefresh();
 if (rv.length === 0 && okC > 0 && $('s-chime').checked) chime();
}
$('sm-close').onclick = () => $('summary').classList.remove('on');
$('sm-rev').onclick = () => {
 if (!revWords.length) return;
 const vs = [...new Set(revWords.map(verseOf))].sort((a, b) => a - b);
 let first = null; vs.forEach(v => { const f = resetVerse(v); if (first == null) first = f; });
 cursor = first; render(); showErr(-1); $('summary').classList.remove('on'); scrollCur(); setStatus('راجع الآيات المعلّمة.');
};

function streak() {
 const days = new Set(ls('anisi_sessions', []).map(x => x.d)); let n = 0; const d = new Date();
 if (!days.has(localDay(d))) d.setDate(d.getDate() - 1);
 while (days.has(localDay(d))) { n++; d.setDate(d.getDate() - 1); }
 return n;
}
function renderWeek() {
 const days = new Set(ls('anisi_sessions', []).map(x => x.d));
 const box = $('h-week'); if (!box) return;
 box.innerHTML = '';
 let doneCount = 0;
 const todayStr = localDay();
 for (let k = 6; k >= 0; k--) {
  const d = new Date(); d.setDate(d.getDate() - k);
  const ds = localDay(d), isDone = days.has(ds);
  if (isDone) doneCount++;
  const el = document.createElement('div');
  el.className = 'wday' + (isDone ? ' done' : '') + (ds === todayStr ? ' today' : '');
  el.innerHTML = `<i>${isDone ? '✓' : ''}</i><span>${['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][d.getDay()]}<b>${AR_DIG(d.getDate())}</b></span>`;
  box.appendChild(el);
 }
 if ($('h-week-lbl')) $('h-week-lbl').textContent = doneCount + ' من 7 أيام';
}
function homeRefresh() {
 if (!$('h-title')) return;
 const r = $('riwaya').value;
 $('h-title').textContent = scopeLabel() || 'سورة الفاتحة';
 $('h-sub').textContent = RN[r] || '';
 if ($('h-riw-pill')) $('h-riw-pill').textContent = RSHORT[r] || 'حفص';
 const td = localDay(), ok = ls('anisi_sessions', []).filter(x => x.d === td).reduce((a, x) => a + x.ok, 0);
 // the bar shows progress through the current wird; today's word count is a separate figure
 const done = state.filter(x => x === 'ok').length, pct = W.length ? Math.round(done * 100 / W.length) : 0;
 $('h-bar').style.width = pct + '%';
 $('h-prog').textContent = 'أنجزت ' + AR_DIG(pct) + '٪ من الورد · قرأت اليوم ' + AR_DIG(ok) + ' كلمة';
 $('h-streak').textContent = streak();
 let memC = 0; for (const x of ls('anisi_mem', [])) memC += Math.max(0, (x.to || 0) - (x.from || 0) + 1);
 $('h-mem').textContent = memC;
 const m = ls('anisi_mistakes', {}), entries = Object.entries(m).filter(([k]) => splitVkey(k)[0] === r).map(([k, c]) => [splitVkey(k)[1], c]);
 if ($('h-mis-cnt')) $('h-mis-cnt').textContent = entries.length;
 renderWeek();
 const list = entries.sort((a, b) => b[1] - a[1]).slice(0, 4), box = $('h-rev');
 box.innerHTML = '';
 if (!list.length) { box.innerHTML = '<div class="card sub">لا توجد آيات للمراجعة بعد. الآيات التي تتعثر فيها تظهر هنا تلقائياً.</div>'; return; }
 list.forEach(([k, c]) => {
  const [su0, a0] = k.split(':'), su = Math.min(114, Math.max(1, parseInt(su0, 10) || 1)), a = parseInt(a0, 10) || 1;
  const b = document.createElement('button'); b.className = 'row';
  b.innerHTML = '<span class="ic"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></span><span><b>سورة ' + NAMES[+su - 1] + ' · آية ' + a + '</b><span class="s">تعثّرت فيها ' + c + ' مرة</span></span><span class="ch">‹</span>';
  b.onclick = () => openVerse(+su, +a);
  box.appendChild(b);
 });
}
function openVerse(su, a) {
 if (!READY) return;
 $('scope').value = 'custom'; fillUnits(); $('sura').value = su; resetRange();
 const n = texts[$('riwaya').value][su].length;
 $('from').value = Math.min(a, n); $('to').value = Math.min(a, n);
 clampRange(); load(); show('rec');
}
$('h-go').onclick = () => show('rec');
$('q-rec').onclick = () => show('rec');
$('q-tests').onclick = () => show('tests');
$('q-mus').onclick = () => { readerList(); show('read'); $('rd-back').textContent = '› الرئيسية'; };
$('q-mut').onclick = () => { show('tests'); if (READY) mutExplorer(); };
$('h-quick-test').onclick = () => {
 if (!READY) return;
 const vs = VK.map(k => k.split(':').map(Number));
 show('tests');
 tStart(mixed(vs.length ? vs : [[1, 1]], Math.min(10, Math.max(3, vs.length))), 'اختبار الورد الحالي');
};

let rdSura = 0, rdRiw = 'haf';
function rdSeg() {
 const d = document.createElement('div'); d.className = 'seg'; d.style.margin = '6px 0 12px';
 [['haf', RN.haf], ['qal', RN.qal]].forEach(([r, t]) => {
  const x = document.createElement('button'); x.textContent = t; x.dataset.r = r; x.classList.toggle('on', r === rdRiw);
  x.onclick = () => { if (rdRiw === r) return; rdRiw = r; if (rdSura) readerSura(rdSura); else readerList(); scrollTo(0, 0); };
  d.appendChild(x);
 });
 return d;
}
function readerList() {
 rdSura = 0; const b = $('rd-body');
 b.innerHTML = '<h1>المصحف الشريف</h1>'; b.appendChild(rdSeg());
 if (!READY) { const w = document.createElement('div'); w.className = 'card sub'; w.textContent = 'جارٍ التحميل…'; b.appendChild(w); return; }
 NAMES.forEach((n, i) => {
  const r = document.createElement('button'); r.className = 'row';
  r.innerHTML = '<span class="ic" style="font-size:15px;font-weight:700">' + (i + 1) + '</span><span><b>سورة ' + n + '</b><span class="s">' + texts[rdRiw][i + 1].length + ' آية</span></span><span class="ch">‹</span>';
  r.onclick = () => { readerSura(i + 1); $('rd-back').textContent = '› فهرس السور'; };
  b.appendChild(r);
 });
}
function bannerSvg(side) {
 // original ornament: eight-point khatam star between two lines, mirrored for the other side
 return '<svg class="sb-o" viewBox="0 0 64 40" aria-hidden="true"><path class="sb-l" d="M2 20h18M44 20h18"/><path class="sb-s" d="M32 4l4.6 6.4 7.8-1.2-1.2 7.8L49.6 22l-6.4 4.6 1.2 7.8-7.8-1.2L32 40l-4.6-6.4-7.8 1.2 1.2-7.8L14.4 22l6.4-4.6-1.2-7.8 7.8 1.2z" transform="translate(0 -2) scale(1 .95) translate(0 1)"/><circle class="sb-d" cx="32" cy="20" r="3.2"/></svg>';
}
function readerSura(s) {
 rdSura = s; const b = $('rd-body');
 b.innerHTML = ''; const bk = document.createElement('div');
 const arr = texts[rdRiw][s];
 const ban = document.createElement('div'); ban.className = 'sbanner';
 ban.innerHTML = bannerSvg() + '<span class="sb-t">سورة ' + NAMES[s - 1] + '</span>' + bannerSvg();
 b.appendChild(ban); b.appendChild(rdSeg());
 const pg = document.createElement('div'); pg.className = 'mpage';
 // basmala: Hafs only (exact text of الفاتحة 1:1 from the data). Not shown for التوبة, nor for الفاتحة (verse 1 in Hafs). Qalun: omitted until a verified Qalun-orthography source exists
 if (rdRiw === 'haf' && s !== 9 && s !== 1) {
  const bs = document.createElement('div'); bs.className = 'mbism';
  bs.textContent = texts.haf[1][0].replace(VNUM_TAIL, ''); pg.appendChild(bs);
 }
 const p = document.createElement('p'); p.className = 'mtext';
 arr.forEach((t, idx) => {
  p.appendChild(document.createTextNode(t.replace(VNUM_TAIL, '') + ' '));
  const m = document.createElement('span'); m.className = 'vm'; m.dataset.n = idx + 1;
  m.textContent = AR_DIG(idx + 1); p.appendChild(m); p.appendChild(document.createTextNode(' '));
 });
 pg.appendChild(p); b.appendChild(pg);
 scrollTo(0, 0);
}
$('l-mus').onclick = () => { rdRiw = $('riwaya').value === 'qal' ? 'qal' : 'haf'; readerList(); show('read'); $('rd-back').textContent = '› المكتبة'; };
$('rd-back').onclick = () => { if (rdSura) { readerList(); $('rd-back').textContent = '› المكتبة'; scrollTo(0, 0); } else show('lib'); };

// ===== Tests & Enhanced Mutashabihat (Surah / Juz / Hizb / Hizb Range vs Rest of Quran) =====
const PAGES_HAF=[[1,1],[2,1],[2,6],[2,17],[2,25],[2,30],[2,38],[2,49],[2,58],[2,62],[2,70],[2,77],[2,84],[2,89],[2,94],[2,102],[2,106],[2,113],[2,120],[2,127],[2,135],[2,142],[2,146],[2,154],[2,164],[2,170],[2,177],[2,182],[2,187],[2,191],[2,197],[2,203],[2,211],[2,216],[2,220],[2,225],[2,231],[2,234],[2,238],[2,246],[2,249],[2,253],[2,257],[2,260],[2,265],[2,270],[2,275],[2,282],[2,283],[3,1],[3,10],[3,16],[3,23],[3,30],[3,38],[3,46],[3,53],[3,62],[3,71],[3,78],[3,84],[3,92],[3,101],[3,109],[3,116],[3,122],[3,133],[3,141],[3,149],[3,154],[3,158],[3,166],[3,174],[3,181],[3,187],[3,195],[4,1],[4,7],[4,12],[4,15],[4,20],[4,24],[4,27],[4,34],[4,38],[4,45],[4,52],[4,60],[4,66],[4,75],[4,80],[4,87],[4,92],[4,95],[4,102],[4,106],[4,114],[4,122],[4,128],[4,135],[4,141],[4,148],[4,155],[4,163],[4,171],[4,176],[5,3],[5,6],[5,10],[5,14],[5,18],[5,24],[5,32],[5,37],[5,42],[5,46],[5,51],[5,58],[5,65],[5,71],[5,77],[5,83],[5,90],[5,96],[5,104],[5,109],[5,114],[6,1],[6,9],[6,19],[6,28],[6,36],[6,45],[6,53],[6,60],[6,69],[6,74],[6,82],[6,91],[6,95],[6,102],[6,111],[6,119],[6,125],[6,132],[6,138],[6,143],[6,147],[6,152],[6,158],[7,1],[7,12],[7,23],[7,31],[7,38],[7,44],[7,52],[7,58],[7,68],[7,74],[7,82],[7,88],[7,96],[7,105],[7,121],[7,131],[7,138],[7,144],[7,150],[7,156],[7,160],[7,164],[7,171],[7,179],[7,188],[7,196],[8,1],[8,9],[8,17],[8,26],[8,34],[8,41],[8,46],[8,53],[8,62],[8,70],[9,1],[9,7],[9,14],[9,21],[9,27],[9,32],[9,37],[9,41],[9,48],[9,55],[9,62],[9,69],[9,73],[9,80],[9,87],[9,94],[9,100],[9,107],[9,112],[9,118],[9,123],[10,1],[10,7],[10,15],[10,21],[10,26],[10,34],[10,43],[10,54],[10,62],[10,71],[10,79],[10,89],[10,98],[10,107],[11,6],[11,13],[11,20],[11,29],[11,38],[11,46],[11,54],[11,63],[11,72],[11,82],[11,89],[11,98],[11,109],[11,118],[12,5],[12,15],[12,23],[12,31],[12,38],[12,44],[12,53],[12,64],[12,70],[12,79],[12,87],[12,96],[12,104],[13,1],[13,6],[13,14],[13,19],[13,29],[13,35],[13,43],[14,6],[14,11],[14,19],[14,25],[14,34],[14,43],[15,1],[15,16],[15,32],[15,52],[15,71],[15,91],[16,7],[16,15],[16,27],[16,35],[16,43],[16,55],[16,65],[16,73],[16,80],[16,88],[16,94],[16,103],[16,111],[16,119],[17,1],[17,8],[17,18],[17,28],[17,39],[17,50],[17,59],[17,67],[17,76],[17,87],[17,97],[17,105],[18,5],[18,16],[18,21],[18,28],[18,35],[18,46],[18,54],[18,62],[18,75],[18,84],[18,98],[19,1],[19,12],[19,26],[19,39],[19,52],[19,65],[19,77],[19,96],[20,13],[20,38],[20,52],[20,65],[20,77],[20,88],[20,99],[20,114],[20,126],[21,1],[21,11],[21,25],[21,36],[21,45],[21,58],[21,73],[21,82],[21,91],[21,102],[22,1],[22,6],[22,16],[22,24],[22,31],[22,39],[22,47],[22,56],[22,65],[22,73],[23,1],[23,18],[23,28],[23,43],[23,60],[23,75],[23,90],[23,105],[24,1],[24,11],[24,21],[24,28],[24,32],[24,37],[24,44],[24,54],[24,59],[24,62],[25,3],[25,12],[25,21],[25,33],[25,44],[25,56],[25,68],[26,1],[26,20],[26,40],[26,61],[26,84],[26,112],[26,137],[26,160],[26,184],[26,207],[27,1],[27,14],[27,23],[27,36],[27,45],[27,56],[27,64],[27,77],[27,89],[28,6],[28,14],[28,22],[28,29],[28,36],[28,44],[28,51],[28,60],[28,71],[28,78],[28,85],[29,7],[29,15],[29,24],[29,31],[29,39],[29,46],[29,53],[29,64],[30,6],[30,16],[30,25],[30,33],[30,42],[30,51],[31,1],[31,12],[31,20],[31,29],[32,1],[32,12],[32,21],[33,1],[33,7],[33,16],[33,23],[33,31],[33,36],[33,44],[33,51],[33,55],[33,63],[34,1],[34,8],[34,15],[34,23],[34,32],[34,40],[34,49],[35,4],[35,12],[35,19],[35,31],[35,39],[35,45],[36,13],[36,28],[36,41],[36,55],[36,71],[37,1],[37,25],[37,52],[37,77],[37,103],[37,127],[37,154],[38,1],[38,17],[38,27],[38,43],[38,62],[38,84],[39,6],[39,11],[39,22],[39,32],[39,41],[39,48],[39,57],[39,68],[39,75],[40,8],[40,17],[40,26],[40,34],[40,41],[40,50],[40,59],[40,67],[40,78],[41,1],[41,12],[41,21],[41,30],[41,39],[41,47],[42,1],[42,11],[42,16],[42,23],[42,32],[42,45],[42,52],[43,11],[43,23],[43,34],[43,48],[43,61],[43,74],[44,1],[44,19],[44,40],[45,1],[45,14],[45,23],[45,33],[46,6],[46,15],[46,21],[46,29],[47,1],[47,12],[47,20],[47,30],[48,1],[48,10],[48,16],[48,24],[48,29],[49,5],[49,12],[50,1],[50,16],[50,36],[51,7],[51,31],[51,52],[52,15],[52,32],[53,1],[53,27],[53,45],[54,7],[54,28],[54,50],[55,17],[55,41],[55,68],[56,17],[56,51],[56,77],[57,4],[57,12],[57,19],[57,25],[58,1],[58,7],[58,12],[58,22],[59,4],[59,10],[59,17],[60,1],[60,6],[60,12],[61,6],[62,1],[62,9],[63,5],[64,1],[64,10],[65,1],[65,6],[66,1],[66,8],[67,1],[67,13],[67,27],[68,16],[68,43],[69,9],[69,35],[70,11],[70,40],[71,11],[72,1],[72,14],[73,1],[73,20],[74,18],[74,48],[75,20],[76,6],[76,26],[77,20],[78,1],[78,31],[79,16],[80,1],[81,1],[82,1],[83,7],[83,35],[85,1],[86,1],[87,16],[89,1],[89,24],[91,1],[92,15],[95,1],[97,1],[98,8],[100,10],[103,1],[106,1],[109,1],[112,1],[115,1]];
let PAGES_QAL = [], MUT = {}, TS = null, PHR = null;
const tRiw = () => $('riwaya').value || ls('anisi_riw', 'haf');
const PAGES_FOR = () => tRiw() === 'qal' && PAGES_QAL.length ? PAGES_QAL : PAGES_HAF;
async function loadExtra() {
 try { if (!PAGES_QAL.length) PAGES_QAL = await (await fetch('pages_qal.json')).json(); } catch (e) {}
 for (const r of ['qal', 'haf']) {
  try { if (!MUT[r]) MUT[r] = await (await fetch('mutx_' + r + '.json')).json(); } catch (e) { MUT[r] = []; }
 }
 try { if (!PHR) PHR = await (await fetch('mutx_cl.json')).json(); } catch (e) { PHR = null; }
}

const tClean = s => s.replace(/[\u00A0\s]*[٠-٩0-9]+\s*$/, '').trim();
const tVerse = (s, a) => tClean(texts[tRiw()][s][a - 1]);
const tWords = t => t.split(/\s+/).filter(Boolean);
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const tKey = (s, a) => s + ':' + a;
const tRef = (s, a) => 'سورة ' + NAMES[s - 1] + ' · الآية ' + a;
const tMem = () => ls('anisi_mem', []);
function memVerses() { const out = [], r = tRiw(); for (const x of tMem()) for (let a = x.from; a <= x.to; a++) if (texts[r] && texts[r][x.s] && texts[r][x.s][a - 1]) out.push([x.s, a]); return out; }
function mistakeVerses() { const m = ls('anisi_mistakes', {}), r = tRiw(); return Object.keys(m).map(splitVkey).filter(([kr]) => kr === r).map(([, k]) => k.split(':').map(Number)).filter(([s, a]) => texts[r] && texts[r][s] && texts[r][s][a - 1]); }
function tRecord(s, a, ok) {
 const st = ls('anisi_stats', {}), k = vkey(tRiw(), tKey(s, a));
 st[k] = st[k] || { ok: 0, bad: 0 }; ok ? st[k].ok++ : st[k].bad++; setls('anisi_stats', st);
 const m = ls('anisi_mistakes', {});
 if (!ok) { m[k] = (m[k] || 0) + 1; setls('anisi_mistakes', m); }
 else if (m[k]) { m[k]--; if (m[k] <= 0) delete m[k]; setls('anisi_mistakes', m); }
 homeRefresh();
}

// Compute verse list [s, a] for any Surah, Juz (1..30), or Hizb range (1..60)
function globalIdx(r, s, a) {
 let off = 0;
 for (let k = 1; k < s; k++) off += texts[r][k].length;
 return off + a;
}
function sliceByGlobalRange(r, startSA, endSA) {
 const [s1, a1] = startSA, [s2, a2] = endSA, out = [];
 for (let s = s1; s <= s2; s++) {
  const from = (s === s1) ? a1 : 1;
  const to = (s === s2) ? a2 : texts[r][s].length;
  for (let a = from; a <= to; a++) out.push([s, a]);
 }
 return out;
}
function getJuzVerses(r, j1, j2) {
 if (r === 'qal' && SC && SC.hizb) {
  const hStart = (j1 - 1) * 2, hEnd = j2 * 2 - 1;
  return getHizbRangeVerses(hStart + 1, hEnd + 1);
 }
 const p1 = j1 === 1 ? 0 : 20 * (j1 - 1) + 1;
 const startSA = PAGES_HAF[p1];
 let endSA = [114, texts[r][114].length];
 if (j2 < 30) {
  const [ns, na] = PAGES_HAF[20 * j2 + 1];
  endSA = na > 1 ? [ns, na - 1] : [ns - 1, texts[r][ns - 1].length];
 }
 return sliceByGlobalRange(r, startSA, endSA);
}
function getHizbRangeVerses(h1, h2) {
 if (!SC || !SC.hizb) return [];
 const a = SC.hizb[h1 - 1], e = (SC.hizb[h2] || SC.end + 1) - 1;
 const out = [];
 for (let id = a; id <= e; id++) out.push(loc(id));
 return out;
}

// Finds all Mutashabihat entries whose source or matches fall inside target verses `vs`, paired with ALL matching verses across the entire Quran
function mutEntriesForScope(vs) {
 // Each entry in the data is a group of look-alike passages (a passage = one or more consecutive verses).
 // For every passage that has a verse inside the scope, return it with all the other passages of its group, wherever they are.
 const r = tRiw(), set = new Set(vs.map(v => tKey(...v))), out = [], seen = new Set();
 const ok = (v) => texts[r][v[0]] && texts[r][v[0]][v[1] - 1];
 for (const e of (MUT[r] || [])) {
  const segs = [e.s, ...e.m].filter(sg => sg.length && sg.every(ok));
  if (segs.length < 2) continue;
  for (const seg of segs) {
   if (!seg.some(v => set.has(tKey(...v)))) continue;
   const others = segs.filter(x => x !== seg);
   const key = seg.map(v => tKey(...v)).join(',') + '>' + others.map(x => x.map(v => tKey(...v)).join(',')).sort().join('|');
   if (seen.has(key)) continue; seen.add(key);
   out.push({ src: seg[0], srcSeg: seg, others: others.map(x => x[0]), otherSegs: others, group: segs.map(x => x[0]) });
  }
 }
 out.sort((x, y) => x.src[0] - y.src[0] || x.src[1] - y.src[1]);
 return out;
}
const segRef = (sg) => sg.length > 1 ? 'سورة ' + NAMES[sg[0][0] - 1] + ' · الآيات من ' + sg[0][1] + ' إلى ' + sg[sg.length - 1][1] : tRef(sg[0][0], sg[0][1]);
const segText = (sg) => sg.map(v => tVerse(v[0], v[1])).join(' ');
function simGroupsFor(vs) {
 const set = new Set(vs.map(v => tKey(...v))), out = [], r = tRiw();
 for (const e of (MUT[r] || [])) {
  const grp = [e.s[0], ...e.m.map(x => x[0])];
  if (grp.some(v => set.has(tKey(...v))) && grp.every(v => texts[r][v[0]] && texts[r][v[0]][v[1] - 1])) out.push(grp);
 }
 return out;
}

function qComplete(s, a, hideFrac) { const w = tWords(tVerse(s, a)); const n = Math.max(1, Math.min(w.length - 1, Math.round(w.length * (1 - hideFrac)))); return { s, a, kind: 'complete', title: 'أكمل الآية', prompt: w.slice(0, n).join(' ') + ' …', answer: w.join(' '), ref: tRef(s, a) }; }
function qNext(s, a) { const ns = texts[tRiw()][s]; if (!ns || a >= ns.length) return qComplete(s, a, .5); return { s, a, kind: 'next', title: 'ما الآية التي تليها؟', prompt: tVerse(s, a), answer: tVerse(s, a + 1), ref: 'بعد ' + tRef(s, a) }; }
function qWhere(s, a) { return { s, a, kind: 'where', title: 'من أي سورة هذه الآية؟', prompt: tVerse(s, a), answer: NAMES[s - 1] + ' · الآية ' + a, ref: '' }; }
function qPage(p) { const pg = PAGES_FOR().find(x => (x[2] || 0) == p) || PAGES_FOR()[p - 1]; const [s, a] = pg; const w = tWords(tVerse(s, a)); return { s, a, kind: 'page', title: 'أكمل بداية صفحة ' + p, prompt: w.slice(0, Math.min(3, w.length - 1)).join(' ') + ' …', answer: w.join(' ') + '\n(' + tRef(s, a) + ')', ref: 'صفحة ' + p }; }
function qSimilar(group, target) {
 const [s, a] = target, w = tWords(tVerse(s, a)), cut = Math.max(2, Math.ceil(w.length / 2));
 let opts = [], seen = new Set();
 for (const o of shuffle(group)) { const ow = tWords(tVerse(o[0], o[1])); const t = ow.slice(cut >= ow.length ? ow.length - 1 : cut).join(' '); if (seen.has(t)) continue; seen.add(t); opts.push({ t, ok: o[0] == s && o[1] == a, ref: tRef(o[0], o[1]) }); }
 if (!opts.some(o => o.ok)) { opts.pop(); opts.push({ t: w.slice(cut).join(' '), ok: true, ref: tRef(s, a) }); }
 opts = shuffle(opts).slice(0, 4); if (!opts.some(o => o.ok)) opts[0] = { t: w.slice(cut).join(' '), ok: true, ref: tRef(s, a) };
 return { s, a, kind: 'mc', title: 'متشابهات: اختر الإتمام الصحيح', prompt: w.slice(0, cut).join(' ') + ' …', options: opts, answer: tVerse(s, a) + '\n(' + tRef(s, a) + ')', ref: tRef(s, a) };
}
function pageStartsInMem(vs) { const set = new Set(vs.map(v => tKey(...v))), out = []; PAGES_FOR().forEach(([s, a, p], i) => { if (set.has(tKey(s, a))) out.push(p || i + 1); }); return out; }

function mutExplorer() {
 const tb = $('t-body'), r = tRiw(), hasHizb = (r === 'qal' && SC && SC.hizb);
 tb.innerHTML = `
  <button class="back" id="t-back">› الاختبارات</button>
  <h1>المتشابهات</h1>
  <div class="sub">اختر سورة أو جزءاً أو حزباً لاستعراض أو اختبار متشابهاته مع باقي القرآن (${RN[r]})</div>
  <div class="card">
   <label class="f" style="margin-top:0">نوع النطاق</label>
   <div class="chips" id="mut-mode">
    <button data-m="sura" class="on">سورة</button>
    <button data-m="juz">جزء / أجزاء</button>
    ${hasHizb ? '<button data-m="hizb">حزب / أحزاب</button>' : ''}
    <button data-m="mem">محفوظي</button>
   </div>
   <div id="mut-sura-box" style="margin-top:10px">
    <label class="f">اختر السورة</label>
    <select class="in" id="mut-sura">${NAMES.map((n, i) => `<option value="${i + 1}">${i + 1} - ${n}</option>`).join('')}</select>
   </div>
   <div id="mut-juz-box" style="display:none;margin-top:10px">
    <label class="f">الأجزاء (من — إلى)</label>
    <div class="two">
     <select class="in" id="mut-j1">${Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}">الجزء ${i + 1}</option>`).join('')}</select>
     <select class="in" id="mut-j2">${Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}">الجزء ${i + 1}</option>`).join('')}</select>
    </div>
   </div>
   <div id="mut-hizb-box" style="display:none;margin-top:10px">
    <label class="f">الأحزاب (من — إلى)</label>
    <div class="two">
     <select class="in" id="mut-h1">${Array.from({ length: 60 }, (_, i) => `<option value="${i + 1}">الحزب ${i + 1}</option>`).join('')}</select>
     <select class="in" id="mut-h2">${Array.from({ length: 60 }, (_, i) => `<option value="${i + 1}">الحزب ${i + 1}</option>`).join('')}</select>
    </div>
   </div>
   <div class="two" style="margin-top:14px">
    <button class="btn green" id="mut-browse">استعراض المتشابهات</button>
    <button class="btn pale" id="mut-quiz">اختبار استظهار</button>
   </div>
  </div>
  <div id="mut-res"></div>`;
 $('t-back').onclick = tHome;
 let mode = 'sura';
 $('mut-mode').querySelectorAll('button').forEach(b => b.onclick = () => {
  mode = b.dataset.m;
  $('mut-mode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  $('mut-sura-box').style.display = mode === 'sura' ? '' : 'none';
  $('mut-juz-box').style.display = mode === 'juz' ? '' : 'none';
  $('mut-hizb-box').style.display = mode === 'hizb' ? '' : 'none';
 });
 $('mut-j1').onchange = () => { if (+$('mut-j2').value < +$('mut-j1').value) $('mut-j2').value = $('mut-j1').value; };
 $('mut-h1').onchange = () => { if (+$('mut-h2').value < +$('mut-h1').value) $('mut-h2').value = $('mut-h1').value; };

 function resolveScope() {
  if (mode === 'sura') {
   const s = +$('mut-sura').value;
   return { label: 'سورة ' + NAMES[s - 1], vs: texts[r][s].map((_, i) => [s, i + 1]) };
  }
  if (mode === 'juz') {
   const j1 = +$('mut-j1').value, j2 = Math.max(j1, +$('mut-j2').value);
   return { label: j1 === j2 ? 'الجزء ' + j1 : 'الأجزاء من ' + j1 + ' إلى ' + j2, vs: getJuzVerses(r, j1, j2) };
  }
  if (mode === 'hizb') {
   const h1 = +$('mut-h1').value, h2 = Math.max(h1, +$('mut-h2').value);
   return { label: h1 === h2 ? 'الحزب ' + h1 : 'الأحزاب من ' + h1 + ' إلى ' + h2, vs: getHizbRangeVerses(h1, h2) };
  }
  return { label: 'محفوظي', vs: memVerses() };
 }

 $('mut-browse').onclick = () => {
  const { label, vs } = resolveScope(), box = $('mut-res');
  if (!vs.length) { box.innerHTML = '<div class="card sub">النطاق فارغ. حدد محفوظك أولاً أو اختر سورة أو جزءاً.</div>'; return; }
  const entries = mutEntriesForScope(vs);
  if (!entries.length) { box.innerHTML = '<div class="card sub">لم نجد متشابهات مسجلة في «' + label + '».</div>'; return; }
  box.innerHTML = `<div class="sub" style="margin:8px 2px">عُثر على <b>${entries.length}</b> موضعاً متشابهاً في ${label}، كل موضع مع نظيره في باقي القرآن:</div>`;
  let shown = 0;
  const more = document.createElement('button'); more.className = 'btn pale';
  const page = () => {
   entries.slice(shown, shown + 40).forEach(e => {
    const c = document.createElement('div'); c.className = 'mut-card';
    const tag = document.createElement('div'); tag.className = 'mut-tag'; tag.textContent = segRef(e.srcSeg);
    const src = document.createElement('div'); src.className = 'mut-src'; src.textContent = segText(e.srcSeg);
    c.append(tag, src);
    e.otherSegs.forEach(o => {
     const m = document.createElement('div'); m.className = 'mut-match';
     const ref = document.createElement('span'); ref.className = 'small'; ref.style.cssText = 'display:block;font-family:system-ui'; ref.textContent = segRef(o);
     m.append(ref, document.createTextNode(segText(o)));
     c.appendChild(m);
    });
    box.insertBefore(c, more);
   });
   shown = Math.min(entries.length, shown + 40);
   more.textContent = 'عرض المزيد (' + (entries.length - shown) + ' متبقية)';
   more.style.display = shown < entries.length ? '' : 'none';
  };
  more.onclick = page; box.appendChild(more); page();
 };

 $('mut-quiz').onclick = () => {
  const { label, vs } = resolveScope();
  if (!vs.length) { $('mut-res').innerHTML = '<div class="card sub">النطاق فارغ. حدد محفوظك أولاً أو اختر سورة أو جزءاً.</div>'; return; }
  const entries = mutEntriesForScope(vs);
  if (!entries.length) { $('mut-res').innerHTML = '<div class="card sub">لم نجد متشابهات مسجلة في «' + label + '».</div>'; return; }
  const qs = shuffle(entries).slice(0, 15).map(e => qSimilar(e.group, e.src));
  tStart(qs, 'متشابهات: ' + label);
 };
}

function tStart(qs, label) {
 const tb = $('t-body');
 if (!qs.length) { tb.innerHTML = '<div class="card">لم نجد أسئلة كافية ضمن النطاق المحدد. يمكنك توسيع محفوظك ثم المحاولة مجدداً.</div><button class="btn pale" id="t-back">رجوع</button>'; $('t-back').onclick = tHome; return; }
 TS = { qs, i: 0, ok: 0, label }; tShow();
}
function tShow() {
 const tb = $('t-body'), q = TS.qs[TS.i], pct = Math.round(TS.i / TS.qs.length * 100);
 tb.innerHTML = `<div class="top"><span class="sub">${TS.label} · سؤال ${TS.i + 1} من ${TS.qs.length}</span><button class="back" id="t-exit">إنهاء</button></div><div class="bar light"><i style="width:${pct}%"></i></div><h2>${q.title}</h2><div class="qbox">${q.prompt}</div><div id="t-r"></div>`;
 $('t-exit').onclick = tHome;
 const tr = $('t-r');
 if (q.kind === 'mc') {
  q.options.forEach((o, idx) => {
   const b = document.createElement('button'); b.className = 'mc-opt'; b.textContent = o.t;
   b.onclick = () => tChoose(idx);
   tr.appendChild(b);
  });
 } else {
  const b = document.createElement('button'); b.className = 'btn green'; b.textContent = 'أظهر الإجابة';
  b.onclick = tReveal;
  tr.appendChild(b);
 }
}
function tReveal() {
 const q = TS.qs[TS.i], tr = $('t-r');
 tr.innerHTML = `<div class="ansbox">${q.answer.replace(/\n/g, '<br>')}</div><div class="sub" style="margin-bottom:10px">${q.ref}</div><p>هل كانت إجابتك صحيحة؟</p><div class="two"><button class="btn green" id="tg-ok">أصبت</button><button class="btn bad" id="tg-bad">أخطأت</button></div>`;
 $('tg-ok').onclick = () => tGrade(true);
 $('tg-bad').onclick = () => tGrade(false);
}
function tChoose(i) {
 const q = TS.qs[TS.i], bs = [...document.querySelectorAll('.mc-opt')];
 bs.forEach((b, j) => {
  b.disabled = true;
  if (q.options[j].ok) b.classList.add('right');
  else if (j === i) b.classList.add('wrong');
  const h = document.createElement('div'); h.className = 'small'; h.textContent = q.options[j].ref || ''; b.appendChild(h);
 });
 const tr = $('t-r'), nxt = document.createElement('button');
 nxt.className = 'btn green'; nxt.style.marginTop = '10px'; nxt.textContent = 'التالي';
 nxt.onclick = () => tGrade(q.options[i].ok);
 tr.appendChild(nxt);
}
function tGrade(ok) {
 const q = TS.qs[TS.i]; tRecord(q.s, q.a, ok);
 if (ok) TS.ok++; TS.i++;
 TS.i >= TS.qs.length ? tFinish() : tShow();
}
function tFinish() {
 const n = TS.qs.length;
 $('t-body').innerHTML = `<h1>النتيجة</h1><div class="card" style="text-align:center"><div style="font-size:44px;font-weight:700;color:var(--g)">${TS.ok} / ${n}</div><div class="bar light"><i style="width:${Math.round(TS.ok / n * 100)}%"></i></div><p>${TS.ok === n ? 'ما شاء الله، جميع إجاباتك صحيحة.' : 'الآيات التي أخطأت فيها ستجدها في قسم «أخطائي» للمراجعة.'}</p></div><button class="btn green" id="t-done">العودة للاختبارات</button>`;
 $('t-done').onclick = tHome;
}
function mixed(vs, n, opts = {}) {
 const types = opts.types || ['complete', 'next', 'where'], st = ls('anisi_stats', {});
 const w = vs.map(v => [v, 1 + (st[vkey(tRiw(), tKey(...v))]?.bad || 0) * 2]), qs = [];
 for (let i = 0; i < n && w.length; i++) {
  let t = w.reduce((a, b) => a + b[1], 0), r = Math.random() * t, v = w[0][0];
  for (const x of w) { r -= x[1]; if (r <= 0) { v = x[0]; break; } }
  const ty = pick(types), [s, a] = v;
  qs.push(ty === 'next' ? qNext(s, a) : ty === 'where' ? qWhere(s, a) : qComplete(s, a, opts.hide ?? .5));
 }
 return qs;
}
function needMem() {
 if (memVerses().length) return false;
 $('t-body').innerHTML = '<div class="card">حدّد أولاً الآيات التي تحفظها لتتولّد الأسئلة منها.</div><div class="two"><button class="btn green" id="t-setmem">تحديد المحفوظ</button><button class="btn pale" id="t-back">رجوع</button></div>';
 $('t-setmem').onclick = tMemSettings; $('t-back').onclick = tHome;
 return true;
}
function tMemSettings() {
 const cur = tMem(), tb = $('t-body');
 tb.innerHTML = `<button class="back" id="t-back">› الاختبارات</button><h1>محفوظي</h1><div class="card"><div class="small">تُولد الاختبارات من السور والآيات التي تحددها هنا.</div><div id="t-rows"></div><button class="btn pale" id="t-add" style="margin-top:10px;font-size:15px">+ إضافة سورة</button></div><button class="btn green" id="t-save">حفظ المحفوظ</button>`;
 $('t-back').onclick = tHome;
 const addRow = (r = { s: 1, from: 1, to: 7 }) => {
  const d = document.createElement('div'); d.className = 't-row';
  d.innerHTML = `<select class="in rs">${NAMES.map((n, i) => `<option value="${i + 1}" ${r.s === i + 1 ? 'selected' : ''}>${n}</option>`).join('')}</select><input class="in rf" type="number" min="1" value="${r.from}"><input class="in rt" type="number" min="1" value="${r.to}"><button class="chip" style="padding:8px 12px">×</button>`;
  d.querySelector('button').onclick = () => d.remove();
  $('t-rows').appendChild(d);
 };
 (cur.length ? cur : [{ s: 1, from: 1, to: 7 }]).forEach(addRow);
 $('t-add').onclick = () => addRow();
 $('t-save').onclick = () => {
  const out = [], r = tRiw();
  document.querySelectorAll('.t-row').forEach(d => {
   const s = +d.querySelector('.rs').value, max = texts[r][s].length;
   const f = Math.max(1, +d.querySelector('.rf').value || 1), t = Math.min(max, +d.querySelector('.rt').value || max);
   if (f <= t) out.push({ s, from: f, to: t });
  });
  setls('anisi_mem', out); homeRefresh(); tHome();
 };
}
function tCustom() {
 $('t-body').innerHTML = `<button class="back" id="t-back">› الاختبارات</button><h1>اختبار مخصص</h1><div class="card"><label class="f" style="margin-top:0">نوع الاختبار</label><select class="in" id="ct"><option value="complete">إكمال الآية</option><option value="next">الآية التي تليها</option><option value="where">من أي سورة</option><option value="page">بدايات الصفحات</option><option value="similar">المتشابهات</option></select><label class="f">مستوى الصعوبة</label><select class="in" id="cd"><option value=".7">سهل (إظهار أغلب الآية)</option><option value=".5" selected>متوسط</option><option value=".25">صعب (كلمات قليلة فقط)</option></select><label class="f">النطاق</label><select class="in" id="cs"><option value="0">كل المحفوظ</option>${NAMES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('')}</select><label class="f">عدد الأسئلة</label><input class="in" id="cn" type="number" min="3" max="30" value="10"></div><button class="btn green" id="t-run">ابدأ الاختبار</button>`;
 $('t-back').onclick = tHome;
 $('t-run').onclick = () => {
  const t = $('ct').value, showFrac = parseFloat($('cd').value), hideFrac = 1 - showFrac;
  const sid = +$('cs').value, n = Math.min(30, Math.max(3, +$('cn').value || 10));
  const vs = sid ? texts[tRiw()][sid].map((_, i) => [sid, i + 1]) : memVerses();
  if (!vs.length) { needMem(); return; }
  if (t === 'page') { const ps = pageStartsInMem(vs); if (!ps.length) { tStart([], ''); return; } return tStart(shuffle(ps).slice(0, n).map(qPage), 'اختبار مخصص'); }
  if (t === 'similar') { const entries = mutEntriesForScope(vs); return tStart(shuffle(entries).slice(0, n).map(e => qSimilar(e.group, e.src)), 'اختبار مخصص'); }
  tStart(mixed(vs, n, { types: [t], hide: hideFrac }), 'اختبار مخصص');
 };
}

// ===== Phrase clusters (generated from the Quran text; grouped by theme, then by first place in the Mushaf) =====
const phrCanon = (w) => {
 w = w.replace(/\u06D2/g, '\u064A').replace(/[\u0660-\u0669\u06F0-\u06F90-9]+/g, '')
  .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640\u06E5\u06E6\u06E1]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[^\u0621-\u064A]/g, '');
 if (w === 'ف') w = 'في';
 return w ? w[0] + w.slice(1).replace(/[اء]/g, '') : '';
};
function phrVerseHtml(s, a, st, len) {
 const out = []; let k = 0;
 for (const t of tWords(tVerse(s, a))) {
  const on = phrCanon(t) ? (k >= st && k < st + len) : false;
  if (phrCanon(t)) k++;
  const e = t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  out.push(on ? '<mark class="phr">' + e + '</mark>' : e);
 }
 return out.join(' ');
}
const PHR_IC = {
 jannah: '<path d="M4.5 21V10.5a7.5 7.5 0 0 1 15 0V21M3 21h18"/><path class="g" d="M12 18v-6"/><path class="g" d="M12 14c-2.6 0-3.8-1.8-3.8-3.6 2.4 0 3.8 1.3 3.8 3.6zM12 14c2.6 0 3.8-1.8 3.8-3.6-2.4 0-3.8 1.3-3.8 3.6z"/>',
 names: '<path d="M12 2v2M9.6 4h4.8M8.4 4l-1 3h9.2l-1-3zM7.4 7C5.2 9.2 5.4 14.6 7.6 17.4h8.8c2.2-2.8 2.4-8.2.2-10.4M8.2 17.4l-.9 2.6h9.4l-.9-2.6M12 20v2"/><path class="gf" d="M12 8.8c1.9 2 2 3.8 0 6-2-2.2-1.9-4 0-6z"/>',
 ends: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.2"/><circle class="gf" cx="12" cy="4.9" r="1.1"/><circle class="gf" cx="12" cy="19.1" r="1.1"/><circle class="gf" cx="4.9" cy="12" r="1.1"/><circle class="gf" cx="19.1" cy="12" r="1.1"/>',
 amr: '<path d="M12 6.8C10 5.2 6.6 4.9 3.5 5.6v12.7c3.1-.7 6.5-.4 8.5 1.2 2-1.6 5.4-1.9 8.5-1.2V5.6C17.4 4.9 14 5.2 12 6.8z"/><path class="g" d="M12 6.8v12.7"/><path class="gf" d="M12 1.6l1 1.9 1.9 1-1.9 1-1 1.9-1-1.9-1.9-1 1.9-1z"/>',
 kawn: '<path d="M15 3.8A8.4 8.4 0 1 0 20.2 15 6.9 6.9 0 0 1 15 3.8z"/><path class="gf" d="M18.6 3.4l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>'
};
const phrN = (n) => n === 1 ? 'صيغة واحدة' : n === 2 ? 'صيغتان' : n + (n < 11 ? ' صيغ' : ' صيغة');
async function phraseList() {
 const tb = $('t-body'), r = tRiw();
 if (!PHR) await loadExtra();
 const list = PHR && PHR[r];
 if (!list) { tb.innerHTML = '<button class="back" id="t-back">› الاختبارات</button><div class="card sub">تعذّر تحميل العبارات. تحقق من الاتصال ثم أعد المحاولة.</div>'; $('t-back').onclick = tHome; return; }
 const cnt = (c) => c.v.reduce((n, v) => n + v.o.length, 0);
 let h = `<button class="back" id="t-back">› الاختبارات</button><h1>العبارات المتشابهة</h1>
  <div class="sub">عبارات تتكرر في مواضع كثيرة بصيغ تختلف قليلاً (${RN[r]}). مرتبة بالموضوع، وداخل كل موضوع بحسب أول موضع في المصحف.</div>`;
 for (const cat of PHR.cats) {
  const cs = list.filter(c => c.c === cat.id);
  if (!cs.length) continue;
  h += `<h2 class="phr-h"><span class="phr-ic"><svg viewBox="0 0 24 24">${PHR_IC[cat.id] || ''}</svg></span>${cat.t}</h2>` + cs.map(c => `<button class="row phr-row" data-id="${c.id}"><span><b>${c.t}</b><span class="s">${cnt(c)} موضعاً · ${phrN(c.v.length)}</span></span></button>`).join('');
 }
 h += '<div class="sub" style="margin-top:18px">المواضع مستخرجة من نص المصحف نفسه بالصيغ المذكورة تحت كل عبارة. القائمة ليست فهرساً شاملاً لكل ما يشبهها.</div>';
 tb.innerHTML = h;
 $('t-back').onclick = tHome;
 tb.querySelectorAll('.phr-row').forEach(b => b.onclick = () => phraseDetail(b.dataset.id));
}
function phraseDetail(id) {
 const tb = $('t-body'), r = tRiw(), c = PHR[r].find(x => x.id === id);
 if (!c) return phraseList();
 const n = c.v.reduce((k, v) => k + v.o.length, 0);
 let h = `<button class="back" id="t-back">› العبارات المتشابهة</button><h1>${c.t}</h1><div class="sub">${n} موضعاً في ${phrN(c.v.length)} (${RN[r]})</div>`;
 if (c.r) h += `<div class="phr-rabt"><b>الرابط</b>${c.r}</div>`;
 for (const v of c.v) {
  h += `<div class="phr-var"><span class="phr-lab">«${v.l}»</span><span class="phr-n">${v.o.length}</span></div>`;
  for (const [s, a, st, len] of v.o) h += `<div class="mut-card phr-card"><div class="mut-tag">${tRef(s, a)}</div><div class="mut-src" style="border:0;padding:6px 0 0">${phrVerseHtml(s, a, st, len)}</div></div>`;
 }
 tb.innerHTML = h;
 $('t-back').onclick = phraseList;
 window.scrollTo(0, 0);
}

function tHome() {
 if (!READY) { $('t-body').innerHTML = '<div class="card sub">جارٍ تحميل النصوص…</div>'; return; }
 TS = null;
 const nm = memVerses().length, ms = mistakeVerses().length;
 $('t-body').innerHTML = `
  <div class="top"><h1>الاختبارات</h1><button class="chip" id="t-editmem">المحفوظ (${nm} آية)</button></div>
  <div class="sub">الرواية الحالية: ${RN[tRiw()] || ''}</div>
  <h2>مراجعة</h2>
  <button class="row" id="tm-mis"><span class="ic c-dark"><svg viewBox="0 0 24 24"><path d="M4 7.5h7M4 12.5h5M4 17.5h11"/><path class="g" d="M20.2 4.8l-1.4-1.4L11.2 11l-.8 2.4 2.4-.8z"/><path class="g" d="M16.5 8.1l1.4 1.4"/><path class="gf" d="M17.8 15.6l.7 1.5 1.5.7-1.5.7-.7 1.5-.7-1.5-1.5-.7 1.5-.7z"/></svg></span><span><b>أخطائي</b><span class="s">تُجمع من تسميعك واختباراتك${ms ? ' (' + ms + ')' : ''}</span></span><span class="ch">‹</span></button>
  <h2>اختبارات الحفظ</h2>
  <button class="row" id="tm-tod"><span class="ic c-dark"><svg viewBox="0 0 24 24"><path d="M9 11l2 2 4-4M5 4h14v16H5z"/></svg></span><span><b>اختبار اليوم</b><span class="s">أسئلة من محفوظك تركّز على الآيات التي تحتاج مراجعة</span></span><span class="ch">‹</span></button>
  <button class="row" id="tm-pag"><span class="ic c-teal"><svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM8 7h7"/></svg></span><span><b>بدايات الصفحات</b><span class="s">اختبار مواضع أوائل صفحات المصحف</span></span><span class="ch">‹</span></button>
  <button class="row" id="tm-sim"><span class="ic c-teal"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg></span><span><b>المتشابهات (استعراض واختبار)</b><span class="s">اختر سورة أو جزءاً أو حزباً لمقارنتها مع باقي القرآن</span></span><span class="ch">‹</span></button>
  <button class="row" id="tm-phr"><span class="ic c-dark"><svg viewBox="0 0 24 24"><path d="M12.00 1.60L14.87 5.07L19.35 4.65L18.93 9.13L22.40 12.00L18.93 14.87L19.35 19.35L14.87 18.93L12.00 22.40L9.13 18.93L4.65 19.35L5.07 14.87L1.60 12.00L5.07 9.13L4.65 4.65L9.13 5.07z"/><circle class="gf" cx="12" cy="12" r="2.4"/></svg></span><span><b>العبارات المتشابهة</b><span class="s">عبارات تتكرر في مواضع مختلفة، مرتبة بالموضوع</span></span><span class="ch">‹</span></button>
  <button class="row" id="tm-rnd"><span class="ic c-gold"><svg viewBox="0 0 24 24"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M4 4l5 5"/></svg></span><span><b>اختبار عشوائي</b><span class="s">10 أسئلة متنوعة من كامل محفوظك</span></span><span class="ch">‹</span></button>
  <button class="row" id="tm-cus"><span class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span><span><b>اختبار مخصص</b><span class="s">اختر النوع والصعوبة والسورة وعدد الأسئلة</span></span><span class="ch">‹</span></button>`;
 $('t-editmem').onclick = tMemSettings;
 $('tm-mis').onclick = () => { const vs = mistakeVerses(); if (!vs.length) { $('t-body').innerHTML = '<div class="card">لا توجد أخطاء مسجلة حالياً. الآيات التي تتعثر فيها تظهر هنا للمراجعة.</div><button class="btn pale" id="t-back">رجوع</button>'; $('t-back').onclick = tHome; return; } tStart(shuffle(vs).slice(0, 15).map(([s, a]) => qComplete(s, a, .4)), 'أخطائي'); };
 $('tm-tod').onclick = () => { if (!needMem()) tStart(mixed(memVerses(), 10), 'اختبار اليوم'); };
 $('tm-rnd').onclick = () => { if (!needMem()) tStart(mixed(shuffle(memVerses()).slice(0, 60), 10), 'اختبار عشوائي'); };
 $('tm-pag').onclick = () => { if (needMem()) return; const ps = pageStartsInMem(memVerses()); if (!ps.length) { $('t-body').innerHTML = '<div class="card">لا توجد بداية صفحة ضمن النطاق المحفوظ المحدد. وسّع نطاق محفوظك ثم حاول مجدداً.</div><button class="btn pale" id="t-back">رجوع</button>'; $('t-back').onclick = tHome; return; } tStart(shuffle(ps).slice(0, 10).map(qPage), 'بدايات الصفحات'); };
 $('tm-sim').onclick = mutExplorer;
 $('tm-phr').onclick = phraseList;
 $('tm-cus').onclick = tCustom;
}

const setNavH = () => document.documentElement.style.setProperty('--navh', ($('nav').offsetHeight + 8) + 'px');
setNavH(); addEventListener('resize', setNavH); addEventListener('orientationchange', setNavH);
window.__ready = init().catch(e => setStatus('خطأ: ' + (e && e.message || e)));
homeRefresh();

// ---- word reminder after a pause (never counted as a mistake or a hint) ----
function clearHint() { if (hintIdx >= 0 && SP[hintIdx]) SP[hintIdx].classList.remove('hintw'); hintIdx = -1; }
setInterval(() => {
  if (!listening) return;
  if (cursor !== lastCur) { lastCur = cursor; lastAct = Date.now(); clearHint(); return; }
  if (!$('s-remind').checked || !HIDE || hintIdx === cursor) return;
  if (Date.now() - lastAct > 4000 && state[cursor] === 'hidden' && SP[cursor]) { hintIdx = cursor; SP[cursor].classList.add('hintw'); }
}, 500);
$('s-remind').checked = ls('anisi_remind', true);
$('s-remind').addEventListener('change', () => { setls('anisi_remind', $('s-remind').checked); if (!$('s-remind').checked) clearHint(); });
// ---- success chime (Web Audio, no file); follows the phone's media volume and silent mode ----
$('s-chime').checked = ls('anisi_chime', true);
$('s-chime').addEventListener('change', () => { setls('anisi_chime', $('s-chime').checked); if ($('s-chime').checked) chime(); });
function chime() {
  try {
    const C = new (window.AudioContext || window.webkitAudioContext)(); const t0 = C.currentTime + 0.05;
    [[659.25, 0], [880, 0.16], [1108.73, 0.32]].forEach(([f, d]) => {
      const o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.22, t0 + d + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.7);
      o.connect(g); g.connect(C.destination); o.start(t0 + d); o.stop(t0 + d + 0.75);
    });
    setTimeout(() => { try { C.close(); } catch (e) {} }, 1600);
  } catch (e) {}
}
// test hook, only with ?debug in the address
if (DEBUG) window.__anisi = { applyHyp, summarize, openWord, words: () => W.map(w => w.key) };
