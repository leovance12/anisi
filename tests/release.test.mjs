// Release checks: a missing shell file makes the service worker install fail for every user.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const sw = read('sw.js');
const list = (name) => [...sw.match(new RegExp('const ' + name + ' = \\[([\\s\\S]*?)\\];'))[1].matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);

test('every file the service worker caches exists', () => {
 for (const f of [...list('SHELL_ASSETS'), ...list('HEAVY_ASSETS')]) assert.ok(existsSync(new URL(f, root)), 'missing ' + f);
});

test('app and service worker report the same version', () => {
 const a = read('app.js').match(/APP_VERSION = '([^']+)'/)[1];
 const s = sw.match(/VERSION = '([^']+)'/)[1];
 assert.equal(a, s);
});

test('model parts have the sizes the loader expects', () => {
 const src = read('model-loader.js');
 for (const [, name, size] of src.matchAll(/\['([^']+)', (\d+)\]/g)) assert.equal(statSync(new URL(name, root)).size, +size, name);
});

test('every element id the app looks up statically exists in the page', () => {
 const html = read('index.html'), app = read('app.js');
 // ids built at runtime by the tests/mutashabihat views are created in app.js templates
 const dynamic = new Set([...app.matchAll(/id="([^"$]+)"/g)].map((m) => m[1]));
 const missing = [...new Set([...app.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]))].filter((id) => !html.includes('id="' + id + '"') && !dynamic.has(id));
 assert.deepEqual(missing, []);
});
