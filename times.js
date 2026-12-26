// タイムテーブルと仕込図。台本ごとに覚え、上の帯のボタンですぐ開く
// 1件: { id, k:'pic'|'file', label:付けた名前（仕込図だけ）, name, size, type:'pdf'|'img', blob }
//   pic: 写真・スクショ・カメラの絵。保存するファイル（.ks）の中にも入る
//   file: 選んだファイル。.ks には名前と大きさだけを入れる（リンク）。blob はこの端末ですぐ開くための控えで、別の端末では null になる
import * as db from './db.js';
import { openPdf, renderPage, renderPart } from './lib.js';
import { isZip, readZip } from './zip.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const same = (a, b) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
const base = name => name.split('/').pop();
const KINDS = ['照明', '音響', '映像', '舞台'];

// hooks: { word:画面の呼び名, box:画面の id, pre:中の部品の id の頭, get, put:保存（db.js）, names:名前を付けて切り替えられるか,
//          btn, ask, closeDlg, say, busy, isPdf, isPic, toPic(file) → Blob, changed() }
export function initBoard(hooks) {
const $ = id => document.getElementById(hooks.pre + id), scr = document.getElementById(hooks.box), title = e => e.label || e.name;

let list = [], doc = null;
let gen = 0, zoom = 1, pages = [], pdfs = [], urls = [], io = null, queue = Promise.resolve();
const seen = new Map(); // 台本ごとの、前に見ていた所 { zoom, x, y }

{
  scr.querySelector('h1').textContent = hooks.word;
  hooks.btn.onclick = () => (list.length ? open() : choose());
  $('Close').onclick = close;
  $('Add').onclick = () => choose();
  $('Minus').onclick = () => zoomTo(zoom / 1.25);
  $('Plus').onclick = () => zoomTo(zoom * 1.25);
  $('Fit').onclick = () => zoomTo(1);
  const box = $('Box');
  box.addEventListener('scroll', later, { passive: true });
  let pinch = null;
  const two = e => { const [a, b] = e.touches; return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; };
  box.addEventListener('touchstart', e => { if (e.touches.length === 2) { e.preventDefault(); pinch = { ...two(e), zoom }; } }, { passive: false });
  box.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const t = two(e);
    zoomTo(pinch.zoom * t.d / pinch.d, t.x, t.y);
    box.scrollLeft -= t.x - pinch.x; box.scrollTop -= t.y - pinch.y;
    pinch.x = t.x; pinch.y = t.y;
  }, { passive: false });
  for (const n of ['touchend', 'touchcancel']) box.addEventListener(n, e => { if (e.touches.length < 2) pinch = null; });
  box.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); zoomTo(zoom * Math.exp(-e.deltaY / 300), e.clientX, e.clientY); }, { passive: false });
}
async function load(docId) {
  if (doc !== docId) close();
  doc = docId; list = [];
  const v = await hooks.get(docId);
  if (doc === docId) list = v;
}
const save = async () => { await hooks.put(doc, list); };

