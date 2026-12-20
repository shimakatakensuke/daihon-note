// 目次。タイトルを押すと、そのページへ飛ぶ。台本ごとに notes.toc = [{ v: タイトル, i: ページ（PDF の中での番号） }] で覚える
// 番号 i に結び付けるので、ページを並べ替えたり足したりしても、同じページへ飛ぶ
const make = (tag, props = {}, ...nodes) => { const e = Object.assign(document.createElement(tag), props); e.append(...nodes); return e; };

// 入れた文字 → ページ。印刷された番号か、「表紙」のような呼び名で探す。なければ null
export function findPage(text, order, name) {
  const s = text.normalize('NFKC').trim().replace(/^p\.?\s*/i, '');
  if (!s) return null;
  const hit = /^\d+$/.test(s) ? order.find(i => name(i).n === +s) : order.find(i => name(i).t === s);
  return hit ?? null;
}

// 新しい稿での目次。to: 前のページ → 新しいページ。移す先がなければ、その前のページの移り先に付ける
export function moveToc(toc, order, to) {
  const at = new Map();
  let last = 0;
  for (const i of order) { const t = to.get(i), ok = t >= 0; if (ok) last = t; at.set(i, { i: last, ok }); }
  const list = (toc || []).filter(e => at.has(e.i));
  return { toc: list.map(e => ({ v: e.v, i: at.get(e.i).i })), near: list.filter(e => !at.get(e.i).ok).length };
}

// hooks: btn、list() 目次、setList(新しい目次)、order()、name(i)、label(i)、current()、ready() 番号が読めたら終わる（もう読めていれば null）、go(i)、save()、open(中身)、close()、isOpen()
export function initToc(hooks) {
  let editing = false, draft = { v: '', p: null }; // p: null なら、いま見ているページ
  const pages = () => { const ns = hooks.order().map(i => hooks.name(i).n).filter(Boolean); return ns.length ? `${Math.min(...ns)}〜${Math.max(...ns)}` : ''; };
  const look = text => findPage(text, hooks.order(), hooks.name);
  const none = text => (text.trim() ? `「${text.trim()}」ページはありません（${pages()}）` : 'ページを入れてください');
  const sorted = () => { const o = hooks.order(); return [...hooks.list()].sort((a, b) => o.indexOf(a.i) - o.indexOf(b.i)); };
  const field = (cls, label, value) => make('input', { type: 'text', className: cls, value, placeholder: label, ariaLabel: label, autocomplete: 'off', spellcheck: false, maxLength: cls === 'toc-p' ? 8 : 100, enterKeyHint: cls === 'toc-p' ? 'done' : 'next', inputMode: cls === 'toc-p' ? 'numeric' : 'text' });

  const box = make('div', { className: 'toc' }), msg = make('p', { className: 'toc-msg' });
  msg.setAttribute('role', 'status');

  function rows() {
    const list = sorted(), o = hooks.order(), here = o.indexOf(hooks.current());
    const on = editing ? null : list.filter(e => o.indexOf(e.i) <= here).at(-1); // いまいるところ
    const out = make('div', { className: 'toc-list' });
    for (const e of list) {
      if (!editing) {
        const b = make('button', { className: 'toc-go' + (e === on ? ' on' : '') }, make('span', { textContent: e.v }), make('small', { textContent: hooks.label(e.i) }));
        b.onclick = () => { hooks.close(); hooks.go(e.i); };
        out.append(b);
        continue;
      }
      const v = field('toc-v', 'タイトル', e.v), p = field('toc-p', 'ページ', hooks.name(e.i).t), x = make('button', { className: 'btn icon', textContent: '×', ariaLabel: `「${e.v}」を消す` });
      // 外を触って閉じても残るように、打つたびに覚える
      v.oninput = () => { if (v.value.trim()) { e.v = v.value.trim(); hooks.save(); } };
      p.oninput = () => { const i = look(p.value); p.classList.toggle('bad', i == null); msg.textContent = i == null ? none(p.value) : ''; if (i != null) { e.i = i; hooks.save(); } };
      x.onclick = () => { hooks.setList(hooks.list().filter(q => q !== e)); hooks.save(); if (!hooks.list().length) editing = false; msg.textContent = ''; draw(); };
      out.append(make('div', { className: 'toc-row' }, v, p, x));
    }
    if (!list.length) out.append(make('p', { className: 'toc-none', textContent: 'タイトルとページを入れて「追加」を押すと、ここにボタンが並びます。' }));
    return out;
  }

  function draw() {
    const top = box.querySelector('.toc-list')?.scrollTop || 0, list = rows();
    const edit = make('button', { className: 'btn toc-edit', textContent: editing ? 'できた' : '直す・消す', hidden: !hooks.list().length });
    edit.onclick = () => { editing = !editing; msg.textContent = ''; draw(); };
    if (editing) { box.replaceChildren(list, msg, edit); list.scrollTop = top; return; }
    const here = hooks.current(), v = field('toc-v', 'タイトル', draft.v), p = field('toc-p', 'ページ', draft.p ?? hooks.name(here).t), add = make('button', { className: 'btn primary', textContent: '追加' });
    v.oninput = () => { draft.v = v.value; };
    p.oninput = () => { draft.p = p.value; };
    p.onfocus = () => p.select();
    const put = async () => {
      if (!v.value.trim()) { msg.textContent = 'タイトルを入れてください'; v.focus(); return; }
      const wait = draft.p == null ? null : hooks.ready();
      if (wait) { msg.textContent = 'ページ番号を読んでいます…'; add.disabled = true; if (!await wait || !hooks.isOpen()) return; }
      const i = draft.p == null ? here : look(p.value);
      if (i == null) { add.disabled = false; msg.textContent = none(p.value); p.focus(); return; }
      const e = { v: v.value.trim(), i };
      hooks.setList([...hooks.list(), e]); hooks.save();
      draft = { v: '', p: null }; msg.textContent = '';
      draw();
      box.querySelectorAll('.toc-go')[sorted().indexOf(e)]?.scrollIntoView({ block: 'nearest' });
      box.querySelector('.toc-form .toc-v').focus(); // 続けて入れられるように
    };
    const enter = (el, fn) => { el.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); fn(); } }; };
    enter(v, () => p.focus()); enter(p, put);
    add.onclick = put;
    box.replaceChildren(list, make('div', { className: 'toc-form' }, v, p, add), msg, edit);
    list.scrollTop = top;
  }

  hooks.btn.onclick = () => {
    if (hooks.isOpen()) { hooks.close(); return; }
    editing = false; msg.textContent = '';
    draw();
    hooks.open(box);
    box.querySelector('.toc-go.on')?.scrollIntoView({ block: 'nearest' });
    // 印刷された番号が読めたら、番号を出し直す（打っている途中は、そのまま）
    hooks.ready()?.then(ok => { if (ok && hooks.isOpen() && !editing && !box.contains(document.activeElement)) draw(); });
  };
  return { reset() { draft = { v: '', p: null }; editing = false; } };
}
