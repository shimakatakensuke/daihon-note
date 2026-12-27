// 保存した台本のファイル（.ks。前は .daihon）の書き出し・読み込み。見分けるのは拡張子ではなく、先頭の8バイト
// 並び: "DAIHON1\n"(8バイト) | 見出しの長さ(uint32 LE) | 見出し(JSON, UTF-8) | 版ごとのPDF… | タイムテーブルの絵… | 仕込図の絵…
// 前の形のファイルには、最後に動画と音の中身（見出しの media）も入っている。読み込みだけ対応する
// 見出し: { name, id:同じ台本か見分ける番号, updated:最後に書いた時刻, current:版の番号, versions:[{label,date,hide,from:版の番号|null,notes,pdfLen}], media:[{id,type,name,len}], times:[{k:'pic',name,type,len} か {k:'file',name,type,size}], plans:[times と同じ形で、label もある] }
import * as db from './db.js';
import { toUrl } from './media.js';
import { isQ } from './q.js';

const MAGIC = 'DAIHON1\n';

export async function isBundle(file) {
  return (await file.slice(0, 8).text()) === MAGIC;
}

// 台本で使っている動画と音の一覧 → [{ f, ft, fn: ファイル名, fz: 大きさ, have: この端末に中身があるか }]
export async function usedMedia(vids) {
  const out = new Map();
  for (const vid of vids) for (const list of Object.values((await db.getNotes(vid)).pages)) for (const it of list) if (it.f && !out.has(it.f)) out.set(it.f, { f: it.f, ft: it.ft, fn: it.fn || '', fz: it.fz });
  for (const m of out.values()) { const b = await db.getMedia(m.f); m.have = !!b; if (b) m.fz = b.blob.size; }
  return [...out.values()];
}

// 中身のない動画・音に、この端末にある同じもの（名前と大きさが同じ）をつなぐ。別の台本で取り込んだものも使える
export async function linkLocal(vids) {
  const lack = (await usedMedia(vids)).filter(m => !m.have && m.fn && m.fz);
  if (!lack.length) return;
  const local = await db.reachable(), to = new Map();
  for (const m of lack) { const hit = local.find(v => v.size === m.fz && v.name.normalize('NFC') === m.fn.normalize('NFC')); if (hit) to.set(m.f, hit.id); }
  if (!to.size) return;
  for (const vid of vids) {
    const notes = await db.getNotes(vid);
    let n = 0;
    for (const list of Object.values(notes.pages)) for (const it of list) if (to.has(it.f)) { it.f = to.get(it.f); n++; }
    if (n) await db.putNotes(vid, notes);
  }
}

// vids に入っている版だけを書き出す。動画と音は中身を入れず、番号・名前・大きさだけを書き込みに残す
export async function packDoc(doc, vids, name = doc.name) {
  const media = await usedMedia(vids), size = new Map(media.map(m => [m.f, m.fz]));
  await db.keepMedia(media.filter(m => m.have).map(m => m.f)); // このファイルを開き直したときのために、端末に残しておく
  const vs = doc.versions.filter(v => vids.includes(v.vid));
  const pdfs = [];
  const versions = [];
  for (const v of vs) {
    const pdf = await db.getPdf(v.vid), notes = await db.getNotes(v.vid);
    for (const list of Object.values(notes.pages)) for (const it of list) if (it.f && size.get(it.f)) it.fz = size.get(it.f);
    const from = vs.findIndex(x => x.vid === v.from);
    pdfs.push(pdf);
    versions.push({ label: v.label, date: v.date, hide: !!v.hide, from: from < 0 ? null : from, notes, pdfLen: pdf.byteLength });
  }
  const times = (await db.getTimes(doc.id)).filter(e => e.k === 'file' || e.blob), plans = (await db.getPlans(doc.id)).filter(e => e.k === 'file' || e.blob), pics = [...times, ...plans].filter(e => e.k === 'pic');
  const brief = list => list.map(e => ({ ...(e.label ? { label: e.label } : {}), ...(e.k === 'pic' ? { k: 'pic', name: e.name, type: e.blob.type, len: e.blob.size } : { k: 'file', name: e.name, type: e.type, size: e.size }) }));
  const current = Math.max(0, vs.findIndex(v => v.vid === doc.current));
  const head = new TextEncoder().encode(JSON.stringify({ name, id: doc.src || doc.id, updated: doc.updated, kind: doc.kind, paper: doc.paper, current, versions, ...(times.length ? { times: brief(times) } : {}), ...(plans.length ? { plans: brief(plans) } : {}) }));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, head.length, true);
  return new Blob([MAGIC, len, head, ...pdfs, ...pics.map(e => e.blob)], { type: 'application/octet-stream' });
}

