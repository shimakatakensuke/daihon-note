// 手書きの線を、きれいな円・だ円・四角・三角・直線に直す
// p は [x0,y0,x1,y1,...]。図形と見なせないときは null を返す
export function cleanShape(p) {
  const n = p.length / 2;
  if (n < 5) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, p[i * 2]); x1 = Math.max(x1, p[i * 2]);
    y0 = Math.min(y0, p[i * 2 + 1]); y1 = Math.max(y1, p[i * 2 + 1]);
  }
  const w = x1 - x0, h = y1 - y0, diag = Math.hypot(w, h);
  const ax = p[0], ay = p[1], bx = p[n * 2 - 2], by = p[n * 2 - 1];
  const gap = Math.hypot(bx - ax, by - ay);

  // 直線
  if (gap > 15 && gap > diag * 0.9) {
    let dev = 0;
    for (let i = 0; i < n; i++) dev = Math.max(dev, Math.abs((bx - ax) * (p[i * 2 + 1] - ay) - (by - ay) * (p[i * 2] - ax)) / gap);
    if (dev < gap * 0.07) return { kind: 'line', p: round([ax, ay, (ax + bx) / 2, (ay + by) / 2, bx, by]) };
  }

  // 閉じた形だけを円・四角にする
  if (gap > diag * 0.45 || Math.min(w, h) < 5) return null;
  const pts = resample(p, 80);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, ratio = w / h;
  let eo = 0;
  for (const [x, y] of pts) eo += Math.abs(Math.hypot((x - cx) / (w / 2), (y - cy) / (h / 2)) - 1);
  eo /= pts.length;

  // 四角らしさ：中に入るいちばん大きな四角形が、形の何割を占めるか。円・だ円は約 0.64、四角は傾いたり角が丸かったりしても 0.72 以上になる
  const hull = convexHull(pts), all = area(hull), quad = bigQuad(hull), fill = all / (w * h);
  const simple = Math.abs(area(pts)) / all; // 8の字やぐしゃぐしゃの線は小さくなる
  const rect = simple > 0.8 && fill > 0.66 && area(quad) / all > 0.72;

  // 三角らしさ：同じように、中に入るいちばん大きな三角形の割合。円は約 0.41、四角は約 0.5、三角は角が丸くても 0.7 以上になる
  const tri = bigTri(hull);
  const short = Math.min(...tri.map((q, i) => Math.hypot(q[0] - tri[(i + 1) % 3][0], q[1] - tri[(i + 1) % 3][1])));
  // 閉じ残しは、いちばん短い辺の4分の3まで（「V」のような2本線を三角にしない）
  if (simple > 0.8 && area(tri) / all > 0.7 && gap < short * 0.75) return { kind: 'triangle', p: round(neatTri(tri, Math.sqrt(all / area(tri)))) };
  if (gap > diag * 0.35 || (!rect && eo > 0.14)) return null;

  if (!rect) {
    let rx = w / 2, ry = h / 2;
    if (ratio > 0.8 && ratio < 1.25) rx = ry = (rx + ry) / 2;
    const out = [];
    for (let i = 0; i <= 64; i++) { const a = -Math.PI / 2 + i / 64 * Math.PI * 2; out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); }
    return { kind: 'ellipse', p: round(out) };
  }
  // 辺の位置は、はみ出しやゆがみをならすため、外わくと4つの角の平均の間にとる
  const xs = quad.map(q => q[0]).sort((a, b) => a - b), ys = quad.map(q => q[1]).sort((a, b) => a - b);
  let L = (x0 + (xs[0] + xs[1]) / 2) / 2, R = (x1 + (xs[2] + xs[3]) / 2) / 2, T = (y0 + (ys[0] + ys[1]) / 2) / 2, B = (y1 + (ys[2] + ys[3]) / 2) / 2;
  if (ratio > 0.9 && ratio < 1.11) {
    const mx = (L + R) / 2, my = (T + B) / 2, half = (R - L + B - T) / 4;
    L = mx - half; R = mx + half; T = my - half; B = my + half;
  }
  // 線はなめらかにつないで描かれるので、角の点を2つ重ねて角を残す。始点は辺の途中に置く
  return { kind: 'rect', p: round([(L + R) / 2, T, R, T, R, T, R, B, R, B, L, B, L, B, L, T, L, T, (L + R) / 2, T]) };
}

