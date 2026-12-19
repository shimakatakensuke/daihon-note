// 台本ノート専用ファイル（.daihon）の書き出し・読み込み
// 並び: "DAIHON1\n"(8バイト) | 見出しの長さ(uint32 LE) | 見出し(JSON, UTF-8) | 版ごとのPDF… | 動画と音…
// 見出し: { name, current:版の番号, versions:[{label,date,hide,from:版の番号|null,notes,pdfLen}], media:[{id,type,name,len}] }
import * as db from './db.js';
import { toUrl } from './media.js';

const MAGIC = 'DAIHON1\n';

export async function isBundle(file) {
  return (await file.slice(0, 8).text()) === MAGIC;
}

// 選んだ版で使っている動画と音 → [{ id, blob, name }]
export async function mediaOf(vids) {
  const ids = new Set();
  for (const vid of vids) for (const list of Object.values((await db.getNotes(vid)).pages)) for (const it of list) if (it.f) ids.add(it.f);
  const out = [];
  for (const id of ids) { const m = await db.getMedia(id); if (m) out.push({ id, blob: m.blob, name: m.name }); }
  return out;
}

// vids に入っている版だけを書き出す。media は一緒に入れる動画と音
export async function packDoc(doc, vids, media = []) {
  const vs = doc.versions.filter(v => vids.includes(v.vid));
  const pdfs = [];
  const versions = [];
  for (const v of vs) {
    const pdf = await db.getPdf(v.vid);
    const from = vs.findIndex(x => x.vid === v.from);
    pdfs.push(pdf);
    versions.push({ label: v.label, date: v.date, hide: !!v.hide, from: from < 0 ? null : from, notes: await db.getNotes(v.vid), pdfLen: pdf.byteLength });
  }
  const current = Math.max(0, vs.findIndex(v => v.vid === doc.current));
  const head = new TextEncoder().encode(JSON.stringify({ name: doc.name, kind: doc.kind, paper: doc.paper, current, versions, media: media.map(m => ({ id: m.id, type: m.blob.type, name: m.name, len: m.blob.size })) }));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, head.length, true);
  return new Blob([MAGIC, len, head, ...pdfs, ...media.map(m => m.blob)], { type: 'application/octet-stream' });
}

// ---- 読み込み。人からもらうファイルなので、決まった形のものだけを通す ----
const num = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6;
const pos = v => num(v) && v > 0;
const str = (v, max) => String(v ?? '').slice(0, max);

function cleanItem(it, media) {
  if (!it || typeof it !== 'object') return null;
  const id = db.uid();
  const g = typeof it.g === 'string' ? { g: it.g.slice(0, 40) } : {};
  if (it.t === 'i') {
    if (![it.x, it.y].every(num) || !pos(it.w) || !pos(it.h)) return null;
    if (typeof it.src !== 'string' || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(it.src)) return null;
    return { t: 'i', id, x: it.x, y: it.y, w: it.w, h: it.h, src: it.src, ...(it.ph ? { ph: 1 } : {}), ...(typeof it.u === 'string' && it.u.length < 4000 && toUrl(it.u) ? { u: toUrl(it.u) } : {}), ...(media.has(it.f) ? { f: media.get(it.f).id, ft: media.get(it.f).type.startsWith('audio') ? 'a' : 'v', fn: media.get(it.f).name, ...(pos(it.ta) ? { ta: it.ta } : {}), ...(pos(it.tb) ? { tb: it.tb } : {}) } : {}), ...g };
  }
  const c = /^#[0-9a-f]{6}$/i.test(it.c) ? it.c : '#1b1b1b';
  if (it.t === 's') {
    if (!Array.isArray(it.p) || it.p.length < 2 || it.p.length % 2 || !it.p.every(num) || !pos(it.w)) return null;
    return { t: 's', id, k: it.k === 'hl' ? 'hl' : 'pen', c, w: it.w, p: it.p, ...g };
  }
  if (![it.x, it.y].every(num) || !pos(it.s)) return null;
  if (it.t === 'n') return { t: 'n', id, x: it.x, y: it.y, n: str(it.n, 100), c, s: it.s, ...(it.q ? { q: 1, m: str(it.m, 1000), ms: str(it.ms, 60) } : it.a ? { a: 1 } : {}), ...g };
  if (it.t === 'x') return { t: 'x', id, x: it.x, y: it.y, v: str(it.v, 20000), c, s: it.s, ...g };
  return null;
}