// ---- 読み込み。人からもらうファイルなので、決まった形のものだけを通す ----
const num = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6;
const pos = v => num(v) && v > 0;
const str = (v, max) => String(v ?? '').slice(0, max);

// 中身の入っていない動画・音。番号はそのまま残すので、同じ端末で開き直したときや、もう一度受け取ったときは、つなぎ直さずに再生できる
const mediaRef = it => ({ f: it.f, ft: it.ft, fn: str(it.fn, 200), ...(Number.isInteger(it.fz) && it.fz > 0 ? { fz: it.fz } : {}) });

// 動画の覚えた位置と、ボタンの出し方
function cleanMarks(it) {
  const mk = (Array.isArray(it.mk) ? it.mk : []).filter(m => m && num(m.t) && m.t >= 0).slice(0, 200).map(m => ({ t: m.t, ...(typeof m.n === 'string' && m.n.trim() ? { n: str(m.n, 60) } : {}) }));
  return mk.length ? { mk, ...(it.mn ? { mn: 1 } : {}), ...(it.mv ? { mv: 1 } : {}) } : {};
}

function cleanItem(it, media) {
  if (!it || typeof it !== 'object') return null;
  const id = db.uid();
  const g = { ...(typeof it.g === 'string' ? { g: it.g.slice(0, 40) } : {}), ...(it.t !== 's' && num(it.ro) && it.ro > 0 && it.ro < 360 ? { ro: it.ro } : {}) };
  if (it.t === 'i') {
    if (![it.x, it.y].every(num) || !pos(it.w) || !pos(it.h)) return null;
    if (typeof it.src !== 'string' || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(it.src)) return null;
    const m = media.get(it.f), file = m ? { f: m.id, ft: m.type.startsWith('audio') ? 'a' : 'v', fn: m.name, fz: m.blob.size }
      : /^[a-z0-9]{6,40}$/.test(it.f) && ['v', 'a'].includes(it.ft) ? mediaRef(it) : null;
    return { t: 'i', id, x: it.x, y: it.y, w: it.w, h: it.h, src: it.src, ...(it.ph ? { ph: 1 } : {}), ...(it.lk ? { lk: 1 } : {}), ...(it.ln && typeof it.u === 'string' && it.u.length < 4000 && toUrl(it.u) ? { ln: str(it.ln, 200) || 'リンク' } : {}), ...(typeof it.u === 'string' && it.u.length < 4000 && toUrl(it.u) ? { u: toUrl(it.u) } : {}), ...(file ? { ...file, ...(pos(it.ta) ? { ta: it.ta } : {}), ...(pos(it.tb) ? { tb: it.tb } : {}), ...cleanMarks(it) } : {}), ...g };
  }
  const c = /^#[0-9a-f]{6}$/i.test(it.c) ? it.c : '#1b1b1b';
  if (it.t === 's') {
    if (!Array.isArray(it.p) || it.p.length < 2 || it.p.length % 2 || !it.p.every(num) || !pos(it.w)) return null;
    return { t: 's', id, k: it.k === 'hl' ? 'hl' : 'pen', c, w: it.w, p: it.p, ...g };
  }
  if (it.t === 'b') return [it.x, it.y].every(num) && pos(it.w) && pos(it.h) ? { t: 'b', id, x: it.x, y: it.y, w: it.w, h: it.h, c, ...g } : null;
  if (![it.x, it.y].every(num) || !pos(it.s)) return null;
  if (it.t === 'n') return { t: 'n', id, x: it.x, y: it.y, n: str(it.n, 100), c, s: it.s, ...(it.q ? { q: 1 } : it.a ? { a: 1 } : {}), ...(isQ(it) ? { m: str(it.m, 1000), ms: str(it.ms, 60) } : {}), ...g };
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
  if (Array.isArray(notes?.toc)) out.toc = notes.toc.filter(e => e && inRange(e.i) && str(e.v, 100).trim()).slice(0, 500).map(e => ({ v: str(e.v, 100), i: e.i }));
  if (notes?.on && typeof notes.on === 'object') { // 本番の時間（直した時間と、ずれ）
    const key = k => typeof k === 'string' && /^\d+_-?\d+$/.test(k) && inRange(parseInt(k, 10)), min = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    out.on = { fix: Object.fromEntries(Object.entries(notes.on.fix || {}).filter(([k, v]) => key(k) && min(v, -1, 2880)).slice(0, 1000)),
      sh: (Array.isArray(notes.on.sh) ? notes.on.sh : []).filter(e => e && key(e.k) && min(e.d, -2880, 2880)).slice(0, 1000).map(e => ({ k: e.k, d: e.d })), at: Number.isFinite(notes.on.at) ? notes.on.at : 0 };
  }
  for (const [k, list] of Object.entries(notes?.warn || {})) {
    if (!inRange(+k) || !Array.isArray(list)) continue;
    const ok = list.filter(b => b && [b.x, b.y, b.w, b.h].every(num)).map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    if (ok.length) out.warn[+k] = ok;
  }
  return { notes: out, dropped };
}

