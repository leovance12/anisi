// Anisi service worker. Bump VERSION on every release: it renames the shell cache, which makes the
// browser install this worker as an update and the page shows an "update available" prompt.
const VERSION = '1.5.3';
const SHELL = 'anisi-shell-' + VERSION;
const HEAVY = 'anisi-heavy-1'; // big files whose names never change (model, onnxruntime)

const SHELL_ASSETS = [
 './', './index.html', './app.js', './core.js', './model-loader.js', './asr-worker.js', './audio-worklet.js',
 './manifest.webmanifest', './1-icon-512.png', './2-icon-192.png', './3-favicon-48.png', './4-banner.jpg',
 './5-qal.json', './6-haf.json', './scopes_qal.json', './pages_qal.json', './mutx_qal.json', './mutx_haf.json', './mutx_cl.json', './tests.html', './fonts/anisi-quran.woff2'
];
const HEAVY_ASSETS = [
 './7-model.part00', './8-model.part01', './9-ort-wasm-simd-threaded.mjs', './10-ort-wasm-simd-threaded.wasm', './11-ort.wasm.min.mjs'
];
const heavyNames = new Set(HEAVY_ASSETS.map((u) => u.slice(2)));

self.addEventListener('install', (event) => {
 // Atomic on purpose: if any shell file is missing the install fails, the previous version keeps running
 // and the page is told (worker state 'redundant'). bypass the HTTP cache so the set is consistent.
 event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_ASSETS.map((u) => new Request(u, { cache: 'reload' })))).catch(async (e) => { await caches.delete(SHELL); throw e; }));
});

self.addEventListener('activate', (event) => {
 event.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL && k !== HEAVY) await caches.delete(k);
  await self.clients.claim();
 })());
});

self.addEventListener('message', (event) => {
 const d = event.data || {};
 if (d.type === 'SKIP_WAITING') self.skipWaiting();
 else if (d.type === 'CACHE_HEAVY') event.waitUntil(cacheHeavy());
 else if (d.type === 'VERSION' && event.source) event.source.postMessage({ type: 'VERSION', version: VERSION });
});

// Called by the page once the model has loaded, so the files are already in the browser's HTTP cache
// (force-cache avoids a second 33 MB download).
async function cacheHeavy() {
 const c = await caches.open(HEAVY);
 for (const u of HEAVY_ASSETS) {
  try {
   if (await c.match(u)) continue;
   const r = await fetch(u, { cache: 'force-cache' });
   if (r && r.status === 200) await c.put(u, r);
  } catch (e) { /* offline or evicted: try again next launch */ }
 }
}

const isOk = (r) => r && r.status === 200 && r.type === 'basic';

async function cacheFirst(req, cacheName) {
 const c = await caches.open(cacheName);
 const hit = await c.match(req);
 if (hit) return hit;
 const r = await fetch(req);
 if (isOk(r)) c.put(req, r.clone());
 return r;
}

async function networkFirst(req, isNav) {
 const c = await caches.open(SHELL);
 const net = fetch(req).then((r) => { if (isOk(r)) c.put(req, r.clone()); return r; });
 try {
  // fast network wins; on a slow or dead link fall back to the cache after 4 s
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000));
  return await Promise.race([net, timeout]);
 } catch (e) {
  const hit = await c.match(req, { ignoreSearch: true }) || (isNav ? await c.match('./index.html') : null);
  if (hit) { net.catch(() => {}); return hit; }
  return net; // nothing cached: wait for the network
 }
}

async function staleWhileRevalidate(req) {
 const c = await caches.open(SHELL);
 const hit = await c.match(req, { ignoreSearch: true });
 const net = fetch(req).then((r) => { if (isOk(r)) c.put(req, r.clone()); return r; });
 if (hit) { net.catch(() => {}); return hit; }
 return net;
}

self.addEventListener('fetch', (event) => {
 const req = event.request;
 if (req.method !== 'GET' || req.headers.has('range')) return;
 const url = new URL(req.url);
 if (url.origin !== self.location.origin) return;
 const name = url.pathname.split('/').pop();
 if (heavyNames.has(name)) event.respondWith(cacheFirst(req, HEAVY));
 else if (req.mode === 'navigate') event.respondWith(networkFirst(req, true));
 else if (/^mutx_/.test(name)) event.respondWith(networkFirst(req, false));
 else if (/\.json$/.test(name) || /\.(png|jpg|jpeg|webp|woff2)$/.test(name)) event.respondWith(staleWhileRevalidate(req));
 else event.respondWith(networkFirst(req, false));
});
