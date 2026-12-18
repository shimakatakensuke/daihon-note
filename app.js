import * as db from './db.js';
import { openPdf, renderPage } from './lib.js';
import * as ink from './ink.js';
import { readPageAnnots, countAnnots, exportPdf, appendPages } from './io.js';
import * as mig from './migrate.js';
import { isBundle, packDoc, unpackDoc } from './bundle.js';

const $ = id => document.getElementById(id);
const st = {
  doc: null, ver: null, pdf: null, buf: null, notes: null, sizes: [],
  zoom: 1, tool: 'pen', color: '#1b1b1b', wi: 1, numNext: 1, penOnly: true,
  sel: null, undo: [], redo: [], pageEls: [],
};

// ---------------- 共通 UI ----------------
function ask(msg, buttons, opt = {}) {
  return new Promise(resolve => {
    $('dlgMsg').textContent = msg;
    const inp = $('dlgInput');
    inp.hidden = !('input' in opt);
    inp.value = opt.input ?? '';
    inp.inputMode = opt.numeric ? 'numeric' : 'text';
    const body = $('dlgBody');
    body.textContent = '';
    if (opt.body) body.appendChild(opt.body);
    const bb = $('dlgBtns');
    bb.textContent = '';
    const done = v => { $('dlg').hidden = true; resolve(v); };
    for (const b of buttons) {
      const e = document.createElement('button');
      e.className = 'btn' + (b.primary ? ' primary' : '');
      e.textContent = b.label;
      e.onclick = () => done(b.value === '__input' ? inp.value : b.value);
      bb.appendChild(e);
    }
    inp.onkeydown = e => { if (e.key === 'Enter') { const p = buttons.find(b => b.primary); if (p) done(p.value === '__input' ? inp.value : p.value); } };
    $('dlg').hidden = false;
    if (!inp.hidden) setTimeout(() => inp.focus(), 50);
    st.closeDlg = done;
  });
}
const say = msg => ask(msg, [{ label: 'OK', value: true, primary: true }]);
function busy(msg, frac) {
  if (msg === false) { $('busy').hidden = true; return; }
  $('busy').hidden = false;
  if (msg) $('busyMsg').textContent = msg;
  $('busyBar').style.width = `${Math.round((frac || 0) * 100)}%`;
}
const tick = () => new Promise(r => setTimeout(r, 0));
const show = id => { for (const s of ['home', 'viewer', 'review']) $(s).hidden = s !== id; };
const fmtDate = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const stem = name => name.replace(/\.pdf$/i, '');

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem('daihon-prefs') || '{}');
    Object.assign(st, { tool: p.tool || 'pen', color: p.color || '#1b1b1b', wi: p.wi ?? 1, penOnly: p.penOnly ?? true });
  } catch (e) { /* 使えない環境 */ }
}
function savePrefs() {
  try { localStorage.setItem('daihon-prefs', JSON.stringify({ tool: st.tool, color: st.color, wi: st.wi, penOnly: st.penOnly })); } catch (e) { /* 使えない環境 */ }
}

// ---------------- ホーム ----------------
async function renderHome() {
  show('home');
  const docs = await db.listDocs();
  $('empty').hidden = docs.length > 0;
  const ul = $('docList');
  ul.textContent = '';
  for (const d of docs) {
    const li = document.createElement('li');
    li.className = 'doc-card';
    const v = d.versions.find(x => x.vid === d.current);
    li.innerHTML = `<div class="thumb"></div><div class="meta"><div class="name"></div><div class="sub"></div></div>
      <div class="acts"><button class="btn" data-a="open">開く</button><button class="btn" data-a="rename">名前</button><div class="spacer"></div><button class="btn" data-a="del">削除</button></div>`;
    if (d.thumb) li.querySelector('.thumb').style.backgroundImage = `url(${d.thumb})`;
    li.querySelector('.name').textContent = d.name;
    li.querySelector('.sub').textContent = `${v?.label || ''}・${d.versions.length}版・${fmtDate(d.updated)}`;
    li.querySelector('.thumb').onclick = () => openDoc(d.id);
    li.querySelector('[data-a=open]').onclick = () => openDoc(d.id);
    li.querySelector('[data-a=rename]').onclick = async () => {
      const n = await ask('台本の名前', [{ label: 'やめる', value: null }, { label: '変える', value: '__input', primary: true }], { input: d.name });
      if (n && n.trim()) { d.name = n.trim(); await db.putDoc(d); renderHome(); }
    };
    li.querySelector('[data-a=del]').onclick = async () => {
      const ok = await ask(`「${d.name}」を削除します。書き込みも全部消え、元に戻せません。`, [{ label: 'やめる', value: false }, { label: '削除する', value: true, primary: true }]);
      if (ok) { await db.deleteDoc(d); renderHome(); }
    };
    ul.appendChild(li);
  }
}

async function makeThumb(pdf) {
  const page = await pdf.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  const c = await renderPage(page, document.createElement('canvas'), 360 / vp.width, true);
  const url = c.toDataURL('image/jpeg', 0.7);
  c.width = c.height = 0;
  return url;
}

async function importNotes(pdf, onProg) {
  const pages = {};
  for (let i = 1; i <= pdf.numPages; i++) {
    const { items } = await readPageAnnots(await pdf.getPage(i));
    if (items.length) pages[i - 1] = items;
    onProg?.(i / pdf.numPages);
  }
  return pages;
}

