// ヘルプ：取説を開く、アイコンの名前を出す
const $ = id => document.getElementById(id);
const MANUAL = 'manual.html';

// 名前の下に出す一言。ここにないものは、ボタンの title から作る
const NOTES = {
  一覧へ: '台本を閉じて、最初の一覧に戻る', ペン: '台本に書く', マーカー: '半透明の太い線を引く', 消しゴム: 'こすった所だけ消す', 選んで動かす: '囲むか軽く押して選ぶ',
  文字: '押した所に文字を打つ', スクロール: 'ペンでもページを動かす', 色: '長押しで色を変える', 太さ1: '長押しで太さを変える', 太さ2: '長押しで太さを変える', 太さ3: '長押しで太さを変える',
  切り取る: '選んだものを消して、リストに残す', コピー: '選んだものを覚える', 貼り付け: '覚えたものを、今のページに置く', 削除: '選んだものを消す', 切り取ったもののリスト: 'ここから何度でも置ける',
  いつも使う記号: 'Q・番号・動画などの列を出す、しまう', 目次: '決めたページへすぐ飛ぶ', 電卓: '答えを台本へドラッグできる', カレンダー: '日付を台本へドラッグできる', 時計: '今の時刻を、いちばん上に出しておく',
  元に戻す: '指で2回たたいても戻る', やり直す: '戻したものを、もう一度', 言葉を探す: '台本や打った文字の中を探す', ページ一覧: '順番を入れ替える、ページを足す', ページ番号で移動: '番号を入れて、そのページへ飛ぶ',
  メニュー: '保存・書き出し・新しい稿へ移す など', タイムテーブル: 'すぐに開く。はじめはファイルや写真から選ぶ', 仕込図: '照明などの図をすぐに開く。はじめはファイルや写真から選ぶ', ヘルプ: '取説と、アイコンの名前の設定', 記号を小さく: '次に置くものの大きさ', 記号を大きく: '次に置くものの大きさ',
};
function words(b) {
  const title = b.title || b.dataset.title || '', label = b.getAttribute('aria-label') || '', all = title && title.startsWith(label) ? title : label || title;
  const [, name, note] = all.match(/^([^（]+)(?:（(.+)）)?$/) || [0, all, ''];
  return { name, note: NOTES[name] || note || (title !== all ? title : '') };
}

let hovers = false; // ペンをかざしたことが分かる iPad か
let on = false, shown = null, timer = null, hideT = null;
const NAMED = 'button, .pal-fixed', AREA = '#viewer .bar, #palette, #home .bar';
// 押せない（薄い）ボタンは知らせが来ないことがあるので、位置でも探す
function under(e) {
  const area = e.target.closest?.(AREA);
  if (!area) return null;
  const hit = e.target.closest(NAMED) || [...area.querySelectorAll('button:disabled')].find(b => { const r = b.getBoundingClientRect(); return r.width && e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom; });
  return hit && (hit.title || hit.dataset.title || hit.getAttribute('aria-label')) ? hit : null;
}
function hide() { clearTimeout(timer); clearTimeout(hideT); timer = null; shown = null; $('tip').hidden = true; }
function show(b, low) {
  const { name, note } = words(b), t = $('tip'), h = document.createElement('b'), s = document.createElement('small');
  if (b.title) { b.dataset.title = b.title; b.removeAttribute('title'); } // ブラウザの説明が重なって出ないように
  h.textContent = name; s.textContent = note;
  t.replaceChildren(h, ...(note ? [s] : []));
  t.hidden = false;
  const r = b.getBoundingClientRect(), side = !!b.closest('#palette'), w = t.offsetWidth, height = t.offsetHeight;
  // 帯のボタンは下に、右の記号の列は左に出す（ペンや手で隠れにくい所）
  const x = side ? r.left - w - 12 : r.left + r.width / 2 - w / 2, y = side ? r.top + r.height / 2 - height / 2 : r.bottom + 12;
  if (low) { t.style.left = `${(innerWidth - w) / 2}px`; t.style.top = `${innerHeight - height - 28}px`; return; } // 押したとき：開くメニューに重ねない
  t.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x))}px`;
  t.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, y))}px`;
}
export function setTips(v) {
  on = v; hide();
  document.body.classList.toggle('tips', v);
  if (!v) for (const b of document.querySelectorAll('[data-title]')) { b.title ||= b.dataset.title; delete b.dataset.title; }
}
// かざしている間（ペンもマウスも、押していないとき）
document.addEventListener('pointermove', e => {
  if (!on || e.buttons || e.pointerType === 'touch') return;
  if (e.pointerType === 'pen') hovers = true;
  const b = under(e);
  if (b === shown) return;
  const quick = !$('tip').hidden; // 1つ出ていれば、隣へ移ったときはすぐ替える
  hide();
  if (!b) return;
  shown = b;
  timer = setTimeout(() => show(b), quick ? 0 : 250);
}, true);
// かざせない iPad とペンのために、押したときにも少しの間だけ出す
document.addEventListener('pointerdown', e => {
  if (!on) return;
  const b = under(e);
  hide();
  if (!b || e.pointerType === 'mouse' || (e.pointerType === 'pen' && hovers)) return;
  show(b, true);
  hideT = setTimeout(hide, 1600);
}, true);
document.documentElement.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch' && !$('tip').hidden && shown) hide(); });

// hooks: { openPop, closePop, say, busy, tips(), setTips(v) }
export function openHelp(btn, hooks) {
  const go = document.createElement('button'), l = document.createElement('label'), c = document.createElement('input'), p = document.createElement('p');
  go.className = 'btn primary'; go.textContent = '取説を開く';
  go.onclick = () => { hooks.closePop(); openManual(hooks); };
  l.className = 'help-check'; c.type = 'checkbox'; c.checked = hooks.tips();
  c.onchange = () => hooks.setTips(c.checked);
  l.append(c, 'アイコンの名前を出す');
  p.className = 'shelf-hint';
  p.textContent = 'アイコンの上にペンを近づけると、名前と一言の説明が出ます。近づけても出ない iPad とペンでは、押したときに少しの間だけ出ます。';
  hooks.openPop(btn, 'ヘルプ', go, l, p);
}
async function openManual({ say, busy }) {
  busy('取説を開いています…', 0.5);
  let ok = false;
  try { ok = (await fetch(MANUAL)).ok; } catch (e) { /* つながっていない */ }
  busy(false);
  if (!ok) { say('取説を開けませんでした。ネットにつないで、もう一度押してください。'); return; }
  const f = document.createElement('iframe');
  f.src = MANUAL; f.title = '取説';
  $('manualBox').replaceChildren(f);
  $('manual').hidden = false;
}
$('manualClose').onclick = () => { $('manual').hidden = true; $('manualBox').textContent = ''; };
