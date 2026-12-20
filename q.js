// Q（きっかけ）の番号と、その近くの書き込み
import { bbox } from './ink.js';

const isWhole = it => it.t === 'n' && !!it.q; // 自動で Q1, Q2, … と振る Q
// 小数点の Q（Q1.5 など）。小数点の後ろは選んだまま変えず、前の整数だけ、すぐ前の Q に合わせる。印は番号の形だけなので、前の版で開いても同じ番号で出る
export const isDec = it => it.t === 'n' && !it.q && !it.a && /^Q\d+\.\d$/.test(it.n);
export const isQ = it => isWhole(it) || isDec(it);
export const isAuto = it => it.t === 'n' && !!it.a; // 自動で 1, 2, 3 … と振る番号（Q とは別に数える）

// ページの中の Q（か番号）を、上から順（同じ高さなら左から）に並べる
export function sortQ(list, is = isQ) {
  const qs = list.filter(is).sort((a, b) => a.y - b.y || a.x - b.x), rows = [];
  for (const q of qs) {
    const r = rows.at(-1);
    if (r && q.y - r[0].y < Math.min(bbox(q).h, bbox(r[0]).h) * 0.5) r.push(q); else rows.push([q]);
  }
  return rows.flatMap(r => r.sort((a, b) => a.x - b.x));
}

// 同じページで、it より前にある（整数の）Q の数
const before = (list, it) => sortQ([...list.filter(v => v.id !== it.id), it], v => v === it || isWhole(v)).indexOf(it);

// 全部のページを通して、Q1, Q2, … と 1, 2, … をそれぞれ振り直す。番号が変わったページを返す
export function renumber(pages, order) {
  const changed = [];
  let n = 0, m = 0;
  for (const i of order) {
    let c = false;
    const top = n;
    for (const q of sortQ(pages[i] || [], isWhole)) {
      const v = `Q${++n}`;
      if (q.n !== v) { q.n = v; c = true; }
    }
    for (const d of (pages[i] || []).filter(isDec)) {
      const v = `Q${top + before(pages[i], d)}${d.n.slice(-2)}`;
      if (d.n !== v) { d.n = v; c = true; }
    }
    for (const a of sortQ(pages[i] || [], isAuto)) {
      const v = String(++m);
      if (a.n !== v) { a.n = v; c = true; }
    }
    if (c) changed.push(i);
  }
  return changed;
}

// 小数点の Q を置く所の、すぐ前にある Q の番号（前になければ 0）
export function baseAt(pages, order, i, it) {
  let n = 0;
  for (const k of order) {
    if (k === i) return n + before(pages[k] || [], it);
    n += (pages[k] || []).filter(isWhole).length;
  }
  return n;
}

// 2つの四角のすき間（上下は、行が違うと離れて見えるように重くする）
export const gap = (a, b) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), 1.8 * Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));

// 文字ではなさそうな線（長い直線・矢印・大きな囲み）
function notText(it, b, h) {
  if (Math.max(b.w, b.h) > h * 5) return true;
  const p = it.p, end = Math.hypot(p.at(-2) - p[0], p.at(-1) - p[1]);
  if (end < h * 1.7) return false;
  let len = 0;
  for (let i = 2; i < p.length; i += 2) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return end > len * 0.93;
}