$('openPdf').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    if (await isBundle(f)) { await openBundle(f); return; }
    busy('PDFを読み込んでいます…', 0);
    const buf = await f.arrayBuffer();
    const pdf = await openPdf(buf);
    const n = await countAnnots(pdf);
    busy(false);
    let doImport = false;
    if (n > 0) {
      doImport = await ask(`このPDFには、すでに書き込みが ${n} 件あります。\nアプリの書き込みとして取り込みますか？\n取り込むと、消したり動かしたり、次の稿へ移したりできます。`,
        [{ label: 'そのまま表示', value: false }, { label: '取り込む', value: true, primary: true }]);
    }
    const vid = db.uid();
    const notes = { pages: {}, extra: [] };
    if (doImport) {
      busy('書き込みを取り込んでいます…', 0);
      notes.pages = await importNotes(pdf, p => busy(null, p));
    }
    busy('保存しています…', 1);
    const now = Date.now();
    const doc = {
      id: db.uid(), name: stem(f.name), created: now, updated: now, current: vid,
      versions: [{ vid, label: stem(f.name), date: now, pages: pdf.numPages, hide: doImport }],
      thumb: await makeThumb(pdf),
    };
    await db.putPdf(vid, buf);
    await db.putNotes(vid, notes);
    await db.putDoc(doc);
    busy(false);
    openDoc(doc.id);
  } catch (err) {
    busy(false);
    console.error(err);
    say('ファイルを開けませんでした。\n' + (err?.message || err));
  }
};

// 台本ノート用ファイルを、新しい台本として開く
async function openBundle(f) {
  busy('台本を読み込んでいます…', 0.3);
  const { doc, pdf, dropped } = await unpackDoc(f, async buf => {
    const p = await openPdf(buf);
    const n = p.numPages;
    p.destroy();
    return n;
  });
  const p = await openPdf(pdf);
  doc.thumb = await makeThumb(p);
  p.destroy();
  await db.putDoc(doc);
  busy(false);
  await openDoc(doc.id);
  if (dropped) say(`読み取れない書き込みが ${dropped} 件あり、取り除きました。`);
}

// ---------------- 台本ビュー ----------------
let io = null;
const renderQ = new Set();
let rendering = false;

async function openDoc(id, vid) {
  busy('台本を開いています…', 0.2);
  try {
    const doc = await db.getDoc(id);
    if (vid) doc.current = vid;
    const ver = doc.versions.find(v => v.vid === doc.current) || doc.versions[doc.versions.length - 1];
    const buf = await db.getPdf(ver.vid);
    const pdf = await openPdf(buf);
    st.pdf?.destroy?.();
    Object.assign(st, { doc, ver, buf, pdf, notes: await db.getNotes(ver.vid), undo: [], redo: [], sel: null });
    st.sizes = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
      st.sizes.push({ w: vp.width, h: vp.height });
      if (i % 20 === 0) busy(null, 0.2 + 0.7 * i / pdf.numPages);
    }
    if (vid) await db.putDoc(doc);
    busy(false);
    $('docTitle').textContent = doc.name;
    $('verLabel').textContent = ver.label;
    show('viewer');
    buildPages();
    updateToolbar();
    updateUndo();
  } catch (err) {
    busy(false);
    console.error(err);
    say('台本を開けませんでした。\n' + (err?.message || err));
  }
}

function baseWidth() {
  return Math.max(200, $('pages').clientWidth - 32);
}

function buildPages() {
  const wrap = $('pages');
  wrap.textContent = '';
  io?.disconnect();
  const inner = document.createElement('div');
  inner.className = 'pages-inner';
  wrap.appendChild(inner);
  st.inner = inner;
  st.pageEls = st.sizes.map((s, i) => {
    const p = document.createElement('div');
    p.className = 'page' + (st.notes.extra?.includes(i) ? ' extra' : '');
    p.dataset.i = i;
    const c = document.createElement('canvas');
    c.className = 'pdf';
    const svg = ink.el('svg', { class: 'ink', viewBox: `0 0 ${s.w} ${s.h}` });
    const no = document.createElement('div');
    no.className = 'pno';
    no.textContent = `p.${i + 1}`;
    p.append(c, svg, no);
    inner.appendChild(p);
    return p;
  });
  st.pageEls.forEach((_, i) => drawPage(i));
  layout();
  io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const i = +e.target.dataset.i;
      if (e.isIntersecting) { renderQ.add(i); } else { renderQ.delete(i); releasePage(i); }
    }
    pump();
  }, { root: wrap, rootMargin: '120% 0px' });
  st.pageEls.forEach(p => io.observe(p));
  wrap.scrollTop = 0;
  updatePageInd();
}

function layout() {
  const bw = baseWidth() * st.zoom;
  const maxW = Math.max(...st.sizes.map(s => s.w));
  st.sizes.forEach((s, i) => {
    const w = bw * (s.w / maxW);
    const el = st.pageEls[i];
    el.style.width = `${w}px`;
    el.style.height = `${w * s.h / s.w}px`;
  });
  st.inner.style.width = `${Math.max(bw, $('pages').clientWidth - 32)}px`;
}

function releasePage(i) {
  const c = st.pageEls[i]?.querySelector('canvas.pdf');
  if (c && c.width > 1) { c.width = 1; c.height = 1; c.dataset.w = ''; }
}

async function pump() {
  if (rendering) return;
  rendering = true;
  try {
    while (renderQ.size) {
      // 画面の真ん中に近いページから描く
      const cur = currentPage();
      const i = [...renderQ].sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur))[0];
      renderQ.delete(i);
      const el = st.pageEls[i];
      if (!el) continue;
      const c = el.querySelector('canvas.pdf');
      const cssW = parseFloat(el.style.width);
      const want = Math.min(2600, Math.round(cssW * Math.min(2, window.devicePixelRatio || 1)));
      if (+c.dataset.w === want) continue;
      const pdf = st.pdf;
      const page = await pdf.getPage(i + 1);
      const tmp = document.createElement('canvas');
      await renderPage(page, tmp, want / st.sizes[i].w, !st.ver.hide);
      if (pdf !== st.pdf) break;
      c.width = tmp.width; c.height = tmp.height;
      c.getContext('2d').drawImage(tmp, 0, 0);
      tmp.width = tmp.height = 0;
      c.dataset.w = want;
    }
  } catch (e) { console.error(e); }
  rendering = false;
}

