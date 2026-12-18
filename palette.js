// いつも使う記号のパレット。手書きで登録し、右端からページへドラッグして置く
// 記号: { id, w, h, lines:[[x0,y0,x1,y1,...]] }  いちばん長い辺を 1 とした大きさ
import * as db from './db.js';
import { el, pathD } from './ink.js';

const $ = id => document.getElementById(id);
const BASE = 26; // 置いたときの長い辺（pt）
const SIZES = [0.5, 0.7, 1, 1.4, 2, 2.8, 4];
let list = [], editing = false, sizeI = 2, hooks = null;

function symbolSvg(s, pad = 0.06) {
  const svg = el('svg', { viewBox: `${-pad} ${-pad} ${s.w + pad * 2} ${s.h + pad * 2}` });
  for (const p of s.lines) svg.appendChild(el('path', { d: pathD(p, 4), fill: 'none', stroke: 'currentColor', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' }));
  return svg;
}

// hooks: { color(), width(), pageScale(), drop(lines, clientX, clientY), ask }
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
function setSize(i) {
  sizeI = Math.max(0, Math.min(SIZES.length - 1, i));
  try { localStorage.setItem('daihon-pal', JSON.stringify({ size: sizeI })); } catch (e) { /* 使えない環境 */ }
  render();
}
export function recolorPalette() { if (hooks) $('palette').style.color = hooks.color(); }

function render() {
  const box = $('palItems');
  box.textContent = '';
  $('palEdit').textContent = editing ? '完了' : '整理';
  $('palEdit').hidden = !list.length;
  $('palSize').textContent = `${Math.round(SIZES[sizeI] * 100)}%`;
  $('palette').classList.toggle('editing', editing);
  for (const s of list) {
    const b = document.createElement('div');
    b.className = 'pal-cell';
    b.appendChild(symbolSvg(s));
    if (editing) {
      const x = document.createElement('button');
      x.className = 'pal-del'; x.textContent = '×'; x.setAttribute('aria-label', 'この記号を消す');
      x.onclick = async () => { list = list.filter(v => v !== s); if (!list.length) editing = false; await db.putSymbols(list); render(); };
      b.appendChild(x);
    } else b.addEventListener('pointerdown', e => startDrag(e, b, s));
    box.appendChild(b);
  }
  recolorPalette();
}

function startDrag(e, cell, s) {
  if (e.button) return;
  e.preventDefault();
  const size = BASE * SIZES[sizeI], k = hooks.pageScale();
  const ghost = symbolSvg(s, 0);
  ghost.classList.add('pal-ghost');
  ghost.style.width = `${Math.max(s.w, 0.02) * size * k}px`;
  ghost.style.height = `${Math.max(s.h, 0.02) * size * k}px`;
  ghost.style.color = hooks.color();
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
    hooks.drop(s.lines.map(p => p.map((v, i) => (v - (i % 2 ? s.h : s.w) / 2) * size)), ev.clientX, ev.clientY);
  };
  cell.addEventListener('pointermove', move);
  cell.addEventListener('pointerup', end);
  cell.addEventListener('pointercancel', end);
}

// 登録画面：四角の中に手書きする
async function openPad() {
  const pad = el('svg', { viewBox: '0 0 300 300', class: 'pad' });
  const lines = [];
  let cur = null;
  const pos = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 300, (e.clientY - r.top) / r.height * 300]; };
  const draw = () => {
    pad.textContent = '';
    for (const p of cur ? [...lines, cur.p] : lines) pad.appendChild(el('path', { d: pathD(p), fill: 'none', stroke: '#1b1b1b', 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  };
  pad.addEventListener('pointerdown', e => { if (cur) return; e.preventDefault(); cur = { id: e.pointerId, p: pos(e) }; try { pad.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ } draw(); });
  pad.addEventListener('pointermove', e => {
    if (cur?.id !== e.pointerId) return;
    const evs = e.getCoalescedEvents?.() || [];
    for (const v of evs.length ? evs : [e]) cur.p.push(...pos(v));
    draw();
  });
  const up = e => { if (cur?.id !== e.pointerId) return; lines.push(cur.p); cur = null; draw(); };
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);
  pad.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  const back = document.createElement('button');
  back.className = 'btn'; back.textContent = '1画もどす';
  back.onclick = () => { lines.pop(); draw(); };
  const body = document.createElement('div');
  body.className = 'pad-wrap';
  body.append(pad, back);
  const ok = await hooks.ask('いつも使う記号や文字を、枠の中に書いてください。', [{ label: 'やめる', value: false }, { label: '登録する', value: true, primary: true }], { body });
  if (!ok || !lines.length) return;
  const xs = lines.flatMap(p => p.filter((_, i) => i % 2 === 0)), ys = lines.flatMap(p => p.filter((_, i) => i % 2));
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const m = Math.max(w, h, 1);
  list.push({ id: db.uid(), w: w / m, h: h / m, lines: lines.map(p => p.map((v, i) => +((v - (i % 2 ? y0 : x0)) / m).toFixed(4))) });
  await db.putSymbols(list);
  render();
}
