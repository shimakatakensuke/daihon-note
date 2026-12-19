// 「囲み」: 落とした所にある数字や言葉のひとかたまりを見つける。座標はページの pt（左上が原点）
import { bbox } from './ink.js';

const away = (b, x, y) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
const join = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

// どちらも { b: 見つけた範囲, d: 落とした所からの距離, one: 1文字か } を返す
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
      const n = join(cur, b);
      if (n.h > Math.max(cur.h, b.h) * 1.9 && Math.min(cur.h, b.h) > 8) continue; // 上下の別の行まで広げない
      rest.delete(b); cur = n; grown = true;
    }
  }
  if (cur.w > cur.h * 1.15 && !(cur.w < 40 && boxes.includes(cur))) return { b: cur, d, one: false }; // boxes にあるもの = 「一」のような1画だけのもの
  // 1文字なら、縦書きの続きがないか、すぐ上と下を見る
  const em = Math.max(cur.w, cur.h);
  let one = true;
  for (let grown = true; grown;) {
    grown = false;
    for (const b of rest) {
      const dy = Math.max(b.y - cur.y - cur.h, cur.y - b.y - b.h), over = Math.min(cur.x + cur.w, b.x + b.w) - Math.max(cur.x, b.x);
      if (dy > em * 0.5 || b.w > em * 1.4 || over < Math.min(b.w, cur.w) * 0.5) continue;
      rest.delete(b); cur = join(cur, b); grown = true;
    }
  }
  if (cur.h > em * 1.4) one = false;
  return { b: cur, d, one };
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
  let parts = 1; // すき間で分かれた数
  const run = step => { let e = s, miss = 0; for (let c = s + step; c >= 0 && c < W && miss <= gap; c += step) { const v = col(c); if (v === 2) break; if (v) { if (miss) parts++; e = c; miss = 0; } else miss++; } return e; };
  const a = run(-1), b = run(1);
  let r0 = n, r1 = -1;
  for (const r of rows) {
    let m = 0;
    for (let c = a; c <= b; c++) if (ink(c, r)) m++;
    if (m) { r0 = Math.min(r0, r); r1 = r; }
  }
  if (r1 < r0) return null;
  const box = { x: a / scale, y: (top + r0) / scale, w: (b - a + 1) / scale, h: (r1 - r0 + 1) / scale };
  if (box.w > box.h * 1.25 && !(parts === 1 && box.w < h * 1.15)) return { b: box, d, one: false };
  const tall = down(g, W, H, scale, box, bg, h);
  if (tall === 'line') return null;
  return { b: tall || box, d, one: !tall };
}

// 1文字だけ見つかったとき、縦書きの続きを上下にたどる。続きがなければ null、文字でなく線なら 'line'
function down(g, W, H, scale, box, bg, h) {
  const em = Math.max(box.w, box.h, h * 0.95) * scale, mid = (box.x + box.w / 2) * scale, half = em * 0.62, side = em * 1.15;
  const x0 = Math.max(0, Math.floor(mid - side)), x1 = Math.min(W, Math.ceil(mid + side)), w = x1 - x0, px = g.getImageData(x0, 0, w, H).data;
  const ink = (c, r) => { const k = (r * w + c) * 4; return Math.abs(px[k] - bg[0]) + Math.abs(px[k + 1] - bg[1]) + Math.abs(px[k + 2] - bg[2]) > 150; };
  const l = Math.round(mid - half) - x0, q = Math.round(mid + half) - x0;
  // 行ごとに、0: 何もない / 1: 文字の幅の中だけ / 2: 横にも続いている（横書きの行や、表の線）
  const row = r => {
    let inside = 0, left = 0, right = 0;
    for (let c = 0; c < w; c++) if (ink(c, r)) { if (c < l) left++; else if (c > q) right++; else inside++; }
    if (inside > (q - l) * 0.97) return 2;
    return inside ? (left > 2 * scale || right > 2 * scale ? 2 : 1) : 0;
  };
  const walk = (from, step) => { let e = from, last = from, miss = 0, solid = 0; for (let r = from + step; r >= 0 && r < H && miss <= em * 0.9; r += step) {
    const v = row(r);
    if (v === 2) break;
    if (!v) { miss++; solid = 0; continue; }
    if (!solid++) last = e;
    if (solid > em * 1.4) return last; // 途切れずに長いのは、文字ではなく矢印や線
    e = r; miss = 0;
  } return e; };
  // 落とした所が矢印や縦の線なら、文字ではない
  let t = Math.round((box.y + box.h / 2) * scale), u = t;
  while (t > 0 && row(t - 1)) t--;
  while (u < H - 1 && row(u + 1)) u++;
  if (u - t > h * 2 * scale) return 'line';
  const a = walk(Math.round(box.y * scale), -1), b = walk(Math.round((box.y + box.h) * scale) - 1, 1);
  if (b - a < em * 1.5) return null;
  let c0 = w, c1 = -1;
  for (let c = Math.max(0, l); c <= Math.min(w - 1, q); c++) for (let r = a; r <= b; r++) if (ink(c, r)) { c0 = Math.min(c0, c); c1 = c; break; }
  return { x: (x0 + c0) / scale, y: a / scale, w: (c1 - c0 + 1) / scale, h: (b - a + 1) / scale };
}

// 見つからなければ null。手書きと印刷の両方が近いときは、近いほう（同じなら手書き）
export function findWords(canvas, scale, texts, items, x, y) {
  const a = handAt(items, x, y), p = printAt(canvas, scale, texts, x, y), r = a && (!p || a.d <= p.d) ? a : p;
  if (!r) return null;
  if (r.one) { // 1文字：長いほうに余白を足した正方形
    const side = Math.max(r.b.w, r.b.h), s = side + Math.max(3, Math.min(8, side * 0.3)) * 2;
    return { x: r.b.x + r.b.w / 2 - s / 2, y: r.b.y + r.b.h / 2 - s / 2, w: s, h: s };
  }
  const m = Math.max(3, Math.min(8, Math.min(r.b.w, r.b.h) * 0.35)); // 横書きは左端から、縦書きは上端から、まわりに同じ余白をとった長方形
  return { x: r.b.x - m, y: r.b.y - m, w: r.b.w + m * 2, h: r.b.h + m * 2 };
}
