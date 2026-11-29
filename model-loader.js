// Loads the two model parts into one preallocated buffer (peak memory = model size, not 3x).
// Expected sizes double as an integrity check. If they differ (model replaced), falls back to a plain concat.
export const MODEL_PARTS = [['7-model.part00', 18874368], ['8-model.part01', 17207394]];

export async function loadModelBytes(onProgress) {
 const total = MODEL_PARTS.reduce((a, p) => a + p[1], 0);
 const model = new Uint8Array(total);
 let off = 0, ok = true;
 for (const [name, size] of MODEL_PARTS) {
  const r = await fetch(name);
  if (!r.ok) throw new Error('تعذر تحميل النموذج: ' + name);
  if (!r.body || !r.body.getReader) { ok = false; break; }
  const rd = r.body.getReader();
  let got = 0;
  for (;;) {
   const { done, value } = await rd.read();
   if (done) break;
   if (off + got + value.length > total) { ok = false; break; }
   model.set(value, off + got);
   got += value.length;
   if (onProgress) onProgress(Math.min(100, Math.round((off + got) * 100 / total)));
  }
  if (!ok || got !== size) { ok = false; try { rd.cancel(); } catch (e) {} break; }
  off += got;
 }
 if (ok && off === total) return model;
 // fallback: sizes differ from expected, just concatenate whatever is served
 const parts = [];
 for (const [name] of MODEL_PARTS) {
  const r = await fetch(name);
  if (!r.ok) throw new Error('تعذر تحميل النموذج: ' + name);
  parts.push(new Uint8Array(await r.arrayBuffer()));
 }
 const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
 let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
 return out;
}
