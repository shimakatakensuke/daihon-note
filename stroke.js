// ペンの点の並び → なめらかな線
// iPad は、ペンの位置を1画素ずつに丸めて渡すことがある（版による）。丸めた分（tol）の中だけで動かして、ぎざぎざを取る。
// 元の点から tol より離れないので、字の角や小さな丸はつぶれない
// raw: [x0,y0,x1,y1,…]、tol: 動かしてよい幅、gap: これより離れた点の間は、曲線で補う（どれも raw と同じ単位）
export const refine = (raw, tol, gap) => fill(smooth(raw, tol), gap);

// 点の数は変えずに、ぎざぎざを取る
export function smooth(raw, tol) {
  const n = raw.length / 2, q = raw.slice();
  if (n < 3) return q;
  // 点がまばらな（速く書いた）所は、丸めの影響が小さいので、あまり動かさない。動かすと丸みが縮む
  const room = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const d = (Math.hypot(raw[2 * i] - raw[2 * i - 2], raw[2 * i + 1] - raw[2 * i - 1]) + Math.hypot(raw[2 * i + 2] - raw[2 * i], raw[2 * i + 3] - raw[2 * i + 1])) / 2;
    room[i] = tol * Math.min(1, 5 * tol / (d || 1));
  }
  // 曲がり方が急に変わらないように、前後2点ずつから決める（前後1点の平均だと、丸い字が内側へ縮む）
  const last = n - 1;
  for (let k = 0; k < 2 && tol > 0; k++) {
    const g = i => (i < 0 ? 2 * q[k] - q[-2 * i + k] : i > last ? 2 * q[2 * last + k] - q[2 * (2 * last - i) + k] : q[2 * i + k]);
    for (let r = 0; r < 40; r++) {
      for (let m = 1; m < last; m++) {
        const i = r % 2 ? last - m : m, j = 2 * i + k, v = (4 * (q[j - 2] + q[j + 2]) - g(i - 2) - g(i + 2)) / 6;
        q[j] = Math.max(raw[j] - room[i], Math.min(raw[j] + room[i], q[j] + 1.2 * (v - q[j])));
      }
    }
  }
  return q;
}

// 離れた点の間を、点を通る曲線で補う（速く書くと、点がまばらになる）
export function fill(q, gap) {
  const n = q.length / 2;
  if (n < 3) return q.slice();
  const out = [q[0], q[1]], at = i => [q[2 * Math.max(0, Math.min(n - 1, i))], q[2 * Math.max(0, Math.min(n - 1, i)) + 1]];
  for (let i = 0; i < n - 1; i++) {
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2), l = Math.hypot(c[0] - b[0], c[1] - b[1]), parts = Math.min(40, Math.ceil(l / gap));
    if (parts > 1) {
      // 点を通る曲線（向きは、前後の点との間隔に合わせる。間隔が違っても、ふくらみすぎない）
      const la = Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-3, lb = Math.sqrt(l), lc = Math.sqrt(Math.hypot(d[0] - c[0], d[1] - c[1])) || 1e-3;
      const tan = (p0, p1, p2, t0, t1) => ((p1 - p0) / t0 - (p2 - p0) / (t0 + t1) + (p2 - p1) / t1) * lb;
      const m1 = [0, 1].map(k => (i ? tan(a[k], b[k], c[k], la, lb) : c[k] - b[k])), m2 = [0, 1].map(k => (i < n - 2 ? tan(b[k], c[k], d[k], lb, lc) : c[k] - b[k]));
      for (let s = 1; s < parts; s++) {
        const t = s / parts, t2 = t * t, t3 = t2 * t;
        for (const k of [0, 1]) out.push((2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m1[k] + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m2[k]);
      }
    }
    out.push(c[0], c[1]);
  }
  return out;
}

// 書いている途中の線。長くなっても遅れないように、終わりの方だけを計算し直す
export class Trail {
  constructor(x, y) { this.raw = [x, y]; this.set = []; this.whole = true; } // set: もう動かさない点、whole: 画面の位置が整数でしか来ていない
  get last() { return this.raw.slice(-2); }
  add(x, y) { this.raw.push(x, y); }
  // px: 画面の1画素が、ページの単位でいくつか
  tol(px) { return (this.whole ? 0.5 : 0.08) * px; }
  gap(px) { return Math.max(0.8, 2.5 * px); }
  live(px) {
    const from = Math.max(0, this.set.length - 40), tail = smooth(this.raw.slice(from), this.tol(px)), q = [...this.set, ...tail.slice(this.set.length - from)];
    if (tail.length > 480) this.set = q.slice(0, -160);
    return fill(q, this.gap(px));
  }
  done(px) { return refine(this.raw, this.tol(px), this.gap(px)).map(v => +v.toFixed(2)); }
}