function rerenderVisible() {
  for (const el of st.pageEls) {
    const r = el.getBoundingClientRect();
    const vr = $('pages').getBoundingClientRect();
    if (r.bottom > vr.top - vr.height && r.top < vr.bottom + vr.height) renderQ.add(+el.dataset.i);
  }
  pump();
}

function items(i) { return st.notes.pages[i] || (st.notes.pages[i] = []); }

function drawPage(i) {
  const svg = st.pageEls[i]?.querySelector('svg.ink');
  if (!svg) return;
  ink.drawSvg(svg, st.notes.pages[i] || []);
  if (st.sel && st.sel.page === i) {
    const sel = items(i).filter(it => st.sel.ids.has(it.id));
    if (sel.length) {
      const b = ink.unionBox(sel);
      svg.appendChild(ink.el('rect', { class: 'sel-box', x: b.x - 4, y: b.y - 4, width: b.w + 8, height: b.h + 8 }));
    }
  }
  if (st.notes.warn?.[i]) {
    for (const b of st.notes.warn[i]) svg.appendChild(ink.el('rect', { class: 'warn-box', x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10 }));
  }
}

function currentPage() {
  const wrap = $('pages');
  const mid = wrap.getBoundingClientRect().top + wrap.clientHeight / 2;
  let best = 0, bd = Infinity;
  st.pageEls.forEach((el, i) => {
    const r = el.getBoundingClientRect();
    const d = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
function updatePageInd() { $('pageInd').textContent = `${currentPage() + 1} / ${st.pageEls.length}`; }
$('pages').addEventListener('scroll', () => requestAnimationFrame(updatePageInd), { passive: true });

function scrollToPage(i) {
  const el = st.pageEls[Math.max(0, Math.min(st.pageEls.length - 1, i))];
  if (el) $('pages').scrollTop = el.offsetTop - 24;
}

function setZoom(z, ax, ay) {
  const wrap = $('pages');
  z = Math.max(0.4, Math.min(4, z));
  const r = wrap.getBoundingClientRect();
  ax = ax ?? r.left + r.width / 2; ay = ay ?? r.top + r.height / 2;
  const k = z / st.zoom;
  const cx = wrap.scrollLeft + ax - r.left, cy = wrap.scrollTop + ay - r.top;
  st.zoom = z;
  layout();
  wrap.scrollLeft = cx * k - (ax - r.left);
  wrap.scrollTop = cy * k - (ay - r.top);
  rerenderVisible();
}
$('zoomIn').onclick = () => setZoom(st.zoom * 1.25);
$('zoomOut').onclick = () => setZoom(st.zoom / 1.25);
$('zoomFit').onclick = () => { const p = currentPage(); setZoom(1); scrollToPage(p); };
$('pageInd').onclick = async () => {
  const v = await ask(`何ページへ移動しますか？（1〜${st.pageEls.length}）`, [{ label: 'やめる', value: null }, { label: '移動', value: '__input', primary: true }], { input: '', numeric: true });
  const n = parseInt(v, 10);
  if (n) scrollToPage(n - 1);
};
let resizeT;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (!$('viewer').hidden) { const p = currentPage(); layout(); scrollToPage(p); rerenderVisible(); } }, 150);
});

// ---------------- 道具 ----------------
function updateToolbar() {
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === st.tool));
  document.querySelectorAll('.swatch').forEach(b => b.classList.toggle('on', b.dataset.color === st.color));
  document.querySelectorAll('.width').forEach(b => b.classList.toggle('on', +b.dataset.w === st.wi + 1));
  $('numGroup').hidden = st.tool !== 'num';
  $('numNext').textContent = st.numNext;
  $('selGroup').hidden = !(st.tool === 'select' && st.sel?.ids.size);
  $('penOnly').checked = st.penOnly;
  $('pages').classList.toggle('draw-all', !st.penOnly && st.tool !== 'hand');
}
document.querySelectorAll('.tool').forEach(b => b.onclick = () => {
  st.tool = b.dataset.tool;
  if (st.tool !== 'select') clearSel();
  savePrefs(); updateToolbar();
});
document.querySelectorAll('.swatch').forEach(b => b.onclick = () => {
  st.color = b.dataset.color;
  if (st.sel?.ids.size) recolorSel(st.color);
  if (['eraser', 'hand', 'select'].includes(st.tool) && !st.sel?.ids.size) st.tool = 'pen';
  savePrefs(); updateToolbar();
});
document.querySelectorAll('.width').forEach(b => b.onclick = () => { st.wi = +b.dataset.w - 1; savePrefs(); updateToolbar(); });
$('numUp').onclick = () => { st.numNext++; updateToolbar(); };
$('numDown').onclick = () => { st.numNext = Math.max(0, st.numNext - 1); updateToolbar(); };
$('numNext').onclick = async () => {
  const v = await ask('次に置く番号', [{ label: 'やめる', value: null }, { label: '決定', value: '__input', primary: true }], { input: String(st.numNext) });
  if (v != null && v.trim()) { st.numNext = /^\d+$/.test(v.trim()) ? +v.trim() : v.trim(); updateToolbar(); }
};
$('penOnly').onchange = e => { st.penOnly = e.target.checked; savePrefs(); updateToolbar(); };

// ---------------- 元に戻す ----------------
function commit(i, before) {
  st.undo.push({ i, before, after: ink.clone(items(i)) });
  if (st.undo.length > 200) st.undo.shift();
  st.redo = [];
  if (st.notes.warn?.[i]) { delete st.notes.warn[i]; }
  updateUndo();
  scheduleSave();
}
function updateUndo() { $('undo').disabled = !st.undo.length; $('redo').disabled = !st.redo.length; }
function applyHist(from, to, key) {
  const h = from.pop();
  if (!h) return;
  st.notes.pages[h.i] = ink.clone(h[key]);
  to.push(h);
  clearSel();
  drawPage(h.i);
  updateUndo();
  scheduleSave();
  const el = st.pageEls[h.i], r = el.getBoundingClientRect(), vr = $('pages').getBoundingClientRect();
  if (r.bottom < vr.top || r.top > vr.bottom) scrollToPage(h.i);
}
$('undo').onclick = () => applyHist(st.undo, st.redo, 'before');
$('redo').onclick = () => applyHist(st.redo, st.undo, 'after');

