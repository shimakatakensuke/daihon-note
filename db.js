// IndexedDB に台本・PDF・書き込みを保存する
// docs : { id, name, created, updated, versions:[{vid,label,date,pages}], current }
// pdfs : vid -> ArrayBuffer
// notes: vid -> { pages: { [pageIndex]: item[] }, extra: [pageIndex...], ins: [pageIndex...], order: [pageIndex...], toc: [{ v: タイトル, i: pageIndex }] }
//   pageIndex は PDF の中での番号。order は画面に並べる順番、ins はあとから入れたページ、extra は移す先がなかったページ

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
    await tx('notes', 'readwrite', s => { s.delete(v.vid); s.delete(READ + v.vid); });
  }
  await tx('notes', 'readwrite', s => { s.delete(SHELF + doc.id); s.delete(TIMES + doc.id); s.delete(PLANS + doc.id); });
  await tx('docs', 'readwrite', s => { s.delete(doc.id); });
}

export async function deleteVersion(doc, vid) {
  await tx('pdfs', 'readwrite', s => { s.delete(vid); });
  await tx('notes', 'readwrite', s => { s.delete(vid); s.delete(READ + vid); });
  doc.versions = doc.versions.filter(v => v.vid !== vid);
  await putDoc(doc);
}

// PDF と書き込みを同時に入れ替える（ページの追加・削除で番号がずれないように）
export async function putPdfNotes(vid, buf, notes) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(['pdfs', 'notes'], 'readwrite');
    t.objectStore('pdfs').put(buf, vid);
    t.objectStore('notes').put(notes, vid);
    t.oncomplete = () => resolve();
    t.onerror = t.onabort = () => reject(t.error);
  });
}

// 切り取ったもののリスト（台本ごと。どの版からも使える）
const SHELF = '__shelf:';
export const getShelf = async id => (await tx('notes', 'readonly', s => req(s.get(SHELF + id)))) || [];
export const putShelf = (id, list) => tx('notes', 'readwrite', s => { s.put(list, SHELF + id); });

// タイムテーブル（台本ごと。中身の形は times.js）
const TIMES = '__times:';
export const getTimes = async id => (await tx('notes', 'readonly', s => req(s.get(TIMES + id)))) || [];
export const putTimes = (id, list) => tx('notes', 'readwrite', s => { s.put(list, TIMES + id); });
// 仕込図（形はタイムテーブルと同じ）
const PLANS = '__plans:';
export const getPlans = async id => (await tx('notes', 'readonly', s => req(s.get(PLANS + id)))) || [];
export const putPlans = (id, list) => tx('notes', 'readwrite', s => { s.put(list, PLANS + id); });

// いつも使う記号（全部の台本で共通）
const SYMBOLS = '__symbols';
export const getSymbols = async () => (await tx('notes', 'readonly', s => req(s.get(SYMBOLS)))) || [];
export const putSymbols = list => tx('notes', 'readwrite', s => { s.put(list, SYMBOLS); });

// 動画と音の番号に付ける名前の言葉（全部の台本で共通）
const NAMES = '__names';
export const getNames = async () => (await tx('notes', 'readonly', s => req(s.get(NAMES)))) || [];
export const putNames = list => tx('notes', 'readwrite', s => { s.put(list, NAMES); });

// 音の波形（全部の台本で共通。形は wave.js）
const WAVES = '__waves';
export const getWaves = async () => (await tx('notes', 'readonly', s => req(s.get(WAVES)))) || [];
export const putWaves = list => tx('notes', 'readwrite', s => { s.put(list, WAVES); });

// 読み取りで直した言葉と、その字の形（全部の台本で共通）
const WORDS = '__words';
// 保存ボタンの保存先フォルダ（フォルダを選べるブラウザだけ）
const SAVEDIR = '__saveDir';
export const getSaveDir = () => tx('notes', 'readonly', s => req(s.get(SAVEDIR)));
export const putSaveDir = h => tx('notes', 'readwrite', s => { s.put(h, SAVEDIR); });
export const getWords = async () => (await tx('notes', 'readonly', s => req(s.get(WORDS)))) || [];
export const putWords = list => tx('notes', 'readwrite', s => { s.put(list, WORDS); });