// ---- 選ぶ ----
// old: 入れ替えるもの
async function choose(old) {
  const box = el('div', 'choices');
  const add = (kind, title, note, set) => {
    const l = el('label', 'btn two', title), f = el('input');
    f.type = 'file'; f.hidden = true; Object.assign(f, set);
    if (set.capture) f.setAttribute('capture', set.capture);
    f.onchange = () => { if (f.files.length) hooks.closeDlg({ kind, files: [...f.files] }); };
    l.append(el('small', '', note), f);
    box.append(l);
  };
  const many = !old;
  add('file', 'ファイルから', 'PDFか画像。保存するときは、ファイルの名前だけを入れます（リンク）', { accept: 'application/pdf,.pdf,image/*', multiple: many });
  if (!old) {
    add('pic', '写真から', '保存するときに、絵も一緒に入ります', { accept: 'image/*', multiple: true });
    add('shot', 'スクショから', '写真の「スクリーンショット」から選びます。絵も一緒に保存します', { accept: 'image/*', multiple: true });
    add('cam', 'カメラで撮る', '撮った写真も一緒に保存します', { accept: 'image/*', capture: 'environment' });
  }
  const r = await hooks.ask(old ? `「${title(old)}」の新しいファイルを選んでください。` : `${hooks.word}を、どこから入れますか？`, [{ label: 'やめる', value: null }], { body: box });
  if (r) await take(r.kind, r.files, old);
}
async function take(kind, files, old) {
  const id = doc, got = [], bad = [];
  hooks.busy(`${hooks.word}を読み込んでいます…`, 0.5);
  try {
    for (const f of files) {
      const pdf = hooks.isPdf(f);
      if (!pdf && !hooks.isPic(f)) { bad.push(`「${f.name}」は開けない形式です。Excel や Word は、先に PDF にしてください。`); continue; }
      try {
        if (kind === 'file') {
          if (pdf) (await openPdf(await f.arrayBuffer())).destroy(); // 開けるかを確かめる
          got.push({ id: db.uid(), k: 'file', name: f.name.slice(0, 200), size: f.size, type: pdf ? 'pdf' : 'img', blob: new Blob([await f.arrayBuffer()], { type: f.type || (pdf ? 'application/pdf' : '') }) });
        } else {
          const d = new Date(), blob = await hooks.toPic(f), word = { pic: '写真', shot: 'スクショ', cam: 'カメラ' }[kind];
          got.push({ id: db.uid(), k: 'pic', name: `${word} ${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`, size: blob.size, type: 'img', blob });
        }
      } catch (e) { console.error(e); bad.push(`「${f.name}」を開けませんでした。${/password/i.test(e?.name + e?.message) ? 'パスワードの付いた PDF は使えません。' : ''}`); }
    }
    if (doc !== id) return;
    if (got.length) {
      list = old ? list.map(e => (e.id === old.id ? { ...got[0], id: old.id, ...(old.label ? { label: old.label } : {}) } : e)) : [...list, ...got];
      await save();
      hooks.changed();
    }
  } catch (e) { console.error(e); bad.push(e?.name === 'QuotaExceededError' ? 'iPadの空きが足りず、入れられませんでした。' : '入れられませんでした。'); } finally { hooks.busy(false); }
  if (got.length) await open(old ? null : got[0].id);
  if (bad.length) hooks.say(bad.join('\n'));
}
async function drop(e) {
  if (!await hooks.ask(`「${title(e)}」を${hooks.word}から外します。${e.k === 'pic' ? 'この絵は元に戻せません。' : '元のファイルは消えません。'}`, [{ label: 'やめる', value: false }, { label: '外す', value: true, primary: true }])) return;
  list = list.filter(v => v.id !== e.id);
  await save();
  hooks.changed();
  if (list.length) open(); else close();
}

async function rename(e) {
  const box = el('div', 'tt-kinds');
  for (const k of KINDS) { const b = el('button', 'btn', k); b.onclick = () => hooks.closeDlg(k); box.append(b); }
  const v = await hooks.ask('名前を選ぶか、入れてください。', [{ label: 'やめる', value: null }, { label: '決定', value: '__input', primary: true }], { input: title(e), body: box });
  if (v === null || !v.trim()) return;
  list = list.map(o => (o.id === e.id ? { ...o, label: v.trim().slice(0, 60) } : o));
  await save();
  hooks.changed();
  open();
}