let saveT = null;
function scheduleSave() {
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 400);
}
async function saveNow() {
  clearTimeout(saveT); saveT = null;
  if (!st.doc) return;
  for (const k of Object.keys(st.notes.pages)) if (!st.notes.pages[k].length) delete st.notes.pages[k];
  await db.putNotes(st.ver.vid, st.notes);
  st.doc.updated = Date.now();
  await db.putDoc(st.doc);
}
document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) saveNow(); });
window.addEventListener('pagehide', () => { if (saveT) saveNow(); });

// ---------------- 選択 ----------------
function clearSel() {
  const p = st.sel?.page;
  st.sel = null;
  if (p != null) drawPage(p);
  updateToolbar();
}
function setSel(i, ids) {
  const old = st.sel?.page;
  st.sel = ids.size ? { page: i, ids } : null;
  if (old != null && old !== i) drawPage(old);
  drawPage(i);
  updateToolbar();
}
function recolorSel(c) {
  const i = st.sel.page, before = ink.clone(items(i));
  for (const it of items(i)) if (st.sel.ids.has(it.id) && it.t !== 'i') it.c = c;
  drawPage(i); commit(i, before);
}
$('selDelete').onclick = () => {
  if (!st.sel) return;
  const i = st.sel.page, before = ink.clone(items(i));
  st.notes.pages[i] = items(i).filter(it => !st.sel.ids.has(it.id));
  st.sel = null; drawPage(i); commit(i, before); updateToolbar();
};

// ---------------- ペン入力 ----------------
const wrapEl = $('pages');
let g = null; // いま進行中の操作

function pageAt(target) { const p = target.closest?.('.page'); return p ? +p.dataset.i : -1; }
function toPage(e, i) {
  const svg = st.pageEls[i].querySelector('svg.ink');
  const r = svg.getBoundingClientRect();
  const s = st.sizes[i];
  return [(e.clientX - r.left) / r.width * s.w, (e.clientY - r.top) / r.height * s.h, r.width / s.w];
}
function canDraw(e) {
  if (st.tool === 'hand') return false;
  if (e.pointerType === 'touch' && st.penOnly) return false;
  if (e.pointerType === 'mouse' && e.button !== 0) return false;
  return true;
}

wrapEl.addEventListener('pointerdown', e => {
  if (g || !canDraw(e)) return;
  const i = pageAt(e.target);
  if (i < 0) { if (st.tool === 'select') clearSel(); return; }
  e.preventDefault();
  closeTextEdit();
  const [x, y, scale] = toPage(e, i);
  const svg = st.pageEls[i].querySelector('svg.ink');
  g = { i, id: e.pointerId, x0: x, y0: y, scale, before: ink.clone(items(i)), moved: false };
  try { wrapEl.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }

  if (st.tool === 'pen' || st.tool === 'hl') {
    const hl = st.tool === 'hl';
    g.item = { t: 's', id: db.uid(), k: hl ? 'hl' : 'pen', c: st.color, w: (hl ? ink.HL_W : ink.PEN_W)[st.wi], p: [+x.toFixed(2), +y.toFixed(2)] };
    g.el = ink.itemSvg(g.item);
    svg.appendChild(g.el);
  } else if (st.tool === 'eraser') {
    eraseAt(i, x, y, scale);
  } else if (st.tool === 'select') {
    const sel = st.sel?.page === i ? items(i).filter(it => st.sel.ids.has(it.id)) : [];
    const b = sel.length ? ink.unionBox(sel) : null;
    if (b && x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - 8 && y <= b.y + b.h + 8) {
      g.mode = 'move'; g.lx = x; g.ly = y;
    } else {
      g.mode = 'rect';
      g.el = ink.el('rect', { class: 'sel-box', x, y, width: 0, height: 0 });
      svg.appendChild(g.el);
    }
  }
}, { passive: false });

wrapEl.addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return;
  e.preventDefault();
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) {
    const [x, y, scale] = toPage(ev, g.i);
    if (Math.hypot(x - g.x0, y - g.y0) * scale > 4) g.moved = true;
    if (g.item) {
      const p = g.item.p, lx = p[p.length - 2], ly = p[p.length - 1];
      if (Math.hypot(x - lx, y - ly) * scale >= 1) p.push(+x.toFixed(2), +y.toFixed(2));
    } else if (st.tool === 'eraser') {
      eraseAt(g.i, x, y, scale);
    } else if (g.mode === 'move') {
      const dx = x - g.lx, dy = y - g.ly;
      g.lx = x; g.ly = y;
      for (const it of items(g.i)) if (st.sel.ids.has(it.id)) ink.moveItem(it, dx, dy);
    } else if (g.mode === 'rect') {
      g.el.setAttribute('x', Math.min(x, g.x0)); g.el.setAttribute('y', Math.min(y, g.y0));
      g.el.setAttribute('width', Math.abs(x - g.x0)); g.el.setAttribute('height', Math.abs(y - g.y0));
      g.x1 = x; g.y1 = y;
    }
  }
  if (g.item) g.el.setAttribute('d', ink.pathD(g.item.p));
  if (g.mode === 'move') drawPage(g.i);
}, { passive: false });

