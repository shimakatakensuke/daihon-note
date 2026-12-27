// 書き込み（アイテム）の描画・当たり判定
// 座標はすべて PDF のページ単位（pt、左上が原点）
//  ペン/マーカー: {t:'s', id, k:'pen'|'hl', c, w, p:[x0,y0,x1,y1,...]}
//  番号スタンプ : {t:'n', id, x, y, n, c, s}      x,y は中心
//  文字         : {t:'x', id, x, y, v, c, s}      x,y は左上、s は文字サイズ
//  画像         : {t:'i', id, x, y, w, h, src}    写真・取り込んだ書き込み（PNG か JPEG）。ph: 写真や映像、u: リンク、lk: ロック中（ペンで選ばれない）
//  f: 取り込んだ動画・音の番号（中身は db.js の media）、ft: 'v' 動画 / 'a' 音、fn: ファイル名、ta・tb: 動画・音の始まりと終わり（秒）
//  囲み         : {t:'b', id, x, y, w, h, c}   文字を囲む四角。中は半透明の色
//  ro: 線のほかのものの傾き（時計回りの度）。x,y,w,h は傾ける前のまま持ち、その真ん中を中心に回す。線は点そのものを回す
//  番号に q があるものは Q（きっかけ）。番号は自動で振り直す。m: 読み取った言葉、ms: 読み取ったときの書き込みの目印（edit は手で直したもの）
//  a があるものは自動の番号。上から 1, 2, 3 … と振り直す
//  g があるものは、同じ g のもの同士をひとまとまりで選ぶ（記号パレットから置いたもの）

import { shade } from './paper.js';

export const NS = 'http://www.w3.org/2000/svg';
export const PEN_W = [1.1, 2, 3.6];
export const HL_W = [7, 11, 17];
export const TEXT_S = [11, 14, 19];

export function pathD(p, digits = 2) {
  const n = p.length / 2, f = v => v.toFixed(digits);
  if (n === 0) return '';
  if (n === 1) return `M${p[0]} ${p[1]}l0.01 0`;
  if (n === 2) return `M${p[0]} ${p[1]}L${p[2]} ${p[3]}`;
  let d = `M${f(p[0])} ${f(p[1])}`;
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 2], y = p[i * 2 + 1];
    d += `Q${f(x)} ${f(y)} ${f((x + p[i * 2 + 2]) / 2)} ${f((y + p[i * 2 + 3]) / 2)}`;
  }
  return d + `L${f(p[(n - 1) * 2])} ${f(p[(n - 1) * 2 + 1])}`;
}

function numBox(it) {
  const s = it.s || 18;
  const w = Math.max(s * 0.9, s * 0.62 * String(it.n).length + s * 0.4);
  return { x: it.x - w / 2, y: it.y - s / 2, w, h: s };
}

function textLines(it) { return String(it.v || '').split('\n'); }
function textBox(it) {
  const s = it.s || 14;
  const lines = textLines(it);
  let w = 0;
  for (const l of lines) {
    let lw = 0;
    for (const ch of l) lw += ch.charCodeAt(0) < 256 ? 0.58 : 1;
    w = Math.max(w, lw);
  }
  return { x: it.x, y: it.y, w: Math.max(w * s, s), h: lines.length * s * 1.3 };
}

// 傾きを入れた外枠
export function bbox(it) {
  const b = rawBox(it);
  if (!it.ro || it.t === 's') return b;
  const a = it.ro * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), w = b.w * c + b.h * s, h = b.w * s + b.h * c;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}
export function rawBox(it) {
  if (it.t === 's') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < it.p.length; i += 2) {
      const x = it.p[i], y = it.p[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const h = it.w / 2;
    return { x: x0 - h, y: y0 - h, w: x1 - x0 + it.w, h: y1 - y0 + it.w };
  }
  if (it.t === 'n') return numBox(it);
  if (it.t === 'x') return textBox(it);
  return { x: it.x, y: it.y, w: it.w, h: it.h };
}

