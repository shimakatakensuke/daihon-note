// 言葉の検索と、印刷されたページ番号の読み取り。texts は 1ページ分の [{ s, x, y, w, h }]（PDF の中の順番）

// ---- 印刷されたページ番号 ----
const NUM = /^(?:p(?:age)?\.?|[-–—−(【[])?(\d{1,4})(?:[-–—−)】\]]|\/\d{1,4}|ページ|頁)?$/i;
const flat = s => s.normalize('NFKC').replace(/\s/g, '');

// 同じ高さで、すき間なく並んだものを1つにつなぐ（「1」「3」と分かれている番号のため）
export function joinLine(list) {
  const out = [];
  for (const t of [...list].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const l = out.findLast(o => Math.abs(o.y - t.y) < o.h * 0.3 && t.x - (o.x + o.w) > -1 && t.x - (o.x + o.w) < o.h * 0.6);
    if (l) { l.s += t.s; l.w = t.x + t.w - l.x; } else out.push({ ...t });
  }
  return out;
}

// どのページにも同じ場所（上か下の端）にあって、順に増えていく数字を、ページ番号とみなす
//  pages: [texts か null（調べないページ）]、sizes: [{ w, h }] → [{ n, guess } か null]。番号がない PDF は null
export function printedPages(pages, sizes) {
  const cands = [];
  pages.forEach((texts, i) => {
    if (!texts) return;
    const { w: W, h: H } = sizes[i], edge = texts.filter(t => t.y + t.h < H * 0.13 || t.y > H * 0.87);
    for (const t of joinLine(edge)) {
      const m = NUM.exec(flat(t.s));
      if (m) cands.push({ i, n: +m[1], y: (t.y + t.h / 2) / H, x: Math.abs((t.x + t.w / 2) / W - 0.5) }); // x は真ん中からの離れ方（見開きで左右が入れ替わってもよいように）
    }
  });
  let best = [];
  const seen = new Set();
  for (const c of cands) {
    const key = `${Math.round(c.x * 25)},${Math.round(c.y * 40)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const run = rising(cands.filter(o => Math.abs(o.x - c.x) < 0.04 && Math.abs(o.y - c.y) < 0.03));
    if (run.length > best.length) best = run;
  }
  const all = pages.filter(Boolean).length;
  if (best.length < Math.max(3, all * 0.4)) return null;
  const out = pages.map(() => null);
  for (const c of best) out[c.i] = { n: c.n, guess: false };
  // 前後の番号から分かるページを補う
  for (let k = 1; k < best.length; k++) {
    const a = best[k - 1], b = best[k];
    if (b.n - a.n === b.i - a.i) for (let i = a.i + 1; i < b.i; i++) if (pages[i]) out[i] = { n: a.n + i - a.i, guess: true };
  }
  // 最初の番号より前は、逆に数える。1枚目は表紙なので、番号を付けない
  const f = best[0];
  for (let i = f.i - 1; i > 0 && f.n - (f.i - i) >= 1; i--) if (pages[i]) out[i] = { n: f.n - (f.i - i), guess: true };
  return out;
}
// ページが進むと番号も増えるもののうち、いちばん長い並び（関係ない数字を除く）
function rising(list) {
  const len = list.map(() => 1), from = list.map(() => -1);
  let end = -1;
  list.forEach((c, k) => {
    for (let j = 0; j < k; j++) {
      const p = list[j];
      // 番号はページより速く増えない（ページを抜いた台本のため、少しだけ許す）
      if (p.i < c.i && p.n < c.n && c.n - p.n <= (c.i - p.i) * 2 + 8 && len[j] + 1 > len[k]) { len[k] = len[j] + 1; from[k] = j; }
    }
    if (end < 0 || len[k] > len[end]) end = k;
  });
  const out = [];
  for (let k = end; k >= 0; k = from[k]) out.unshift(list[k]);
  return out;
}

// 画面に出すページの名前。order: 画面の並び → Map(i → { t: 名前, n: 番号, guess, cover })
export function pageNames(nums, order) {
  const out = new Map();
  let prev = '', k = 0;
  order.forEach((i, at) => {
    const v = nums[i];
    if (v) { prev = String(v.n); k = 0; out.set(i, { t: prev, n: v.n, guess: v.guess }); return; }
    if (!at) { prev = '表紙'; out.set(i, { t: prev, cover: true }); return; }
    k++;
    out.set(i, { t: k < 3 ? prev + 'の次'.repeat(k) : `${prev}の${k}枚後` });
  });
  return out;
}

// ---- 言葉の検索 ----
// 全角と半角、大文字と小文字の違いと、空白をなくす
export const plain = s => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');
const wide = c => (/[\x20-\x7e\uff61-\uff9f]/.test(c) ? 0.55 : 1);

// 探しやすい形にする。行が変わっても続きとして読み、離れた所にある別の文とはつなげない
export function indexPage(texts) {
  const raw = [], at = [];
  let key = '', prev = null;
  for (const t of texts) {
    const cs = [...t.s.normalize('NFC')], all = cs.reduce((a, c) => a + wide(c), 0) || 1;
    const same = prev && Math.abs(t.y + t.h / 2 - prev.y - prev.h / 2) < Math.max(t.h, prev.h) * 0.5;
    const on = prev && (same ? t.x > prev.x && t.x - prev.x - prev.w < t.h * 1.5 : t.y > prev.y && t.y - prev.y - prev.h < t.h * 1.1 && t.x < prev.x + prev.w && prev.x < t.x + t.w + t.h * 2);
    if (prev && !on) { key += '\n'; at.push(-1); raw.push(null); }
    let x = 0;
    for (const c of cs) {
      const w = wide(c), p = plain(c);
      raw.push({ c, t, x: t.x + t.w * x / all, w: t.w * w / all });
      for (let k = 0; k < p.length; k++) at.push(raw.length - 1);
      key += p; x += w;
    }
    prev = t;
  }
  return { key, at, raw };
}

// → [{ boxes, before, hit, after }]
export function findIn(index, q) {
  const { key, at, raw } = index, out = [];
  for (let p = key.indexOf(q); p >= 0; p = key.indexOf(q, p + q.length)) {
    const a = at[p], b = at[p + q.length - 1], boxes = [];
    for (let k = a; k <= b; k++) {
      const r = raw[k], l = boxes.at(-1);
      if (!r) continue;
      if (l && l.t === r.t) l.w = r.x + r.w - l.x; else boxes.push({ t: r.t, x: r.x, y: r.t.y, w: r.w, h: r.t.h });
    }
    let s = a, e = b + 1;
    while (s > 0 && raw[s - 1] && a - s < 12) s--;
    while (e < raw.length && raw[e] && e - b < 20) e++;
    const str = (i, j) => raw.slice(i, j).map(r => r?.c || '').join('').replace(/\s+/g, ' ');
    out.push({ boxes: boxes.map(({ t, ...v }) => v), before: str(s, a), hit: str(a, b + 1), after: str(b + 1, e) });
  }
  return out;
}

// 文の中の URL → [{ u, a, b }]（a〜b は文字の位置）
export function urlsIn(s) {
  const out = [];
  for (const m of s.matchAll(/(?:https?:\/\/|www\.)[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi)) {
    const u = m[0].replace(/[.,;:!?'")\]]+$/, '');
    if (u.length > 10) out.push({ u, a: m.index, b: m.index + u.length });
  }
  return out;
}
// 検索の欄に入れた文字が URL らしいか
export const looksUrl = s => /^(?:https?:\/\/\S+|(?:[\w-]+\.)+[a-z]{2,}(?:[/?#]\S*)?)$/i.test(s.trim());
