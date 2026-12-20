// ページ一覧：サムネイルを並べ、ドラッグで順番を入れ替える
const $ = id => document.getElementById(id);
let io = null;

// o: { order:[ページ番号(PDF内)], current, size(i), badge(i), fill(i, box), canRemove(i),
//      onOrder(order), onOpen(i), onRemove(i) }
export function openOverview(o) {
  const grid = $('ovGrid');
  const hist = [];
  grid.textContent = '';
  io?.disconnect();
  io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { io.unobserve(e.target); o.fill(+e.target.dataset.i, e.target.querySelector('.ov-thumb')); }
  }), { root: grid, rootMargin: '300px' });

  const cells = new Map();
  for (const i of o.order) {
    const c = document.createElement('div');
    c.className = 'ov-cell' + (i === o.current ? ' cur' : '');
    c.dataset.i = i;
    const s = o.size(i);
    c.innerHTML = '<div class="ov-thumb"></div><div class="ov-cap"><b></b><span></span></div>';
    c.querySelector('.ov-thumb').style.aspectRatio = `${s.w} / ${s.h}`;
    c.querySelector('.ov-cap span').textContent = o.badge(i);
    if (o.canRemove(i)) {
      const x = document.createElement('button');
      x.className = 'ov-del'; x.textContent = '×'; x.setAttribute('aria-label', 'このページを外す');
      x.addEventListener('pointerdown', e => e.stopPropagation());
      x.onclick = e => { e.stopPropagation(); o.onRemove(i); };
      c.appendChild(x);
    }
    c.addEventListener('pointerdown', e => press(e, c));
    cells.set(i, c);
    grid.appendChild(c);
    io.observe(c);
  }
  const read = () => [...grid.querySelectorAll('.ov-cell')].map(c => +c.dataset.i);
  const number = () => {
    const now = read();
    grid.querySelectorAll('.ov-cell').forEach(c => { c.querySelector('b').textContent = o.label(+c.dataset.i, now); });
    $('ovUndo').disabled = !hist.length;
  };
  number();
  cells.get(o.current)?.scrollIntoView({ block: 'center' });

  $('ovUndo').onclick = () => {
    const prev = hist.pop();
    if (!prev) return;
    for (const i of prev) grid.appendChild(cells.get(i));
    number();
    o.onOrder(prev);
  };

  // ペン・マウスはすぐ、指は長押しでつかむ（指をすぐ動かすとスクロール）
  function press(e, cell) {
    if (e.button || grid.dataset.drag) return;
    const x0 = e.clientX, y0 = e.clientY, touch = e.pointerType === 'touch', before = read();
    let last = e, ghost = null, scrollT = null, stylus = e.pointerType === 'pen';
    let timer = touch ? setTimeout(grab, 300) : null;

    function grab() {
      timer = null;
      grid.dataset.drag = '1';
      ghost = cell.cloneNode(true);
      ghost.classList.add('ov-ghost');
      ghost.style.width = `${cell.offsetWidth}px`;
      document.body.appendChild(ghost);
      cell.classList.add('held');
      place();
      // 端に近づけたら自動で送る
      scrollT = setInterval(() => {
        const r = grid.getBoundingClientRect(), d = last.clientY < r.top + 70 ? -14 : last.clientY > r.bottom - 70 ? 14 : 0;
        if (d) { grid.scrollTop += d; place(); }
      }, 16);
    }
    function place() {
      ghost.style.left = `${last.clientX}px`; ghost.style.top = `${last.clientY}px`;
      const over = document.elementFromPoint(last.clientX, last.clientY)?.closest('.ov-cell');
      if (!over || over === cell) return;
      const all = [...grid.children];
      if (all.indexOf(over) > all.indexOf(cell)) over.after(cell); else over.before(cell);
    }
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      last = ev;
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8;
      if (ghost) place();
      else if (touch) { if (far) finish(true); } else if (far) grab();
    };
    const hold = ev => { if (ghost || stylus) ev.preventDefault(); }; // つかんでいる間はスクロールさせない
    const up = ev => { if (ev.pointerId === e.pointerId) finish(ev.type === 'pointercancel'); };
    function finish(cancel) {
      clearTimeout(timer); clearInterval(scrollT);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      grid.removeEventListener('touchmove', hold);
      if (!ghost) { if (!cancel) o.onOpen(+cell.dataset.i); return; }
      ghost.remove(); ghost = null;
      delete grid.dataset.drag;
      cell.classList.remove('held');
      if (cancel) for (const i of before) grid.appendChild(cells.get(i));
      const now = read();
      if (now.some((v, k) => v !== before[k])) { hist.push(before); o.onOrder(now); }
      number();
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    grid.addEventListener('touchmove', hold, { passive: false });
  }
}
export function closeOverview() { io?.disconnect(); $('ovGrid').textContent = ''; }
