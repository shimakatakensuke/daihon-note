// 台本の四角に入れる映像：枠を見つける・場面の切り出し・リンクの絵と再生
const abs = Math.abs;

// 点 (px,py) を囲む、印刷された四角い枠を探す（ページ座標）。canvas はページを scale 倍で描いたもの
export function findBox(canvas, scale, px, py) {
  const W = canvas.width, H = canvas.height;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const dark = (x, y) => { const k = (y * W + x) * 4; return d[k] * 0.3 + d[k + 1] * 0.59 + d[k + 2] * 0.11 < 170; };
  const v = (x, y) => x >= 0 && y >= 0 && x < W && y < H && (dark(x, y) || (x > 0 && dark(x - 1, y)) || (x < W - 1 && dark(x + 1, y)));
  const h = (x, y) => x >= 0 && y >= 0 && x < W && y < H && (dark(x, y) || (y > 0 && dark(x, y - 1)) || (y < H - 1 && dark(x, y + 1)));
  const cx = Math.round(px * scale), cy = Math.round(py * scale), need = 20 * scale;
  const run = (hit, a, n) => { // a から両側へ、途切れずに続く長さ
    if (!hit(a)) return 0;
    let p = a, q = a;
    while (p > 0 && (hit(p - 1) || hit(p - 2))) p--;
    while (q < n - 1 && (hit(q + 1) || hit(q + 2))) q++;
    return q - p;
  };
  const scan = (from, step, n, len) => {
    const out = [];
    for (let a = from; a >= 0 && a < n && out.length < 5; a += step) if (len(a) >= need) { out.push(a); a += step * 4; }
    return out;
  };
  const Ls = scan(cx, -1, W, x => run(y => v(x, y), cy, H)), Rs = scan(cx, 1, W, x => run(y => v(x, y), cy, H));
  const Ts = scan(cy, -1, H, y => run(x => h(x, y), cx, W)), Bs = scan(cy, 1, H, y => run(x => h(x, y), cx, W));
  const cover = (hit, a, b) => { let n = 0; for (let k = a; k <= b; k++) if (hit(k)) n++; return n / (b - a + 1); };
  let best = null;
  for (const l of Ls) for (const r of Rs) for (const t of Ts) for (const b of Bs) {
    const w = r - l, hh = b - t;
    if (w < need || hh < need || w > W * 0.9 && hh > H * 0.9 || (best && w * hh >= best.w * best.h)) continue;
    if (cover(y => v(l, y), t, b) > 0.9 && cover(y => v(r, y), t, b) > 0.9 && cover(x => h(x, t), l, r) > 0.9 && cover(x => h(x, b), l, r) > 0.9) best = { x: l, y: t, w, h: hh };
  }
  return best && { x: best.x / scale, y: best.y / scale, w: best.w / scale, h: best.h / scale };
}

// 縦横比を保って枠に収める
export function fitIn(box, ratio) {
  const w = Math.min(box.w, box.h / ratio), h = w * ratio;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

// 動画・画像を縮めて JPEG にする
export function shot(el, iw, ih, max = 1280) {
  const k = Math.min(1, max / Math.max(iw, ih)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
  c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
  const out = { src: c.toDataURL('image/jpeg', 0.82), r: c.height / c.width };
  c.width = c.height = 0;
  return out;
}

// 入力された文字を、開いてよいリンクに直す（http / https だけ）
export function toUrl(s) {
  s = String(s || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && /\./.test(u.hostname) ? u.href : null; } catch (e) { return null; }
}

// アプリの中で再生できるもの → { kind, src }。できなければ null
export function player(url) {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  const host = u.hostname.replace(/^(www|m)\./, '');
  let m;
  if (host === 'youtu.be' || host === 'youtube.com') {
    const id = host === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v') || /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1];
    if (!/^[\w-]{11}$/.test(id || '')) return null;
    const t = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(u.searchParams.get('t') || u.searchParams.get('start') || '');
    const sec = t ? (+t[1] || 0) * 3600 + (+t[2] || 0) * 60 + (+t[3] || 0) : 0;
    return { kind: 'frame', id, src: `https://www.youtube-nocookie.com/embed/${id}?playsinline=1${sec ? `&start=${sec}` : ''}` };
  }
  if (host === 'vimeo.com' && (m = /^\/(\d+)(?:\/(\w+))?/.exec(u.pathname))) return { kind: 'frame', src: `https://player.vimeo.com/video/${m[1]}${m[2] ? `?h=${m[2]}` : ''}` };
  if (host === 'drive.google.com' && (m = /^\/file\/d\/([\w-]+)/.exec(u.pathname))) return { kind: 'frame', src: `https://drive.google.com/file/d/${m[1]}/preview` };
  if (/\.(mp4|m4v|mov|webm)$/i.test(u.pathname)) return { kind: 'video', src: url };
  return null;
}

// リンクの絵。YouTube はその動画の絵、ほかはサイト名を書いた札
export async function linkImage(url, ratio) {
  const p = player(url);
  if (p?.id) {
    try {
      const r = await fetch(`https://i.ytimg.com/vi/${p.id}/mqdefault.jpg`);
      if (r.ok) { const b = await createImageBitmap(await r.blob()); return shot(b, b.width, b.height); }
    } catch (e) { /* 取れないときは札にする */ }
  }
  const c = document.createElement('canvas');
  c.width = 640; c.height = Math.round(Math.max(160, Math.min(1280, 640 * ratio)));
  const g = c.getContext('2d');
  g.fillStyle = '#24406b'; g.fillRect(0, 0, 640, c.height);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 64px sans-serif';
  g.fillText(p ? '▶ 映像' : 'リンク', 320, c.height / 2 - 34, 600);
  g.font = '38px sans-serif';
  g.fillText(new URL(url).hostname.replace(/^www\./, ''), 320, c.height / 2 + 42, 600);
  return { src: c.toDataURL('image/png'), r: c.height / 640 };
}