function endGesture(e, cancel) {
  if (!g || e.pointerId !== g.id) return;
  const { i } = g;
  const [x, y] = toPage(e, i);
  if (g.item) {
    if (!cancel) { items(i).push(g.item); commit(i, g.before); }
    drawPage(i);
  } else if (st.tool === 'eraser') {
    if (g.erased) commit(i, g.before);
  } else if (g.mode === 'move') {
    if (g.moved) commit(i, g.before);
    drawPage(i);
  } else if (g.mode === 'rect') {
    g.el.remove();
    let ids;
    if (!g.moved) {
      const hitIt = [...items(i)].reverse().find(it => ink.hit(it, x, y, 6 / g.scale));
      ids = new Set(hitIt ? [hitIt.id] : []);
    } else {
      const r = { x: Math.min(g.x0, g.x1), y: Math.min(g.y0, g.y1), w: Math.abs(g.x1 - g.x0), h: Math.abs(g.y1 - g.y0) };
      ids = new Set(items(i).filter(it => ink.boxesTouch(ink.bbox(it), r)).map(it => it.id));
    }
    setSel(i, ids);
  } else if (st.tool === 'num' && !cancel) {
    const it = { t: 'n', id: db.uid(), x: +x.toFixed(2), y: +y.toFixed(2), n: String(st.numNext), c: st.color, s: ink.NUM_S[st.wi] };
    items(i).push(it);
    drawPage(i); commit(i, g.before);
    if (typeof st.numNext === 'number' || /^\d+$/.test(st.numNext)) st.numNext = +st.numNext + 1;
    updateToolbar();
  } else if (st.tool === 'text' && !cancel) {
    const hitIt = [...items(i)].reverse().find(it => it.t === 'x' && ink.hit(it, x, y, 4));
    openTextEdit(i, hitIt || { t: 'x', id: db.uid(), x: +x.toFixed(2), y: +(y - ink.TEXT_S[st.wi] * 0.7).toFixed(2), v: '', c: st.color, s: ink.TEXT_S[st.wi] }, !!hitIt);
  }
  g = null;
}
wrapEl.addEventListener('pointerup', e => endGesture(e, false));
wrapEl.addEventListener('pointercancel', e => endGesture(e, true));

function eraseAt(i, x, y, scale) {
  const r = 7 / scale;
  const list = items(i);
  const keep = list.filter(it => !ink.hit(it, x, y, r));
  if (keep.length !== list.length) {
    st.notes.pages[i] = keep;
    g.erased = true;
    drawPage(i);
  }
}

// iPad：Apple Pencil で触ったときはスクロールさせない。指2本はピンチで拡大縮小
let pinch = null;
wrapEl.addEventListener('touchstart', e => {
  if (e.touches.length === 2) {
    const [a, b] = e.touches;
    pinch = { d0: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2, z0: st.zoom, k: 1 };
    if (g && g.item) { g.el.remove(); g = null; }
    e.preventDefault();
    return;
  }
  if (st.tool === 'hand') return;
  const stylus = [...e.touches].some(t => t.touchType === 'stylus');
  if (stylus || !st.penOnly) e.preventDefault();
}, { passive: false });
wrapEl.addEventListener('touchmove', e => {
  if (pinch && e.touches.length === 2) {
    const [a, b] = e.touches;
    pinch.k = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d0;
    const r = wrapEl.getBoundingClientRect();
    st.inner.style.transformOrigin = `${wrapEl.scrollLeft + pinch.cx - r.left}px ${wrapEl.scrollTop + pinch.cy - r.top}px`;
    st.inner.style.transform = `scale(${pinch.k})`;
    e.preventDefault();
    return;
  }
  if (st.tool === 'hand') return;
  const stylus = [...e.touches].some(t => t.touchType === 'stylus');
  if (stylus || !st.penOnly) e.preventDefault();
}, { passive: false });
wrapEl.addEventListener('touchend', e => {
  if (pinch && e.touches.length < 2) {
    st.inner.style.transform = '';
    const p = pinch; pinch = null;
    if (Math.abs(p.k - 1) > 0.03) setZoom(p.z0 * p.k, p.cx, p.cy);
  }
});
// Safari のページ全体の拡大を止める
document.addEventListener('gesturestart', e => e.preventDefault());
// トラックパッド・マウスでの Ctrl＋ホイール拡大
wrapEl.addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(st.zoom * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
}, { passive: false });

// ---------------- 文字 ----------------
let te = null;
function openTextEdit(i, it, existing) {
  closeTextEdit();
  const el = st.pageEls[i];
  const s = st.sizes[i];
  const k = parseFloat(el.style.width) / s.w;
  const ta = document.createElement('textarea');
  ta.className = 'text-edit';
  ta.value = it.v || '';
  ta.style.left = `${it.x * k - 8}px`;
  ta.style.top = `${it.y * k - 6}px`;
  ta.style.fontSize = `${Math.max(14, (it.s || 14) * k)}px`;
  ta.style.color = it.c;
  ta.placeholder = '文字を入力';
  el.appendChild(ta);
  te = { i, it, existing, ta, before: ink.clone(items(i)) };
  if (existing) { it._hide = true; ink.drawSvg(el.querySelector('svg.ink'), items(i).filter(x => x !== it)); }
  setTimeout(() => ta.focus(), 30);
  ta.addEventListener('blur', () => setTimeout(closeTextEdit, 0));
  ta.addEventListener('keydown', ev => { if (ev.key === 'Escape') ta.blur(); });
}
function closeTextEdit() {
  if (!te) return;
  const { i, it, existing, ta, before } = te;
  te = null;
  delete it._hide;
  const v = ta.value.replace(/\s+$/, '');
  ta.remove();
  if (existing) {
    if (!v) st.notes.pages[i] = items(i).filter(x => x !== it);
    else it.v = v;
    if (v !== before.find(x => x.id === it.id)?.v) commit(i, before);
  } else if (v) {
    it.v = v; items(i).push(it); commit(i, before);
  }
  drawPage(i);
}

