// カレンダー。日付を台本へドラッグすると、その日付が文字で入る。開いたまま書き込める小さな窓
import { floatWin } from './calc.js';
import { startDrag } from './palette.js';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const FORMS = [
  d => `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`,
  d => `${d.getMonth() + 1}/${d.getDate()}`,
  d => `${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`,
  d => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`,
];
const $ = id => document.getElementById(id);

// その月の表。前後の月の日も入れて、日曜から始まる週ごとにそろえる
export function monthDays(y, m) {
  const first = new Date(y, m, 1).getDay(), last = new Date(y, m + 1, 0).getDate();
  return Array.from({ length: Math.ceil((first + last) / 7) * 7 }, (_, i) => new Date(y, m, i - first + 1));
}

// hooks: top() 窓を置ける上の端、size() 文字の大きさ（画面のpx）、color()、drop(文字, x, y)、hint(文) 押しただけのとき
export function initCalendar(hooks) {
  let y, m, form = 0;
  try { form = +localStorage.getItem('daihon-cal') || 0; } catch (_) { /* 使えない環境 */ }
  if (!FORMS[form]) form = 0;
  const win = floatWin({ box: $('cal'), head: $('calHead'), btn: $('calBtn'), close: $('calClose'), top: hooks.top, left: () => innerWidth - $('cal').offsetWidth - 150 - ($('calc').hidden ? 0 : 282), onOpen: () => { const n = new Date(); y ??= n.getFullYear(); m ??= n.getMonth(); draw(); } });
  const go = d => { const t = new Date(y, m + d, 1); y = t.getFullYear(); m = t.getMonth(); draw(); };
  $('calPrev').onclick = () => go(-1);
  $('calNext').onclick = () => go(1);
  $('calToday').onclick = () => { const n = new Date(); y = n.getFullYear(); m = n.getMonth(); draw(); };
  $('calForm').onchange = () => {
    form = +$('calForm').value;
    try { localStorage.setItem('daihon-cal', form); } catch (_) { /* 使えない環境 */ }
  };
  function draw() {
    const now = new Date(), today = now.toDateString(), sample = now.getFullYear() === y && now.getMonth() === m ? now : new Date(y, m, 1);
    $('calTitle').textContent = `${y}年${m + 1}月`;
    $('calForm').replaceChildren(...FORMS.map((f, i) => new Option(f(sample), i, false, i === form)));
    $('calDays').replaceChildren(...WEEK.map((w, i) => { const s = document.createElement('span'); s.textContent = w; s.className = `w${i}`; return s; }), ...monthDays(y, m).map(d => {
      const b = document.createElement('div');
      b.className = `cal-day w${d.getDay()}${d.getMonth() === m ? '' : ' out'}${d.toDateString() === today ? ' today' : ''}`;
      b.textContent = d.getDate();
      b.setAttribute('role', 'img');
      b.setAttribute('aria-label', FORMS[3](d));
      b.addEventListener('pointerdown', e => {
        const ghost = document.createElement('div'), text = FORMS[form](d);
        ghost.className = 'cal-ghost'; ghost.textContent = text; ghost.style.fontSize = `${hooks.size()}px`;
        startDrag(e, b, ghost, (cx, cy) => { if (b.contains(document.elementFromPoint(cx, cy))) hooks.hint('日付を台本までドラッグしてください'); else hooks.drop(text, cx, cy); }, hooks.color());
      });
      return b;
    }));
  }
  return win;
}
