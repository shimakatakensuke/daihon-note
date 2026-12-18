// 古い稿 → 新しい稿 へ書き込みを移す計算
// 1) ページの対応づけ：縮小画像の似ている度合い ＋ 順番を保つ並べ合わせ（動的計画法）
// 2) ページの中での位置合わせ：書き込みのまわりの印刷内容を、新しいページで探す
import { renderPage } from './lib.js';
import { bbox, boxesTouch } from './ink.js';

const FW = 96, FH = 66;

// ページの縮小画像（濃いところほど大きい値）
export async function pageFeatures(pdf, onProg) {
  const out = [];
  const big = document.createElement('canvas');
  const small = document.createElement('canvas');
  small.width = FW; small.height = FH;
  const sc = small.getContext('2d', { willReadFrequently: true });
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    await renderPage(page, big, (FW * 3) / vp.width, false);
    sc.drawImage(big, 0, 0, FW, FH);
    const d = sc.getImageData(0, 0, FW, FH).data;
    const f = new Float32Array(FW * FH);
    for (let k = 0; k < f.length; k++) f[k] = 255 - (d[k * 4] * 0.3 + d[k * 4 + 1] * 0.59 + d[k * 4 + 2] * 0.11);
    out.push(f);
    onProg?.(i / pdf.numPages);
  }
  big.width = big.height = 0;
  return out;
}

// 全ページに共通する枠（表の線・見出し）を引いてから比べる
export function similarity(A, B) {
  const N = FW * FH;
  const mean = new Float32Array(N);
  for (const f of [...A, ...B]) for (let k = 0; k < N; k++) mean[k] += f[k];
  for (let k = 0; k < N; k++) mean[k] /= (A.length + B.length);
  const norm = X => X.map(f => {
    const g = new Float32Array(N);
    let s = 0;
    for (let k = 0; k < N; k++) { g[k] = f[k] - mean[k]; s += g[k] * g[k]; }
    s = Math.sqrt(s) + 1e-6;
    for (let k = 0; k < N; k++) g[k] /= s;
    return g;
  });
  const a = norm(A), b = norm(B);
  return a.map(x => b.map(y => { let s = 0; for (let k = 0; k < N; k++) s += x[k] * y[k]; return s; }));
}

// 順番を保ったまま、似ているページ同士を対応づける。match[古いページ] = 新しいページ or -1
export function align(S, t = 0.3) {
  const n = S.length, m = S[0]?.length || 0;
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const bt = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const up = dp[i - 1][j], left = dp[i][j - 1], diag = dp[i - 1][j - 1] + S[i - 1][j - 1] - t;
      if (diag >= up && diag >= left) { dp[i][j] = diag; bt[i][j] = 2; }
      else if (up >= left) { dp[i][j] = up; bt[i][j] = 0; }
      else { dp[i][j] = left; bt[i][j] = 1; }
    }
  }
  const match = new Array(n).fill(-1);
  let i = n, j = m;
  while (i > 0 && j > 0) {
    const k = bt[i][j];
    if (k === 2) { match[i - 1] = j - 1; i--; j--; }
    else if (k === 0) i--;
    else j--;
  }
  return match;
}

// ---- ページ内の位置合わせ ----
export const GS = 0.75; // 位置合わせ用の画像の倍率

export async function grayPage(pdf, idx) {
  const page = await pdf.getPage(idx + 1);
  const c = await renderPage(page, document.createElement('canvas'), GS, false);
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const g = new Float32Array(c.width * c.height);
  for (let k = 0; k < g.length; k++) g[k] = 255 - (d[k * 4] * 0.3 + d[k * 4 + 1] * 0.59 + d[k * 4 + 2] * 0.11);
  const out = { w: c.width, h: c.height, g };
  c.width = c.height = 0;
  return out;
}

// 近くにある書き込みをまとめる
export function groupItems(items) {
  const boxes = items.map(it => { const b = bbox(it); return { x: b.x - 8, y: b.y - 8, w: b.w + 16, h: b.h + 16 }; });
  const par = items.map((_, i) => i);
  const find = i => (par[i] === i ? i : (par[i] = find(par[i])));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (boxesTouch(boxes[i], boxes[j])) par[find(i)] = find(j);
    }
  }
  const g = new Map();
  items.forEach((it, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(it); });
  return [...g.values()];
}

