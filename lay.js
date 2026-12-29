// 動画と音の覚えた位置の名前を、まとめて文字で台本に並べる。置いたあと、小さな窓で並べ方と間隔を決める
import { drawSvg, el } from './ink.js';
import { floatWin } from './calc.js';

const EDGE = 4; // 用紙の端との間（pt）
export const LAY = { dir: 'row', kind: 'name', row: 14, col: 4, box: false }; // row・col: 横と縦それぞれの間隔（pt）、box: 一つずつ四角で囲う
export const cleanLay = p => {
  const gap = (v, d) => (Number.isFinite(v) && v >= 0 && v <= 100 ? v : d);
  return { dir: p?.dir === 'col' ? 'col' : 'row', kind: ['name', 'num', 'both'].includes(p?.kind) ? p.kind : 'name', row: gap(p?.row, LAY.row), col: gap(p?.col, LAY.col), box: p?.box === true };
};
export const label = (m, n, kind) => (kind === 'num' || !m.n ? String(n + 1) : kind === 'both' ? `${n + 1} ${m.n}` : m.n);

// 見える幅で測る（ink.js の外枠はおおよその幅なので、間隔がそろって見えない）。字の種類は ink.js の文字と同じ
const pen = document.createElement('canvas').getContext('2d');
function wide(v, s) {
  pen.font = '100px -apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif';
  return Math.max(...v.split('\n').map(l => pen.measureText(l).width)) * s / 100;
}

// 用紙の幅より長い名前は、途中で折り返す
function fold(v, s, W) {
  let out = '', line = '';
  for (const ch of v) {
    if (line && wide(line + ch, s) > W) { out += line + '\n'; line = ''; }
    line += ch;
  }
  return out + line;
}

// bs: 一つ一つの大きさ、x・y: はじめの左上、W・H: 用紙。横は右の端で下の行へ（左をそろえる）、縦は下に入りきらなければ上へずらし、それでも余れば右の列へ
export function place(bs, { x, y, W, H, dir, gap, s }) {
  const at = [], wide = Math.max(...bs.map(b => b.w));
  const x0 = Math.max(EDGE, Math.min(x, W - EDGE - wide));
  let cx = x0, cy;
  if (dir === 'row') {
    let tall = 0;
    cy = 0;
    for (const b of bs) {
      if (cx > x0 && cx + b.w > W - EDGE) { cx = x0; cy += tall + s * 0.3; tall = 0; }
      at.push([cx, cy]);
      cx += b.w + gap; tall = Math.max(tall, b.h);
    }
    const all = cy + tall, y0 = Math.max(EDGE, Math.min(y, H - EDGE - all));
    return { at: at.map(([a, b]) => [a, b + y0]), fit: all <= H - EDGE * 2 };
  }
  const all = bs.reduce((n, b) => n + b.h + gap, -gap), y0 = Math.max(EDGE, Math.min(y, H - EDGE - all));
  let col = 0;
  cy = y0;
  for (const b of bs) {
    if (cy > y0 && cy + b.h > H - EDGE) { cx += col + s; cy = y0; col = 0; }
    at.push([cx, cy]);
    cy += b.h + gap; col = Math.max(col, b.w);
  }
  const over = Math.max(0, cx + col - (W - EDGE)), left = Math.min(over, x0 - EDGE);
  return { at: at.map(([a, b]) => [a - left, b]), fit: over <= left + 0.01 };
}

