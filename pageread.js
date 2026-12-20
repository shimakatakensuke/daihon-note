// 中の文字情報が壊れた PDF のページを、絵から読み直す（検索のため）。文字のある場所は PDF の情報を使い、何と書いてあるかだけを絵から読む
import { readPrint } from './ocr.js';

// 同じ行の切れ端をつなぐ → [{ s, x, y, w, h }]
function rows(texts) {
  const out = [];
  for (const t of texts.filter(t => t.w > 0 && t.h > 3).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const l = out.findLast(o => Math.abs(o.y + o.h / 2 - t.y - t.h / 2) < Math.min(o.h, t.h) * 0.3 && Math.abs(o.h - t.h) < o.h * 0.35 && t.x - o.x - o.w > -o.h * 0.5 && t.x - o.x - o.w < o.h * 0.8);
    if (l) { l.s += t.s; l.w = Math.max(l.x + l.w, t.x + t.w) - l.x; } else out.push({ s: t.s, x: t.x, y: t.y, w: t.w, h: t.h });
  }
  return out;
}

// 壊れた PDF では文字の幅も正しくないので、絵を見て、行が続いている所まで右へ伸ばす。表の縦線か、広いすき間で止める
function stretch(img, l, k) {
  const { data: d, width: W, height: H } = img, y0 = Math.max(0, Math.round(l.y * k)), y1 = Math.min(H, Math.round((l.y + l.h) * k)), from = Math.max(0, Math.round((l.x + l.w) * k)), gap = l.h * k * 0.7;
  const at = (x, y) => (y * W + x) * 4, bgx = Math.max(0, Math.round(l.x * k) - 2), bg = at(Math.min(W - 1, bgx), Math.min(H - 1, y0 + 1));
  let last = from;
  for (let x = from; x < W && x - last <= gap; x++) {
    let n = 0;
    for (let y = y0; y < y1; y++) { const p = at(x, y); if (Math.abs(d[p] - d[bg]) + Math.abs(d[p + 1] - d[bg + 1]) + Math.abs(d[p + 2] - d[bg + 2]) > 150) n++; }
    if (n > (y1 - y0) * 0.97) break; // 縦線
    if (n) last = x;
  }
  return Math.max(l.w, (last + 1) / k - l.x);
}

// canvas: k 倍で描いたページ。known: 前に読んだ行（同じ行は読み直さない）。wait: 1行ごとに待つ。false を返したらやめる
export async function readPage(canvas, k, texts, known, wait) {
  const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), out = [];
  for (const l of rows(texts)) {
    if (out.some(o => Math.abs(o.y + o.h / 2 - l.y - l.h / 2) < l.h * 0.3 && l.x + l.w / 2 < o.x + o.w && l.x >= o.x)) continue; // 伸ばした行に入っている
    out.push({ ...l, w: stretch(img, l, k) });
  }
  const lines = [];
  for (const l of out) {
    // 長い行は、縮むと読めないので分ける
    const n = Math.ceil(l.w / (l.h * 45)), w = l.w / n;
    for (let j = 0; j < n; j++) {
      const key = `${l.s}|${j}|${Math.round(l.w)}|${Math.round(l.h)}`;
      let s = known.get(key);
      if (s == null) {
        if (await wait() === false) return null;
        s = await readPrint(canvas, { x: (l.x + w * j) * k, y: l.y * k, w: w * k, h: l.h * k });
        known.set(key, s);
      }
      if (s) lines.push({ s, x: +(l.x + w * j).toFixed(1), y: +l.y.toFixed(1), w: +w.toFixed(1), h: +l.h.toFixed(1) });
    }
  }
  return lines;
}

// 絵から読むと取り違えやすい、形の似た字をそろえる（1文字ずつ入れ替えるので、長さは変わらない）
const SAME = new Map([...'一-—–―−~〜'].map(c => [c, 'ー']));
const FROM = '·•二力口夕工卜八へべぺりoli|ァィゥェォッャュョヮぁぃぅぇぉっゃゅょゎ', TO = '・・ニカロタエトハヘベペリ0111アイウエオツヤユヨワあいうえおつやゆよわ';
[...FROM].forEach((c, k) => SAME.set(c, [...TO][k]));
export const loose = s => s.replace(/[^]/g, c => SAME.get(c) ?? c);