// 三角を整える。f: 丸まった角の分だけ広げる割合
function neatTri(q, f) {
  const mx = (q[0][0] + q[1][0] + q[2][0]) / 3, my = (q[0][1] + q[1][1] + q[2][1]) / 3;
  const t = q.map(([x, y]) => [mx + (x - mx) * f, my + (y - my) * f]);
  // ほぼ横・ほぼ縦の辺（約10度まで）は、まっすぐにする。元の形で見てから直す
  const near = (k, u) => {
    let best = null, min = 0.18;
    for (let i = 0; i < 3; i++) { const a = t[i], b = t[(i + 1) % 3], s = Math.abs(b[k] - a[k]) / (Math.abs(b[u] - a[u]) || 1e-9); if (s < min) { min = s; best = [a, b, t[(i + 2) % 3]]; } }
    return best;
  };
  const flat = near(1, 0), wall = near(0, 1);
  if (flat) flat[0][1] = flat[1][1] = (flat[0][1] + flat[1][1]) / 2;
  if (wall) wall[0][0] = wall[1][0] = (wall[0][0] + wall[1][0]) / 2;
  // 頂点が辺のほぼ真ん中の上にあれば、左右をそろえる
  const centre = (e, k) => { const c = (e[0][k] + e[1][k]) / 2; if (Math.abs(e[2][k] - c) < Math.abs(e[1][k] - e[0][k]) * 0.1) e[2][k] = c; };
  if (flat && !wall) centre(flat, 0);
  if (wall && !flat) centre(wall, 1);
  // 四角と同じく、角の点を2つ重ね、始点は辺の途中に置く
  const [a, b, c] = t, m = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
  return [m, a, a, b, b, c, c, m].flat();
}
// 直した直線の向きと長さを変える。(ax, ay) は書き始め、(x, y) はペンの所。横・縦・45度には、近づくとぴったり合う
export function aimLine(ax, ay, x, y) {
  const a = Math.atan2(y - ay, x - ax), near = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
  if (Math.abs(a - near) < 3 * Math.PI / 180) { const len = Math.hypot(x - ax, y - ay) * Math.cos(a - near); x = ax + len * Math.cos(near); y = ay + len * Math.sin(near); }
  return round([ax, ay, (ax + x) / 2, (ay + y) / 2, x, y]);
}

function area(q) {
  let s = 0;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) s += q[j][0] * q[i][1] - q[i][0] * q[j][1];
  return s / 2;
}
// 外側をなぞった形（へこみをならしたもの）。向きはそろえて返すので、面積は正になる
function convexHull(pts) {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => {
    const out = [];
    for (const q of list) { while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop(); out.push(q); }
    return out.slice(0, -1);
  };
  return [...half(s), ...half(s.reverse())];
}
// 角の3点の選び方のうち、面積がいちばん大きいもの
function bigTri(h) {
  let best = [h[0], h[0], h[0]], max = 0;
  const n = h.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const t = area([h[i], h[j], h[k]]);
    if (t > max) { max = t; best = [h[i], h[j], h[k]]; }
  }
  return best;
}
// 角の4点の選び方のうち、面積がいちばん大きいもの
function bigQuad(h) {
  let best = [h[0], h[0], h[0], h[0]], max = 0;
  const n = h.length, tri = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    let u = 0, v = 0, pu = h[i], pv = h[j];
    for (let k = i + 1; k < j; k++) { const t = tri(h[i], h[j], h[k]); if (t > u) { u = t; pu = h[k]; } }
    for (let k = j + 1; k < n + i; k++) { const q = h[k % n], t = tri(h[i], h[j], q); if (t > v) { v = t; pv = q; } }
    if (u + v > max) { max = u + v; best = [h[i], pu, h[j], pv]; }
  }
  return best;
}

const round = a => a.map(v => +v.toFixed(2));

// 描く速さで点の密度が変わるので、等間隔に取り直す
function resample(p, k) {
  const n = p.length / 2, d = [0];
  for (let i = 1; i < n; i++) d.push(d[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]));
  const total = d[n - 1], out = [];
  let j = 1;
  for (let i = 0; i < k; i++) {
    const t = total * i / (k - 1);
    while (j < n - 1 && d[j] < t) j++;
    const s = d[j] - d[j - 1], f = s ? (t - d[j - 1]) / s : 0;
    out.push([p[j * 2 - 2] + f * (p[j * 2] - p[j * 2 - 2]), p[j * 2 - 1] + f * (p[j * 2 + 1] - p[j * 2 - 1])]);
  }
  return out;
}
