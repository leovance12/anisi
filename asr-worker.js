import * as ort from './11-ort.wasm.min.mjs';
import { logprobs, greedy, dropSilentTail } from './core.js';
import { loadModelBytes } from './model-loader.js';

ort.env.wasm.wasmPaths = {
 mjs: new URL('./9-ort-wasm-simd-threaded.mjs', import.meta.url).href,
 wasm: new URL('./10-ort-wasm-simd-threaded.wasm', import.meta.url).href
};
ort.env.wasm.numThreads = 1;

let sess = null;
let chain = Promise.resolve(); // one session.run at a time, in arrival order

const errText = (err) => err && err.message ? err.message : String(err);

async function doInit() {
 try {
  let last = -1;
  const model = await loadModelBytes((pct) => { if (pct !== last && (pct % 5 === 0 || pct === 100)) { last = pct; self.postMessage({ type: 'progress', pct }); } });
  sess = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  self.postMessage({ type: 'ready' });
 } catch (err) {
  self.postMessage({ type: 'error', message: errText(err) });
 }
}

async function doInfer(msg) {
 if (!sess) { self.postMessage({ type: 'infer_error', id: msg.id, message: 'النموذج غير جاهز بعد' }); return; }
 try {
  const { lp, T } = await logprobs(ort, sess, msg.wave);
  self.postMessage({ type: 'result', id: msg.id, text: dropSilentTail(greedy(lp, T), msg.wave, T, msg.thr) });
 } catch (err) {
  self.postMessage({ type: 'infer_error', id: msg.id, message: errText(err) });
 }
}

self.onmessage = (e) => {
 const msg = e.data;
 if (msg.type === 'init') chain = chain.then(doInit);
 else if (msg.type === 'infer') chain = chain.then(() => doInfer(msg));
};
