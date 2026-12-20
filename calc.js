// 電卓。開いたまま台本に書き込める小さな窓（窓を開く・動かす部分は、カレンダーと共通）
// 状態: { t: ['12', '+', '3%'], done: 「=」を押したあとか }
import { startDrag } from './palette.js';

const OPS = ['+', '−', '×', '÷'];
const isOp = t => OPS.includes(t);
const tidy = n => Number(n.toPrecision(12)); // 0.1+0.2 のような小さなずれを消す

// 掛け算・割り算を先に計算する。「200+10%」は 200 の 10% を足す。割り切れない（0 で割る）ときは NaN
export function evaluate(tokens) {
  const t = isOp(tokens.at(-1)) ? tokens.slice(0, -1) : tokens;
  const terms = [];
  let sign = 1, cur = [];
  for (const k of t) {
    if (k === '+' || k === '−') { terms.push({ sign, f: cur }); sign = k === '+' ? 1 : -1; cur = []; } else cur.push(k);
  }
  terms.push({ sign, f: cur });
  const num = s => (s.endsWith('%') ? parseFloat(s) / 100 : Number(s));
  let sum = 0;
  terms.forEach(({ sign: s, f }, n) => {
    if (!f.length) return;
    let v = num(f[0]);
    if (n && f.length === 1 && f[0].endsWith('%')) v *= sum;
    for (let i = 1; i < f.length; i += 2) v = f[i] === '×' ? v * num(f[i + 1]) : num(f[i + 1]) === 0 ? NaN : v / num(f[i + 1]);
    sum = tidy(sum + s * v);
  });
  return Number.isFinite(sum) ? sum : NaN;
}

export function press(s, key) {
  let t = [...s.t], last = t.at(-1);
  if (key === 'C') return { t: [], done: false };
  if (key === '=') return t.length > 0 ? { t: isOp(last) ? t.slice(0, -1) : t, done: true } : s;
  if (s.done) { // 答えの続きから計算するか、新しく始める
    const r = evaluate(t);
    if (key === '⌫') return { t, done: false };
    t = Number.isNaN(r) || /[\d.]/.test(key) ? [] : [String(r)];
    last = t.at(-1);
  }
  const n = last != null && !isOp(last);
  if (/^\d+$/.test(key)) {
    if (!n) t.push(key === '00' ? '0' : key);
    else if (!last.endsWith('%') && last.replace(/\D/g, '').length + key.length <= 15) t[t.length - 1] = /^-?0$/.test(last) ? last.replace('0', key === '00' ? '0' : key) : last + key;
  } else if (key === '.') {
    if (!n) t.push('0.'); else if (!/[.%e]/.test(last)) t[t.length - 1] = last + '.';
  } else if (isOp(key)) {
    if (n) t.push(key); else if (last) t[t.length - 1] = key; else t.push('0', key);
  } else if (key === '±') {
    if (n) t[t.length - 1] = last.startsWith('-') ? last.slice(1) : `-${last}`;
  } else if (key === '%') {
    if (n && !last.endsWith('%')) t[t.length - 1] = `${last}%`;
  } else if (key === '⌫' && last) {
    const v = isOp(last) ? '' : last.slice(0, -1);
    if (v && v !== '-') t[t.length - 1] = v; else t.pop();
  }
  return { t, done: false };
}

export function show(n) {
  if (Number.isNaN(n)) return '計算できません';
  const a = Math.abs(n);
  return a && (a >= 1e15 || a < 1e-8) ? n.toExponential(6) : n.toLocaleString('en-US', { maximumFractionDigits: 10 });
}
const showToken = k => (isOp(k) ? ` ${k} ` : k.includes('e') ? k : k.replace(/^(-?)(\d+)/, (_, m, d) => m + d.replace(/\B(?=(\d{3})+$)/g, ',')));
export const expr = t => t.map(showToken).join('');