function ncc(A, B, tx, ty, tw, th, step, dx, dy, Tc, Tn) {
  // A の (tx,ty,tw,th) を B の (tx+dx, ty+dy) と比べる
  let sw = 0, sww = 0, swt = 0, n = 0, k = 0;
  for (let y = 0; y < th; y += step) {
    const by = ty + y + dy;
    for (let x = 0; x < tw; x += step) {
      const bx = tx + x + dx;
      const v = (by >= 0 && by < B.h && bx >= 0 && bx < B.w) ? B.g[by * B.w + bx] : 0;
      sw += v; sww += v * v; swt += v * Tc[k]; n++; k++;
    }
  }
  const varW = sww - (sw * sw) / n;
  if (varW < 1e-3) return 0;
  return swt / (Tn * Math.sqrt(varW));
}

// 書き込みのまとまり 1 つの移動量を探す（pt 単位）。探せないときは null
export function findShift(A, B, box) {
  const M = 24;
  const x0 = Math.max(0, Math.floor((box.x - M) * GS));
  const y0 = Math.max(0, Math.floor((box.y - M) * GS));
  const x1 = Math.min(A.w, Math.ceil((box.x + box.w + M) * GS));
  const y1 = Math.min(A.h, Math.ceil((box.y + box.h + M) * GS));
  const tw = x1 - x0, th = y1 - y0;
  if (tw < 8 || th < 8) return null;
  const step = Math.max(1, Math.ceil(Math.sqrt((tw * th) / 3000)));
  // テンプレート（平均を引いたもの）
  const vals = [];
  for (let y = 0; y < th; y += step) for (let x = 0; x < tw; x += step) vals.push(A.g[(y0 + y) * A.w + x0 + x]);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const Tc = new Float32Array(vals.length);
  let Tn = 0;
  for (let k = 0; k < vals.length; k++) { Tc[k] = vals[k] - mean; Tn += Tc[k] * Tc[k]; }
  Tn = Math.sqrt(Tn);
  if (Tn / Math.sqrt(vals.length) < 10) return null; // 何も印刷されていない場所

  const s0 = ncc(A, B, x0, y0, tw, th, step, 0, 0, Tc, Tn);
  if (s0 >= 0.92) return { dx: 0, dy: 0, score: s0 };

  const RX = Math.round(30 * GS), RY = Math.round(110 * GS);
  const pen = (dx, dy) => 0.0012 * Math.hypot(dx, dy) / GS;
  let best = { dx: 0, dy: 0, s: s0, v: s0 };
  for (let dy = -RY; dy <= RY; dy += 3) {
    for (let dx = -RX; dx <= RX; dx += 3) {
      const s = ncc(A, B, x0, y0, tw, th, step, dx, dy, Tc, Tn);
      const v = s - pen(dx, dy);
      if (v > best.v) best = { dx, dy, s, v };
    }
  }
  const c = best;
  for (let dy = c.dy - 2; dy <= c.dy + 2; dy++) {
    for (let dx = c.dx - 2; dx <= c.dx + 2; dx++) {
      const s = ncc(A, B, x0, y0, tw, th, step, dx, dy, Tc, Tn);
      const v = s - pen(dx, dy);
      if (v > best.v) best = { dx, dy, s, v };
    }
  }
  // 元の位置でそこそこ合っている・ずらしてもはっきり良くならないときは動かさない
  // （表の縦線のように似た模様が並ぶ場所で、取り違えるのを防ぐ）
  if (s0 >= 0.6 || best.s - s0 < 0.25) return { dx: 0, dy: 0, score: s0, alt: best.s };
  return { dx: best.dx / GS, dy: best.dy / GS, score: best.s, s0 };
}

// 1ページ分：まとまりごとに移動量を決める
export function pageShifts(A, B, items) {
  const groups = groupItems(items).map(its => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of its) {
      const b = bbox(it);
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    return { items: its, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  });
  for (const g of groups) g.r = findShift(A, B, g.box);
  const ok = groups.filter(g => g.r && g.r.score >= 0.6);
  const med = arr => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
  const fdx = med(ok.map(g => g.r.dx)), fdy = med(ok.map(g => g.r.dy));
  for (const g of groups) {
    if (!g.r) { g.dx = fdx; g.dy = fdy; g.warn = false; g.score = null; }
    else { g.dx = g.r.dx; g.dy = g.r.dy; g.warn = g.r.score < 0.55; g.score = g.r.score; }
  }
  return groups;
}
