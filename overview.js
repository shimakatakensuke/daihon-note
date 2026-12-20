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
    let last = e, ghost = null, bar = null, to = null, scrollT = null, stylus = e.pointerType === 'pen';
    let timer = touch ? setTimeout(grab, 300) : null;

    function grab() {
      timer = null;
      grid.dataset.drag = '1';
      ghost = cell.cloneNode(true);
      ghost.classList.add('ov-ghost');
      ghost.style.width = `${cell.offsetWidth}px`;
      bar = document.createElement('div');
      bar.className = 'ov-bar';
      bar.appendChild(document.createElement('span'));
      document.body.append(ghost, bar);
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
      // ページは動かさず、入る「間」を広げて線と言葉で示す。位置は、広げる前の並びで計る
      const g = grid.getBoundingClientRect(), all = [...grid.children], me = all.indexOf(cell);
      const x = last.clientX - g.left + grid.offsetLeft, y = last.clientY - g.top + grid.offsetTop + grid.scrollTop;
      const offY = c => Math.max(c.offsetTop - y, y - c.offsetTop - c.offsetHeight, 0);
      const row = all.reduce((a, c) => (offY(c) < offY(a) ? c : a)).offsetTop;
      const line = all.filter(c => c.offsetTop === row);
      const near = line.reduce((a, c) => (Math.abs(c.offsetLeft + c.offsetWidth / 2 - x) < Math.abs(a.offsetLeft + a.offsetWidth / 2 - x) ? c : a));
      const right = x > near.offsetLeft + near.offsetWidth / 2, k = all.indexOf(near) + right;
      to = k === me || k === me + 1 ? null : k; // 元の場所の両どなりは、動かさないのと同じ
      const a = all[k - 1], b = all[k];
      for (const c of all) { c.classList.toggle('gap-l', to != null && c === a && c.offsetTop === row); c.classList.toggle('gap-r', to != null && c === b && c.offsetTop === row); }
      bar.hidden = to == null;
      if (to == null) return;
      const bx = right ? near.offsetLeft + near.offsetWidth + 8 : near.offsetLeft - 8, top = g.top + row - grid.offsetTop - grid.scrollTop, h = Math.max(...line.map(c => c.offsetHeight));
      const y0 = Math.max(g.top + 30, top), y1 = Math.min(g.bottom, top + h);
      bar.style.cssText = `left:${g.left + bx - grid.offsetLeft}px;top:${y0}px;height:${Math.max(0, y1 - y0)}px`;
      const order = read(), name = c => o.label(+c.dataset.i, order), t = bar.firstChild;
      t.textContent = !a ? 'いちばん前へ' : !b ? 'いちばん後ろへ' : `${name(a)} と ${name(b)} の間へ`;
      t.style.translate = '-50%';
      const r = t.getBoundingClientRect(), d = Math.max(g.left + 6 - r.left, 0) + Math.min(g.right - 6 - r.right, 0);
      if (d) t.style.translate = `calc(-50% + ${d}px)`;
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
      ghost.remove(); ghost = null; bar.remove();
      for (const c of grid.children) c.classList.remove('gap-l', 'gap-r', 'landed');
      delete grid.dataset.drag;
      cell.classList.remove('held');
      if (!cancel && to != null) {
        const b = grid.children[to];
        if (b) b.before(cell); else grid.appendChild(cell);
        cell.classList.add('landed'); // どこに入ったかを少しのあいだ光らせる
      }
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