// 絵から読んだ、ページの文字（検索用）。{ ページの目印: [{ s, x, y, w, h }] }
const READ = '__read:';
export const getRead = async vid => (await tx('notes', 'readonly', s => req(s.get(READ + vid))))?.read;
export const putRead = (vid, read) => tx('notes', 'readwrite', s => { s.put({ read }, READ + vid); });

// 動画と音（PDF と同じ場所に、名前を分けて入れる）。{ blob, name, at }
const MEDIA = 'media:';
export const putMedia = (id, blob, name) => tx('pdfs', 'readwrite', s => { s.put({ blob, name, at: Date.now() }, MEDIA + id); });
// コピーを残さない動画と音。選んだファイルをそのまま使い、アプリを閉じると忘れる。id -> { blob, name }
const held = new Map();
export const holdMedia = (id, blob, name) => { held.set(id, { blob, name }); };
export const isHeld = id => held.has(id);
export const getMedia = async id => held.get(id) || tx('pdfs', 'readonly', s => req(s.get(MEDIA + id)));
const mediaKeys = async () => (await tx('pdfs', 'readonly', s => req(s.getAllKeys()))).filter(k => String(k).startsWith(MEDIA));
async function usedKeys() {
  const used = new Set();
  for (const d of await listDocs()) {
    for (const v of d.versions) for (const list of Object.values((await getNotes(v.vid)).pages)) for (const it of list) if (it.f) used.add(MEDIA + it.f);
    for (const e of await getShelf(d.id)) for (const it of e.items) if (it.f) used.add(MEDIA + it.f);
  }
  return used;
}
// 手元で使える動画と音（コピーと、いま選んであるもの）→ [{ id, name, size }]
export const reachable = async () => [...[...held].map(([id, m]) => ({ id, name: m.name || '', size: m.blob.size })), ...await listMedia()];
// アプリの中にコピーがある動画と音の一覧 → [{ id, name, size, used: どれかの台本で使っているか }]
export async function listMedia() {
  const keys = await mediaKeys(), used = keys.length ? await usedKeys() : null, out = [];
  for (const k of keys) { const m = await tx('pdfs', 'readonly', s => req(s.get(k))); if (m?.blob) out.push({ id: k.slice(MEDIA.length), name: m.name || '', size: m.blob.size, used: used.has(k) }); }
  return out;
}
// 残しておく動画と音の番号。ファイルに保存した台本のものは、台本を消しても残し、そのファイルを開いたときに自動でつなぐ
const KEPT = '__keptMedia';
const getKept = async () => new Set((await tx('notes', 'readonly', s => req(s.get(KEPT)))) || []);
export async function keepMedia(ids) {
  if (!ids.length) return;
  const set = await getKept();
  for (const id of ids) set.add(id);
  await tx('notes', 'readwrite', s => { s.put([...set], KEPT); });
}
export const deleteMedia = ids => tx('pdfs', 'readwrite', s => { for (const id of ids) s.delete(MEDIA + id); });
// 残すのをやめる。使っている台本がなければ、次の cleanMedia で消える
export async function unkeepMedia(ids) {
  const set = await getKept();
  for (const id of ids) set.delete(id);
  await tx('notes', 'readwrite', s => { s.put([...set], KEPT); });
}
// どの台本の、どの版からも使われていない動画と音を消す。入れたばかり（minAge ミリ秒以内）のものと、残しておくものは消さない
export async function cleanMedia(minAge) {
  const keys = await mediaKeys();
  if (!keys.length) return;
  const used = await usedKeys(), kept = await getKept();
  for (const k of keys) {
    if (used.has(k) || kept.has(k.slice(MEDIA.length))) continue;
    const m = await tx('pdfs', 'readonly', s => req(s.get(k)));
    if (Date.now() - (m?.at || 0) >= minAge) await tx('pdfs', 'readwrite', s => { s.delete(k); });
  }
}

// 保存領域を消されにくくする（ホーム画面に追加したときに効く）
export function persist() {
  try { navigator.storage?.persist?.(); } catch (e) { /* 対応していない */ }
}
