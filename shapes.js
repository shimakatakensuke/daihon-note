// 手書きの線を、きれいな円・だ円・四角・直線に直す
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
  if (gap > diag * 0.35 || Math.min(w, h) < 5) return null;
  const pts = resample(p, 80);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let eo = 0, er = 0;
  for (const [x, y] of pts) {
    const u = Math.abs(x - cx) / (w / 2), v = Math.abs(y - cy) / (h / 2);
    eo += Math.abs(Math.hypot(u, v) - 1);
    er += Math.abs(Math.max(u, v) - 1);
  }
  eo /= pts.length; er /= pts.length;
  if (Math.min(eo, er) > 0.14) return null;
  const ratio = w / h;

  if (eo <= er) {
    let rx = w / 2, ry = h / 2;
    if (ratio > 0.8 && ratio < 1.25) rx = ry = (rx + ry) / 2;
    const out = [];
    for (let i = 0; i <= 64; i++) { const a = -Math.PI / 2 + i / 64 * Math.PI * 2; out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); }
    return { kind: 'ellipse', p: round(out) };
  }
  let hw = w / 2, hh = h / 2;
  if (ratio > 0.9 && ratio < 1.11) hw = hh = (hw + hh) / 2;
  const L = cx - hw, R = cx + hw, T = cy - hh, B = cy + hh;
  // 線はなめらかにつないで描かれるので、角の点を2つ重ねて角を残す。始点は辺の途中に置く
  return { kind: 'rect', p: round([cx, T, R, T, R, T, R, B, R, B, L, B, L, B, L, T, L, T, cx, T]) };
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
