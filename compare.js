// 新しい稿へ移す前に、書き込みを1か所ずつ、古い稿（上）と新しい稿（下）で大きく見比べる画面
import * as ink from './ink.js';

const $ = id => document.getElementById(id);
const sides = { old: null, new: null };
let H = null, steps = [], at = 0, view = null, whole = false, off = [0, 0], ptr = new Map(), act = null, run = 0;

// hooks: { page(どちら 'old'|'new', 番号) → Promise<{ canvas, w, h }>, oldName(row), nNew, ink(row) → 古い稿の書き込み, shift(row, g, 番号) → Promise<[dx, dy]>, changed(row), busy, toast, close }
// steps: [{ row, g }]  g: 書き込みのまとまり { items, box, dx, dy, warn, ok: 見た, to: 移す先（なければ row と同じ）, cut: リストへ }
export const destOf = (row, g) => g.to ?? row.target;
const need = s => s.g.warn && !s.g.ok && !s.g.cut || s.row.low && !s.g.ok && !s.g.cut;

export function openCompare(hooks, list, start = 0) {
  H = hooks; steps = list; whole = false;
  $('cmp').hidden = false;
  go(Math.max(0, Math.min(list.length - 1, start)));
}
export function closeCompare() {
  if (!H) return;
  $('cmp').hidden = true; run++; ptr.clear(); act = null;
  for (const k of ['old', 'new']) { sides[k] = null; $(k === 'old' ? 'cmpOld' : 'cmpNew').textContent = ''; }
  const h = H; H = null; h.close();
}

const cur = () => steps[at];
async function go(i) {
  at = i; act = null; ptr.clear();
  const { row, g } = cur(), my = ++run;
  g.first ||= { dx: g.dx, dy: g.dy, warn: g.warn };
  texts();
  if (sides.old?.i !== row.oi || sides.new?.i !== destOf(row, g)) H.busy(true);
  try {
    const [o, n] = await Promise.all([H.page('old', row.oi), H.page('new', destOf(row, g))]);
    if (my !== run) return;
    put('old', o, row.oi); put('new', n, destOf(row, g));
    fit();
  } finally { if (my === run) H?.busy(false); }
}
function put(k, page, i) {
  const pane = $(k === 'old' ? 'cmpOld' : 'cmpNew'), layer = document.createElement('div'), rest = ink.el('g', { class: 'cmp-rest' }), one = ink.el('g', {}), box = ink.el('rect', { class: 'cmp-box' });
  const svg = ink.el('svg', { class: 'ink', viewBox: `0 0 ${page.w} ${page.h}` });
  layer.className = 'cmp-page';
  svg.append(rest, one, box); layer.append(page.canvas, svg); pane.replaceChildren(layer);
  sides[k] = { i, pane, layer, rest, one, box, w: page.w, h: page.h };
}
// 書き込みと枠を描く
function marks() {
  const { row, g } = cur(), { old: o, new: n } = sides, mine = new Set(g.items.map(it => it.id));
  ink.drawSvg(o.rest, H.ink(row).filter(it => !mine.has(it.id)), false);
  ink.drawSvg(o.one, g.items, false);
  const others = [];
  for (const v of row.groups) if (v !== g && !v.cut && destOf(row, v) === n.i) for (const it of ink.clone(v.items)) { ink.moveItem(it, v.dx, v.dy); others.push(it); }
  ink.drawSvg(n.rest, others, false);
  ink.drawSvg(n.one, g.cut ? [] : g.items, false);
  const set = (r, dx, dy) => { for (const [a, v] of Object.entries({ x: g.box.x - 4 + dx, y: g.box.y - 4 + dy, width: g.box.w + 8, height: g.box.h + 8 })) r.setAttribute(a, v); };
  set(o.box, 0, 0); set(n.box, g.dx, g.dy);
  n.box.setAttribute('class', `cmp-box ${need(cur()) ? 'warn' : 'ok'}`);
  n.box.style.display = g.cut ? 'none' : '';
  n.one.setAttribute('transform', `translate(${g.dx} ${g.dy})`);
}
function fit() {
  const { g } = cur(), { old: o } = sides, W = o.pane.clientWidth, h = o.pane.clientHeight, b = g.box;
  off = whole ? [0, 0] : [g.dx, g.dy];
  view = { x: b.x + b.w / 2, y: b.y + b.h / 2, k: whole ? W / o.w : Math.min(4, W / Math.max(b.w + 160, 460), h / Math.max(b.h + 50, 120)) };
  // ページの外の余白が、なるべく映らないようにする
  const inside = (v, half, max) => { const m = Math.min(max / 2, half); return Math.max(m, Math.min(max - m, v)); };
  view.x = inside(view.x, W / 2 / view.k, o.w); view.y = inside(view.y, h / 2 / view.k, o.h);
  marks(); place();
}
// 古い稿と新しい稿を、同じ場所・同じ大きさで見せる
function place() {
  for (const k of ['old', 'new']) {
    const s = sides[k], [dx, dy] = k === 'new' ? off : [0, 0], st = s.layer.style;
    st.width = `${s.w * view.k}px`; st.height = `${s.h * view.k}px`;
    st.left = `${s.pane.clientWidth / 2 - (view.x + dx) * view.k}px`; st.top = `${s.pane.clientHeight / 2 - (view.y + dy) * view.k}px`;
  }
}
function texts() {
  const { row, g } = cur(), to = destOf(row, g), left = steps.filter(need).length;
  $('cmpCount').textContent = `${at + 1} / ${steps.length}`;
  $('cmpLeft').textContent = left ? `要確認 あと ${left}` : '要確認はありません';
  $('cmpLeft').className = `chip${left ? ' warn' : ''}`;
  $('cmpOldCap').textContent = `古い稿 ${H.oldName(row)}`;
  $('cmpNewCap').textContent = g.cut ? '新しい稿には入れず、切り取りリストへ' : `新しい稿 ${to + 1}枚目${g.ok ? '・確認ずみ' : need(cur()) ? '・要確認' : ''}`;
  $('cmpPage').textContent = `${to + 1}枚目`;
  $('cmpMinus').disabled = to <= 0 || g.cut; $('cmpPlus').disabled = to >= H.nNew - 1 || g.cut;
  $('cmpCut').textContent = g.cut ? '切り取りをやめる' : '切り取ってリストへ';
  $('cmpCut').classList.toggle('on', !!g.cut);
  $('cmpPrev').disabled = at === 0;
  $('cmpLater').disabled = at === steps.length - 1;
  $('cmpWhole').textContent = whole ? 'この書き込みに寄る' : 'ページ全体';
}
const changed = () => { H.changed(cur().row); texts(); if (sides.new) marks(); };

