// いつも使う記号のパレット。手書きで登録し、右端からページへドラッグして置く
// 記号: { id, w, h, lines:[[x0,y0,x1,y1,...]], lw:[線ごとの太さ] }  いちばん長い辺を 1 とした大きさ。lw がない古い記号は、ペンの太さで置く
import * as db from './db.js';
import { el, pathD } from './ink.js';
import { cleanShape, aimLine } from './shapes.js';
import { Trail } from './stroke.js';

const $ = id => document.getElementById(id);
const BASE = 26; // 置いたときの長い辺（pt）
const SIZES = [0.5, 0.7, 1, 1.4, 2, 2.8, 4];
let list = [], editing = false, sizeI = 2, hooks = null;

function symbolSvg(s, pad = 0.06) {
  const svg = el('svg', { viewBox: `${-pad} ${-pad} ${s.w + pad * 2} ${s.h + pad * 2}` });
  s.lines.forEach((p, i) => svg.appendChild(el('path', {
    d: pathD(p, 4), fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    ...(s.lw ? { 'stroke-width': pad ? Math.max(0.04, s.lw[i]) : s.lw[i] } : { 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' }), // 一覧では、細い線も見えるように
  })));
  return svg;
}

// hooks: { color(), pageScale(), drop(lines, clientX, clientY, 線ごとの太さpt), ask, fixed: [{ label, title, w, h, drop(clientX, clientY, size), color（決まった色にするとき） }] }
//   fixed はいつも先頭に出るもの（Q と映像）。w,h は置くときの大きさの目安（pt）
export async function initPalette(h) {
  hooks = h;
  try { sizeI = JSON.parse(localStorage.getItem('daihon-pal') || '{}').size ?? 2; } catch (e) { /* 使えない環境 */ }
  if (!SIZES[sizeI]) sizeI = 2;
  list = await db.getSymbols();
  $('palAdd').onclick = openPad;
  $('palEdit').onclick = () => { editing = !editing; render(); };
  $('palUp').onclick = () => setSize(sizeI + 1);
  $('palDown').onclick = () => setSize(sizeI - 1);
  render();
}
function save(v) {
  try { localStorage.setItem('daihon-pal', JSON.stringify({ ...JSON.parse(localStorage.getItem('daihon-pal') || '{}'), ...v })); } catch (e) { /* 使えない環境 */ }
}
function setSize(i) {
  sizeI = Math.max(0, Math.min(SIZES.length - 1, i));
  save({ size: sizeI });
  render();
}
export function recolorPalette() {
  if (!hooks) return;
  $('palette').style.color = hooks.color();
  for (const b of $('palItems').children) if (b.tint) b.style.color = b.tint();
}

function render() {
  const box = $('palItems');
  box.textContent = '';
  $('palEdit').textContent = editing ? '完了' : '整理';
  $('palEdit').hidden = !list.length;
  $('palSize').textContent = `${Math.round(SIZES[sizeI] * 100)}%`;
  $('palette').classList.toggle('editing', editing);
  for (const f of editing ? [] : hooks.fixed) {
    const b = document.createElement('div');
    b.className = 'pal-cell pal-fixed';
    b.textContent = f.label; b.title = f.title;
    if (f.boxed) { const i = document.createElement('i'); i.textContent = f.label; b.replaceChildren(i); b.classList.add('boxed'); }
    if (f.icon) { b.innerHTML = f.icon; b.setAttribute('role', 'img'); b.setAttribute('aria-label', f.title); }
    const color = () => (f.color ? hooks.tone(typeof f.color === 'function' ? f.color() : f.color) : undefined);
    if (f.color) b.tint = color;
    b.addEventListener('pointerdown', e => {
      const size = SIZES[sizeI], k = hooks.pageScale(), ghost = document.createElement('div');
      ghost.className = 'pal-box';
      if (f.icon) ghost.innerHTML = f.icon; else ghost.textContent = f.label;
      ghost.style.width = `${f.w(size) * k}px`; ghost.style.height = `${f.h(size) * k}px`; ghost.style.fontSize = `${Math.min(f.h(size) * 0.8, f.w(size) * 0.4) * k}px`;
      startDrag(e, b, ghost, (x, y) => f.drop(x, y, size), color());
    });
    box.appendChild(b);
  }
  for (const s of list) {
    const b = document.createElement('div');
    b.className = 'pal-cell';
    b.appendChild(symbolSvg(s));
    if (editing) {
      const x = document.createElement('button');
      x.className = 'pal-del'; x.textContent = '×'; x.setAttribute('aria-label', 'この記号を消す');
      x.onclick = async () => { list = list.filter(v => v !== s); if (!list.length) editing = false; await db.putSymbols(list); render(); };
      b.appendChild(x);
    } else b.addEventListener('pointerdown', e => {
      const size = BASE * SIZES[sizeI], k = hooks.pageScale(), ghost = symbolSvg(s, 0);
      ghost.style.width = `${Math.max(s.w, 0.02) * size * k}px`;
      ghost.style.height = `${Math.max(s.h, 0.02) * size * k}px`;
      startDrag(e, b, ghost, (x, y) => hooks.drop(s.lines.map(p => p.map((v, i) => (v - (i % 2 ? s.h : s.w) / 2) * size)), x, y, s.lw?.map(v => v * size)));
    });
    box.appendChild(b);
  }
  recolorPalette();
}

export function startDrag(e, cell, ghost, onDrop, color = hooks.color()) {
  if (e.button) return;
  e.preventDefault();
  ghost.classList.add('pal-ghost');
  ghost.style.color = color;
  document.body.appendChild(ghost);
  const at = ev => { ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`; };
  at(e);
  try { cell.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
  const move = ev => { if (ev.pointerId === e.pointerId) at(ev); };
  const end = ev => {
    if (ev.pointerId !== e.pointerId) return;
    cell.removeEventListener('pointermove', move);
    cell.removeEventListener('pointerup', end);
    cell.removeEventListener('pointercancel', end);
    ghost.remove();
    if (ev.type === 'pointercancel') return;
    const top = document.elementFromPoint(ev.clientX, ev.clientY);
    if (!top || top.closest('#palette')) return; // パレットの上で離したらやめる
    onDrop(ev.clientX, ev.clientY);
  };
  cell.addEventListener('pointermove', move);
  cell.addEventListener('pointerup', end);
  cell.addEventListener('pointercancel', end);
}

// 登録画面：四角の中に手書きする
async function openPad() {
  const pad = el('svg', { viewBox: '0 0 300 300', class: 'pad' });
  const lines = [], ws = [];
  let cur = null, w = 14; // w: 線の太さ（枠は 300 四方）
  try { w = JSON.parse(localStorage.getItem('daihon-pal') || '{}').pad || 14; } catch (e) { /* 使えない環境 */ }
  const pos = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 300, (e.clientY - r.top) / r.height * 300]; };
  const draw = () => {
    pad.textContent = '';
    (cur ? [...lines, cur.p] : lines).forEach((p, i) => pad.appendChild(el('path', { d: pathD(p), fill: 'none', stroke: '#1b1b1b', 'stroke-width': ws[i] ?? w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
  };
  // 描いたまま止めるか、止めて強く押すと、まっすぐな線・円・四角・三角に直す（ページに書くときと同じ）
  const tidy = () => {
    if (!cur?.moved || cur.done) return;
    const wait = performance.now() - cur.still;
    if (wait < (cur.press >= 0.8 ? 150 : 550)) return;
    const r = cleanShape(cur.p);
    if (r && !(r.kind === 'line' && wait < 550)) { cur.p = r.p; cur.done = true; cur.line = r.kind === 'line'; draw(); } else if (wait >= 550) cur.still = Infinity;
  };
  pad.addEventListener('pointerdown', e => { if (cur) return; e.preventDefault(); cur = { id: e.pointerId, p: pos(e), trail: new Trail(...pos(e)), k: 300 / pad.getBoundingClientRect().width, x: e.clientX, y: e.clientY, still: performance.now(), press: e.pressure, timer: setInterval(tidy, 50) }; try { pad.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ } draw(); });
  pad.addEventListener('pointermove', e => {
    if (cur?.id !== e.pointerId) return;
    if (cur.done) { // 直した直線は、書き始めを軸に向きを変えられる（ページに書くときと同じ）
      if (!cur.line || (!cur.aim && Math.hypot(e.clientX - cur.x, e.clientY - cur.y) <= 8)) return;
      cur.aim = true;
      const [x, y] = pos(e), [ax, ay] = cur.p;
      if (Math.hypot(x - ax, y - ay) > 12 * cur.k) { cur.p = aimLine(ax, ay, x, y); draw(); }
      return;
    }
    cur.press = e.pressure;
    if (Math.hypot(e.clientX - cur.x, e.clientY - cur.y) > 5) { cur.x = e.clientX; cur.y = e.clientY; cur.still = performance.now(); cur.moved = true; }
    const evs = e.getCoalescedEvents?.() || [];
    for (const v of evs.length ? evs : [e]) {
      const [x, y] = pos(v), [lx, ly] = cur.trail.last;
      if (!Number.isInteger(v.clientX) || !Number.isInteger(v.clientY)) cur.trail.whole = false;
      if (Math.hypot(x - lx, y - ly) >= 0.5 * cur.k) cur.trail.add(x, y);
    }
    cur.p = cur.trail.live(cur.k);
    draw();
  });
  const up = e => { if (cur?.id !== e.pointerId) return; clearInterval(cur.timer); lines.push(cur.done ? cur.p : cur.trail.done(cur.k)); ws.push(w); cur = null; draw(); };
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);
  pad.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  const back = document.createElement('button');
  back.className = 'btn'; back.textContent = '1画もどす';
  back.onclick = () => { lines.pop(); ws.pop(); draw(); };
  const body = document.createElement('div');
  body.className = 'pad-wrap';
  const row = document.createElement('div'), r = document.createElement('input'), dot = document.createElement('i');
  row.className = 'pop-row pad-width'; r.type = 'range'; r.min = 3; r.max = 60; r.value = w; r.setAttribute('aria-label', '線の太さ');
  const size = () => { dot.style.setProperty('--s', `${w}px`); };
  r.oninput = () => { w = +r.value; size(); };
  size();
  row.append('太さ', r, dot);
  body.append(pad, row, back);
  const ok = await hooks.ask('いつも使う記号や文字を、枠の中に書いてください。\n円・四角・三角・直線は、描いたあとペンを離さずに止めると、きれいな形になります。', [{ label: 'やめる', value: false }, { label: '登録する', value: true, primary: true }], { body });
  clearInterval(cur?.timer);
  save({ pad: w });
  if (!ok || !lines.length) return;
  const xs = lines.flatMap(p => p.filter((_, i) => i % 2 === 0)), ys = lines.flatMap(p => p.filter((_, i) => i % 2));
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sw = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const m = Math.max(sw, h, 1);
  list.push({ id: db.uid(), w: sw / m, h: h / m, lines: lines.map(p => p.map((v, i) => +((v - (i % 2 ? y0 : x0)) / m).toFixed(4))), lw: ws.map(v => +(v / m).toFixed(4)) });
  await db.putSymbols(list);
  render();
}