// ---------------- メニュー ----------------
$('menuBtn').onclick = e => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; };
document.addEventListener('pointerdown', e => { if (!$('menu').hidden && !e.target.closest('#menu, #menuBtn')) $('menu').hidden = true; });
$('back').onclick = async () => { closeTextEdit(); await saveNow(); st.doc = null; st.pdf?.destroy?.(); st.pdf = null; io?.disconnect(); $('pages').textContent = ''; renderHome(); };
$('mRename').onclick = async () => {
  $('menu').hidden = true;
  const n = await ask('台本の名前', [{ label: 'やめる', value: null }, { label: '変える', value: '__input', primary: true }], { input: st.doc.name });
  if (n && n.trim()) { st.doc.name = n.trim(); $('docTitle').textContent = st.doc.name; await db.putDoc(st.doc); }
};

$('mImport').onclick = async () => {
  $('menu').hidden = true;
  if (st.ver.hide) return say('この版のPDFの書き込みは、もう取り込んであります。');
  const n = await countAnnots(st.pdf);
  if (!n) return say('このPDFには、取り込める書き込みがありません。');
  const ok = await ask(`PDFの書き込み ${n} 件を、アプリの書き込みとして取り込みます。`, [{ label: 'やめる', value: false }, { label: '取り込む', value: true, primary: true }]);
  if (!ok) return;
  busy('書き込みを取り込んでいます…', 0);
  const pages = await importNotes(st.pdf, p => busy(null, p));
  for (const k in pages) {
    const before = ink.clone(items(+k));
    items(+k).push(...pages[k]);
    st.undo.push({ i: +k, before, after: ink.clone(items(+k)) });
  }
  st.ver.hide = true;
  await db.putDoc(st.doc);
  await saveNow();
  busy(false);
  st.pageEls.forEach((el, i) => { el.querySelector('canvas.pdf').dataset.w = ''; drawPage(i); });
  rerenderVisible();
  updateUndo();
};

