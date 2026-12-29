// 手書きの四角。書いた字を読み取って、文字を入れる欄に渡す。日本語も英語も、切り替えずに読める
import { el, pathD } from './ink.js';
import { loadOcr, ocrSaved, readInk } from './ocr.js';
import { Trail } from './stroke.js';

const W = 640, H = 220; // 四角の中の座標
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const btn = (text, fn, cls = '') => { const b = make('button', `btn ${cls}`, text); b.type = 'button'; b.onclick = fn; return b; };

// title: 見出し、value: いまの文字、next: 続けて書くボタンの言葉、join: 続けるときに間に入れる字、max: 文字数
// recall(線): 前に直した字と似ていれば、その言葉。learn(線, 言葉): 直した言葉を覚える
// 「決定」で文字、「やめる」で null
export function askWrite({ title, value = '', next = '続きを書く', join = '', max = 60, recall, learn }) {
  return new Promise(resolve => {
    const bg = make('div', 'dlg write'), box = make('div', 'dlg-box'), inp = make('input'), info = make('p', 'write-info'), prep = btn('読み取りを準備する（初回だけ・約30MB）', () => start(), 'primary');
    const pad = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'write-pad' });
    let lines = [], cur = null, timer = 0, turn = 0, base = '', ready = false, typed = false, last = null; // typed: 読み取りのあと自分で直した、 last: { ss, v } 直前に読み取った線と、その結果
    const tell = (t, bad) => { info.textContent = t; info.classList.toggle('bad', !!bad); };
    const add = v => (base && v ? base + join + v : base || v).slice(0, max);
    const paint = () => {
      pad.replaceChildren(...[...lines, ...(cur ? [cur.p] : [])].map(p => el('path', { d: pathD(p), fill: 'none', stroke: '#1b1b1b', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
      back.disabled = wipe.disabled = !lines.length;
      more.disabled = !inp.value.trim();
    };
    const read = async () => {
      if (!ready || cur || typed || !lines.length) return;
      const my = ++turn, ss = lines.map(p => [...p]);
      tell('読み取っています…');
      await new Promise(r => setTimeout(r)); // 先に画面を描く
      let v;
      try { v = (await recall?.(ss)) ?? await readInk(ss); } catch (err) { console.error(err); if (my === turn) tell('読み取れませんでした。もう一度書いてみてください。', true); return; }
      if (my !== turn || cur) return; // 読んでいる間に書き足した
      last = { ss, v };
      if (v) inp.value = add(v);
      tell(v ? '違っていたら、上の欄を押して直すか、消して書き直してください。' : '読み取れませんでした。大きめに書いてみてください。', !v);
      paint();
    };
    const wait = () => { clearTimeout(timer); turn++; timer = setTimeout(read, 600); };
    const clear = () => { clearTimeout(timer); turn++; lines = []; paint(); };
    const start = async () => {
      prep.hidden = true;
      tell('読み取りの準備をしています…');
      try {
        await loadOcr(f => tell(`読み取りの準備をしています…（初回だけ）${Math.round(f * 100)}%`));
        ready = true;
        tell('四角の中に書いてください。日本語も英語も読めます。');
        read();
      } catch (err) { console.error(err); prep.hidden = false; tell('準備できませんでした。ネットにつながっているか確かめて、もう一度押してください。', true); }
    };
    const pos = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H]; };
    pad.addEventListener('pointerdown', e => {
      if (cur || e.button) return;
      e.preventDefault(); inp.blur(); clearTimeout(timer); turn++;
      if (typed) { base = inp.value.trim(); typed = false; last = null; lines = []; } // 直したあとに書いたら、その続きにする
      const p = pos(e);
      cur = { id: e.pointerId, p, trail: new Trail(...p), k: W / pad.getBoundingClientRect().width };
      try { pad.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
      paint();
    });
    pad.addEventListener('pointermove', e => {
      if (cur?.id !== e.pointerId) return;
      const evs = e.getCoalescedEvents?.() || [];
      for (const v of evs.length ? evs : [e]) {
        const [x, y] = pos(v), [lx, ly] = cur.trail.last;
        if (!Number.isInteger(v.clientX) || !Number.isInteger(v.clientY)) cur.trail.whole = false;
        if (Math.hypot(x - lx, y - ly) >= 0.5 * cur.k) cur.trail.add(x, y);
      }
      cur.p = cur.trail.live(cur.k);
      paint();
    });
    const up = e => { if (cur?.id !== e.pointerId) return; lines.push(cur.trail.done(cur.k)); cur = null; paint(); wait(); };
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
    for (const n of ['touchstart', 'touchmove']) pad.addEventListener(n, e => e.preventDefault(), { passive: false }); // 近くの欄に、iPad の手書き入力で取られないように
    const back = btn('1画もどす', () => { lines.pop(); paint(); if (lines.length) wait(); else wipe.click(); });
    const wipe = btn('全部消す', () => { typed = false; last = null; inp.value = base || value; clear(); });
    const more = btn(`＋ ${next}`, () => { base = inp.value.trim(); typed = false; last = null; clear(); tell('続きを書いてください。'); });
    const done = v => { clearTimeout(timer); turn++; bg.remove(); resolve(v); };
    const ok = btn('決定', async () => {
      clearTimeout(timer);
      if (lines.length && !ready && !typed) { tell('まだ読み取れません。準備が終わるまで待つか、上の欄に打ち込んでください。', true); return; }
      if (lines.length && !typed && last?.ss.length !== lines.length) await read(); // 書いてすぐ押したとき
      const v = inp.value.trim();
      if (typed && last && !base && v && v !== last.v) learn?.(last.ss, v);
      done(v);
    }, 'primary');
    inp.type = 'text'; inp.value = value; inp.maxLength = max; inp.autocomplete = 'off'; inp.setAttribute('aria-label', '入る文字');
    inp.oninput = () => { typed = true; clearTimeout(timer); turn++; more.disabled = !inp.value.trim(); }; // 自分で直したら、読み直しで上書きしない
    inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) ok.click(); };
    pad.setAttribute('aria-label', '手書きの四角');
    const tools = make('div', 'write-tools'), foot = make('div', 'dlg-btns');
    tools.append(back, wipe, more);
    foot.append(btn('やめる', () => done(null)), ok);
    box.append(make('p', '', title), inp, pad, info, prep, tools, foot);
    bg.append(box); document.body.append(bg);
    paint();
    prep.hidden = true;
    ocrSaved().then(saved => { if (saved) start(); else { prep.hidden = false; tell('はじめに、読み取りの準備が必要です。書いた内容は外に送りません。'); } });
  });
}
