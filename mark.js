// 「囲み」: 落とした所にある数字や言葉のひとかたまりを見つける。座標はページの pt（左上が原点）
import { bbox } from './ink.js';

const away = (b, x, y) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
const join = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

// 手書き・番号・文字：近い線どうしをつないで、ひとかたまりにする
function handAt(items, x, y) {
  const boxes = items.filter(it => it.t === 'n' || it.t === 'x' || (it.t === 's' && it.k !== 'hl')).map(bbox).filter(b => b.w < 250 && b.h < 80);
  let cur = null, d = 8;
  for (const b of boxes) { const v = away(b, x, y); if (v < d) { d = v; cur = b; } }
  if (!cur) return null;
  const rest = new Set(boxes);
  for (let grown = true; grown;) {
    grown = false;
    const gx = Math.max(4, Math.min(cur.h, 40) * 0.45), gy = Math.max(2.5, Math.min(cur.w, cur.h, 40) * 0.2);
    for (const b of rest) {
      const dx = Math.max(b.x - cur.x - cur.w, cur.x - b.x - b.w), dy = Math.max(b.y - cur.y - cur.h, cur.y - b.y - b.h);
      if (dx > gx || dy > gy) continue;
      rest.delete(b);
      const n = join(cur, b);
      if (n.h > Math.max(cur.h, b.h) * 1.9 && Math.min(cur.h, b.h) > 8) continue; // 上下の別の行まで広げない
      cur = n; grown = true;
    }
  }
  return { b: cur, d };
}

// 印刷：行の高さの帯の中で、すき間があくまでを、ひとかたまりにする
// canvas は書き込みを入れないページの絵（scale 倍）、texts は PDF の文字の場所 [{x,y,w,h}]
function printAt(canvas, scale, texts, x, y) {
  const W = canvas.width, H = canvas.height, g = canvas.getContext('2d', { willReadFrequently: true });
  let line = null, d = 8;
  for (const t of texts) { if (t.h < 3 || t.w <= 0) continue; const v = away(t, x, y); if (v < d) { d = v; line = t; } }
  if (!line) { line = { y: y - 7, h: 14 }; d = 6; } // 文字の場所が分からない PDF（スキャンなど）
  const h = line.h, top = Math.max(0, Math.floor((line.y - h * 0.12) * scale)), bot = Math.min(H, Math.ceil((line.y + h * 1.25) * scale)), n = bot - top;
  if (n < 3) return null;
  const px = g.getImageData(0, top, W, n).data, cx = Math.max(0, Math.min(W - 1, Math.round(x * scale)));
  // 地の色：落とした所のまわりで、いちばん多い色
  const count = new Map();
  for (let c = Math.max(0, cx - 40 * scale); c < Math.min(W, cx + 40 * scale); c += 2) for (let r = 0; r < n; r += 2) {
    const k = (r * W + c) * 4, key = (px[k] >> 4) << 8 | (px[k + 1] >> 4) << 4 | px[k + 2] >> 4;
    count.set(key, (count.get(key) || 0) + 1);
  }
  const key = [...count].sort((a, b) => b[1] - a[1])[0][0], bg = [(key >> 8) * 16 + 8, (key >> 4 & 15) * 16 + 8, (key & 15) * 16 + 8];
  const ink = (c, r) => { const k = (r * W + c) * 4; return Math.abs(px[k] - bg[0]) + Math.abs(px[k + 1] - bg[1]) + Math.abs(px[k + 2] - bg[2]) > 150; };
  // 表の横線や、帯の色の境目は、文字とみなさない
  const l = Math.max(0, cx - 60 * scale), w = Math.min(W, cx + 60 * scale) - l, rows = [];
  for (let r = 0; r < n; r++) { let m = 0; for (let c = l; c < l + w; c += 2) if (ink(c, r)) m++; if (m * 2 < w * 0.9) rows.push(r); }
  if (rows.length < 3) return null;
  const col = c => { let m = 0; for (const r of rows) if (ink(c, r)) m++; return m >= rows.length * 0.96 ? 2 : m ? 1 : 0; }; // 2: 表の縦線や、色の変わり目
  const gap = h * 0.5 * scale;
  let s = -1;
  for (let k = 0; k < 10 * scale && s < 0; k++) { if (cx + k < W && col(cx + k) === 1) s = cx + k; else if (cx - k >= 0 && col(cx - k) === 1) s = cx - k; }
  if (s < 0) return null;
  const run = step => { let e = s, miss = 0; for (let c = s + step; c >= 0 && c < W && miss <= gap; c += step) { const v = col(c); if (v === 2) break; if (v) { e = c; miss = 0; } else miss++; } return e; };
  const a = run(-1), b = run(1);
  let r0 = n, r1 = -1;
  for (const r of rows) {
    let m = 0;
    for (let c = a; c <= b; c++) if (ink(c, r)) m++;
    if (m) { r0 = Math.min(r0, r); r1 = r; }
  }
  if (r1 < r0) return null;
  return { b: { x: a / scale, y: (top + r0) / scale, w: (b - a + 1) / scale, h: (r1 - r0 + 1) / scale }, d };
}

// 見つからなければ null。手書きと印刷の両方が近いときは、近いほう（同じなら手書き）
export function findWords(canvas, scale, texts, items, x, y) {
  const a = handAt(items, x, y), p = printAt(canvas, scale, texts, x, y), r = a && (!p || a.d <= p.d) ? a : p;
  if (!r) return null;
  const m = Math.max(2, Math.min(4, r.b.h * 0.18));
  return { x: r.b.x - m, y: r.b.y - m, w: r.b.w + m * 2, h: r.b.h + m * 2 };
}