$('cmpClose').onclick = closeCompare;
$('cmpWhole').onclick = () => { whole = !whole; texts(); if (sides.old) fit(); };
$('cmpPrev').onclick = () => go(at - 1);
$('cmpLater').onclick = () => go(at + 1);
$('cmpOk').onclick = () => {
  cur().g.ok = true; changed();
  if (at < steps.length - 1) { go(at + 1); return; }
  const left = steps.findIndex(need);
  if (left >= 0) { H.toast('とばした所に戻ります'); go(left); } else { H.toast('全部確かめました'); closeCompare(); }
};
$('cmpCut').onclick = () => { const { g } = cur(); g.cut = !g.cut; changed(); };
$('cmpReset').onclick = () => { const { g } = cur(); Object.assign(g, g.first, { ok: false, cut: false }); delete g.to; changed(); go(at); };
async function turn(d) {
  const { row, g } = cur(), to = destOf(row, g) + d;
  if (to < 0 || to >= H.nNew || act) return;
  const my = ++run;
  H.busy(true);
  try {
    const [dx, dy] = await H.shift(row, g, to);
    if (my !== run) return;
    Object.assign(g, { dx, dy, ok: false, warn: true });
    if (to === row.target) delete g.to; else g.to = to;
    H.changed(row);
    await go(at);
  } finally { H?.busy(false); }
}
$('cmpMinus').onclick = () => turn(-1);
$('cmpPlus').onclick = () => turn(1);

