// IndexedDB に台本・PDF・書き込みを保存する
// docs : { id, name, created, updated, versions:[{vid,label,date,pages}], current }
// pdfs : vid -> ArrayBuffer
// notes: vid -> { pages: { [pageIndex]: item[] }, extra: [pageIndex...] }

const DB_NAME = 'daihon-note';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('docs', { keyPath: 'id' });
      db.createObjectStore('pdfs');
      db.createObjectStore('notes');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function listDocs() {
  const all = await tx('docs', 'readonly', s => req(s.getAll()));
  return all.sort((a, b) => b.updated - a.updated);
}
export const getDoc = id => tx('docs', 'readonly', s => req(s.get(id)));
export const putDoc = doc => tx('docs', 'readwrite', s => { s.put(doc); });
export const getPdf = vid => tx('pdfs', 'readonly', s => req(s.get(vid)));
export const putPdf = (vid, buf) => tx('pdfs', 'readwrite', s => { s.put(buf, vid); });
export async function getNotes(vid) {
  return (await tx('notes', 'readonly', s => req(s.get(vid)))) || { pages: {}, extra: [] };
}
export const putNotes = (vid, notes) => tx('notes', 'readwrite', s => { s.put(notes, vid); });

export async function deleteDoc(doc) {
  for (const v of doc.versions) {
    await tx('pdfs', 'readwrite', s => { s.delete(v.vid); });
    await tx('notes', 'readwrite', s => { s.delete(v.vid); });
  }
  await tx('docs', 'readwrite', s => { s.delete(doc.id); });
}

export async function deleteVersion(doc, vid) {
  await tx('pdfs', 'readwrite', s => { s.delete(vid); });
  await tx('notes', 'readwrite', s => { s.delete(vid); });
  doc.versions = doc.versions.filter(v => v.vid !== vid);
  await putDoc(doc);
}

// 保存領域を消されにくくする（ホーム画面に追加したときに効く）
export function persist() {
  try { navigator.storage?.persist?.(); } catch (e) { /* 対応していない */ }
}