// hooks: top() 窓を置ける上の端、get() 前に選んだ並べ方、keep(並べ方)、back() 窓が閉じたとき、add(ページの要素, 文字の書き込み) 決定したとき
export function initLay(hooks) {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const btn = (text, fn, cls = '') => { const b = make('button', `btn ${cls}`, text); b.onclick = fn; return b; };
  const box = make('aside', 'calc lay'), head = make('div', 'calc-head'), x = btn('×', null, 'icon'), title = make('span', '', '並べ方');
  box.hidden = true; box.setAttribute('aria-label', '名前の並べ方'); x.setAttribute('aria-label', 'やめる');
  head.append(title, x);
  let now = null, set = { ...LAY }; // now: { page, W, H, x, y, s, c, marks, view }
  const pick = (key, list) => {
    const d = make('div', 'seg');
    d.append(...list.map(([v, t]) => { const b = btn(t, () => { set[key] = v; draw(); }); b.value = v; return b; }));
    d.show = () => { for (const b of d.children) { b.classList.toggle('on', b.value === set[key]); b.setAttribute('aria-pressed', b.value === set[key]); } };
    return d;
  };
  const dir = pick('dir', [['row', '横に並べる'], ['col', '縦に並べる']]), kind = pick('kind', [['name', '名前'], ['num', '番号'], ['both', '番号と名前']]);
  kind.classList.add('three');
  const frame = btn('', () => { set.box = !set.box; draw(); }, 'lay-box');
  const range = make('input'), num = make('b'), line = make('label', 'lay-gap'), bad = make('p', '', '用紙に入りきりません。間隔をせまくするか、文字の大きさを小さくしてから置いてください。');
  Object.assign(range, { type: 'range', min: 0, max: 100, step: 1 }); range.setAttribute('aria-label', '間隔');
  range.oninput = () => { set[set.dir] = +range.value; draw(); };
  line.append(make('span', '', '間隔'), range, num);
  const ok = btn('決定', () => {
    const { page } = now, list = draw();
    close(); hooks.keep({ ...set }); hooks.add(page, list);
  }, 'primary');
  const foot = make('div', 'lay-foot');
  foot.append(btn('やめる', () => close()), ok);
  box.append(head, dir, kind, frame, line, bad, foot);
  document.body.append(box);

  function draw() {
    const { marks, s, c, bc, W, view } = now, gap = set[set.dir], px = set.box ? s * 0.35 : 0, py = set.box ? s * 0.08 : 0; // px・py: 字と四角の間
    const list = marks.map((m, n) => ({ t: 'x', x: 0, y: 0, v: fold(label(m, n, set.kind), s, W - EDGE * 2 - px * 2), c, s }));
    const bs = list.map(it => ({ w: wide(it.v, s) + px * 2, h: it.v.split('\n').length * s * 1.3 + py * 2 }));
    const { at, fit } = place(bs, { ...now, x: now.x - px, y: now.y - py, dir: set.dir, gap });
    const r = v => +v.toFixed(2);
    list.forEach((it, n) => { it.x = r(at[n][0] + px); it.y = r(at[n][1] + py); });
    // 四角は字の下に敷き、字と組（g）にして一緒に動くようにする
    const out = set.box ? list.flatMap((it, n) => [{ t: 'b', x: r(at[n][0]), y: r(at[n][1]), w: r(bs[n].w), h: r(bs[n].h), c: bc, g: n }, { ...it, g: n }]) : list;
    drawSvg(view, out);
    dir.show(); kind.show();
    frame.textContent = `${set.box ? '✓' : '□'} 一つずつ四角で囲う`;
    frame.classList.toggle('on', set.box); frame.setAttribute('aria-pressed', set.box);
    range.value = gap; num.textContent = gap;
    bad.hidden = fit; ok.disabled = !fit;
    return out;
  }
  const opener = make('button'), win = floatWin({ box, head, btn: opener, close: x, top: hooks.top, left: () => 0, onOpen() { /* 位置は open で決める */ } });
  function close() { win.close(); if (!now) return; now.view.remove(); now = null; hooks.back(); }
  x.onclick = close;
  return {
    close,
    // o: { page, W, H, x, y, s, c, bc, marks, cx, cy }（bc: 四角の色、cx・cy: 離した画面の位置）
    open(o) {
      close();
      set = { ...hooks.get() };
      const view = el('svg', { class: 'lay-view', viewBox: `0 0 ${o.W} ${o.H}` });
      o.page.append(view);
      now = { ...o, view };
      title.textContent = `${o.marks.length}個の並べ方`;
      kind.hidden = !o.marks.some(m => m.n);
      opener.click();
      draw();
      // 置いた所と重ならないように、上下の反対側に出す
      const low = o.cy > innerHeight / 2;
      box.style.left = `${Math.max(8, innerWidth - box.offsetWidth - 12)}px`;
      box.style.top = `${low ? hooks.top() + 8 : Math.max(hooks.top() + 8, innerHeight - box.offsetHeight - 24)}px`;
    },
  };
}