// 新しい稿の枠の中をドラッグ：書き込みを動かす。枠の外を軽く押す：そこへ持ってくる。ほかの所：見る場所を動かす。2本指：広げる
const pts = () => [...ptr.values()];
$('cmpPanes').addEventListener('pointerdown', e => {
  const pane = e.target.closest('.cmp-pane');
  if (!pane || !sides.new || e.button) return;
  e.preventDefault();
  try { pane.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
  if (e.pointerType === 'pen') ptr.clear(); // 手のひらを拾っていても、ペンを優先する
  else if (act?.pen) return;
  ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, pane });
  const { g } = cur();
  if (ptr.size === 1) {
    const r = sides.new.box.getBoundingClientRect(), m = 14;
    const on = pane === sides.new.pane && !g.cut && e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m;
    act = { move: on, tap: !on && !g.cut && pane === sides.new.pane, pen: e.pointerType === 'pen', x: e.clientX, y: e.clientY, dx: g.dx, dy: g.dy, v: { ...view } };
  } else if (ptr.size === 2) {
    if (act?.move) { g.dx = act.dx; g.dy = act.dy; marks(); }
    act = { zoom: true, v: { ...view }, p: pts().map(p => ({ ...p })) };
  }
});
$('cmpPanes').addEventListener('pointermove', e => {
  const p = ptr.get(e.pointerId);
  if (!p || !act) return;
  p.x = e.clientX; p.y = e.clientY;
  if (act.zoom) {
    if (ptr.size < 2) return;
    const [a, b] = pts(), [c, d] = act.p, r = c.pane.getBoundingClientRect(), k0 = act.v.k;
    const k = Math.max(0.4, Math.min(8, k0 * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, Math.hypot(c.x - d.x, c.y - d.y))));
    const mx = r.left + r.width / 2, my = r.top + r.height / 2; // 指の間の点が、指についてくるように
    view = { k, x: act.v.x + ((c.x + d.x) / 2 - mx) / k0 - ((a.x + b.x) / 2 - mx) / k, y: act.v.y + ((c.y + d.y) / 2 - my) / k0 - ((a.y + b.y) / 2 - my) / k };
    place();
    return;
  }
  const dx = (e.clientX - act.x) / view.k, dy = (e.clientY - act.y) / view.k;
  if (Math.hypot(dx, dy) * view.k > 3) act.moved = true;
  if (!act.moved) return;
  if (act.move) {
    const { g } = cur();
    g.dx = act.dx + dx; g.dy = act.dy + dy;
    sides.new.one.setAttribute('transform', `translate(${g.dx} ${g.dy})`);
    sides.new.box.setAttribute('x', g.box.x - 4 + g.dx); sides.new.box.setAttribute('y', g.box.y - 4 + g.dy);
  } else { view.x = act.v.x - dx; view.y = act.v.y - dy; place(); }
});
function up(e) {
  if (!ptr.delete(e.pointerId)) return;
  const jump = act?.tap && !act.moved && e.type === 'pointerup' && !ptr.size;
  if (act?.move && act.moved || jump) {
    const { g } = cur(), n = sides.new;
    if (jump) { // 軽く押した所へ、書き込みの真ん中を持ってくる
      const r = n.layer.getBoundingClientRect();
      g.dx = (e.clientX - r.left) / view.k - g.box.x - g.box.w / 2; g.dy = (e.clientY - r.top) / view.k - g.box.y - g.box.h / 2;
    }
    if (e.type === 'pointercancel') { g.dx = act.dx; g.dy = act.dy; } else { // ページの外へ出さない
      g.dx = Math.max(Math.min(0, -g.box.x), Math.min(Math.max(0, n.w - g.box.x - g.box.w), g.dx));
      g.dy = Math.max(Math.min(0, -g.box.y), Math.min(Math.max(0, n.h - g.box.y - g.box.h), g.dy));
    }
    changed();
  }
  if (!ptr.size) act = null; else if (act?.zoom) { const [p] = pts(); act = { x: p.x, y: p.y, v: { ...view } }; }
}
for (const n of ['pointerup', 'pointercancel']) $('cmpPanes').addEventListener(n, up);
$('cmpPanes').addEventListener('touchstart', e => e.preventDefault(), { passive: false });
$('cmpPanes').addEventListener('wheel', e => { if (!view) return; e.preventDefault(); view.k = Math.max(0.4, Math.min(8, view.k * Math.exp(-e.deltaY / 500))); place(); }, { passive: false });
window.addEventListener('resize', () => { if (H && sides.new && view) fit(); });