export function unionBox(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    const b = bbox(it);
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function moveItem(it, dx, dy) {
  if (it.t === 's') {
    for (let i = 0; i < it.p.length; i += 2) { it.p[i] += dx; it.p[i + 1] += dy; }
  } else { it.x += dx; it.y += dy; }
}

const turn = (x, y, cx, cy, deg) => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};
// (cx, cy) を中心に、時計回りに deg 度回す
export function rotateItem(it, cx, cy, deg) {
  if (it.t === 's') {
    for (let i = 0; i < it.p.length; i += 2) { const [x, y] = turn(it.p[i], it.p[i + 1], cx, cy, deg); it.p[i] = +x.toFixed(2); it.p[i + 1] = +y.toFixed(2); }
    return;
  }
  const b = rawBox(it), mx = b.x + b.w / 2, my = b.y + b.h / 2, [x, y] = turn(mx, my, cx, cy, deg);
  it.x += x - mx; it.y += y - my;
  const r = +((((it.ro || 0) + deg) % 360 + 360) % 360).toFixed(2);
  if (r && r !== 360) it.ro = r; else delete it.ro;
}

// (ax, ay) を動かさずに f 倍する
export function scaleItem(it, ax, ay, f) {
  if (it.t === 's') {
    for (let i = 0; i < it.p.length; i += 2) { it.p[i] = +(ax + (it.p[i] - ax) * f).toFixed(2); it.p[i + 1] = +(ay + (it.p[i + 1] - ay) * f).toFixed(2); }
    it.w = Math.max(0.3, it.w * f);
    return;
  }
  it.x = ax + (it.x - ax) * f; it.y = ay + (it.y - ay) * f;
  if (it.t === 'i' || it.t === 'b') { it.w *= f; it.h *= f; } else it.s = (it.s || 14) * f;
}

// 囲んだ線 poly の中にあるか（線は点の半分以上、それ以外は中心で決める）
export function inLasso(it, poly) {
  const inside = (x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
      if ((poly[i + 1] > y) !== (poly[j + 1] > y) && x < (poly[j] - poly[i]) * (y - poly[i + 1]) / (poly[j + 1] - poly[i + 1]) + poly[i]) c = !c;
    }
    return c;
  };
  if (it.t !== 's') { const b = bbox(it); return inside(b.x + b.w / 2, b.y + b.h / 2); }
  let n = 0;
  for (let i = 0; i < it.p.length; i += 2) if (inside(it.p[i], it.p[i + 1])) n++;
  return n >= it.p.length / 4;
}

function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const l = vx * vx + vy * vy;
  let t = l ? ((px - ax) * vx + (py - ay) * vy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = ax + t * vx - px, dy = ay + t * vy - py;
  return Math.sqrt(dx * dx + dy * dy);
}

// 消しゴムを (ax,ay)→(bx,by) と動かしたとき、線 it に残る部分。触れていなければ null、全部消えたら []
export function eraseStroke(it, ax, ay, bx, by, r, b = bbox(it)) {
  if (Math.max(ax, bx) < b.x - r || Math.min(ax, bx) > b.x + b.w + r || Math.max(ay, by) < b.y - r || Math.min(ay, by) > b.y + b.h + r) return null;
  const p = it.p, rr = r + (it.k === 'hl' ? it.w / 4 : it.w / 2);
  const gone = (x, y) => segDist(x, y, ax, ay, bx, by) <= rr;
  const l = Math.min(ax, bx) - rr, t = Math.min(ay, by) - rr, o = Math.max(ax, bx) + rr, u = Math.max(ay, by) + rr; // この外は消えない
  const out = [];
  let cut = gone(p[0], p[1]), any = cut;
  let cur = cut ? null : [p[0], p[1]];
  for (let i = 0; i < p.length - 2; i += 2) {
    const x0 = p[i], y0 = p[i + 1], x1 = p[i + 2], y1 = p[i + 3];
    if (!cut && (Math.max(x0, x1) < l || Math.min(x0, x1) > o || Math.max(y0, y1) < t || Math.min(y0, y1) > u)) { cur.push(x1, y1); continue; }
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.5)); // 0.5pt ごとに調べる
    let lx = x0, ly = y0;
    for (let k = 1; k <= n; k++) {
      const x = k === n ? x1 : x0 + (x1 - x0) * k / n, y = k === n ? y1 : y0 + (y1 - y0) * k / n;
      const now = gone(x, y);
      if (now && !cut) { cur.push(+lx.toFixed(2), +ly.toFixed(2)); out.push(cur); cur = null; any = true; }
      else if (!now && cut) cur = [+x.toFixed(2), +y.toFixed(2)];
      cut = now; lx = x; ly = y;
    }
    if (cur && !cut) cur.push(x1, y1);
  }
  if (!any) return null;
  if (cur) out.push(cur);
  // 点のようなかけらは残さない
  return out.filter(q => {
    let len = 0;
    for (let i = 2; i < q.length; i += 2) len += Math.hypot(q[i] - q[i - 2], q[i + 1] - q[i - 1]);
    return len > 1;
  });
}

