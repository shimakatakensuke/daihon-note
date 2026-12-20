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
// 重なっているか（小さいほうの何割まで見のがすか: slack）
export function overlaps(a, b, slack = 0.1) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 && w * h > Math.min(a.w * a.h, b.w * b.h) * slack;
}
// 落とした所にいちばん近い、ほかの映像に重ならない場所。空きがなければ落とした所
export function freeBox(page, x, y, others, w = 160, h = 90) {
  const cx = v => Math.max(0, Math.min(page.w - w, v)), cy = v => Math.max(0, Math.min(page.h - h, v)), gap = 8;
  const home = { x: cx(x - w / 2), y: cy(y - h / 2), w, h };
  const xs = [home.x, ...others.flatMap(o => [cx(o.x - w - gap), cx(o.x + o.w + gap)])], ys = [home.y, ...others.flatMap(o => [cy(o.y - h - gap), cy(o.y + o.h + gap)])];
  let best = null, far = Infinity;
  for (const bx of xs) for (const by of ys) {
    const b = { x: bx, y: by, w, h }, d = Math.hypot(bx - home.x, by - home.y);
    if (d < far && !others.some(o => overlaps(b, o, 0))) { best = b; far = d; }
  }
  return best || home;
}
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
  if (/\.(mp4|m4v|mov|webm|mp3|m4a|aac|wav)$/i.test(u.pathname)) {
    if (host === 'dropbox.com') { u.searchParams.delete('dl'); u.searchParams.set('raw', '1'); } // 共有ページではなく中身を開く
    return { kind: 'video', src: u.href };
  }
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
  return card(p ? '▶ 映像' : 'リンク', new URL(url).hostname.replace(/^www\./, ''), ratio);
}

// 絵がないときの札
export function card(title, sub, ratio) {
  const c = document.createElement('canvas');
  c.width = 640; c.height = Math.round(Math.max(160, Math.min(1280, 640 * ratio)));
  const g = c.getContext('2d');
  g.fillStyle = '#24406b'; g.fillRect(0, 0, 640, c.height);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 64px sans-serif';
  g.fillText(title, 320, c.height / 2 - 34, 600);
  g.font = '38px sans-serif';
  g.fillText(sub, 320, c.height / 2 + 42, 600);
  return { src: c.toDataURL('image/png'), r: c.height / 640 };
}

// 音の札。左の丸に再生の印を重ねるので、そこを空けて名前を書く
export const linkCard = name => soundCard(name, '↗');
export function soundCard(name, mark = '♪') {
  const c = document.createElement('canvas'), g = c.getContext('2d'), font = '600 44px -apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif';
  g.font = font;
  let t = name;
  while (t.length > 1 && g.measureText(t).width > 560) t = t.slice(0, -1);
  if (t !== name) t += '…';
  c.width = Math.ceil(g.measureText(t).width) + 120; c.height = 88;
  g.fillStyle = '#fff'; g.strokeStyle = '#2f7cf6'; g.lineWidth = 4;
  g.beginPath(); g.rect(2, 2, c.width - 4, 84); g.fill(); g.stroke();
  g.font = font; g.textBaseline = 'middle';
  g.fillStyle = '#2f7cf6'; g.textAlign = 'center'; g.fillText(mark, 44, 46);
  g.fillStyle = '#1b1b1b'; g.textAlign = 'left'; g.fillText(t, 92, 46);
  return { src: c.toDataURL('image/png'), r: c.height / c.width };
}

// 動画・音のファイルの種類。対応していなければ null
const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', caf: 'audio/x-caf', ogg: 'audio/ogg' };
export function mediaType(file) {
  if (/^(video|audio)\/[\w.+-]+$/.test(file.type)) return file.type;
  return TYPES[/\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase()] || null;
}
export const sizeText = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}GB` : n >= 1e6 ? `${Math.round(n / 1e6)}MB` : `${Math.max(1, Math.round(n / 1e3))}KB`);