// ---- 見る ----
function close() {
  if (scr.hidden) return;
  const b = $('Box');
  seen.set(doc, { zoom, x: b.scrollLeft, y: b.scrollTop });
  scr.hidden = true;
  hooks.btn.classList.remove('on');
  clear();
}
function clear() {
  gen++;
  io?.disconnect(); io = null;
  for (const p of pdfs) p.destroy();
  for (const u of urls) URL.revokeObjectURL(u);
  for (const p of pages) for (const c of p.el.querySelectorAll('canvas')) c.width = c.height = 0;
  pages = []; pdfs = []; urls = [];
  $('In').textContent = '';
}
// to: 見せたいもの。なければ、前に見ていた所
async function open(to) {
  if (!scr.hidden) { const b = $('Box'); seen.set(doc, { zoom, x: b.scrollLeft, y: b.scrollTop }); }
  clear();
  const me = gen, inner = $('In'), box = $('Box'), at = seen.get(doc);
  scr.hidden = false;
  hooks.btn.classList.add('on');
  io = new IntersectionObserver(es => { for (const e of es) { const p = pages.find(v => v.el === e.target); if (p) { p.near = e.isIntersecting; if (p.near) { draw(p); later(); } else free(p); } } }, { root: box, rootMargin: '60% 0px' });
  zoom = at?.zoom || 1; size();
  const tabs = $('Tabs');
  tabs.hidden = !hooks.names || list.length < 2; // 2枚以上あれば、名前を押してすぐ切り替える
  tabs.replaceChildren(...list.map(e => { const b = el('button', 'btn', title(e)); b.onclick = () => { box.scrollTop = [...inner.children].find(v => v.dataset.id === e.id)?.offsetTop || 0; }; return b; }));
  for (const e of list) {
    const sec = el('section', 'tt-one'), cap = el('div', 'tt-cap'), x = el('button', 'btn', '外す');
    sec.dataset.id = e.id;
    x.onclick = () => drop(e);
    cap.append(el('b', '', title(e)));
    if (hooks.names) { const n = el('button', 'btn', '名前'); n.onclick = () => rename(e); cap.append(n); }
    if (e.k === 'file') { const c = el('button', 'btn', '選び直す'); c.onclick = () => choose(e); cap.append(c); }
    cap.append(x);
    sec.append(cap); inner.append(sec);
    if (!e.blob) { sec.append(el('p', 'tt-lack', 'このファイルは、この端末でまだ選ばれていません。「選び直す」で選ぶと見られます。')); continue; }
    try {
      if (e.type === 'pdf') {
        const pdf = await openPdf(await e.blob.arrayBuffer());
        if (me !== gen) { pdf.destroy(); return; }
        pdfs.push(pdf);
        for (let i = 1; i <= pdf.numPages; i++) {
          const pg = await pdf.getPage(i), v = pg.getViewport({ scale: 1 }), d = el('div', 'tt-page');
          if (me !== gen) return;
          d.style.aspectRatio = `${v.width} / ${v.height}`;
          sec.append(d);
          pages.push({ el: d, pg, w: v.width, h: v.height });
          io.observe(d);
        }
      } else {
        const img = new Image(), u = URL.createObjectURL(e.blob);
        urls.push(u); img.src = u; img.alt = e.name; img.className = 'tt-page'; img.draggable = false;
        await img.decode();
        if (me !== gen) return;
        sec.append(img);
      }
    } catch (err) { if (me !== gen) return; console.error(err); sec.append(el('p', 'tt-lack', 'このファイルは開けませんでした。選び直してください。')); }
  }
  if (to) box.scrollTop = [...inner.children].find(s => s.dataset.id === to)?.offsetTop || 0;
  else if (at) { box.scrollLeft = at.x; box.scrollTop = at.y; }
}
function size() {
  $('In').style.width = `${zoom * 100}%`;
  $('Fit').textContent = `${Math.round(zoom * 100)}%`;
}
let timer = null;
function later() { clearTimeout(timer); timer = setTimeout(() => { for (const p of pages) if (p.near) { draw(p); sharp(p); } }, 200); }
// (cx, cy) の下にあるものが、そのまま指の下に残るように大きさを変える
function zoomTo(z, cx, cy) {
  const box = $('Box'), r = box.getBoundingClientRect(), inner = $('In'), old = zoom;
  zoom = Math.max(0.3, Math.min(6, z));
  if (Math.abs(zoom - 1) < 0.02) zoom = 1;
  const px = (cx ?? r.left + r.width / 2) - r.left, py = (cy ?? r.top + r.height / 2) - r.top, was = inner.getBoundingClientRect(), left = was.left - r.left, top = was.top - r.top;
  size();
  const f = zoom / old, now = inner.getBoundingClientRect();
  box.scrollLeft += (now.left - r.left) - (px - (px - left) * f);
  box.scrollTop += (now.top - r.top) - (py - (py - top) * f);
  later(); // 広げたら、細かく描き直す
}
function free(p) { for (const c of p.el.querySelectorAll('canvas')) { c.width = c.height = 0; c.remove(); } p.k = 0; p.part = ''; }
function draw(p) {
  const me = gen;
  queue = queue.then(async () => {
    if (me !== gen || !p.near) return;
    const most = Math.sqrt(12e6 / (p.w * p.h)), k = Math.min(most, Math.max(1, p.el.clientWidth * Math.min(3, devicePixelRatio || 1) / p.w));
    if (p.k && k < p.k * 1.2) return;
    const c = await renderPage(p.pg, document.createElement('canvas'), k, true);
    if (me !== gen || !p.near) { c.width = c.height = 0; return; }
    free(p);
    p.k = k; p.el.append(c);
  }).catch(err => { if (me === gen) console.error(err); });
}