const docId = v => (typeof v === 'string' && /^[a-z0-9]{6,40}$/.test(v) ? v : null);
// 開く前に、どの台本のファイルかだけを見る → { id, updated }。前の形のファイルには入っていない（null）
export async function peekDoc(file) {
  try {
    const len = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true), h = JSON.parse(await file.slice(12, 12 + len).text());
    return docId(h.id) && Number.isFinite(h.updated) ? { id: h.id, updated: h.updated } : null;
  } catch (e) { return null; }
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

  // タイムテーブルと仕込図。絵は中身も入っている。ファイルは名前だけなので、この端末に同じものがあればつなぐ
  const boards = { times: [], plans: [] };
  for (const [kind, out] of Object.entries(boards)) for (const e of Array.isArray(head[kind]) ? head[kind].slice(0, 100) : []) {
    const label = str(e?.label, 60), more = label ? { label } : {};
    if (e?.k === 'pic') {
      if (!Number.isInteger(e.len) || e.len < 0 || at + e.len > file.size) throw broken;
      if (/^image\/(jpeg|png)$/.test(e.type)) out.push({ id: db.uid(), k: 'pic', name: str(e.name, 200), ...more, size: e.len, type: 'img', blob: new Blob([await file.slice(at, at + e.len).arrayBuffer()], { type: e.type }) });
      at += e.len;
    } else if (e?.k === 'file' && ['pdf', 'img'].includes(e.type)) out.push({ id: db.uid(), k: 'file', name: str(e.name, 200), ...more, size: pos(e.size) ? e.size : 0, type: e.type, blob: null });
  }
  const { times, plans } = boards, lack = [...times, ...plans].filter(e => !e.blob);
  if (lack.length) {
    const local = (await Promise.all((await db.listDocs()).flatMap(d => [db.getTimes(d.id), db.getPlans(d.id)]))).flat();
    for (const e of lack) e.blob = local.find(v => v.k === 'file' && v.blob && v.size === e.size && v.name.normalize('NFC') === e.name.normalize('NFC'))?.blob || null;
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
  if (docId(head.id)) { doc.src = head.id; doc.fileAt = Number.isFinite(head.updated) ? head.updated : 0; } // どのファイルから来たか
  if (times.length) await db.putTimes(doc.id, times);
  if (plans.length) await db.putPlans(doc.id, plans);
  if (head.kind === 'note') { doc.kind = 'note'; if (['plain', 'ruled', 'grid'].includes(head.paper)) doc.paper = head.paper; }
  return { doc, pdf: cur.pdf, dropped };
}