export function hit(it, x, y, r) {
  if (it.t === 's') {
    const b = bbox(it);
    if (x < b.x - r || x > b.x + b.w + r || y < b.y - r || y > b.y + b.h + r) return false;
    const p = it.p, rr = r + it.w / 2;
    if (p.length === 2) return Math.hypot(p[0] - x, p[1] - y) <= rr;
    for (let i = 0; i < p.length - 2; i += 2) {
      if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= rr) return true;
    }
    return false;
  }
  const b = rawBox(it);
  if (it.ro) [x, y] = turn(x, y, b.x + b.w / 2, b.y + b.h / 2, -it.ro); // 傾ける前の向きに戻して比べる
  if (it.t === 'b' && Math.min(x - b.x, b.x + b.w - x, y - b.y, b.y + b.h - y) > Math.max(r, 3)) return false; // 囲みは、枠の線の近くだけ（中の文字を書いたり消したりできるように）
  return x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r;
}

export const MARK = { line: 1.2, fill: 0.3 }; // 囲みの線の太さと、中の色の濃さ

export function boxesTouch(a, b) {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

// ---- SVG ----
export function el(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

// 黒い紙のときは、画面に出す色だけを変える（it.c はそのまま）
let night = false;
export const setNight = on => { night = on; };
export const tone = c => (night ? shade(c) : c);

export function itemSvg(it, dark = night) {
  const col = dark ? shade(it.c) : it.c;
  if (it.ro && it.t !== 's') {
    const { ro, ...flat } = it, b = rawBox(it), e = itemSvg(flat, dark);
    e.setAttribute('transform', `rotate(${ro} ${b.x + b.w / 2} ${b.y + b.h / 2})`);
    return e;
  }
  if (it.t === 's') {
    const hl = it.k === 'hl';
    const e = el('path', {
      d: pathD(it.p), fill: 'none', stroke: col, 'stroke-width': it.w,
      'stroke-linecap': hl ? 'butt' : 'round', 'stroke-linejoin': 'round',
    });
    if (hl) { e.setAttribute('stroke-opacity', '0.38'); e.setAttribute('class', 'hl'); }
    e.dataset.id = it.id;
    return e;
  }
  if (it.t === 'b') {
    const box = { x: it.x, y: it.y, width: it.w, height: it.h }, e = el('g', {});
    e.append(el('rect', { ...box, class: 'hl', fill: col, 'fill-opacity': MARK.fill }), el('rect', { ...box, fill: 'none', stroke: col, 'stroke-width': MARK.line })); // 枠は、濃い地の上でも見えるように重ねる
    e.dataset.id = it.id;
    return e;
  }
  if (it.t === 'n') {
    const b = numBox(it);
    const g = el('g', {});
    g.appendChild(el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: dark ? 'rgba(18,18,18,.6)' : 'rgba(255,255,255,.55)', stroke: col, 'stroke-width': Math.max(1, b.h / 14) }));
    const t = el('text', { x: it.x, y: it.y + b.h * 0.36, 'text-anchor': 'middle', 'font-size': b.h * 0.95, fill: col, 'font-family': 'Helvetica, Arial, sans-serif' });
    t.textContent = it.n;
    g.appendChild(t);
    g.dataset.id = it.id;
    return g;
  }
  if (it.t === 'x') {
    const s = it.s || 14;
    const t = el('text', { x: it.x, y: it.y, 'font-size': s, fill: col, 'font-family': '-apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif' });
    textLines(it).forEach((l, i) => {
      const sp = el('tspan', { x: it.x, y: it.y + s * (i + 1) * 1.3 - s * 0.3 });
      sp.textContent = l || ' ';
      t.appendChild(sp);
    });
    t.dataset.id = it.id;
    return t;
  }
  if (it.ln || (it.f && it.ft === 'a')) {
    // 音とリンク：左の丸を押すと、再生・停止か、ページを開く。札のほかの所は、ペンで動かすときに持つ
    const { f, u, ln, ...pic } = it, o = el('g', {}), b = el('g', { class: 'media-open' }), r = it.h * 0.36, cx = it.x + it.h / 2, cy = it.y + it.h / 2;
    b.dataset.m = it.id;
    o.appendChild(itemSvg({ ...pic, lb: 1 }, dark));
    if (ln) {
      const a = r * 0.42;
      b.append(el('rect', { x: it.x, y: it.y, width: it.h, height: it.h, fill: 'transparent' }), el('circle', { cx, cy, r, fill: '#2f7cf6' }),
        el('path', { d: `M${cx - a} ${cy + a}L${cx + a} ${cy - a}M${cx - a * 0.5} ${cy - a}H${cx + a}V${cy + a * 0.5}`, fill: 'none', stroke: '#fff', 'stroke-width': r * 0.2 }));
      o.appendChild(b);
      o.dataset.id = it.id;
      return o;
    }
    b.append(el('rect', { x: it.x, y: it.y, width: it.h, height: it.h, fill: 'transparent' }), el('circle', { class: 'ring', cx, cy, r, fill: '#2f7cf6' }),
      el('path', { class: 'ic-play', d: `M${cx - r * 0.3} ${cy - r * 0.5}L${cx + r * 0.55} ${cy}L${cx - r * 0.3} ${cy + r * 0.5}Z`, fill: '#fff' }),
      el('rect', { class: 'ic-stop', x: cx - r * 0.4, y: cy - r * 0.4, width: r * 0.8, height: r * 0.8, fill: '#fff' }));
    o.appendChild(b);
    o.dataset.id = it.id;
    return o;
  }
  if (it.u || it.f) {
    // リンク付き：右上の丸を押すと開く
    const { u, f, ...pic } = it, g = el('g', {}), r = Math.min(10, it.h * 0.3, it.w * 0.3), cx = it.x + it.w - r - 2, cy = it.y + r + 2;
    g.appendChild(itemSvg({ ...pic, lb: 1 }, dark));
    const b = el('g', { class: 'media-open' });
    b.append(el('circle', { cx, cy, r: r * 1.7, fill: 'transparent' }), el('circle', { cx, cy, r, fill: '#2f7cf6', stroke: '#fff', 'stroke-width': r / 7 }),
      el('path', { d: `M${cx - r * 0.3} ${cy - r * 0.5}L${cx + r * 0.55} ${cy}L${cx - r * 0.3} ${cy + r * 0.5}Z`, fill: '#fff' }));
    g.appendChild(b);
    if (f) { // 動画：下の端に再生位置のバー。触った所から再生する（書き出す PDF には入らない）
      const k = seekSize(it), y = it.y + it.h - k.h / 2, x = it.x + k.pad, t = Math.max(1, k.h * 0.16), s = el('g', { class: 'media-seek' });
      s.append(el('rect', { x: it.x, y: it.y + it.h - k.h, width: it.w, height: k.h, fill: 'rgba(20,24,31,.72)' }),
        el('rect', { x, y: y - t / 2, width: it.w - k.pad * 2, height: t, rx: t / 2, fill: 'rgba(255,255,255,.6)' }), el('circle', { cx: x, cy: y, r: k.h * 0.27, fill: '#fff' }));
      g.appendChild(s);
    }
    g.dataset.id = it.id;
    return g;
  }
  const e = el('image', { x: it.x, y: it.y, width: it.w, height: it.h, preserveAspectRatio: 'none' });
  e.setAttribute('href', it.src);
  // 取り込んだ手書き（透明な絵）は明るさを裏返し、写真や札は少し暗くするだけ
  if (dark) { if (it.ph || it.ft || it.lb) e.setAttribute('opacity', '0.85'); else e.setAttribute('filter', 'url(#nightInk)'); }
  e.dataset.id = it.id;
  return e;
}