// それぞれの Q の近くに書いたものを集める。id → { strokes, texts, words }（words は手書きを言葉ごとに分けたもの。読む順）
// 先に手書きを1行ずつの言葉にまとめ、言葉ごとにいちばん近い Q へ付ける（上下の行が混ざらないように）
export function nearby(list) {
  const qs = sortQ(list), out = new Map(qs.map(q => [q.id, { strokes: [], texts: [], words: [] }]));
  if (!qs.length) return out;
  const hs = qs.map(q => bbox(q).h).sort((a, b) => a - b), h = Math.max(16, hs[hs.length >> 1]);
  const words = [];
  for (const it of list) {
    if (it.t === 'x') words.push({ its: [it], bs: [], b: bbox(it) });
    else if (it.t === 's' && it.k !== 'hl') { const b = bbox(it); if (!notText(it, b, h)) words.push({ its: [it], bs: [b], b }); }
  }
  // 同じ行か：縦の重なりが十分ある。点や「ー」のように低いものは、真ん中が相手の高さに入っていればよい
  const sameRow = (a, b) => {
    const [lo, hi] = a.h < b.h ? [a, b] : [b, a], mid = lo.y + lo.h / 2;
    if (Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w) > h * 0.75) return false;
    if (lo.h < h * 0.35) return mid > hi.y - h * 0.2 && mid < hi.y + hi.h + h * 0.1;
    return Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > lo.h * 0.4;
  };
  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j < words.length; j++) {
      if (!words[i].bs.some(a => words[j].bs.some(b => sameRow(a, b)))) continue;
      const [w] = words.splice(j, 1);
      words[i].its.push(...w.its); words[i].bs.push(...w.bs);
      j = i; // 広がったので、もう一度はじめから比べる
    }
  }
  for (const w of words) if (w.bs.length) {
    const x = Math.min(...w.bs.map(b => b.x)), y = Math.min(...w.bs.map(b => b.y));
    w.b = { x, y, w: Math.max(...w.bs.map(b => b.x + b.w)) - x, h: Math.max(...w.bs.map(b => b.y + b.h)) - y };
  }
  // 近さに、真ん中の高さのずれを足して比べる
  const mid = b => b.y + b.h / 2;
  for (const w of words) {
    let bd = Infinity;
    for (const q of qs) {
      const b = bbox(q), d = gap(w.b, b);
      if (d < h * 1.4 && d + Math.abs(mid(w.b) - mid(b)) * 0.5 < bd) { bd = d + Math.abs(mid(w.b) - mid(b)) * 0.5; w.q = q.id; }
    }
  }
  // 2行目から先：Q からは遠くても、付いた言葉のすぐ下か上にあれば同じ Q
  for (let go = true; go;) {
    go = false;
    for (const w of words) if (!w.q) {
      const near = words.filter(o => o.q).map(o => [gap(w.b, o.b), o.q]).sort((a, b) => a[0] - b[0])[0];
      if (near && near[0] < h * 0.6) { w.q = near[1]; go = true; }
    }
  }
  words.sort((a, b) => a.b.y + a.b.h / 2 - b.b.y - b.b.h / 2);
  for (const w of words) if (w.q) {
    const o = out.get(w.q);
    if (!w.bs.length) { o.texts.push(...w.its); continue; }
    o.strokes.push(...w.its);
    // 前の言葉と高さが同じくらいなら、左から読む
    const last = o.words.at(-1);
    if (last && mid(w.b) - mid(last.b) < h * 0.5 && w.b.x < last.b.x) o.words.splice(-1, 0, w); else o.words.push(w);
  }
  for (const o of out.values()) o.words = o.words.map(w => w.its.map(s => s.p));
  return out;
}

// いちばん近い、印刷された言葉。台本は左に映像の四角、右に音や照明の欄があるので、左を優先する
//  texts: [{ s, x, y, w, h }] → { text, lines: [1行ごとの四角] }。見つからなければ null
export function printedNear(q, texts) {
  const b = bbox(q);
  let best = null, bd = 90;
  for (const t of texts) {
    const d = gap(t, b) + (t.x > b.x + b.w ? 30 : 0);
    if (d < bd) { bd = d; best = t; }
  }
  if (!best) return null;
  const group = [best];
  for (let k = 0; k < group.length && group.length < 8; k++) {
    for (const t of texts) {
      const a = group[k];
      if (!group.includes(t) && Math.min(a.x + a.w, t.x + t.w) - Math.max(a.x, t.x) > -3 && Math.max(a.y, t.y) - Math.min(a.y + a.h, t.y + t.h) < 5) group.push(t);
    }
  }
  group.sort((a, c) => (Math.abs(a.y - c.y) < 3 ? a.x - c.x : a.y - c.y));
  const lines = [];
  for (const t of group) {
    const l = lines.at(-1);
    if (l && Math.abs(l.y - t.y) < 3) { const r = Math.max(l.x + l.w, t.x + t.w); l.x = Math.min(l.x, t.x); l.w = r - l.x; l.h = Math.max(l.h, t.h); } else lines.push({ x: t.x, y: t.y, w: t.w, h: t.h });
  }
  return { text: group.map(t => t.s.trim()).join('').slice(0, 60), lines };
}

// PDF の中の文字情報が壊れている（日本語や英数字として読めない字が多い）か
export function garbled(texts) {
  const s = texts.map(t => t.s).join('').replace(/\s/g, '');
  const bad = s.replace(/[\x21-\x7e\u00a0-\u00ff\u2000-\u27ff\u3000-\u30ff\u3200-\u33ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/g, '');
  return s.length > 0 && bad.length > s.length * 0.1;
}

// 書き込みが変わったかどうかの目印（移動だけなら変わらない）
export const inkSign = near => `${near.strokes.length}:${near.strokes.reduce((a, s) => a + s.p.length, 0)}`;