$('mExport').onclick = async () => {
  $('menu').hidden = true;
  closeTextEdit();
  await saveNow();
  const mode = await ask('PDFの書き出し方を選んでください。\n\n編集できるPDF：書き込みを「注釈」として入れます。このアプリで開き直すと、書き込みとして取り込めます。注釈の編集に対応したアプリなら、消したり動かしたりもできます。\n※GoodNotesに読み込むと、書き込みは見えますが編集はできません（GoodNotesの仕様）。\n\n焼き込んだPDF：書き込みを台本と一体にします。どのアプリでも同じに見えますが、あとから消せません。', [
    { label: 'やめる', value: null },
    { label: '焼き込んだPDF', value: 'flat' },
    { label: '編集できるPDF', value: 'edit', primary: true },
  ]);
  if (!mode) return;
  const editable = mode === 'edit';
  try {
    busy('PDFを作っています…', 0);
    const bytes = await exportPdf(st.buf, st.notes, st.pdf, st.ver.hide, p => busy(null, p), editable);
    busy(false);
    const name = `${st.doc.name}_${editable ? '書き込み_編集可' : '書き込み'}.pdf`.replace(/[\\/:*?"<>|]/g, '_');
    const file = new File([bytes], name, { type: 'application/pdf' });
    await offerFile(file);
  } catch (err) {
    busy(false);
    console.error(err);
    say('PDFを作れませんでした。\n' + (err?.message || err));
  }
};

$('mBundle').onclick = async () => {
  $('menu').hidden = true;
  closeTextEdit();
  await saveNow();
  const n = st.doc.versions.length;
  const mode = await ask('台本ノート用ファイルを作ります。\n台本のPDFと書き込みが入り、番号や文字もそのまま編集できます。受け取った人は、台本ノートの「台本を開く」で開きます。バックアップにも使えます。'
    + (n > 1 ? `\n\nこの台本には ${n} つの版があります。前の版も一緒に入れますか？` : ''), [
    { label: 'やめる', value: null },
    ...(n > 1 ? [{ label: '全部の版', value: 'all' }] : []),
    { label: n > 1 ? '今の版だけ' : '作る', value: 'cur', primary: true },
  ]);
  if (!mode) return;
  try {
    busy('ファイルを作っています…', 0.5);
    const blob = await packDoc(st.doc, mode === 'all' ? st.doc.versions.map(v => v.vid) : [st.ver.vid]);
    busy(false);
    const name = `${st.doc.name}.daihon`.replace(/[\\/:*?"<>|]/g, '_');
    await offerFile(new File([blob], name, { type: 'application/octet-stream' }));
  } catch (err) {
    busy(false);
    console.error(err);
    say('ファイルを作れませんでした。\n' + (err?.message || err));
  }
};

// できたファイルを共有シートかダウンロードで渡す
async function offerFile(file) {
  const canShare = navigator.canShare?.({ files: [file] });
  const v = await ask(`「${file.name}」ができました。`, [
    { label: '閉じる', value: null },
    ...(canShare ? [{ label: '共有・ファイルに保存', value: 'share', primary: true }] : []),
    { label: 'ダウンロード', value: 'dl', primary: !canShare },
  ]);
  if (v === 'share') {
    try { await navigator.share({ files: [file], title: file.name }); } catch (e) { if (e.name !== 'AbortError') downloadFile(file); }
  } else if (v === 'dl') downloadFile(file);
}
function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

$('mVersions').onclick = async () => {
  $('menu').hidden = true;
  const box = document.createElement('div');
  const vs = [...st.doc.versions].reverse();
  for (const v of vs) {
    const row = document.createElement('div');
    row.className = 'ver-row' + (v.vid === st.ver.vid ? ' cur' : '');
    row.innerHTML = '<div><b></b><div class="sub" style="font-size:13px;color:var(--muted)"></div></div><div class="spacer"></div>';
    row.querySelector('b').textContent = v.label;
    row.querySelector('.sub').textContent = `${fmtDate(v.date)}・${v.pages}ページ${v.from ? '・前の版から書き込みを移した' : ''}`;
    if (v.vid !== st.ver.vid) {
      const o = document.createElement('button'); o.className = 'btn'; o.textContent = '表示';
      o.onclick = async () => { st.closeDlg(null); await saveNow(); openDoc(st.doc.id, v.vid); };
      const d = document.createElement('button'); d.className = 'btn'; d.textContent = '削除';
      d.onclick = async () => {
        st.closeDlg(null);
        const ok = await ask(`版「${v.label}」を削除します。この版の書き込みも消え、元に戻せません。`, [{ label: 'やめる', value: false }, { label: '削除する', value: true, primary: true }]);
        if (ok) { await db.deleteVersion(st.doc, v.vid); }
      };
      row.append(o, d);
    }
    box.appendChild(row);
  }
  ask('版の履歴（新しい順）', [{ label: '閉じる', value: null, primary: true }], { body: box });
};

// ---------------- 新しい稿へ移す ----------------
let rv = null;

$('newVersion').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  $('menu').hidden = true;
  if (!f) return;
  closeTextEdit();
  await saveNow();
  try {
    busy('新しい稿を読み込んでいます…', 0);
    const newBuf = await f.arrayBuffer();
    const newPdf = await openPdf(newBuf);
    busy('古い稿のページを調べています…', 0);
    const A = await mig.pageFeatures(st.pdf, p => busy(null, p));
    busy('新しい稿のページを調べています…', 0);
    const B = await mig.pageFeatures(newPdf, p => busy(null, p));
    const S = mig.similarity(A, B);
    const match = mig.align(S);
    const rows = [];
    const oldIdx = Object.keys(st.notes.pages).map(Number).filter(i => st.notes.pages[i]?.length).sort((a, b) => a - b);
    busy('書き込みの位置を合わせています…', 0);
    const grayCache = new Map();
    for (let k = 0; k < oldIdx.length; k++) {
      const oi = oldIdx[k];
      const row = { oi, target: match[oi], auto: match[oi], sim: match[oi] >= 0 ? S[oi][match[oi]] : null, items: st.notes.pages[oi] };
      if (row.target >= 0) await computeShifts(row, newPdf, grayCache);
      rows.push(row);
      busy(null, (k + 1) / oldIdx.length);
      await tick();
    }
    busy(false);
    rv = { newBuf, newPdf, name: stem(f.name), rows, S, grayCache, thumbs: new Map() };
    openReview();
  } catch (err) {
    busy(false);
    console.error(err);
    say('新しい稿を読み込めませんでした。\n' + (err?.message || err));
  }
};

async function gray(pdf, key, i, cache) {
  const k = key + i;
  if (!cache.has(k)) cache.set(k, await mig.grayPage(pdf, i));
  // 使い終わった画像はため込みすぎない
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return cache.get(k);
}

async function computeShifts(row, newPdf, cache) {
  const A = await gray(st.pdf, 'o', row.oi, cache);
  const B = await gray(newPdf, 'n', row.target, cache);
  row.groups = mig.pageShifts(A, B, row.items);
  row.warn = row.groups.some(g => g.warn) || (row.sim != null && row.sim < 0.45);
}

function movedItems(row) {
  const out = [];
  const warnBoxes = [];
  for (const g of row.groups || []) {
    for (const it of g.items) {
      const c = ink.clone([it])[0];
      ink.moveItem(c, g.dx, g.dy);
      out.push(c);
    }
    if (g.warn) warnBoxes.push({ x: g.box.x + g.dx, y: g.box.y + g.dy, w: g.box.w, h: g.box.h });
  }
  return { out, warnBoxes };
}

function openReview() {
  show('review');  const list = $('rvList');
  list.textContent = '';
  const nNew = rv.newPdf.numPages;
  rv.io?.disconnect();
  rv.io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { fillRow(e.target); rv.io.unobserve(e.target); } }), { root: list, rootMargin: '200px' });
  for (const row of rv.rows) {
    const r = document.createElement('div');
    r.className = 'rv-row';
    r.innerHTML = `
      <div class="rv-side"><div class="cap"><b>古い稿 p.${row.oi + 1}</b><span>書き込み ${row.items.length}</span></div><div class="rv-thumb old"></div></div>
      <div class="rv-mid">→<input class="rv-target" type="number" min="1" max="${nNew}" inputmode="numeric" aria-label="移す先のページ"><span class="chip"></span></div>
      <div class="rv-side"><div class="cap"><b class="tcap"></b><span class="why"></span></div><div class="rv-thumb new"></div></div>`;
    row.el = r;
    const inp = r.querySelector('.rv-target');
    inp.value = row.target >= 0 ? row.target + 1 : '';
    inp.placeholder = 'なし';
    inp.onchange = async () => {
      const v = parseInt(inp.value, 10);
      row.target = v >= 1 && v <= nNew ? v - 1 : -1;
      inp.value = row.target >= 0 ? row.target + 1 : '';
      row.sim = row.target >= 0 ? rv.S[row.oi][row.target] : null;
      row.manual = row.target !== row.auto;
      if (row.target >= 0) { busy('位置を合わせています…', 0.5); await computeShifts(row, rv.newPdf, rv.grayCache); busy(false); }
      else row.groups = null;
      if (row.manual) row.warn = row.groups?.some(g => g.warn) || false;
      fillRow(r, true);
      summary();
    };
    r._row = row;
    list.appendChild(r);
    rowStatus(row);
    rv.io.observe(r);
  }
  summary();
}

function rowStatus(row) {
  const r = row.el;
  const none = row.target < 0;
  r.classList.toggle('none', none);
  r.classList.toggle('warn', !none && !!row.warn);
  const chip = r.querySelector('.chip');
  chip.className = 'chip' + (none ? ' none' : row.warn ? ' warn' : '');
  chip.textContent = none ? '移す先なし' : row.warn ? '要確認' : row.manual ? '手で指定' : '自動';
  r.querySelector('.tcap').textContent = none ? (rv && $('rvAppend').checked ? '最後に付ける' : '移さない') : `新しい稿 p.${row.target + 1}`;
  const moved = (row.groups || []).filter(g => Math.hypot(g.dx, g.dy) > 2).length;
  r.querySelector('.why').textContent = none ? '' : [moved ? `位置を合わせた ${moved} か所` : '', row.warn ? '枠の中を確認' : ''].filter(Boolean).join('・');
  r.hidden = $('rvOnlyWarn').checked && !none && !row.warn;
}