// 動画の下の端に出す、再生位置のバーの高さと左右のすき間
export const seekSize = it => ({ h: Math.min(16, it.h * 0.3), pad: Math.min(9, it.w * 0.08) });

export function drawSvg(svg, items, dark = night) {
  svg.textContent = '';
  for (const it of items) svg.appendChild(itemSvg(it, dark));
}

// ---- canvas（書き出し・プレビュー用）----
const imgCache = new Map();
function loadImg(src) {
  if (imgCache.has(src)) return imgCache.get(src);
  const p = new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  imgCache.set(src, p);
  return p;
}

export async function drawCanvas(ctx, items, scale) {
  ctx.save();
  ctx.scale(scale, scale);
  for (const it of items) {
    ctx.save();
    if (it.ro && it.t !== 's') { const b = rawBox(it), cx = b.x + b.w / 2, cy = b.y + b.h / 2; ctx.translate(cx, cy); ctx.rotate(it.ro * Math.PI / 180); ctx.translate(-cx, -cy); }
    if (it.t === 's') {
      const p = it.p;
      ctx.beginPath();
      if (p.length === 2) { ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + 0.01, p[1]); }
      else {
        ctx.moveTo(p[0], p[1]);
        const n = p.length / 2;
        for (let i = 1; i < n - 1; i++) {
          ctx.quadraticCurveTo(p[i * 2], p[i * 2 + 1], (p[i * 2] + p[i * 2 + 2]) / 2, (p[i * 2 + 1] + p[i * 2 + 3]) / 2);
        }
        ctx.lineTo(p[p.length - 2], p[p.length - 1]);
      }
      ctx.strokeStyle = it.c;
      ctx.lineWidth = it.w;
      ctx.lineJoin = 'round';
      ctx.lineCap = it.k === 'hl' ? 'butt' : 'round';
      ctx.globalAlpha = it.k === 'hl' ? 0.38 : 1;
      ctx.globalCompositeOperation = it.k === 'hl' ? 'multiply' : 'source-over';
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    } else if (it.t === 'b') {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = ctx.strokeStyle = it.c;
      ctx.lineWidth = MARK.line;
      ctx.globalAlpha = MARK.fill;
      ctx.fillRect(it.x, it.y, it.w, it.h);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeRect(it.x, it.y, it.w, it.h);
    } else if (it.t === 'n') {
      const b = numBox(it);
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = it.c;
      ctx.lineWidth = Math.max(1, b.h / 14);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = it.c;
      ctx.font = `${b.h * 0.95}px Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(it.n), it.x, it.y + b.h * 0.36);
    } else if (it.t === 'x') {
      const s = it.s || 14;
      ctx.fillStyle = it.c;
      ctx.font = `${s}px -apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      textLines(it).forEach((l, i) => ctx.fillText(l, it.x, it.y + s * (i + 1) * 1.3 - s * 0.3));
    } else if (it.t === 'i') {
      try { ctx.drawImage(await loadImg(it.src), it.x, it.y, it.w, it.h); } catch (e) { /* 壊れた画像は飛ばす */ }
    }
    ctx.restore();
  }
  ctx.restore();
}

// 写真の中身（長い文字列）は複製せず共有する
export const clone = items => items.map(it => (it.p ? { ...it, p: it.p.slice() } : { ...it }));
