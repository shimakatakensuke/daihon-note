// 台本に書かれた本番の時間を読み取り、巻き・押しの分だけ直した時間を出す（計算だけ。画面は app.js の「本番の時間」）
import { joinLine } from './find.js';

const TIME = /^[^\d]{0,3}?(\d{1,2})(?::|時)([0-5]\d)(?![\d:'’′"”″])/;
const flat = s => s.normalize('NFKC').replace(/\s/g, '');
export const hm = t => `${Math.floor(((t % 1440) + 1440) % 1440 / 60)}:${String(((t % 60) + 60) % 60).padStart(2, '0')}`;
// 「12:33」「1233」「12時33分」→ 分。読めなければ null
export function parseTime(s) {
  const m = /^(\d{1,2})(?::|時)?([0-5]\d)分?$/.exec(flat(s));
  return m && +m[1] < 30 ? +m[1] * 60 + +m[2] : null;
}

// 行の頭にある時刻のうち、同じ左端にそろって順に増えていくものを、本番の時間とみなす（映像の長さなどは除く）
//  pages: [1ページ分の texts か null（調べないページ）]、order: 画面の並び → [{ k, i, x, y, w, h, t, title }]
export function findTimes(pages, order) {
  const all = [];
  for (const i of order) {
    if (!pages[i]) continue;
    for (const l of joinLine(pages[i])) {
      const s = flat(l.s), m = TIME.exec(s);
      if (!m || +m[1] > 29) continue;
      const title = s.slice(m[0].length).replace(/^分?(?:[(（][^)）]*[)）])*[～〜~\-–—:：・]*/, '');
      all.push({ k: `${i}_${Math.round(l.y)}`, i, x: l.x, y: l.y, w: Math.min(l.w, l.h * 3), h: l.h, t: +m[1] * 60 + +m[2], title: title.slice(0, 60) });
    }
  }
  let best = [], most = 0;
  for (const c of all) {
    const col = all.filter(v => Math.abs(v.x - c.x) < 14), n = rising(overnight(col)).size;
    // 「01:20」のような小さい数ばかりの列は、映像の長さのことが多いので後回しにする
    const score = col.filter(v => v.t < 300).length > col.length / 2 ? n / 100 : n;
    if (n >= 3 && score > most) { best = col; most = score; }
  }
  return best;
}
// 夜の本番が 0 時をまたいだら、24 時間足して続きにする
function overnight(list) {
  let late = false;
  return list.map(v => { if (v.t >= 1200) late = true; return late && v.t < 360 ? { ...v, t: v.t + 1440 } : v; });
}
// 順に増えていく、いちばん長い並び。手で直したものは必ず残す → Set(k)
function rising(list) {
  const len = [], from = [];
  let end = -1;
  list.forEach((c, n) => {
    len[n] = 0; from[n] = -1;
    for (let j = 0; j < n; j++) if (list[j].t <= c.t && len[j] > len[n]) { len[n] = len[j]; from[n] = j; }
    len[n] += c.fixed ? 1000 : 1;
    if (end < 0 || len[n] > len[end]) end = n;
  });
  const out = new Set();
  for (let n = end; n >= 0; n = from[n]) out.add(list[n].k);
  return out;
}

// on: { fix: { k: 分 か -1（使わない） }, sh: [{ k, d }] ここから先を d 分ずらす }
//  → [{ ...時間, t, d, fixed, state: 'ok' | 'odd'（順番が合わない） | 'off' }] 画面の並び順
export function planTimes(found, order, on) {
  const pos = new Map(order.map((i, n) => [i, n]));
  let rows = found.filter(v => pos.has(v.i)).sort((a, b) => pos.get(a.i) - pos.get(b.i) || a.y - b.y)
    .map(v => { const f = on?.fix?.[v.k]; return f >= 0 ? { ...v, t: f, fixed: true } : { ...v, off: f === -1 }; });
  rows = overnight(rows);
  const good = rising(rows.filter(v => !v.off));
  let d = 0;
  return rows.map(v => {
    const s = on?.sh?.find(e => e.k === v.k);
    if (s) d = s.d;
    return { ...v, d, state: v.off ? 'off' : good.has(v.k) ? 'ok' : 'odd' };
  });
}
// row から先を d 分ずらす。row より先にあったずれは、入れ直しになるので消す
export function shiftFrom(rows, sh, row, d) {
  const at = rows.findIndex(v => v.k === row.k), before = new Set(rows.slice(0, at).map(v => v.k));
  return [...(sh || []).filter(e => before.has(e.k)), { k: row.k, d }];
}
// 時刻 now（分）を、台本の時間に合わせる。夜の 0 時を過ぎた分は 24 時間足す
export function alignNow(rows, now) {
  const first = rows.find(v => v.state === 'ok');
  return first && first.t + first.d - now > 720 ? now + 1440 : now;
}
// 今やっているはずのところ。まだ始まる前なら null
export const rowAt = (rows, now) => rows.findLast(v => v.state === 'ok' && v.t + v.d <= now) || null;
