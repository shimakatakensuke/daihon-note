// 画面に出す紙の色（白・アイボリー・黒）。変えるのは画面の見た目だけで、保存する色・書き出すPDFは変えない
// 黒: 紙は黒に近い色、文字は明るい灰色。色は、色合いを保って明るさだけを裏返す。写真はネガにせず、少し暗くする

export const LOOKS = ['white', 'cream', 'black'];
export const CREAM = '#f6edd8';
const LOW = 18, DIM = 204; // 黒い紙の明るさ（#121212）と、白をどこまで抑えるか（/255）。白い文字は #dedede になる
const hex2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

// 書き込みの色 → 黒い紙で見える色。黒・灰色は明るさを裏返し、色のあるものは、暗ければ同じ色合いで明るくする
const shades = new Map();
export function shade(c) {
  if (!/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (shades.has(c)) return shades.get(c);
  const v = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), lum = p => 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2], l = lum(v);
  const want = Math.max(...v) - Math.min(...v) > 60 ? Math.max(l, 255 - l, 150) : 255 - l;
  let o = v.map(x => x + want - l);
  const top = Math.max(...o), low = Math.min(...o);
  if (top > 255) o = o.map(x => want + (x - want) * (255 - want) / (top - want));
  if (low < 0) o = o.map(x => want + (x - want) * want / (want - low));
  const out = `#${o.map(x => hex2(x * 0.86 + LOW)).join('')}`;
  shades.set(c, out);
  return out;
}

// 写真と、濃い色で塗られた帯の場所 → [[x, y, w, h]]（src の画素）。裏返さずに、そのままの色で残す
// PDF の中の絵の一覧は使わない（ページ全体が1枚の絵になっている台本があるため、描いた結果だけを見る）
const CELL = 8, probe = document.createElement('canvas');
export function keepAreas(src) {
  const cw = Math.max(1, Math.min(120, Math.floor(src.width / CELL))), ch = Math.max(1, Math.round(cw * src.height / src.width)), w = cw * CELL, h = ch * CELL;
  probe.width = w; probe.height = h;
  const g = probe.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, white = i => Math.min(d[i], d[i + 1], d[i + 2]) > 232;
  // 白がほとんどないマスをつなげて、四角いかたまりを探す（文字や線のマスには白が残る）
  const solid = new Uint8Array(cw * ch), out = [];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    let n = 0;
    for (let v = 0; v < CELL; v++) for (let u = 0; u < CELL; u++) if (white(((y * CELL + v) * w + x * CELL + u) * 4)) n++;
    solid[y * cw + x] = n < CELL * CELL * 0.15 ? 1 : 0;
  }
  for (let s = 0; s < solid.length; s++) {
    if (solid[s] !== 1) continue;
    let x0 = cw, x1 = 0, y0 = ch, y1 = 0, n = 0;
    const todo = [s];
    solid[s] = 2;
    while (todo.length) {
      const c = todo.pop(), x = c % cw, y = (c - x) / cw;
      n++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (u >= 0 && v >= 0 && u < cw && v < ch && solid[v * cw + u] === 1) { solid[v * cw + u] = 2; todo.push(v * cw + u); }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < 4 || bh < 2 || n < bw * bh * 0.6) continue;
    // 濃い色か、色がたくさんある（写真）なら残す。薄い色で塗っただけの所は、紙と同じように裏返す
    const bins = new Map();
    let lum = 0, m = 0;
    for (let y = y0 * CELL; y < (y1 + 1) * CELL; y += 2) for (let x = x0 * CELL; x < (x1 + 1) * CELL; x += 2) {
      const i = (y * w + x) * 4;
      if (white(i)) continue;
      m++; lum += 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
      const k = (d[i] >> 6) << 4 | (d[i + 1] >> 6) << 2 | d[i + 2] >> 6;
      bins.set(k, (bins.get(k) || 0) + 1);
    }
    const many = [...bins.values()].filter(v => v > m * 0.01).length >= 8 && Math.max(...bins.values()) < m * 0.6;
    if (lum / m < 150 || many) out.push(snap(src, x0 * src.width / cw, y0 * src.height / ch, bw * src.width / cw, bh * src.height / ch, src.width / cw));
  }
  return out;
}
// マスの大きさで見つけた四角を、ほんとうの縁に合わせる（白い縁や、裏返った縁が残らないように）
function snap(src, x, y, w, h, pad) {
  const X = Math.max(0, Math.floor(x - pad)), Y = Math.max(0, Math.floor(y - pad)), W = Math.min(src.width, Math.ceil(x + w + pad)) - X, H = Math.min(src.height, Math.ceil(y + h + pad)) - Y;
  const d = src.getContext('2d').getImageData(X, Y, W, H).data;
  let l = Math.round(x) - X, t = Math.round(y) - Y, r = Math.min(W, Math.round(x + w) - X) - 1, b = Math.min(H, Math.round(y + h) - Y) - 1;
  const full = (n, of, at) => { let c = 0; for (let k = n; k <= of; k++) { const i = at(k) * 4; if (Math.min(d[i], d[i + 1], d[i + 2]) > 232) c++; } return c < (of - n + 1) * 0.5; };
  const col = u => full(t, b, k => k * W + u), row = v => full(l, r, k => v * W + k);
  while (l < r && !col(l)) l++;
  while (l > 0 && col(l - 1)) l--;
  while (r > l && !col(r)) r--;
  while (r < W - 1 && col(r + 1)) r++;
  while (t < b && !row(t)) t++;
  while (t > 0 && row(t - 1)) t--;
  while (b > t && !row(b)) b--;
  while (b < H - 1 && row(b + 1)) b++;
  return [X + l, Y + t, r - l + 1, b - t + 1];
}

// 描き終わったページ src を、紙の色を変えて dst に写す
export function paint(dst, src, paper) {
  const W = src.width, H = src.height;
  dst.width = W; dst.height = H;
  const g = dst.getContext('2d');
  g.drawImage(src, 0, 0);
  const fill = (op, c, x = 0, y = 0, w = W, h = H) => { g.globalCompositeOperation = op; g.fillStyle = c; g.fillRect(x, y, w, h); g.globalCompositeOperation = 'source-over'; };
  if (paper === 'cream') fill('multiply', CREAM);
  if (paper !== 'black') return;
  // 裏返した絵の「明るさ」だけを重ねる。iPad のメモリを使いすぎないように、帯に分けて行う
  const band = document.createElement('canvas'), t = band.getContext('2d'), step = 512;
  band.width = W; band.height = Math.min(step, H);
  for (let y = 0; y < H; y += step) {
    const h = Math.min(step, H - y);
    t.globalCompositeOperation = 'copy'; t.drawImage(src, 0, y, W, h, 0, 0, W, h);
    t.globalCompositeOperation = 'difference'; t.fillStyle = '#fff'; t.fillRect(0, 0, W, h);
    g.globalCompositeOperation = 'luminosity'; g.drawImage(band, 0, 0, W, h, 0, y, W, h);
  }
  band.width = band.height = 0;
  fill('multiply', `rgb(${DIM},${DIM},${DIM})`);
  fill('lighter', `rgb(${LOW},${LOW},${LOW})`);
  for (const [x, y, w, h] of keepAreas(src)) {
    g.drawImage(src, x, y, w, h, x, y, w, h);
    fill('multiply', `rgb(${DIM},${DIM},${DIM})`, x, y, w, h);
  }
}
