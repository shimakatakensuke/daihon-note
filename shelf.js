// 切り取ったもののリスト。台本ごとに覚え、何度でも置ける
// 1件: { id, at: 時刻, from: 元のページの呼び名, items: 書き込み }  新しい順
import * as db from './db.js';
import * as ink from './ink.js';
import { startDrag } from './palette.js';

const MAX = 50;
let list = [], doc = null, hooks = null;

// hooks: { btn, open(中身), close(), scale(), put(items, 置く所 {x,y} か null) }
export function init(h) { hooks = h; }
export async function load(docId) { doc = docId; list = []; badge(); const v = await db.getShelf(docId); if (doc === docId) { list = v; badge(); } }
export function add(items, from) { return addAll([{ items, from }]); }
export async function addAll(rows) {
  list = [...rows.map(r => ({ id: db.uid(), at: Date.now(), from: r.from, items: ink.clone(r.items) })), ...list].slice(0, MAX);
  badge();
  await db.putShelf(doc, list);
}
function badge() {
  const n = hooks.btn.querySelector('.count');
  n.textContent = list.length || ''; n.hidden = !list.length;
}

function thumb(items, pad) {
  const b = ink.unionBox(items), svg = ink.el('svg', { class: 'ink', viewBox: `${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}` });
  ink.drawSvg(svg, items);
  return { svg, b };
}
export function show() {
  const box = document.createElement('div'), hint = document.createElement('p');
  hint.className = 'shelf-hint';
  if (!list.length) hint.textContent = '書き込みを選んではさみのボタンを押すと、ここに残ります。';
  else hint.textContent = 'ペンでページへドラッグするか、軽く押すと置けます。置いてもリストに残ります。';
  box.className = 'shelf';
  for (const e of list) {
    const c = document.createElement('div'), v = document.createElement('div'), cap = document.createElement('small'), x = document.createElement('button');
    c.className = 'shelf-cell'; v.className = 'shelf-view'; v.tabIndex = 0; v.setAttribute('role', 'button'); v.setAttribute('aria-label', `${e.from} から切り取ったものを置く`);
    v.append(thumb(e.items, 3).svg);
    cap.textContent = e.from;
    x.className = 'pal-del'; x.textContent = '×'; x.setAttribute('aria-label', 'リストから消す');
    x.onclick = () => { list = list.filter(o => o !== e); badge(); db.putShelf(doc, list).catch(console.error); show(); };
    const tap = () => { hooks.close(); hooks.put(e.items, null); };
    // 指はリストを送るのに使うので、押したときだけ。ペンとマウスはドラッグで置く
    let touch = false;
    v.addEventListener('touchstart', ev => { if (ev.touches[0].touchType === 'stylus') ev.preventDefault(); }, { passive: false });
    v.addEventListener('click', () => { if (touch) tap(); });
    v.addEventListener('keydown', ev => { if (ev.key === 'Enter') tap(); });
    v.addEventListener('pointerdown', ev => {
      touch = ev.pointerType === 'touch';
      if (touch || ev.button) return;
      const { svg, b } = thumb(e.items, 0), k = hooks.scale(), x0 = ev.clientX, y0 = ev.clientY, pop = v.closest('.pop');
      svg.style.width = `${Math.max(b.w, 1) * k}px`; svg.style.height = `${Math.max(b.h, 1) * k}px`; svg.style.visibility = 'hidden';
      let far = false;
      const move = m => { if (!far && Math.hypot(m.clientX - x0, m.clientY - y0) > 8) { far = true; svg.style.visibility = ''; pop.classList.add('away'); } }; // 下のページが見えるように、リストを隠す
      const end = () => { v.removeEventListener('pointermove', move); pop.classList.remove('away'); if (far) hooks.close(); };
      v.addEventListener('pointermove', move);
      startDrag(ev, v, svg, (cx, cy) => { if (far) hooks.put(e.items, { x: cx, y: cy }); else tap(); });
      for (const n of ['pointerup', 'pointercancel']) v.addEventListener(n, end, { once: true });
    });
    c.append(v, cap, x);
    box.append(c);
  }
  hooks.open(hint, box);
}