function cleanNotes(notes, nPages, media) {
  const inRange = i => Number.isInteger(i) && i >= 0 && i < nPages;
  const out = { pages: {}, extra: [], warn: {} };
  let dropped = 0;
  for (const [k, list] of Object.entries(notes?.pages || {})) {
    if (!Array.isArray(list)) continue;
    if (!inRange(+k)) { dropped += list.length; continue; }
    const ok = list.map(it => cleanItem(it, media)).filter(Boolean);
    dropped += list.length - ok.length;
    if (ok.length) out.pages[+k] = ok;
  }
  for (const k of ['extra', 'ins', 'order']) if (Array.isArray(notes?.[k])) out[k] = [...new Set(notes[k].filter(inRange))];
  for (const [k, list] of Object.entries(notes?.warn || {})) {
    if (!inRange(+k) || !Array.isArray(list)) continue;
    const ok = list.filter(b => b && [b.x, b.y, b.w, b.h].every(num)).map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    if (ok.length) out.warn[+k] = ok;
  }
  return { notes: out, dropped };
}

// 新しい台本として保存する（手元の台本は上書きしない）。countPages(buf) は PDF を開いてページ数を返す
export async function unpackDoc(file, countPages) {
  const broken = new Error('ファイルが壊れているか、途中までしか届いていません。もう一度送ってもらってください。');
  // 動画が入っていると大きいので、必要なところだけ読む
  if (file.size < 12) throw broken;
  const headLen = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true);
  let off = 12 + headLen;
  if (off > file.size) throw broken;
  let head;
  try { head = JSON.parse(await file.slice(12, off).text()); } catch (e) { throw broken; }
  const src = head?.versions;
  if (!Array.isArray(src) || !src.length) throw broken;

  let at = off + src.reduce((a, v) => a + (Number.isInteger(v?.pdfLen) ? v.pdfLen : 0), 0);
  const media = new Map();
  for (const m of Array.isArray(head.media) ? head.media : []) {
    if (!Number.isInteger(m?.len) || m.len < 0 || at + m.len > file.size) throw broken;
    if (typeof m.id === 'string' && /^(video|audio)\/[\w.+-]+$/.test(m.type)) media.set(m.id, { id: db.uid(), type: m.type, name: str(m.name, 200), blob: file.slice(at, at + m.len, m.type) });
    at += m.len;
  }

  const vids = src.map(() => db.uid());
  const parts = [];
  let dropped = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!Number.isInteger(v?.pdfLen) || v.pdfLen <= 0 || off + v.pdfLen > file.size) throw broken;
    const pdf = await file.slice(off, off + v.pdfLen).arrayBuffer();
    off += v.pdfLen;
    const pages = await countPages(pdf);
    const c = cleanNotes(v.notes, pages, media);
    dropped += c.dropped;
    const ver = { vid: vids[i], label: str(v.label, 200), date: num(v.date / 1e7) ? v.date : Date.now(), pages, hide: !!v.hide };
    if (Number.isInteger(v.from) && vids[v.from]) ver.from = vids[v.from];
    parts.push({ ver, pdf, notes: c.notes });
  }
  // 全部読めてから保存する
  for (const m of media.values()) await db.putMedia(m.id, m.blob, m.name);
  for (const p of parts) { await db.putPdf(p.ver.vid, p.pdf); await db.putNotes(p.ver.vid, p.notes); }
  const now = Date.now();
  const cur = parts[head.current] || parts[parts.length - 1];
  const doc = { id: db.uid(), name: str(head.name, 200) || '台本', created: now, updated: now, current: cur.ver.vid, versions: parts.map(p => p.ver) };
  if (head.kind === 'note') { doc.kind = 'note'; if (['plain', 'ruled', 'grid'].includes(head.paper)) doc.paper = head.paper; }
  return { doc, pdf: cur.pdf, dropped };
}