// ページ全体を細かく描くとメモリーが足りないほど広げたときは、見えている所だけを、画面と同じ細かさで重ねて描く
function sharp(p) {
  const me = gen;
  queue = queue.then(async () => {
    if (me !== gen || !p.near) return;
    const old = p.el.querySelector('.tt-part'), v = $('Box').getBoundingClientRect(), r = p.el.getBoundingClientRect(), k = r.width * Math.min(3, devicePixelRatio || 1) / p.w, f = k * p.w / r.width;
    const x0 = Math.max(v.left, r.left) - r.left, y0 = Math.max(v.top, r.top) - r.top, w = Math.min(v.right, r.right) - r.left - x0, h = Math.min(v.bottom, r.bottom) - r.top - y0;
    if (!p.k || k < p.k * 1.2 || w < 2 || h < 2) { if (old) { old.width = old.height = 0; old.remove(); p.part = ''; } return; }
    const key = [k, x0, y0, w, h].map(n => Math.round(n * 10)).join();
    if (p.part === key) return;
    const c = await renderPart(p.pg, k, x0 * f, y0 * f, w * f, h * f);
    if (me !== gen || !p.near) { c.width = c.height = 0; return; }
    if (old) { old.width = old.height = 0; old.remove(); }
    c.className = 'tt-part';
    Object.assign(c.style, { left: `${x0 / r.width * 100}%`, top: `${y0 / r.height * 100}%`, width: `${w / r.width * 100}%`, height: `${h / r.height * 100}%` });
    p.part = key; p.el.append(c);
  }).catch(err => { if (me === gen) console.error(err); });
}

// ---- 保存したファイルを開いたとき、リンクのファイルをつなぐ ----
// files: 選ばれたファイル（zip の中も見る）、fresh: 同じ名前のものがあれば新しいほうに替える（フォルダから開いたとき） → つないだ数
async function link(files, fresh) {
  const id = doc, want = list.filter(e => e.k === 'file' && (fresh || !e.blob));
  if (!want.length || !files?.length) return 0;
  const all = [];
  for (const f of files) {
    if (await isZip(f)) { for (const v of await readZip(f)) all.push({ name: base(v.name), size: null, read: v.read }); } else all.push({ name: f.name, size: f.size, read: () => f });
  }
  let n = 0;
  for (const e of want) {
    const hits = all.filter(v => same(v.name, e.name)), hit = hits.find(v => v.size === e.size) || hits[0] || (!e.blob && all.find(v => v.size === e.size));
    if (!hit) continue;
    const raw = await hit.read(), blob = new Blob([await raw.arrayBuffer()], { type: e.type === 'pdf' ? 'application/pdf' : raw.type });
    e.blob = blob; e.size = blob.size; n++;
  }
  if (n && doc === id) await save();
  return n;
}
// zip に一緒に入れるファイル → [{ name, blob }]
const linked = () => list.filter(e => e.k === 'file' && e.blob).map(e => ({ name: e.name, blob: e.blob }));
return { load, close, link, linked };
}