const KEYS = ['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '00', '.', '='];
const NAMES = { C: '全部消す', '±': 'プラスマイナス', '%': 'パーセント', '÷': '割る', '×': '掛ける', '−': '引く', '+': '足す', '.': '小数点', '=': '計算する' };
const $ = id => document.getElementById(id);
let state = { t: [], done: false };

function draw() {
  const { t, done } = state, r = t.length ? evaluate(t) : 0;
  $('calcExpr').textContent = done ? `${expr(t)} =` : t.length > 2 && !isOp(t.at(-1)) ? `= ${show(r)}` : ''; // 打っている間は、途中の答えを小さく出す
  const main = done ? show(r) : expr(t) || '0';
  // 窓の大きさは変えない。長くなったら字を小さくし、それでも入らなければ2行にする（もっと長ければ、終わりの方を見せる）
  const out = $('calcMain'), s = document.createElement('span');
  s.textContent = main;
  out.classList.remove('two');
  out.style.fontSize = '34px';
  out.replaceChildren(s);
  const size = Math.min(34, Math.floor(34 * out.clientWidth / Math.max(1, s.offsetWidth)));
  out.classList.toggle('two', size < 18);
  out.style.fontSize = `${size < 18 ? 17 : size}px`;
}

// 触れた瞬間に効くボタン。click は、続けて速く押すと iPad が2回目をダブルタップと見て落とすことがある
export function quick(b, fn) {
  b.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault();
    b.classList.add('down');
    fn();
  });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, () => b.classList.remove('down'));
  b.addEventListener('touchend', e => e.preventDefault()); // ダブルタップの拡大や、遅れて来る click を止める
  b.addEventListener('click', e => { if (!e.detail) fn(); }); // キーボードや読み上げで押したとき
}

// 上の部分をつかんで動かせる小さな窓。left(): はじめに開く横の位置
export function floatWin({ box, head, btn, close, top, left, onOpen }) {
  const on = v => { box.hidden = !v; btn.classList.toggle('on', v); };
  const place = (x, y) => {
    box.style.left = `${Math.max(4, Math.min(innerWidth - box.offsetWidth - 4, x))}px`;
    box.style.top = `${Math.max(top(), Math.min(innerHeight - box.offsetHeight - 4, y))}px`;
  };
  let moved = false;
  btn.onclick = () => {
    on(box.hidden);
    if (box.hidden) return;
    onOpen();
    if (moved) place(box.offsetLeft, box.offsetTop); else place(left(), top() + 8);
  };
  close.onclick = () => on(false);
  head.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    const dx = e.clientX - box.offsetLeft, dy = e.clientY - box.offsetTop;
    try { head.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
    const move = v => { if (v.pointerId === e.pointerId) { moved = true; place(v.clientX - dx, v.clientY - dy); } };
    const end = v => { if (v.pointerId !== e.pointerId) return; head.removeEventListener('pointermove', move); for (const n of ['pointerup', 'pointercancel']) head.removeEventListener(n, end); };
    head.addEventListener('pointermove', move);
    for (const n of ['pointerup', 'pointercancel']) head.addEventListener(n, end);
  });
  window.addEventListener('resize', () => { if (!box.hidden) place(box.offsetLeft, box.offsetTop); });
  return { close: () => on(false) };
}

// hooks: top() 窓を置ける上の端、size() 文字の大きさ（画面のpx）、color()、drop(文字, x, y)、hint(文) 置けないとき
export function initCalc(hooks) {
  for (const k of KEYS) {
    const b = document.createElement('button');
    b.className = 'calc-key' + (k === '=' ? ' eq' : isOp(k) ? ' op' : /[\d.]/.test(k) ? '' : ' fn');
    b.textContent = k;
    if (NAMES[k]) b.setAttribute('aria-label', NAMES[k]);
    quick(b, () => { state = press(state, k); draw(); });
    $('calcKeys').appendChild(b);
  }
  quick($('calcBack'), () => { state = press(state, '⌫'); draw(); });
  // 数字の部分を台本へドラッグすると、答えが文字で入る。「=」を押す前でも、そこまでの答えになる
  const view = $('calcView');
  view.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const r = state.t.length ? evaluate(state.t) : NaN, text = show(r);
    if (Number.isNaN(r)) { hooks.hint(state.t.length ? '計算できないので置けません' : '計算してから、答えを台本までドラッグしてください'); return; }
    const ghost = document.createElement('div');
    ghost.className = 'cal-ghost'; ghost.textContent = text; ghost.style.fontSize = `${hooks.size()}px`;
    startDrag(e, view, ghost, (x, y) => { if ($('calc').contains(document.elementFromPoint(x, y))) hooks.hint('答えを台本までドラッグしてください'); else hooks.drop(text, x, y); }, hooks.color());
  });
  const box = $('calc');
  return floatWin({ box, head: $('calcHead'), btn: $('calcBtn'), close: $('calcClose'), top: hooks.top, left: () => innerWidth - box.offsetWidth - 150, onOpen: draw }); // はじめは右上（記号の列の左）
}
