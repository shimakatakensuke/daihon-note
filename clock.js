// 時計。本番中に出しておく、上のバーのない小さな窓。どこをつかんでも動かせ、角の丸で大きさを変える
const KEY = 'daihon-clock', MIN = 24; // MIN: 文字の大きさの下限（px）
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');

export function initClock() {
  const box = $('clock'), btn = $('clockBtn'), face = $('clockFace');
  // fx, fy: 画面の空きの何割の所か（iPad の向きを変えても、隅に置いた時計は隅に残る）
  let at = { on: false, fx: 1, fy: 1, size: 56, light: false }, timer = null, idle = null, lock = null, drag = null;
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || '{}') || {}, ok = v => v >= 0 && v <= 1;
    at = { on: p.on === true, fx: ok(p.fx) ? p.fx : 1, fy: ok(p.fy) ? p.fy : 1, size: p.size > 0 && p.size <= 2000 ? Math.max(MIN, p.size) : 56, light: p.light === true };
  } catch (e) { /* 使えない環境 */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(at)); } catch (e) { /* 使えない環境 */ } };

  // 画面からはみ出さない大きさと位置にする
  function place() {
    box.style.fontSize = `${at.size}px`;
    const fit = Math.min(innerWidth / box.offsetWidth, innerHeight / box.offsetHeight);
    if (fit < 1) box.style.fontSize = `${Math.max(MIN, at.size * fit * 0.99)}px`;
    box.style.left = `${at.fx * Math.max(0, innerWidth - box.offsetWidth)}px`;
    box.style.top = `${at.fy * Math.max(0, innerHeight - box.offsetHeight)}px`;
    if (drag?.scale) return;
    box.classList.toggle('hl', at.fx > 0.5); // 大きさの丸は、画面のまん中に近い角に出す（隅に置いても広げられる）
    box.classList.toggle('ht', at.fy > 0.5);
  }
  function moveTo(x, y) {
    const w = innerWidth - box.offsetWidth, h = innerHeight - box.offsetHeight;
    at.fx = w > 0 ? Math.max(0, Math.min(1, x / w)) : 0;
    at.fy = h > 0 ? Math.max(0, Math.min(1, y / h)) : 0;
    place();
  }
  function tick() {
    clearTimeout(timer);
    if (!at.on) return;
    const d = new Date();
    face.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    timer = setTimeout(tick, 1005 - d.getMilliseconds()); // 秒が変わった直後に直す
  }
  // 時計を出している間は、iPad の画面が自動で消えないようにする（使えない環境では何もしない）
  async function awake() {
    if (!at.on || lock || document.visibilityState !== 'visible') return;
    try {
      const l = await navigator.wakeLock.request('screen');
      if (!at.on || lock) { l.release(); return; }
      lock = l;
      l.addEventListener('release', () => { if (lock === l) lock = null; });
    } catch (e) { /* 使えない環境、電池が少ないとき */ }
  }
  // 配色：白い文字か、黒い文字（目が疲れにくいよう、地は真っ白にしない）
  const paint = () => { box.classList.toggle('light', at.light); $('clockTone').setAttribute('aria-label', at.light ? '白い文字にする' : '黒い文字にする'); };
  // × と大きさの丸は、触ったときだけ少しの間出す
  function handles() {
    box.classList.add('live');
    clearTimeout(idle);
    idle = setTimeout(() => box.classList.remove('live'), 4000);
  }
  function show(on) {
    at.on = on;
    box.hidden = !on;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on);
    if (on) { tick(); place(); awake(); } else { clearTimeout(timer); lock?.release(); lock = null; }
  }
  btn.onclick = () => { show(!at.on); save(); if (at.on) handles(); };
  $('clockTone').onclick = () => { at.light = !at.light; paint(); save(); handles(); };
  $('clockClose').onclick = () => { show(false); save(); };

  $('clockCue').addEventListener('click', handles);
  box.addEventListener('pointerdown', e => {
    if (drag || e.target.closest('#clockClose, #clockTone, #clockCue')) return;
    e.preventDefault();
    const r = box.getBoundingClientRect(), scale = !!e.target.closest('#clockSize');
    drag = { id: e.pointerId, scale, hl: box.classList.contains('hl'), ht: box.classList.contains('ht'), x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height, size: parseFloat(box.style.fontSize), moved: false };
    try { box.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
    handles();
  });
  box.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && !e.buttons) handles();
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (drag.scale) { // 丸の反対の角を止めて引く
      const { w, h, left, top, hl, ht } = drag;
      const f = ((w + (hl ? -dx : dx)) * w + (h + (ht ? -dy : dy)) * h) / (w * w + h * h);
      const most = Math.min((hl ? left + w : innerWidth - left) / w, (ht ? top + h : innerHeight - top) / h);
      at.size = Math.max(MIN, drag.size * Math.min(f, most));
      box.style.fontSize = `${at.size}px`;
      moveTo(hl ? left + w - box.offsetWidth : left, ht ? top + h - box.offsetHeight : top);
    } else moveTo(drag.left + dx, drag.top + dy);
    handles();
  });
  const end = e => { if (drag?.id !== e.pointerId) return; const { moved } = drag; drag = null; if (moved) { place(); save(); } };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  addEventListener('resize', () => { if (at.on) place(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tick(); awake(); } });
  paint();
  show(at.on);
}