function summary() {
  const n = rv.rows.length;
  const none = rv.rows.filter(r => r.target < 0).length;
  const warn = rv.rows.filter(r => r.target >= 0 && r.warn).length;
  $('rvSummary').innerHTML = `<span>書き込みのあるページ <b>${n}</b></span><span>自動で移せる <b>${n - none - warn}</b></span><span style="color:var(--warn)">要確認 <b>${warn}</b></span><span style="color:#ff8a8e">移す先なし <b>${none}</b></span><span style="color:var(--muted)">古い稿 ${st.pdf.numPages}ページ → 新しい稿 ${rv.newPdf.numPages}ページ</span>`;
  rv.rows.forEach(rowStatus);
}

async function thumb(pdf, key, i) {
  const k = key + i;
  if (!rv.thumbs.has(k)) {
    rv.thumbs.set(k, (async () => {
      const page = await pdf.getPage(i + 1);
      const vp = page.getViewport({ scale: 1 });
      const c = await renderPage(page, document.createElement('canvas'), 520 / vp.width, key === 'o' ? !st.ver.hide : true);
      const u = c.toDataURL('image/jpeg', 0.72);
      c.width = c.height = 0;
      return u;
    })());
  }
  return rv.thumbs.get(k);
}

async function fillRow(r, again) {
  const row = r._row;
  rowStatus(row);
  const oldBox = r.querySelector('.rv-thumb.old');
  if (!again || !oldBox.childElementCount) {
    const s = st.sizes[row.oi];
    oldBox.innerHTML = '<img alt="">';
    oldBox.querySelector('img').src = await thumb(st.pdf, 'o', row.oi);
    const svg = ink.el('svg', { viewBox: `0 0 ${s.w} ${s.h}` });
    ink.drawSvg(svg, row.items);
    oldBox.appendChild(svg);
  }
  const nb = r.querySelector('.rv-thumb.new');
  nb.textContent = '';
  if (row.target < 0) return;
  const vp = (await rv.newPdf.getPage(row.target + 1)).getViewport({ scale: 1 });
  nb.innerHTML = '<img alt="">';
  nb.querySelector('img').src = await thumb(rv.newPdf, 'n', row.target);
  const svg = ink.el('svg', { viewBox: `0 0 ${vp.width} ${vp.height}` });
  const { out, warnBoxes } = movedItems(row);
  ink.drawSvg(svg, out);
  for (const b of warnBoxes) svg.appendChild(ink.el('rect', { x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10, fill: 'none', stroke: '#f0a020', 'stroke-width': 3, 'stroke-dasharray': '6 4' }));
  nb.appendChild(svg);
}

$('rvOnlyWarn').onchange = () => rv.rows.forEach(rowStatus);
$('rvAppend').onchange = () => rv.rows.forEach(rowStatus);
$('rvCancel').onclick = () => { rv.io?.disconnect(); rv.newPdf.destroy(); rv = null; show('viewer'); };

$('rvApply').onclick = async () => {
  try {
    busy('新しい版を作っています…', 0.1);
    const pages = {};
    const warn = {};
    const orphans = [];
    for (const row of rv.rows) {
      if (row.target >= 0) {
        const { out, warnBoxes } = movedItems(row);
        for (const it of out) it.id = db.uid();
        (pages[row.target] ||= []).push(...out);
        // ページの中身が大きく変わっているときは、書き込み全体を枠で囲んで知らせる
        if (row.warn && !warnBoxes.length && out.length) warnBoxes.push(ink.unionBox(out));
        if (warnBoxes.length) (warn[row.target] ||= []).push(...warnBoxes);
      } else orphans.push(row);
    }
    let buf = rv.newBuf;
    const extra = [];
    if (orphans.length && $('rvAppend').checked) {
      busy('移す先がないページを最後に付けています…', 0.4);
      buf = await appendPages(rv.newBuf, st.buf, orphans.map(r => r.oi), st.ver.hide);
      orphans.forEach((row, k) => {
        const idx = rv.newPdf.numPages + k;
        pages[idx] = ink.clone(row.items).map(it => ({ ...it, id: db.uid() }));
        extra.push(idx);
      });
    }
    busy('保存しています…', 0.8);
    const vid = db.uid();
    const now = Date.now();
    const pdfCheck = await openPdf(buf);
    const nPages = pdfCheck.numPages;
    pdfCheck.destroy();
    await db.putPdf(vid, buf);
    await db.putNotes(vid, { pages, extra, warn });
    st.doc.versions.push({ vid, label: rv.name, date: now, pages: nPages, hide: false, from: st.ver.vid });
    st.doc.current = vid;
    st.doc.updated = now;
    await db.putDoc(st.doc);
    const nWarn = Object.values(warn).reduce((a, b) => a + b.length, 0);
    rv.io?.disconnect(); rv.newPdf.destroy(); rv = null;
    busy(false);
    await openDoc(st.doc.id);
    say(`新しい稿に書き込みを移しました。${nWarn ? `\nオレンジの点線の枠（${nWarn} か所）は位置が合っているか確かめてください。書き込みを直すか「選択」で動かすと枠は消えます。` : ''}${extra.length ? `\n移す先がなかった ${extra.length} ページは最後に付けました。` : ''}\n前の版はメニューの「版の履歴」から見られます。`);
  } catch (err) {
    busy(false);
    console.error(err);
    say('移せませんでした。\n' + (err?.message || err));
  }
};

// ---------------- 起動 ----------------
loadPrefs();
db.persist();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* 使えない環境 */ });
}
renderHome();
