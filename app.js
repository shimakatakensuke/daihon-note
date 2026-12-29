import * as db from './db.js';
import { waveBox } from './wave.js';
import { openPdf, renderPage } from './lib.js';
import * as ink from './ink.js';
import { readPageAnnots, countAnnots, exportPdf, appendPages, removePage, blankPdf, imagePdf } from './io.js';
import * as mig from './migrate.js';
import { isBundle, packDoc, unpackDoc, usedMedia, linkLocal, peekDoc } from './bundle.js';
import { cleanShape, aimLine } from './shapes.js';
import { initPalette, recolorPalette, startDrag } from './palette.js';
import { openOverview, closeOverview } from './overview.js';
import * as cue from './q.js';
import * as shelf from './shelf.js';
import { openHelp, setTips } from './help.js';
import { openCompare, destOf } from './compare.js';
import { initCalc, floatWin, quick } from './calc.js';
import { askWrite } from './write.js';
import { initLay, cleanLay, label as markLabel } from './lay.js';
import { initToc, moveToc } from './toc.js';
import { LOOKS, paint } from './paper.js';
import { Trail } from './stroke.js';
import { penTest } from './pentest.js';
import { printedPages, pageNames, plain, indexPage, findIn, urlsIn, looksUrl } from './find.js';
import { readPage, loose } from './pageread.js';
import { initCalendar } from './calendar.js';
import { initClock } from './clock.js';
import { initBoard } from './times.js';
import { findTimes, planTimes, shiftFrom, alignNow, rowAt, hm, parseTime } from './cuetime.js';
import { findWords } from './mark.js';
import { makeZip, readZip, isZip } from './zip.js';
import { loadOcr, ocrSaved, readInk, readPrint, shapeOf, shapeDist } from './ocr.js';
import { findBox, fitIn, freeBox, overlaps, shot, toUrl, player, linkImage, card, soundCard, linkCard, mediaType, sizeText } from './media.js';

const $ = id => document.getElementById(id);
const COLORS = ['#1b1b1b', '#e0262b', '#1f4fd1', '#0f8f45', '#f08a00', '#ffd400'];
// 道具ごとの太さ。pts: 長押しの先で選べる、よく使うポイント（消しゴムは直径なので、中の数字の2倍）。def: はじめの3つ、min〜max: 長押しで変えられる範囲（消しゴムは画面上の半径、ほかは pt）
const WIDTHS = {
  pen: { name: 'ペンの太さ', pts: [0.5, 1, 2, 3, 5], def: ink.PEN_W, min: 0.3, max: 14 },
  hl: { name: 'マーカーの太さ', pts: [5, 10, 15, 20, 30], def: ink.HL_W, min: 2, max: 45 },
  eraser: { name: '消しゴムの大きさ', pts: [5, 10, 20, 40, 80], def: [6, 12, 24], min: 2, max: 90 },
  text: { name: '文字の大きさ', pts: [10.5, 12, 14, 18, 24], def: ink.TEXT_S, min: 6, max: 70 },
};
const st = {
  doc: null, ver: null, pdf: null, buf: null, notes: null, sizes: [],
  zoom: 1, tool: 'pen',
  cols: [...COLORS], hues: { pen: '#1b1b1b', hl: '#ffd400' }, // 色の並びと、ペン・マーカーそれぞれで選んでいる色
  ws: {}, wis: {}, // 太さの3つのボタンの中身と、選んでいるもの（道具ごと）
  get color() { return this.hues[this.tool === 'hl' ? 'hl' : 'pen']; },
  set color(c) { this.hues[this.tool === 'hl' ? 'hl' : 'pen'] = c; },
  paperCol: 'white', penOnly: true, palOpen: true, copyMedia: false, tips: false, clip: null,
  sel: null, undo: [], redo: [], pageEls: [],
};

// ---------------- 共通 UI ----------------
function ask(msg, buttons, opt = {}) {
  return new Promise(resolve => {
    $('dlgMsg').textContent = msg;
    const inp = $('dlgInput');
    inp.hidden = !('input' in opt);
    inp.value = opt.input ?? '';
    inp.inputMode = opt.numeric ? 'numeric' : 'text';
    inp.autocomplete = 'off'; inp.classList.toggle('secret', !!opt.secret); // secret: 打った字を見せない
    const body = $('dlgBody');
    body.textContent = '';
    if (opt.body) body.appendChild(opt.body);
    const bb = $('dlgBtns');
    bb.textContent = '';
    const done = v => { $('dlg').hidden = true; resolve(v); };
    for (const b of buttons) {
      const e = document.createElement('button');
      e.className = 'btn' + (b.primary ? ' primary' : '');
      e.textContent = b.label;
      e.onclick = () => done(b.value === '__input' ? inp.value : b.value);
      bb.appendChild(e);
    }
    inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { const p = buttons.find(b => b.primary); if (p) done(p.value === '__input' ? inp.value : p.value); } };
    $('dlg').hidden = false;
    if (!inp.hidden) setTimeout(() => inp.focus(), 50);
    st.closeDlg = done;
  });
}
const say = msg => ask(msg, [{ label: 'OK', value: true, primary: true }]);
function busy(msg, frac) {
  if (msg === false) { $('busy').hidden = true; return; }
  $('busy').hidden = false;
  if (msg) $('busyMsg').textContent = msg;
  $('busyBar').style.width = `${Math.round((frac || 0) * 100)}%`;
}
const tick = () => new Promise(r => setTimeout(r, 0));
const show = id => { for (const s of ['home', 'viewer', 'review', 'overview', 'qlist']) $(s).hidden = s !== id; if (id !== 'viewer') { onWin.close(); lay.close(); } };
const fmtDate = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const stem = name => name.replace(/\.pdf$/i, '');

function loadPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem('daihon-prefs') || '{}') || {}; } catch (e) { /* 使えない環境 */ }
  {
    const hex = (c, d) => (/^#[0-9a-f]{6}$/i.test(c) ? c : d);
    st.cols = COLORS.map((c, k) => hex(p.cols?.[k], c));
    st.hues = { pen: hex(p.hues?.pen ?? p.color, '#1b1b1b'), hl: hex(p.hues?.hl, '#ffd400') };
    for (const [k, w] of Object.entries(WIDTHS)) {
      st.ws[k] = w.def.map((d, n) => { const v = p.ws?.[k]?.[n]; return v >= w.min && v <= w.max ? v : d; });
      st.wis[k] = [0, 1, 2].includes(p.wis?.[k]) ? p.wis[k] : [0, 1, 2].includes(p.wi) ? p.wi : 1;
    }
    st.saveTo = ['share', 'dl', 'dir', 'place'].includes(p.saveTo) ? p.saveTo : null;
    st.lay = cleanLay(p.lay);
    Object.assign(st, { tool: WIDTHS[p.tool] || ['select', 'hand'].includes(p.tool) ? p.tool : 'pen', penOnly: p.penOnly ?? true, palOpen: p.palOpen ?? true, copyMedia: p.copyMedia === true, tips: p.tips === true, paperCol: LOOKS.includes(p.paperCol) ? p.paperCol : 'white' });
  }
}
function savePrefs() {
  try { localStorage.setItem('daihon-prefs', JSON.stringify({ tool: st.tool, cols: st.cols, hues: st.hues, ws: st.ws, wis: st.wis, penOnly: st.penOnly, palOpen: st.palOpen, copyMedia: st.copyMedia, saveTo: st.saveTo, paperCol: st.paperCol, tips: st.tips, lay: st.lay })); } catch (e) { /* 使えない環境 */ }
}

// ---- ファイルに保存していない書き込み ----
// doc.filed: 最後にファイルへ保存したときの updated、filedAt: その時刻、dirtyAt: そのあと最初に書いた時刻
// 開いただけのもの（updated が created のまま）は、元のファイルがあるので、未保存とは見なさない
const unfiled = d => d.updated !== d.created && d.updated !== d.filed;
const NAG = 30 * 60e3; // 保存していないことを知らせる間隔
let nagAt = 0;
function touched(doc) {
  doc.updated = Date.now();
  doc.dirtyAt ||= doc.updated;
}
async function markFiled(doc, stamp) {
  const d = st.doc?.id === doc.id ? st.doc : doc; // 保存の画面を出している間に書いた分は、未保存のまま残る
  d.filed = stamp; d.filedAt = Date.now(); delete d.dirtyAt;
  await db.putDoc(d);
  showUnfiled();
}
function showUnfiled() {
  const on = !!st.doc && unfiled(st.doc), b = $('saveBtn'), t = on ? '保存する（ファイルに未保存の書き込みがあります）' : '保存する';
  b.classList.toggle('unfiled', on); b.title = t; b.setAttribute('aria-label', t);
  if (!on || !st.doc.dirtyAt || $('viewer').hidden || Date.now() - Math.max(st.doc.dirtyAt, nagAt) < NAG) return;
  nagAt = Date.now();
  toast('しばらくファイルに保存していません。区切りのよいところで保存ボタンを押してください', 4000);
}

// ---------------- ホーム ----------------
async function renderHome() {
  show('home');
  const docs = await db.listDocs();
  $('empty').hidden = docs.length > 0;
  const lack = docs.filter(unfiled).length;
  $('unfiled').hidden = !lack;
  $('unfiled').textContent = `ファイルに保存していない書き込みが、${lack}つの台本・ノートにあります。iPadでは、ホーム画面のアイコンを消すと、アプリの中の台本も消えることがあります。`;
  const ul = $('docList');
  ul.textContent = '';
  for (const d of docs) {
    const li = document.createElement('li');
    li.className = 'doc-card';
    const v = d.versions.find(x => x.vid === d.current);
    li.innerHTML = `<div class="thumb"></div><div class="meta"><div class="name"></div><div class="sub"></div><div class="filed"></div></div>
      <div class="acts"><button class="btn" data-a="open">開く</button><button class="btn" data-a="rename">名前</button><button class="btn" data-a="save" hidden>保存</button><div class="spacer"></div><button class="btn" data-a="del">削除</button></div>`;
    if (d.thumb) li.querySelector('.thumb').style.backgroundImage = `url(${d.thumb})`;
    li.querySelector('.name').textContent = d.name;
    li.querySelector('.sub').textContent = d.kind === 'note' ? `ノート・${v?.pages || 1}ページ・${fmtDate(d.updated)}` : `${v?.label || ''}・${d.versions.length}版・${fmtDate(d.updated)}`;
    if (unfiled(d)) {
      li.querySelector('.filed').textContent = d.filedAt ? `未保存の書き込みあり（前の保存 ${fmtDate(d.filedAt)}）` : 'ファイルに未保存';
      li.querySelector('.filed').classList.add('lack');
      const b = li.querySelector('[data-a=save]');
      b.hidden = false;
      b.onclick = async () => { await saveFile(d.name, null, d); renderHome(); };
    } else if (d.filedAt) li.querySelector('.filed').textContent = `ファイルに保存済み ${fmtDate(d.filedAt)}`;
    li.querySelector('.thumb').onclick = () => openListed(d.id);
    li.querySelector('[data-a=open]').onclick = () => openListed(d.id);
    li.querySelector('[data-a=rename]').onclick = async () => {
      const n = await ask('名前', [{ label: 'やめる', value: null }, { label: '変える', value: '__input', primary: true }], { input: d.name });
      if (n && n.trim()) { d.name = n.trim(); await db.putDoc(d); renderHome(); }
    };
    li.querySelector('[data-a=del]').onclick = async () => {
      const own = new Set((await usedMedia(d.versions.map(x => x.vid))).map(m => m.f)), ids = (await db.listMedia()).map(m => m.id).filter(id => own.has(id)), has = ids.length > 0;
      const ok = await ask(`「${d.name}」を削除します。書き込みも全部消え、元に戻せません。${unfiled(d) ? '\n\nファイルに保存していない書き込みがあります。' : ''}${has ? '\n\nアプリの中にコピーした動画・音は、残しておくと、保存したファイルを開いたときに自動でつながります。' : ''}`, [{ label: 'やめる', value: null }, ...(has ? [{ label: '動画・音も消す', value: 'all' }] : []), { label: has ? '台本だけ消す' : '削除する', value: 'doc', primary: true }]);
      if (ok) { await (ok === 'all' ? db.unkeepMedia(ids) : db.keepMedia(ids)); await db.deleteDoc(d); st.clip = null; await db.cleanMedia(0).catch(console.error); renderHome(); }
    };
    ul.appendChild(li);
  }
  showLeft().catch(console.error);
}
// アプリの中にある動画・音のコピー
async function showLeft() {
  const left = await db.listMedia(), b = $('leftMedia');
  b.hidden = !left.length;
  b.textContent = `アプリの中にある動画・音のコピー ${left.length}個（${sizeText(left.reduce((a, m) => a + m.size, 0))}）を整理…`;
}
$('leftMedia').onclick = async () => {
  for (;;) {
    const left = await db.listMedia();
    if (!left.length) break;
    const rows = document.createElement('div');
    rows.className = 'media-list';
    for (const m of left) {
      const row = document.createElement('div'), name = document.createElement('span'), size = document.createElement('small'), del = document.createElement('button');
      name.textContent = m.name || '（名前なし）'; size.textContent = `${m.used ? '使用中・' : ''}${sizeText(m.size)}`;
      del.className = 'btn'; del.textContent = '消す'; del.onclick = () => st.closeDlg([m.id]);
      row.append(name, size, del); rows.append(row);
    }
    const ids = await ask('アプリの中にある、動画・音のコピーです。\n消すと空きが増えます。使用中のものは、次から台本を開いたときに元のファイルを選びます。元のファイルがないものは消さないでください。', [{ label: '全部消す', value: left.map(m => m.id) }, { label: '閉じる', value: null, primary: true }], { body: rows });
    if (!ids) break;
    await db.unkeepMedia(ids);
    await db.deleteMedia(ids);
  }
  showLeft();
};

async function makeThumb(pdf) {
  const page = await pdf.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  const c = await renderPage(page, document.createElement('canvas'), 360 / vp.width, true);
  const url = c.toDataURL('image/jpeg', 0.7);
  c.width = c.height = 0;
  return url;
}

async function importNotes(pdf, onProg) {
  const pages = {};
  for (let i = 1; i <= pdf.numPages; i++) {
    const { items } = await readPageAnnots(await pdf.getPage(i));
    if (items.length) pages[i - 1] = items;
    onProg?.(i / pdf.numPages);
  }
  return pages;
}

// ファイルから読み込む：保存した台本のファイル・PDF は新しい台本として開き、動画・音（zip も）は開いている台本につなぐ。まとめて選んでもよい
for (const id of ['openPdf', 'mOpen']) $(id).onchange = async e => {
  const files = [...e.target.files], here = id === 'mOpen';
  e.target.value = '';
  $('menu').hidden = true;
  if (!files.length) return;
  try {
    let f = null;
    const media = [];
    for (const v of files) {
      if (await isZip(v) || mediaType(v)) media.push(v);
      else if (!f && (await isBundle(v) || v.type === 'application/pdf' || /\.pdf$/i.test(v.name))) f = v;
      else { say(f ? '台本は、1つずつ読み込んでください。' : `「${v.name}」は読み込めません。\n読み込めるのは、保存した台本（.ks）、PDF、動画・音、メディアの zip です。`); return; }
    }
    if (here) { closeTextEdit(); await saveNow(); }
    if (!f) {
      const found = await bundlesIn(media);
      if (found.length) { f = await pickBundle(found); if (!f) return; }
    }
    if (!f) {
      if (here) await mediaDialog('', media);
      else say('動画・音や zip だけでは、どの台本のものか分かりません。\n保存した台本（.ks）も一緒に選ぶか、先に台本を開いてから、メニューの「ファイルから読み込む」で選んでください。');
      return;
    }
    if (await isBundle(f)) { await openBundle(f, media); return; }
    busy('PDFを読み込んでいます…', 0);
    const buf = await f.arrayBuffer();
    const pdf = await openPdf(buf);
    const n = await countAnnots(pdf);
    busy(false);
    let doImport = false;
    if (n > 0) {
      doImport = await ask(`このPDFには、すでに書き込みが ${n} 件あります。\nアプリの書き込みとして取り込みますか？\n取り込むと、消したり動かしたり、次の稿へ移したりできます。`,
        [{ label: 'そのまま表示', value: false }, { label: '取り込む', value: true, primary: true }]);
    }
    const vid = db.uid();
    const notes = { pages: {}, extra: [] };
    if (doImport) {
      busy('書き込みを取り込んでいます…', 0);
      notes.pages = await importNotes(pdf, p => busy(null, p));
    }
    busy('保存しています…', 1);
    const now = Date.now();
    const doc = {
      id: db.uid(), name: stem(f.name), created: now, updated: now, current: vid,
      versions: [{ vid, label: stem(f.name), date: now, pages: pdf.numPages, hide: doImport }],
      thumb: await makeThumb(pdf),
    };
    await db.putPdf(vid, buf);
    await db.putNotes(vid, notes);
    await db.putDoc(doc);
    busy(false);
    openDoc(doc.id);
  } catch (err) {
    busy(false);
    console.error(err);
    say('ファイルを開けませんでした。\n' + (err?.message || err));
  }
};

// 白いノート（A4）。中身は白紙の PDF なので、台本と同じ道具がそのまま使える
const A4 = { v: [595.28, 841.89], h: [841.89, 595.28] };
const PAPERS = [['plain', '無地'], ['ruled', '罫線'], ['grid', '方眼']];
// 紙の種類と向きを選ぶ。やめたら null
async function askPaper(msg, paper) {
  const body = document.createElement('div');
  body.className = 'papers';
  for (const [v, label] of PAPERS) {
    const b = document.createElement('button');
    b.className = 'paper' + (v === paper ? ' on' : '');
    b.innerHTML = `<i class="${v}"></i>${label}`;
    b.onclick = () => { paper = v; for (const c of body.children) c.classList.toggle('on', c === b); };
    body.appendChild(b);
  }
  const dir = await ask(msg, [{ label: 'やめる', value: null }, { label: 'A4 横', value: 'h', primary: true }, { label: 'A4 縦', value: 'v', primary: true }], { body });
  return dir && { size: A4[dir], paper };
}
$('newNote').onclick = async () => {
  const pick = await askPaper('新しいノートを作ります。紙を選んで、向きを押してください。\nページはあとから追加できます。紙や向きを混ぜることもできます。', 'plain');
  if (!pick) return;
  try {
    busy('ノートを作っています…', 0.3);
    const buf = await blankPdf(...pick.size, pick.paper), vid = db.uid(), now = Date.now(), d = new Date(now);
    const name = `ノート ${d.getMonth() + 1}/${d.getDate()}`;
    const doc = { id: db.uid(), name, kind: 'note', paper: pick.paper, created: now, updated: now, current: vid, versions: [{ vid, label: 'ノート', date: now, pages: 1, hide: false }] };
    await db.putPdfNotes(vid, buf, { pages: {}, extra: [], ins: [0], order: [0] });
    await db.putDoc(doc);
    busy(false);
    await openDoc(doc.id);
  } catch (err) {
    busy(false);
    console.error(err);
    say('ノートを作れませんでした。\n' + (err?.message || err));
  }
};
// ノートの一覧の絵は、書いたものを入れて作る（白紙だけでは見分けがつかない）
async function noteThumb() {
  const i = st.notes.order[0], s = st.sizes[i], k = 360 / s.w;
  const c = await renderPage(await st.pdf.getPage(i + 1), document.createElement('canvas'), k, true);
  await ink.drawCanvas(c.getContext('2d'), st.notes.pages[i] || [], k);
  const url = c.toDataURL('image/jpeg', 0.7);
  c.width = c.height = 0;
  return url;
}

// 保存した台本のファイルを、新しい台本として開く
// 一覧から開く。動画・音が手元になければ、フォルダを選んでもらう
async function openListed(id) {
  await openDoc(id);
  if (st.doc?.id === id && !$('viewer').hidden && (await usedMedia(st.doc.versions.map(v => v.vid))).some(m => !m.have)) mediaDialog(ASK_MEDIA);
}
const ASK_MEDIA = 'この台本の動画・音が入っているフォルダか、まとめた zip を選んでください。\n「あとで」を押しても、書き込みはできます。';
// フォルダから開く：中の台本を開き、同じフォルダの動画・音をつなぐ
// 開く台本を選ぶ。1つだけなら聞かない。やめたら null
async function pickBundle(found) {
  if (found.length < 2) return found[0] || null;
  found.sort((a, b) => b.lastModified - a.lastModified);
  const rows = document.createElement('div');
  rows.className = 'media-list';
  for (const v of found) {
    const row = document.createElement('div'), name = document.createElement('span'), at = document.createElement('small'), b = document.createElement('button');
    name.textContent = v.name.replace(/\.\w+$/, ''); at.textContent = fmtDate(v.lastModified);
    b.className = 'btn'; b.textContent = '開く'; b.onclick = () => st.closeDlg(v);
    row.append(name, at, b); rows.append(row);
  }
  return ask('どの台本を開きますか？（新しい順）', [{ label: 'やめる', value: null }], { body: rows });
}
const isKs = name => /\.(ks|daihon)$/i.test(name);
// まとめた zip の中の台本
async function bundlesIn(zips) {
  const out = [];
  for (const z of zips) {
    if (!await isZip(z)) continue;
    for (const v of await readZip(z)) if (isKs(v.name)) { const f = new File([await v.read()], base(v.name), { lastModified: z.lastModified }); if (await isBundle(f)) out.push(f); }
  }
  return out;
}
const visible = list => [...list].filter(f => !f.name.startsWith('.')); // Mac が作る ._ のファイルなどは除く
$('openDir').onchange = async e => {
  const files = visible(e.target.files);
  e.target.value = '';
  if (!files.length) return;
  try {
    const found = [];
    for (const f of files) if (!mediaType(f) && isKs(f.name) && await isBundle(f)) found.push(f);
    const media = [];
    for (const v of files) if (mediaType(v) || await isZip(v)) media.push(v);
    if (!found.length) found.push(...await bundlesIn(media));
    if (!found.length) { say('このフォルダには、保存した台本（.ks）がありません。\n台本のPDFは「ファイルから読み込む」で開いてください。'); return; }
    const f = await pickBundle(found);
    if (!f) return;
    await openBundle(f, media, true, files);
  } catch (err) { busy(false); console.error(err); say('開けませんでした。\n' + (err?.message || err)); }
};
// 同じ台本がアプリの中にもうあるとき、増やさずにそれを開くか → 開く台本。ファイルのほうを新しく開くときは null、やめるときは undefined
async function already(f) {
  const h = await peekDoc(f), same = h ? (await db.listDocs()).filter(d => d.id === h.id || d.src === h.id) : [];
  if (!same.length) return null;
  const eq = same.find(d => d.updated === h.updated || (d.fileAt === h.updated && d.updated === d.created)); // 中身が同じ（あとの条件は、このファイルから開いたまま、まだ何も書いていないもの）
  if (eq) return eq;
  const d = same[0], r = await ask(`「${d.name}」は、アプリの中にもあり、中身が違います。どちらを開きますか？\n\nアプリの中：${fmtDate(d.updated)} に書き込み\nファイル：${fmtDate(h.updated)} に書き込み`,
    [{ label: 'やめる', value: undefined }, { label: 'ファイルのほう（別の台本として追加）', value: 'file' }, { label: 'アプリの中のほう', value: 'app', primary: true }]);
  return r === 'app' ? d : r && null;
}

// dir: フォルダから開いたか、all: 一緒に選ばれた全部のファイル（タイムテーブルを探す）
async function openBundle(f, media = [], dir = false, all = media) {
  const old = await already(f);
  if (old === undefined) return;
  if (old) {
    await openDoc(old.id);
    await linkBoards(all, dir).catch(console.error);
    const used = await usedMedia(st.doc.versions.map(v => v.vid));
    if (used.length && (media.length || used.some(m => !m.have))) await mediaDialog(ASK_MEDIA, media.length ? media : null, dir);
    return;
  }
  busy('台本を読み込んでいます…', 0.3);
  const { doc, pdf, dropped } = await unpackDoc(f, async buf => {
    const p = await openPdf(buf);
    const n = p.numPages;
    p.destroy();
    return n;
  });
  const p = await openPdf(pdf);
  doc.thumb = await makeThumb(p);
  p.destroy();
  await db.putDoc(doc);
  const vids = doc.versions.map(v => v.vid);
  await linkLocal(vids);
  busy(false);
  await openDoc(doc.id);
  await linkBoards(all, dir).catch(console.error);
  if (dropped) await ask(`読み取れない書き込みが ${dropped} 件あり、取り除きました。`, [{ label: 'OK', value: true, primary: true }]);
  const used = await usedMedia(vids);
  if (used.length && used.every(m => m.have)) toast('この端末にある動画・音をつなぎました', 2200);
  if (used.some(m => !m.have)) mediaDialog(ASK_MEDIA, media.length ? media : null, dir);
}

// ---------------- 台本ビュー ----------------
let io = null;
const renderQ = new Set();
let rendering = false;

async function openDoc(id, vid, focus) {
  busy('開いています…', 0.2);
  try {
    const doc = await db.getDoc(id);
    if (vid) doc.current = vid;
    const ver = doc.versions.find(v => v.vid === doc.current) || doc.versions[doc.versions.length - 1];
    const buf = await db.getPdf(ver.vid);
    const pdf = await openPdf(buf);
    st.pdf?.destroy?.();
    renderQ.clear();
    find.close(); toc.reset();
    Object.assign(st, { doc, ver, buf, pdf, texts: null, cues: null, nums: null, names: null, links: {}, hits: [], hitAt: -1, thumbs: new Map(), notes: await db.getNotes(ver.vid), undo: [], redo: [], sel: null });
    st.sizes = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
      st.sizes.push({ w: vp.width, h: vp.height });
      if (i % 20 === 0) busy(null, 0.2 + 0.7 * i / pdf.numPages);
    }
    await loadMediaUrls();
    await shelf.load(doc.id);
    await times.load(doc.id);
    await plans.load(doc.id);
    st.notes.order = fullOrder(st.notes.order, pdf.numPages);
    onWin.close(); onUndo = [];
    if (st.notes.on?.sh?.length && !(Date.now() - st.notes.on.at < 16 * 36e5)) st.notes.on.sh = []; // 前の日（リハーサルなど）のずれは持ち越さない
    st.notes.ins = (st.notes.ins || []).filter(i => i < pdf.numPages);
    if (vid) await db.putDoc(doc);
    if (cue.renumber(st.notes.pages, st.notes.order).length) scheduleSave(); // ページの追加や稿の移行で変わった分
    busy(false);
    $('docTitle').textContent = doc.name;
    const note = doc.kind === 'note';
    $('verLabel').textContent = note ? '' : ver.label;
    $('newVersion').parentElement.hidden = $('mVersions').hidden = note; // 稿の移行はノートでは使わない
    show('viewer');
    buildPages();
    updateToolbar();
    updateUndo();
    showUnfiled();
    if (focus != null) scrollToPage(focus);
    setTimeout(() => { if (st.pdf === pdf) loadTexts().catch(console.error); }, 400); // 最初のページを先に出す
  } catch (err) {
    busy(false);
    console.error(err);
    say('台本を開けませんでした。\n' + (err?.message || err));
  }
}

// ページの並び。番号 i は PDF の中での位置で、書き込みもこれに結び付く。画面の並び順は notes.order で持つ
function fullOrder(order, n) {
  const out = [...new Set((order || []).filter(i => Number.isInteger(i) && i >= 0 && i < n))];
  for (let i = 0; i < n; i++) if (!out.includes(i)) out.push(i);
  return out;
}
const posOf = i => st.notes.order.indexOf(i);
// ページの呼び名。印刷された番号が読めた台本ではその番号、ほかは紙の枚数
const pageName = i => (st.nums ? st.names.get(i) : null) || { t: String(posOf(i) + 1), n: posOf(i) + 1 };
const pLabel = i => { const { t, n } = pageName(i); return n ? `p.${t}` : t; };
function nameAll() {
  st.names = st.nums ? pageNames(st.nums, st.notes.order) : null;
  for (const i of st.notes.order) st.pageEls[i].querySelector('.pno').textContent = pLabel(i);
}
function applyOrder() {
  for (const i of st.notes.order) st.inner.appendChild(st.pageEls[i]);
  nameAll();
  st.inner.append(...st.inner.querySelectorAll('.add-page'));
}

function baseWidth() {
  return Math.max(200, $('pages').clientWidth - 32);
}

function buildPages() {
  const wrap = $('pages');
  wrap.textContent = '';
  io?.disconnect();
  const inner = document.createElement('div');
  inner.className = 'pages-inner';
  wrap.appendChild(inner);
  st.inner = inner;
  if (st.doc.kind === 'note') {
    const add = document.createElement('button');
    add.className = 'add-page';
    add.textContent = '＋ ページを追加';
    add.onclick = () => { const last = st.notes.order.at(-1), s = st.sizes[last]; addBlank([s.w, s.h], st.doc.paper, last); };
    const imp = document.createElement('button');
    imp.className = 'add-page imp';
    imp.textContent = '＋ 画像・PDFをページとして追加';
    imp.onclick = () => { addTo = st.notes.order.at(-1); $('addFile').click(); };
    inner.append(add, imp);
  }
  st.pageEls = st.sizes.map((s, i) => {
    const p = document.createElement('div');
    p.className = 'page' + (st.notes.extra?.includes(i) ? ' extra' : '');
    p.dataset.i = i;
    const c = document.createElement('canvas');
    c.className = 'pdf';
    const svg = ink.el('svg', { class: 'ink', viewBox: `0 0 ${s.w} ${s.h}` });
    const no = document.createElement('div');
    no.className = 'pno';
    p.append(c, svg, no);
    return p;
  });
  applyOrder();
  st.pageEls.forEach((_, i) => drawPage(i));
  layout();
  io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const i = +e.target.dataset.i;
      if (e.isIntersecting) { renderQ.add(i); } else { renderQ.delete(i); releasePage(i); }
    }
    pump();
  }, { root: wrap, rootMargin: '120% 0px' });
  st.pageEls.forEach(p => io.observe(p));
  wrap.scrollTop = 0;
  updatePageInd();
}

function layout() {
  const bw = baseWidth() * st.zoom;
  const maxW = Math.max(...st.sizes.map(s => s.w));
  st.sizes.forEach((s, i) => {
    const w = bw * (s.w / maxW);
    const el = st.pageEls[i];
    el.style.width = `${w}px`;
    el.style.height = `${w * s.h / s.w}px`;
  });
  st.inner.style.width = `${Math.max(bw, $('pages').clientWidth - 32)}px`;
  st.pageEls.forEach((el, i) => { for (const n of el.querySelectorAll('.lock-btn')) n.setAttribute('transform', n.getAttribute('transform').replace(/scale\(.*\)/, `scale(${1 / pageScale(i)})`)); }); // 鍵は、拡大しても同じ大きさ
  if (st.sel) drawPage(st.sel.page);
}

function releasePage(i) {
  const c = st.pageEls[i]?.querySelector('canvas.pdf');
  if (c && c.width > 1) { c.width = 1; c.height = 1; c.dataset.w = ''; }
}

async function pump() {
  if (rendering) return;
  rendering = true;
  while (renderQ.size) {
    try {
      // 画面の真ん中に近いページから描く
      const cur = posOf(currentPage());
      const i = [...renderQ].sort((a, b) => Math.abs(posOf(a) - cur) - Math.abs(posOf(b) - cur))[0];
      renderQ.delete(i);
      const el = st.pageEls[i];
      if (!el) continue;
      const c = el.querySelector('canvas.pdf');
      const cssW = parseFloat(el.style.width);
      const want = Math.min(2600, Math.round(cssW * Math.min(2, window.devicePixelRatio || 1)));
      const look = st.paperCol, mark = `${want}${look}`;
      if (c.dataset.w === mark) continue;
      const pdf = st.pdf;
      const page = await pdf.getPage(i + 1);
      const tmp = document.createElement('canvas');
      await renderPage(page, tmp, want / st.sizes[i].w, !st.ver.hide);
      if (pdf !== st.pdf) continue; // 描いている間に別の台本を開いた
      paint(c, tmp, look);
      tmp.width = tmp.height = 0;
      c.dataset.w = mark;
      if (look !== st.paperCol) renderQ.add(i); // 描いている間に紙の色を変えた
    } catch (e) { if (st.pdf) console.error(e); }
  }
  rendering = false;
}

function rerenderVisible() {
  for (const el of st.pageEls) {
    const r = el.getBoundingClientRect();
    const vr = $('pages').getBoundingClientRect();
    if (r.bottom > vr.top - vr.height && r.top < vr.bottom + vr.height) renderQ.add(+el.dataset.i);
  }
  pump();
}

function items(i) { return st.notes.pages[i] || (st.notes.pages[i] = []); }

// 映像・音・画像の左下に出す鍵。選んだときは開いた鍵（押すとロック）、ロック中は閉じた鍵（押すと外れる）
function lockBtn(i, b, ids, on) {
  const row = items(i).some(it => it.mk && ids.includes(it.id)); // 下に位置のボタンが並ぶときは、重ならないように左の外へ
  const s = st.sizes[i], k = pageScale(i) || 1, r = 11 / k, n = ink.el('g', { class: on ? 'lock-btn on' : 'sel-lock lock-btn' });
  n.dataset.lock = ids.join(' ');  // 開いた直後はページの幅がまだ決まっていないので、k は layout() で合わせ直す
  n.setAttribute('transform', `translate(${Math.max(r, Math.min(s.w - r, b.x - 4 - (row ? r + 2 : 0)))} ${Math.max(r, Math.min(s.h - r, b.y + b.h + 4))}) scale(${1 / k})`);
  const t = ink.el('title', {});
  t.textContent = on ? 'ロックを外す' : 'ロックする（ペンで選ばれなくなる）';
  n.append(t, ink.el('circle', { r: 17, fill: 'transparent' }), ink.el('circle', { class: 'face', r: 11 }),
    ink.el('rect', { class: 'body', x: -4.5, y: -0.5, width: 9, height: 6.5, rx: 1.2 }), ink.el('path', { class: 'bow', d: on ? 'M-2.8 -.5V-3a2.8 2.8 0 0 1 5.6 0V-.5' : 'M-2.8 -.5V-4a2.8 2.8 0 0 1 5.4 -1' }));
  return n;
}
// 音を鳴らしている間だけ、札の右に出る ＋。押すと、その位置を覚える
function markAdd(i, it) {
  const r = 10, x = it.x + it.w + 12 + r * 2 <= st.sizes[i].w ? it.x + it.w + 12 + r : it.x - 12 - r, y = it.y + it.h / 2, g = ink.el('g', {}), b = ink.el('g', { class: 'media-open mark-add' }), t = ink.el('title', {});
  t.textContent = 'この位置を覚えて、下にボタンを置く';
  b.dataset.m = it.id; g.dataset.id = it.id;
  b.append(t, ink.el('circle', { cx: x, cy: y, r: r * 1.5, fill: 'transparent' }), ink.el('circle', { cx: x, cy: y, r, fill: '#2f7cf6' }), ink.el('path', { d: `M${x - 5} ${y}H${x + 5}M${x} ${y - 5}V${y + 5}`, stroke: '#fff', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  g.append(b);
  if (it.ro) g.setAttribute('transform', `rotate(${it.ro} ${it.x + it.w / 2} ${it.y + it.h / 2})`);
  return g;
}
// 動画と音の覚えた位置のボタン。その下に、左から並べて、右の端まで来たら下の段へ。it.mn: 名前で出す
const markPen = document.createElement('canvas').getContext('2d');
function markBtns(i, it) {
  const W = it.ft === 'a' ? Math.max(it.w, Math.min(150, st.sizes[i].w - it.x)) : it.w; // 音の札は短いことがあるので、少し広く使う
  const H = 20, gap = 4, font = '600 11px -apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif', g = ink.el('g', {});
  markPen.font = font;
  const wide = s => markPen.measureText(s).width;
  const list = it.mk.map((m, n) => {
    let v = it.mn && m.n ? m.n : String(n + 1);
    if (wide(v) + 14 > W) { while (v.length > 1 && wide(v + '…') + 14 > W) v = v.slice(0, -1); v += '…'; }
    return { v, w: Math.min(W, Math.max(26, wide(v) + 14)) };
  });
  let x = 0, y = 0;
  for (const b of list) {
    if (x && x + b.w > W + 0.5) { x = 0; y += H + gap; }
    b.x = x; b.y = y; x += b.w + gap;
  }
  const tall = y + H, s = st.sizes[i];
  let top = it.y + it.h + 5;
  if (top + tall > s.h) top = it.y - 5 - tall >= 0 ? it.y - 5 - tall : Math.max(0, s.h - tall); // ページの下に入らなければ、動画の上に出す
  list.forEach((b, n) => {
    const e = ink.el('g', { class: 'media-open mark-btn' }), t = ink.el('text', { x: it.x + b.x + b.w / 2, y: top + b.y + H / 2 + 4, 'text-anchor': 'middle', style: `font: ${font}`, fill: '#fff' });
    e.dataset.k = n;
    t.textContent = b.v;
    e.append(ink.el('rect', { x: it.x + b.x, y: top + b.y, width: b.w, height: H, rx: 4, fill: '#2f7cf6' }), t);
    g.append(e);
  });
  g.dataset.id = it.id;
  if (it.ro) g.setAttribute('transform', `rotate(${it.ro} ${it.x + it.w / 2} ${it.y + it.h / 2})`);
  return g;
}
// 覚えた位置を書きかえる。fn: 今の並び → 新しい並び
function editMarks(id, fn) {
  const f = findItem(id);
  if (!f) return;
  const before = ink.clone(items(f.i)), mk = fn(f.it.mk || []);
  if (mk.length) f.it.mk = mk; else for (const k of ['mk', 'mn']) delete f.it[k];
  drawPage(f.i);
  commit(f.i, before);
}
function addMark(id, t) {
  t = Math.max(0, Math.round(t * 100) / 100);
  const mk = findItem(id)?.it.mk || [], same = mk.findIndex(m => Math.abs(m.t - t) < 0.1);
  if (same >= 0) { toast(`${same + 1}番と同じ位置です`, 1200); return; }
  if (mk.length >= 200) { toast('覚えられるのは200個までです', 1600); return; }
  editMarks(id, l => [...l, { t }]);
  toast(`${mk.length + 1}番に覚えました（${clock(t)}）`, 1200);
}
function playMark(it, n) {
  const t = it.mk?.[n]?.t;
  if (t == null) return;
  if (it.ft === 'a') toggleSound(it, t);
  else if (inline?.id === it.id) inline.go(t); else playInline(it, null, t);
}
function toggleLock(n) {
  const i = pageAt(n), ids = new Set(n.dataset.lock.split(' ')), list = items(i).filter(it => ids.has(it.id)), on = !n.classList.contains('on');
  if (!list.length) return;
  const before = ink.clone(items(i));
  for (const it of list) if (on) it.lk = 1; else delete it.lk;
  if (on) { clearSel(); drawPage(i); } else setSel(i, ids); // 外したら、すぐ動かせるように選んでおく
  commit(i, before);
  toast(on ? 'ロックしました。鍵を押すと外れます' : 'ロックを外しました', 1600);
}
// 選んだ枠の上（入らなければ下）に出す、回すつまみ。番号と囲みだけのときは出さない
const canTurn = list => list.some(it => it.t !== 'n' && it.t !== 'b');
function turnAt(i, b) {
  const s = st.sizes[i], k = pageScale(i) || 1, d = 4 + 30 / k, m = 14 / k, up = b.y - d;
  return { x: Math.max(m, Math.min(s.w - m, b.x + b.w / 2)), y: up >= m ? up : Math.min(s.h - m, b.y + b.h + d), k };
}
function turnBtn(i, b) {
  const { x, y, k } = turnAt(i, b), n = ink.el('g', { class: 'sel-turn', transform: `translate(${x} ${y}) scale(${1 / k})` });
  n.append(ink.el('circle', { r: 13 }), ink.el('path', { d: 'M5.5 -3.5A6.5 6.5 0 1 0 6.5 1.5M6.2 -7.5V-3H1.7' }));
  return n;
}
function drawPage(i) {
  const svg = st.pageEls[i]?.querySelector('svg.ink');
  if (!svg) return;
  ink.drawSvg(svg, st.notes.pages[i] || []);
  if (st.sel && st.sel.page === i) {
    const sel = items(i).filter(it => st.sel.ids.has(it.id));
    if (sel.length) {
      const b = ink.unionBox(sel), k = pageScale(i);
      svg.appendChild(ink.el('rect', { class: 'sel-box', x: b.x - 4, y: b.y - 4, width: b.w + 8, height: b.h + 8 }));
      svg.appendChild(ink.el('circle', { class: 'sel-handle', cx: b.x + b.w + 4, cy: b.y + b.h + 4, r: 9 / k }));
      if (canTurn(sel)) svg.appendChild(turnBtn(i, b));
      if (sel.every(it => it.t === 'i')) svg.appendChild(lockBtn(i, b, sel.map(it => it.id), false));
    }
  }
  for (const it of items(i)) if (it.f) {
    if (it.mk?.length) svg.appendChild(markBtns(i, it));
    if (it.ft === 'a') svg.appendChild(markAdd(i, it));
  }
  marksUI?.draw();
  for (const it of items(i)) if (it.lk) svg.appendChild(lockBtn(i, ink.bbox(it), [it.id], true));
  for (const l of [...(st.links?.[i] || []), ...typedLinks(i)]) svg.appendChild(linkBtn(i, l));
  st.hits?.forEach((h, k) => { if (h.i === i) for (const b of h.boxes) svg.appendChild(ink.el('rect', { class: 'find-box' + (k === st.hitAt ? ' on' : ''), x: b.x - 1, y: b.y - 1, width: b.w + 2, height: b.h + 2 })); });
  if (st.notes.on?.sh?.length) for (const e of onRows()) if (e.i === i && e.state === 'ok' && e.d) svg.appendChild(redTime(e));
  markPlaying(svg);
  if (inline?.i === i) placeInline();
  if (st.notes.warn?.[i]) {
    for (const b of st.notes.warn[i]) svg.appendChild(ink.el('rect', { class: 'warn-box', x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10 }));
  }
}

const pageScale = i => parseFloat(st.pageEls[i].style.width) / st.sizes[i].w;

function currentPage() {
  const wrap = $('pages');
  const mid = wrap.getBoundingClientRect().top + wrap.clientHeight / 2;
  let best = 0, bd = Infinity;
  st.pageEls.forEach((el, i) => {
    const r = el.getBoundingClientRect();
    const d = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
function updatePageInd() { if (!st.pageEls.length || !st.doc) return; 
  const i = currentPage(), sheet = `${posOf(i) + 1}/${st.pageEls.length}`, el = $('pageInd');
  if (!st.nums) { el.textContent = sheet; return; }
  const { t, n, guess } = pageName(i), b = document.createElement('b'), s = document.createElement('small');
  b.textContent = t; s.textContent = sheet;
  b.className = guess ? 'guess' : n ? '' : 'word';
  el.replaceChildren(b, s);
}
$('pages').addEventListener('scroll', () => requestAnimationFrame(updatePageInd), { passive: true });

function scrollToPage(i) {
  const el = st.pageEls[i];
  if (el) $('pages').scrollTop = el.offsetTop - 24;
}

const clampZoom = z => Math.max(0.4, Math.min(5, z));
// (ax, ay) の下にある場所を、動かさずに拡大縮小する
function setZoom(z, ax, ay) {
  const wrap = $('pages');
  z = clampZoom(z);
  const r = wrap.getBoundingClientRect();
  ax = ax ?? r.left + r.width / 2; ay = ay ?? r.top + r.height / 2;
  // ページの間のすき間は拡大されないので、いちばん近いページの中の位置で合わせる
  let el = st.pageEls[0], bd = Infinity;
  for (const p of st.pageEls) { const b = p.getBoundingClientRect(), d = Math.max(b.top - ay, ay - b.bottom, 0); if (d < bd) { bd = d; el = p; } }
  const a = el.getBoundingClientRect(), fx = (ax - a.left) / a.width, fy = (ay - a.top) / a.height;
  st.zoom = z;
  st.inner.style.transform = '';
  layout();
  const b = el.getBoundingClientRect();
  wrap.scrollLeft += b.left + fx * b.width - ax;
  wrap.scrollTop += b.top + fy * b.height - ay;
  if (st.sel) drawPage(st.sel.page); // つまみの大きさを合わせ直す
  rerenderVisible();
}
$('pageInd').onclick = async () => {
  closeTextEdit();
  const list = st.notes.order.map(i => ({ i, ...pageName(i) })).filter(v => v.n), lo = Math.min(...list.map(v => v.n)), hi = Math.max(...list.map(v => v.n));
  const body = document.createElement('div'), out = document.createElement('output'), keys = document.createElement('div');
  let v = '';
  body.className = 'jump'; keys.className = 'calc-keys';
  const press = k => { v = k === '⌫' ? v.slice(0, -1) : (v + k).replace(/^0+/, '').slice(0, 4); out.textContent = v || '–'; };
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '最初', '0', '⌫']) {
    const b = document.createElement('button');
    b.className = 'calc-key' + (/\d/.test(k) ? '' : ' fn');
    b.textContent = k === '最初' && pageName(st.notes.order[0]).cover ? '表紙' : k;
    if (k === '⌫') b.setAttribute('aria-label', '1文字消す');
    if (k === '最初') b.onclick = () => st.closeDlg('first'); else quick(b, () => press(k));
    keys.appendChild(b);
  }
  press('');
  body.append(out, keys);
  const key = e => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('⌫'); else if (e.key === 'Enter') { e.preventDefault(); st.closeDlg('go'); } else if (e.key === 'Escape') st.closeDlg(null); };
  document.addEventListener('keydown', key);
  const r = await ask(`${st.nums ? '台本に印刷されたページ番号' : 'ページ'}を入れてください（${lo}〜${hi}）`, [{ label: 'やめる', value: null }, { label: '移動', value: 'go', primary: true }], { body });
  document.removeEventListener('keydown', key);
  if (r === 'first') { scrollToPage(st.notes.order[0]); return; }
  if (!r || !v) return;
  // その番号がなければ、いちばん近い前の番号へ
  const want = +v, hit = list.find(p => p.n === want) || list.filter(p => p.n < want).sort((a, b) => b.n - a.n)[0] || list.reduce((a, b) => (b.n < a.n ? b : a));
  if (hit.n !== want) toast(`${want} ページはないので、${hit.n} ページへ移動しました`, 2200);
  scrollToPage(hit.i);
};
let resizeT;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (!$('viewer').hidden) { const p = currentPage(); layout(); scrollToPage(p); rerenderVisible(); } }, 150);
});

// ---------------- 道具 ----------------
function updateToolbar() {
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === st.tool));
  swatches.forEach((b, k) => { b.style.setProperty('--c', ink.tone(st.cols[k])); b.classList.toggle('on', st.cols[k] === st.color); });
  const wk = widthKind();
  widthBtns.forEach((b, k) => {
    b.classList.toggle('on', st.wis[wk] === k);
    b.firstElementChild.style.setProperty('--s', `${Math.max(2, Math.min(28, st.ws[wk][k] * (wk === 'pen' ? 2.2 : wk === 'text' ? 0.6 : 0.9))).toFixed(1)}px`);
  });
  $('selCut').disabled = $('selCopy').disabled = $('selDelete').disabled = !st.sel;
  $('selPaste').disabled = !st.clip;
  $('palette').hidden = !st.palOpen;
  $('palBtn').classList.toggle('on', st.palOpen);
  recolorPalette();
  $('penOnly').checked = st.penOnly;
  $('copyMedia').checked = st.copyMedia;
  $('pages').classList.toggle('draw-all', !st.penOnly && st.tool !== 'hand');
}
document.querySelectorAll('.tool').forEach(b => b.onclick = () => {
  st.tool = b.dataset.tool;
  if (st.tool !== 'select') clearSel();
  savePrefs(); updateToolbar();
});
// 押すと tap、長押しで hold
function pressable(b, tap, hold) {
  let t = null, held = false, x = 0, y = 0;
  const stop = () => { clearTimeout(t); t = null; };
  b.addEventListener('pointerdown', e => { held = false; x = e.clientX; y = e.clientY; stop(); t = setTimeout(() => { t = null; held = true; hold(); }, 400); });
  b.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 12) stop(); });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, stop);
  b.addEventListener('contextmenu', e => e.preventDefault());
  b.onclick = () => { stop(); if (held) held = false; else tap(); };
}
// ボタンの下に出す小さな画面。外を触ると閉じる
let popBtn = null;
function openPop(btn, title, ...nodes) {
  const p = $('pop'), h = document.createElement('b');
  h.textContent = title;
  p.replaceChildren(h, ...nodes);
  p.hidden = false; popBtn = btn;
  const r = btn.getBoundingClientRect();
  p.style.top = `${r.bottom + 10}px`;
  p.style.left = `${Math.max(10, Math.min(innerWidth - p.offsetWidth - 10, r.left + r.width / 2 - p.offsetWidth / 2))}px`;
}
function closePop() { $('pop').hidden = true; popBtn = null; }
document.addEventListener('pointerdown', e => { if (popBtn && !e.target.closest('#pop') && !(popBtn === $('tocBtn') && popBtn.contains(e.target))) closePop(); }, true);

const swatches = [...document.querySelectorAll('.swatch')], widthBtns = [...document.querySelectorAll('.width')];
const penIfIdle = () => { if (['eraser', 'hand', 'select'].includes(st.tool)) st.tool = 'pen'; };
// 選んでいるものがあれば、どの道具のときもその色を変える（映像・音・画像には色がない）。これから書く色も同じ色になる
const canRecolor = () => selItems().some(it => it.t !== 'i');
const pickColor = k => {
  if (!canRecolor()) { clearSel(); penIfIdle(); }
  st.color = st.cols[k];
  savePrefs(); updateToolbar();
};
swatches.forEach((b, k) => pressable(b, () => { pickColor(k); recolorSel(st.color); }, () => { pickColor(k); openColorPop(b, k); }));

const MORE_COLORS = ['#1b1b1b', '#5c6470', '#a3abb5', '#7a4a21', '#8f1d3a', '#e0262b', '#ff6b6b', '#ff7ab8', '#f08a00', '#ffb000', '#ffd400', '#c9e000',
  '#6cc12b', '#0f8f45', '#0c5c3a', '#12b5a5', '#19b7ea', '#1f7cf2', '#1f4fd1', '#14296b', '#6a3fd6', '#a046d8', '#d63ad0', '#ffffff'];
function openColorPop(btn, k) {
  const put = (c, done = true) => { st.cols[k] = c; st.color = c; savePrefs(); updateToolbar(); if (done) recolorSel(c); };
  const grid = document.createElement('div');
  grid.className = 'pop-colors';
  for (const c of MORE_COLORS) {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === st.cols[k] ? ' on' : ''); b.style.setProperty('--c', ink.tone(c)); b.setAttribute('aria-label', c);
    b.onclick = () => { put(c); closePop(); };
    grid.appendChild(b);
  }
  const l = document.createElement('label'), inp = document.createElement('input');
  l.className = 'btn'; inp.type = 'color'; inp.value = st.cols[k];
  inp.oninput = () => put(inp.value.toLowerCase(), false);
  inp.onchange = () => put(inp.value.toLowerCase()); // 選んでいるものには、決まったときに1回だけ
  l.append('ほかの色を作る', inp);
  openPop(btn, 'このボタンの色を変える', grid, l);
}

const widthKind = () => (WIDTHS[st.tool] ? st.tool : 'pen');
const width = kind => st.ws[kind][st.wis[kind]];
widthBtns.forEach((b, k) => {
  const pick = () => {
    if (st.tool === 'hand' || (st.tool === 'select' && !st.sel)) st.tool = 'pen';
    st.wis[widthKind()] = k;
    savePrefs(); updateToolbar();
  };
  pressable(b, pick, () => { pick(); openWidthPop(b, widthKind(), k); });
});
function openWidthPop(btn, kind, k) {
  const { name, pts, def, min, max } = WIDTHS[kind], twice = kind === 'eraser' ? 2 : 1, span = Math.log(max / min);
  const svg = ink.el('svg', { viewBox: '0 0 260 190', class: 'pop-view' }), row = document.createElement('div'), r = document.createElement('input'), reset = document.createElement('button');
  row.className = 'pop-row'; r.type = 'range'; r.min = 0; r.max = 1000; r.setAttribute('aria-label', name);
  const step = d => { const b = document.createElement('button'); b.className = 'btn icon'; b.textContent = d < 0 ? '−' : '＋'; b.setAttribute('aria-label', d < 0 ? '細く' : '太く'); b.onclick = () => { r.value = +r.value + d; r.oninput(); }; return b; };
  const set = v => { st.ws[kind][k] = v; savePrefs(); updateToolbar(); };
  const grid = document.createElement('div');
  grid.className = 'pop-pts';
  const ptBtns = pts.map(p => { const b = document.createElement('button'); b.className = 'btn'; b.append(p, Object.assign(document.createElement('small'), { textContent: 'pt' })); b.onclick = () => { set(p / twice); closePop(); }; grid.append(b); return [b, p]; });
  const draw = () => { // 実際に書いたときの大きさで見せる
    const now = st.ws[kind][k] * twice;
    $('pop').firstElementChild.textContent = `${name}　${+now.toFixed(1)} pt`;
    for (const [b, p] of ptBtns) { const on = Math.abs(now - p) < 0.01; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    const v = st.ws[kind][k], s = pageScale(currentPage()), c = ink.tone(st.color);
    svg.textContent = '';
    if (kind === 'eraser') svg.appendChild(ink.el('circle', { class: 'eraser-ring', cx: 130, cy: 95, r: v }));
    else if (kind === 'text') { const t = ink.el('text', { x: 130, y: 95 + v * s * 0.36, 'text-anchor': 'middle', 'font-size': v * s, fill: c }); t.textContent = 'あ'; svg.appendChild(t); }
    else svg.appendChild(ink.el('path', { d: 'M30 115C80 60 110 60 130 95S190 135 230 80', fill: 'none', stroke: c, 'stroke-width': v * s, 'stroke-linecap': 'round', 'stroke-opacity': kind === 'hl' ? 0.38 : 1 }));
  };
  r.oninput = () => { set(+(min * Math.exp(r.value / 1000 * span)).toFixed(2)); draw(); };
  const sync = () => { r.value = Math.round(Math.log(st.ws[kind][k] / min) / span * 1000); draw(); };
  reset.className = 'btn'; reset.textContent = '最初の太さに戻す';
  reset.onclick = () => { set(def[k]); sync(); };
  row.append(step(-25), r, step(25));
  openPop(btn, name, grid, svg, row, reset);
  sync();
}
$('palBtn').onclick = () => { st.palOpen = !st.palOpen; savePrefs(); updateToolbar(); };
$('mFolder').onchange = async e => {
  const files = visible(e.target.files);
  e.target.value = ''; $('menu').hidden = true;
  if (!files.length) return;
  closeTextEdit();
  const n = await linkBoards(files, true).catch(err => { console.error(err); return 0; });
  if (n && !(await usedMedia(st.doc.versions.map(v => v.vid))).length) toast('タイムテーブル・仕込図をつなぎました', 1800); else await mediaDialog('', files, true);
};
$('copyMedia').onchange = async e => {
  st.copyMedia = e.target.checked; savePrefs(); $('menu').hidden = true;
  if (!st.copyMedia) { toast('これから入れる動画・音は、コピーしません', 2200); return; }
  for (const m of await usedMedia(st.doc.versions.map(v => v.vid))) if (db.isHeld(m.f)) { const { blob, name } = await db.getMedia(m.f); if (!await storeMedia([m.f], new File([blob], name, { type: blob.type }))) return; }
  toast('動画・音を、アプリの中にもコピーします', 2200);
};
// 紙の色。画面の見た目だけで、保存するものと書き出すPDFは変わらない
function setPaper(v) {
  st.paperCol = v;
  ink.setNight(v === 'black');
  for (const p of LOOKS) document.body.classList.toggle(`paper-${p}`, p === v);
  for (const b of document.querySelectorAll('#paperCol button')) { b.classList.toggle('on', b.value === v); b.setAttribute('aria-pressed', b.value === v); }
  updateToolbar();
  if (!st.doc) return;
  st.thumbs.clear();
  st.pageEls.forEach((el, i) => { drawPage(i); if (el.querySelector('canvas.pdf').width > 1) renderQ.add(i); });
  pump();
}
for (const b of document.querySelectorAll('#paperCol button')) b.onclick = () => { closeTextEdit(); setPaper(b.value); savePrefs(); $('menu').hidden = true; };
$('penOnly').onchange = e => { st.penOnly = e.target.checked; savePrefs(); updateToolbar(); };

// ---------------- 元に戻す ----------------
// Q の番号を上から順に振り直す
const renumberQ = () => cue.renumber(st.notes.pages, st.notes.order);
function commit(i, before) {
  for (const k of renumberQ()) drawPage(k);
  st.undo.push({ i, before, after: ink.clone(items(i)) });
  if (st.undo.length > 200) st.undo.shift();
  st.redo = [];
  if (st.notes.warn?.[i]) { delete st.notes.warn[i]; }
  updateUndo();
  scheduleSave();
}
function updateUndo() { $('undo').disabled = !st.undo.length; $('redo').disabled = !st.redo.length; }
function applyHist(from, to, key) {
  const h = from.pop();
  if (!h) return;
  const memo = new Map(items(h.i).filter(cue.isQ).map(q => [q.id, q]));
  st.notes.pages[h.i] = ink.clone(h[key]);
  for (const q of items(h.i)) if (memo.has(q.id)) { q.m = memo.get(q.id).m; q.ms = memo.get(q.id).ms; } // Qリストで直した言葉は残す
  to.push(h);
  clearSel();
  for (const k of renumberQ()) drawPage(k);
  drawPage(h.i);
  updateUndo();
  scheduleSave();
  const el = st.pageEls[h.i], r = el.getBoundingClientRect(), vr = $('pages').getBoundingClientRect();
  if (r.bottom < vr.top || r.top > vr.bottom) scrollToPage(h.i);
}
$('undo').onclick = () => applyHist(st.undo, st.redo, 'before');
$('redo').onclick = () => applyHist(st.redo, st.undo, 'after');

let saveT = null;
function scheduleSave() {
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 400);
}
async function saveNow() {
  const dirty = saveT != null;
  clearTimeout(saveT); saveT = null;
  if (!st.doc) return;
  const { doc, ver, notes } = st; // 保存の途中で別の台本を開いても取り違えない
  for (const k of Object.keys(st.notes.pages)) if (!st.notes.pages[k].length) delete st.notes.pages[k];
  await db.putNotes(ver.vid, notes);
  if (dirty) touched(doc); // 書き込んだときだけ（開いただけ・保存しただけでは変えない。同じ台本か見分けるのに使う）
  await db.putDoc(doc);
  if (st.doc === doc) showUnfiled();
}
document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) saveNow(); });
window.addEventListener('pagehide', () => { if (saveT) saveNow(); });

// ---------------- 選択 ----------------
function clearSel() {
  const p = st.sel?.page;
  st.sel = null;
  if (p != null) drawPage(p);
  updateToolbar();
}
function setSel(i, ids) {
  const old = st.sel?.page;
  st.sel = ids.size ? { page: i, ids } : null;
  if (old != null && old !== i) drawPage(old);
  drawPage(i);
  updateToolbar();
}
const selItems = () => (st.sel ? items(st.sel.page).filter(it => st.sel.ids.has(it.id)) : []);
// 記号パレットから置いたものは、ひとまとまりで選ぶ
function withGroups(i, list) {
  const gs = new Set(list.map(it => it.g).filter(Boolean));
  return new Set(items(i).filter(it => list.includes(it) || gs.has(it.g)).map(it => it.id));
}
// 画面に見えている範囲の真ん中（ページ座標）
function viewCenter(i) {
  const r = wrapEl.getBoundingClientRect(), p = st.pageEls[i].getBoundingClientRect(), s = st.sizes[i];
  const mid = (a0, a1, b0, b1) => (Math.max(a0, b0) + Math.min(a1, b1)) / 2;
  return [(mid(r.left, r.right, p.left, p.right) - p.left) / p.width * s.w, (mid(r.top, r.bottom, p.top, p.bottom) - p.top) / p.height * s.h];
}
// ページに足して、選んだ状態にする
function addItems(i, list) {
  const before = ink.clone(items(i));
  items(i).push(...list);
  commit(i, before);
  setSel(i, new Set(list.map(it => it.id)));
}
$('selCopy').onclick = () => {
  if (!st.sel) return;
  st.clip = { items: ink.clone(selItems()), vid: st.ver.vid, page: st.sel.page, n: 0 };
  updateToolbar();
};
// 切り取る：ページから消して、リストに残す。続けて「貼り付け」でも置ける
$('selCut').onclick = () => {
  if (!st.sel) return;
  const list = ink.clone(selItems());
  st.clip = { items: list, vid: st.ver.vid, page: -1, n: 0 };
  shelf.add(list, pLabel(st.sel.page)).catch(err => { console.error(err); say('切り取りリストに保存できませんでした。「元に戻す」で戻せます。'); });
  $('selDelete').onclick();
};
// 別のものとして置けるように、番号を付け直した写し
function copyOf(list) {
  const gs = new Map(), out = ink.clone(list);
  for (const it of out) {
    it.id = db.uid();
    if (it.g) { if (!gs.has(it.g)) gs.set(it.g, db.uid()); it.g = gs.get(it.g); }
  }
  return out;
}
shelf.init({
  btn: $('shelfBtn'),
  open: (...nodes) => openPop($('shelfBtn'), '切り取ったもの', ...nodes),
  close: closePop,
  scale: () => pageScale(currentPage()),
  put(src, to) { // to: 離した所。なければ、いま見えている所の真ん中
    const at = to ? dropAt(to.x, to.y) : (() => { const i = currentPage(), [x, y] = viewCenter(i); return { i, x, y }; })();
    if (!at) return;
    closeTextEdit();
    const list = copyOf(src), b = ink.unionBox(list), [dx, dy] = keepIn(at.i, b, at.x - b.x - b.w / 2, at.y - b.y - b.h / 2);
    for (const it of list) ink.moveItem(it, dx, dy);
    addItems(at.i, list);
  },
});
for (const id of ['helpBtn', 'homeHelp']) $(id).onclick = () => {
  closeTextEdit(); $('menu').hidden = true;
  openHelp($(id), { openPop, closePop, say, busy, tips: () => st.tips, setTips(v) { st.tips = v; setTips(v); savePrefs(); } });
};
$('shelfBtn').onclick = () => { closeTextEdit(); shelf.show(); };
$('selPaste').onclick = () => {
  if (!st.clip) return;
  const i = currentPage(), s = st.sizes[i];
  const list = copyOf(st.clip.items);
  // 別のページなら同じ場所、同じページなら少しずらす。見えない場所になるときは画面の真ん中に置く
  const b = ink.unionBox(list);
  let dx = 0, dy = 0;
  if (st.clip.page === i && st.clip.vid === st.ver.vid) dx = dy = 14 * ++st.clip.n;
  const r = wrapEl.getBoundingClientRect(), p = st.pageEls[i].getBoundingClientRect(), k = p.width / s.w;
  const px = p.left + (b.x + b.w / 2 + dx) * k, py = p.top + (b.y + b.h / 2 + dy) * k;
  if (px < r.left || px > r.right || py < r.top || py > r.bottom || b.x + dx > s.w - 5 || b.y + dy > s.h - 5) {
    const [cx, cy] = viewCenter(i);
    dx = cx - b.x - b.w / 2; dy = cy - b.y - b.h / 2;
  }
  for (const it of list) ink.moveItem(it, dx, dy);
  st.tool = 'select';
  addItems(i, list);
};
function recolorSel(c) {
  if (!selItems().some(it => it.t !== 'i' && it.c !== c)) return;
  const i = st.sel.page, before = ink.clone(items(i));
  for (const it of items(i)) if (st.sel.ids.has(it.id) && it.t !== 'i') it.c = c;
  drawPage(i); commit(i, before);
}
$('selDelete').onclick = () => {
  if (!st.sel) return;
  const i = st.sel.page, before = ink.clone(items(i));
  st.notes.pages[i] = items(i).filter(it => !st.sel.ids.has(it.id));
  st.sel = null; drawPage(i); commit(i, before); updateToolbar();
};

// ---------------- ペン入力 ----------------
const wrapEl = $('pages');
let g = null; // いま進行中の操作

function pageAt(target) { const p = target.closest?.('.page'); return p ? +p.dataset.i : -1; }
const inkRect = i => st.pageEls[i].querySelector('svg.ink').getBoundingClientRect();
function toPage(e, i, r = inkRect(i)) {
  const s = st.sizes[i];
  return [(e.clientX - r.left) / r.width * s.w, (e.clientY - r.top) / r.height * s.h, r.width / s.w];
}
function canDraw(e) {
  if (st.tool === 'hand') return false;
  if (e.pointerType === 'touch' && st.penOnly) return false;
  if (e.pointerType === 'mouse' && e.button !== 0) return false;
  return true;
}

// 選んだ枠のつまみに触れたか：右下は 'scale'、回すつまみは 'turn'
function onHandle(e) {
  if (!st.sel) return false;
  const [x, y, k] = toPage(e, st.sel.page), sel = selItems(), b = ink.unionBox(sel), t = turnAt(st.sel.page, b);
  const a = Math.hypot(x - b.x - b.w - 4, y - b.y - b.h - 4) * k, c = canTurn(sel) ? Math.hypot(x - t.x, y - t.y) * k : Infinity;
  return Math.min(a, c) < 22 && (c < a ? 'turn' : 'scale');
}

// 置いたもの（番号・文字・映像・音・登録した記号・取り込んだ小さなスタンプ）は、どの道具でもその上からペンで動かせる。
// 大きな写真（ページの3分の1より大きいもの）は上に書き込むことが多いので、ペンを止めて押し続けたときだけ動かす
const isPhoto = (it, i) => it.t === 'i' && !it.f && !it.u && (it.ph ? it.w * it.h > st.sizes[i].w * st.sizes[i].h * 0.35 : Math.min(it.w, it.h) > 60);
const isPlaced = (it, i) => !it.lk && (it.t === 's' ? !!it.g : !isPhoto(it, i));
function placedAt(i, x, y, k) {
  for (const it of [...items(i)].reverse()) {
    if (!isPlaced(it, i)) continue;
    if (it.t !== 's' && it.t !== 'b') { if (ink.hit(it, x, y, (it.t === 'i' ? 0 : 4) / k)) return it; continue; }
    // 記号と囲みは、小さければ枠のどこでも、大きければ線の近くだけ（中に書き込めるように）
    const b = ink.unionBox(it.g ? items(i).filter(o => o.g === it.g) : [it]), m = 4 / k;
    if (Math.max(b.w, b.h) * k < 70 ? x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m : ink.hit(it, x, y, 9 / k)) return it;
  }
  return null;
}
// 動かす・拡大縮小の間は、選んだものの見た目だけを変形する
function grab(mode) {
  const svg = st.pageEls[g.i].querySelector('svg.ink');
  g.mode = mode; g.tool = null; g.box = ink.unionBox(selItems()); g.free = selItems().every(it => it.t === 'b' && !it.ro); // 囲みだけなら、縦と横を別々に変えられる
  g.els = [...svg.children].filter(n => st.sel.ids.has(n.dataset.id) || /^sel-/.test(n.getAttribute('class') || ''));
  g.base = g.els.map(n => n.getAttribute('transform') || ''); // 傾きや、鍵の場所
}
const warp = t => g.els.forEach((n, k) => n.setAttribute('transform', `${t} ${g.base[k]}`));
function grabItem(it) {
  if (!(st.sel?.page === g.i && st.sel.ids.has(it.id))) setSel(g.i, withGroups(g.i, [it]));
  g.hold = it;
  grab('move');
}
// ページの外へ出て見えなくならないようにする
function keepIn(i, b, dx, dy) {
  const s = st.sizes[i], f = (d, p, w, max) => Math.max(Math.min(0, -p), Math.min(Math.max(0, max - p - w), d));
  return [f(dx, b.x, b.w, s.w), f(dy, b.y, b.h, s.h)];
}

// 再生の丸を押したら開く（スクロールや線と区別するため、押して離したとき）
const mediaAt = e => {
  const n = e.target.closest?.('.media-open');
  return n && items(pageAt(n)).find(it => it.id === n.parentNode.dataset.id);
};
// 動画の下の端のバー。触った所の場面を出し、離したらそこから再生する
wrapEl.addEventListener('pointerdown', e => {
  const n = !g && e.button === 0 && e.target.closest?.('.media-seek'), it = n && !onHandle(e) && items(pageAt(n)).find(v => v.id === n.parentNode.dataset.id);
  if (!it) return;
  e.stopPropagation(); e.preventDefault();
  closeTextEdit();
  if (mediaUrls.get(it.f)) playInline(it, e);
  else n.addEventListener('pointerup', () => openMedia(it), { once: true }); // まだ選ばれていない動画
}, true);
let soundHold = null, soundHeld = false, soundHit = 0; // soundHit: ＋ を押した瞬間の、音の位置
const endSoundHold = () => { clearTimeout(soundHold?.t); soundHold = null; };
wrapEl.addEventListener('pointerdown', e => {
  endSoundHold(); soundHeld = false;
  if (e.target.closest?.('.mark-add')) { soundHit = sound.currentTime; return; }
  const it = mediaAt(e);
  const page = it?.ln ? pageAt(e.target) : -1;
  if (it?.ln) soundHold = { x: e.clientX, y: e.clientY, t: setTimeout(() => { soundHold = null; soundHeld = true; editLink(page, it.id); }, 500) }; // 長押し：リンクと名前を直す
  else if (it?.f) soundHold = { x: e.clientX, y: e.clientY, t: setTimeout(() => { soundHold = null; soundHeld = true; openRange(it.id); }, 500) }; // 長押し：左上の窓で、始まりと終わりを決める
});
wrapEl.addEventListener('pointermove', e => { if (soundHold && Math.hypot(e.clientX - soundHold.x, e.clientY - soundHold.y) > 12) endSoundHold(); });
for (const n of ['pointerup', 'pointercancel']) wrapEl.addEventListener(n, endSoundHold);
wrapEl.addEventListener('click', e => { const n = e.target.closest?.('.lock-btn'), l = e.target.closest?.('.link-open'); if (n) toggleLock(n); else if (l) openUrl(l.dataset.u); });
wrapEl.addEventListener('click', e => { const it = mediaAt(e); const m = e.target.closest?.('.mark-btn'); if (soundHeld) soundHeld = false; else if (it && e.target.closest('.mark-add')) addMark(it.id, soundHit); else if (m && it) playMark(it, +m.dataset.k); else if (it?.f && it.ft !== 'a') playInline(it); else if (it) openMedia(it); });
wrapEl.addEventListener('pointerdown', e => {
  if (!g && e.target.closest?.('.lock-btn, .link-open')) return;
  if (!g && !onHandle(e) && mediaAt(e)) return;
  if (g || !canDraw(e) || e.target.closest('.text-edit, .inline-clip')) return;
  const scaling = onHandle(e);
  const i = scaling ? st.sel.page : pageAt(e.target);
  if (i < 0) { clearSel(); return; }
  e.preventDefault();
  closeTextEdit();
  const [x, y, scale] = toPage(e, i);
  const held = scaling || st.tool === 'eraser' ? null : placedAt(i, x, y, scale);
  const off = !!st.sel && !scaling && !held && st.tool !== 'select'; // 選択を外すタップ。その場で離したら何も描かない
  if (!scaling && !held && st.tool !== 'select') clearSel();
  const svg = st.pageEls[i].querySelector('svg.ink');
  g = { i, id: e.pointerId, pen: e.pointerType !== 'touch', tool: st.tool, from: st.tool, x0: x, y0: y, scale, before: ink.clone(items(i)), moved: false, off };
  try { wrapEl.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }

  const sole = selItems(); // 小数点の Q が1つだけ選んであり、そこに触れたか（小さいので、右下の丸の上も含める）
  if (sole.length === 1 && cue.isDec(sole[0]) && (scaling || held === sole[0])) g.again = sole[0];
  if (scaling) grab(scaling);
  else if (held) grabItem(held);
  else if (st.tool === 'pen' || st.tool === 'hl') {
    const hl = st.tool === 'hl';
    g.item = { t: 's', id: db.uid(), k: hl ? 'hl' : 'pen', c: st.color, w: width(st.tool), p: [+x.toFixed(2), +y.toFixed(2)] };
    g.trail = new Trail(x, y);
    g.rect = inkRect(i);
    g.trail.whole = Number.isInteger(e.clientX) && Number.isInteger(e.clientY);
    g.el = ink.itemSvg(g.item);
    if (off) g.el.setAttribute('visibility', 'hidden');
    svg.appendChild(g.el);
    g.photo = [...items(i)].reverse().find(it => !it.lk && isPhoto(it, i) && ink.hit(it, x, y, 0));
    Object.assign(g, { hx: e.clientX, hy: e.clientY, still: performance.now(), press: e.pressure });
    g.timer = setInterval(checkHold, 50);
  } else if (st.tool === 'eraser') {
    if (!off) eraseAt(i, x, y, scale);
  } else if (st.tool === 'select') {
    const b = st.sel?.page === i ? ink.unionBox(selItems()) : null;
    if (b && x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - 8 && y <= b.y + b.h + 8) grab('move');
    else {
      g.mode = 'lasso'; g.poly = [x, y];
      g.el = ink.el('path', { class: 'sel-box' });
      svg.appendChild(g.el);
    }
  }
}, { passive: false });

// 線を引いたままペンを止めるか、止めて強く押すと、きれいな図形に直す
const HOLD_MS = 550, PRESS_MS = 150, PRESS = 0.8;
const AIM = 8; // 直した直線の向きは、これより動いたら変え始める（手のふるえで動かないように）
const TAP = 12; // これより動かなければタップとみなす（画面のpx）
function checkHold() {
  if (g?.off) return;
  if (g?.photo && g.item && !g.moved && performance.now() - g.still > 450) { // 写真の上で押し続けた
    clearInterval(g.timer);
    g.el.remove(); g.item = null;
    grabItem(g.photo);
    return;
  }
  if (!g?.item || g.snapped || !g.moved) return;
  const wait = performance.now() - g.still, hard = g.press >= PRESS;
  if (wait < (hard ? PRESS_MS : HOLD_MS)) return;
  const r = cleanShape(g.item.p);
  if (r && !(r.kind === 'line' && wait < HOLD_MS)) {
    g.item.p = r.p; g.snapped = true; g.line = r.kind === 'line';
    g.el.setAttribute('d', ink.pathD(r.p));
  } else if (wait >= HOLD_MS) g.still = Infinity; // 次に動くまで試さない
}

// 線の点を足す。ここでは受け取るだけにして、描くのは画面の更新1回につき1回にする
// （知らせのたびに描くと、iPad の処理が間に合わず、速い線の途中の点が届かなくなる）
function trailAdd(ev, x, y, scale) {
  const [lx, ly] = g.trail.last;
  if (!Number.isInteger(ev.clientX) || !Number.isInteger(ev.clientY)) g.trail.whole = false;
  if (Math.hypot(x - lx, y - ly) * scale >= 0.5) g.trail.add(x, y);
}
function inkFrame() {
  g.rect = inkRect(g.i);
  g.item.p = g.trail.live(1 / g.scale);
  g.el.setAttribute('d', ink.pathD(g.item.p));
}

wrapEl.addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return;
  e.preventDefault();
  if (g.snapped) { // 直した直線は、ペンを離すまで、書き始めを軸に向きを変えられる
    if (!g.line || (!g.aim && Math.hypot(e.clientX - g.hx, e.clientY - g.hy) <= AIM)) return;
    g.aim = true;
    const [x, y, k] = toPage(e, g.i, g.rect), [ax, ay] = g.item.p;
    if (Math.hypot(x - ax, y - ay) * k > TAP) { g.item.p = aimLine(ax, ay, x, y); g.el.setAttribute('d', ink.pathD(g.item.p)); }
    return;
  }
  g.press = e.pressure;
  if (g.item && Math.hypot(e.clientX - g.hx, e.clientY - g.hy) > 5) { g.hx = e.clientX; g.hy = e.clientY; g.still = performance.now(); }
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) {
    const [x, y, scale] = toPage(ev, g.i, g.rect);
    if (Math.hypot(x - g.x0, y - g.y0) * scale > 4) g.moved = true;
    if (g.off && g.tool !== 'eraser' && Math.hypot(x - g.x0, y - g.y0) * scale > TAP) { g.off = false; g.el?.removeAttribute('visibility'); } // 大きく動いたら、ふつうに書き始めたとみなす。消しゴムは、うっかり消さないよう、選択を外すだけにする
    if (g.item) {
      trailAdd(ev, x, y, scale);
    } else if (g.tool === 'eraser') {
      if (g.off) continue;
      eraseAt(g.i, x, y, scale);
    } else if (g.mode === 'lasso') {
      g.poly.push(x, y);
    }
    g.x = x; g.y = y;
  }
  if (g.item) {
    const me = g;
    me.raf ||= requestAnimationFrame(() => { me.raf = 0; if (g === me && me.item && !me.snapped) inkFrame(); });
  }
  else if (g.mode === 'lasso') {
    let d = '';
    for (let k = 0; k < g.poly.length; k += 2) d += `${k ? 'L' : 'M'}${g.poly[k].toFixed(1)} ${g.poly[k + 1].toFixed(1)}`;
    g.el.setAttribute('d', d + 'Z');
  } else if (g.mode === 'move') {
    g.d = keepIn(g.i, g.box, g.x - g.x0, g.y - g.y0);
    if (g.moved) warp(`translate(${g.d[0]} ${g.d[1]})`);
  } else if (g.mode === 'scale') {
    const { x: ax, y: ay } = g.box, vx = g.x0 - ax, vy = g.y0 - ay;
    const f = ((g.x - ax) * vx + (g.y - ay) * vy) / (vx * vx + vy * vy);
    const most = Math.max(g.box.w, g.box.h, 1);
    g.f = Math.max(6 / most, Math.min(3000 / most, f)); // 小さすぎ・大きすぎを防ぐ
    const side = (d, w) => Math.max(6, Math.min(3000, w + d)) / w;
    g.fx = g.free ? side(g.x - g.x0, g.box.w) : g.f; g.fy = g.free ? side(g.y - g.y0, g.box.h) : g.f;
    warp(`translate(${ax} ${ay}) scale(${g.fx} ${g.fy}) translate(${-ax} ${-ay})`);
  } else if (g.mode === 'turn' && g.moved) {
    const cx = g.box.x + g.box.w / 2, cy = g.box.y + g.box.h / 2, one = selItems(), from = one.length === 1 && one[0].ro || 0;
    const now = from + (Math.atan2(g.y - cy, g.x - cx) - Math.atan2(g.y0 - cy, g.x0 - cx)) * 180 / Math.PI, near = Math.round(now / 45) * 45;
    const to = Math.abs(now - near) < 4 ? near : Math.round(now); // まっすぐ・45度・90度には、近づくとぴったり合う
    g.deg = to - from;
    warp(`rotate(${g.deg} ${cx} ${cy})`);
    toast(`${((to + 180) % 360 + 360) % 360 - 180}°`);
  }
}, { passive: false });

function endGesture(e, cancel) {
  if (!g || e.pointerId !== g.id) return;
  const { i } = g;
  const [x, y, now] = toPage(e, i);
  clearInterval(g.timer);
  cancelAnimationFrame(g.raf);
  if (g.item && g.moved && !g.snapped && !cancel) trailAdd(e, x, y, now); // 離した所まで
  if (g.item) {
    if (!cancel && !g.off) { if (!g.snapped) g.item.p = g.trail.done(1 / g.scale); items(i).push(g.item); commit(i, g.before); }
    drawPage(i);
  } else if (g.tool === 'eraser') {
    g.ring?.remove();
    if (g.erased) commit(i, g.before);
  } else if (g.mode === 'turn') { // つまみを軽くたたくと、90度ずつ回る
    const deg = g.moved ? g.deg : 90;
    if (deg && !cancel) {
      for (const it of selItems()) ink.rotateItem(it, g.box.x + g.box.w / 2, g.box.y + g.box.h / 2, deg);
      commit(i, g.before);
    }
    drawPage(i);
  } else if (g.mode === 'move' || g.mode === 'scale') {
    if (g.moved && !cancel) {
      for (const it of selItems()) {
        if (g.mode === 'move') ink.moveItem(it, ...g.d);
        else if (g.free) { it.x = g.box.x + (it.x - g.box.x) * g.fx; it.y = g.box.y + (it.y - g.box.y) * g.fy; it.w *= g.fx; it.h *= g.fy; } else ink.scaleItem(it, g.box.x, g.box.y, g.f);
      }
      commit(i, g.before);
    }
    drawPage(i);
    if (!g.moved && !cancel && g.from === 'text' && g.hold?.t === 'x') { // 文字の道具で軽く触れたら書き直す
      const it = g.hold;
      g = null;
      clearSel(); openTextEdit(i, it, true);
      return;
    }
    if (!g.moved && !cancel && g.again) changeDec(i, g.again); // 選んである小数点の Q を軽く触れたら、番号を選び直す
  } else if (g.mode === 'lasso') {
    g.el.remove();
    const hits = cancel ? [] : g.moved ? items(i).filter(it => !it.lk && ink.inLasso(it, g.poly))
      : [...items(i)].reverse().filter(it => !it.lk && ink.hit(it, x, y, 6 / g.scale)).slice(0, 1);
    setSel(i, withGroups(i, hits));
  } else if (g.tool === 'text' && !cancel && !g.off) {
    openTextEdit(i, { t: 'x', id: db.uid(), x: +x.toFixed(2), y: +(y - width('text') * 0.7).toFixed(2), v: '', c: st.color, s: width('text') }, false);
  }
  g = null;
}
wrapEl.addEventListener('pointerup', e => endGesture(e, false));
wrapEl.addEventListener('pointercancel', e => endGesture(e, true));

// 線は、こすった部分だけ消す。番号と文字は触れたら1つずつ消す。
// ペンは1秒に何百回も動くので、ページ全体は描き直さず、変わったものだけを入れ替える
function eraseAt(i, x, y, scale) {
  const r = width('eraser') / scale;
  const ax = g.x ?? g.x0, ay = g.y ?? g.y0; // 速く動かしても飛び越えないよう、前の位置からつなぐ
  const svg = st.pageEls[i].querySelector('svg.ink');
  g.nodes ||= new Map([...svg.children].filter(n => n.dataset.id).map(n => [n.dataset.id, n]));
  g.boxes ||= new Map();
  let changed = false, lost = false;
  const keep = [];
  const swap = (it, list) => { // 画面の絵も、それだけ入れ替える
    changed = true;
    const old = g.nodes.get(it.id), now = list.map(v => ink.itemSvg(v));
    if (!old?.isConnected) { lost = true; return; }
    old.replaceWith(...now);
    g.nodes.delete(it.id); g.boxes.delete(it.id);
    list.forEach((v, n) => g.nodes.set(v.id, now[n]));
  };
  for (const it of items(i)) {
    if (it.t === 's') {
      let b = g.boxes.get(it.id);
      if (!b) g.boxes.set(it.id, b = ink.bbox(it));
      const rest = ink.eraseStroke(it, ax, ay, x, y, r, b)?.map(p => ({ ...it, id: db.uid(), p }));
      if (!rest) { keep.push(it); continue; }
      keep.push(...rest); swap(it, rest);
    } else if (it.t === 'i' && (it.lk || it.ph || Math.min(it.w, it.h) > 60)) {
      keep.push(it); // 写真の上の線をこすっても、写真は消さない（写真は「選択」から削除）
    } else if (ink.hit(it, x, y, r)) swap(it, []);
    else keep.push(it);
  }
  if (changed) {
    st.notes.pages[i] = keep;
    g.erased = true;
    if (lost) { drawPage(i); g.nodes = null; }
  }
  // 消しゴムの大きさを見せる
  if (!g.ring) { // 書き込みとは別に重ねる（動かしても、書き込みを塗り直さずに済む）
    g.ring = document.createElement('div');
    g.ring.className = 'eraser-dot';
    g.ring.style.width = g.ring.style.height = `${r * scale * 2}px`;
    st.pageEls[i].appendChild(g.ring);
  }
  g.ring.style.transform = `translate(${(x - r) * scale}px, ${(y - r) * scale}px)`;
}

// iPad：Apple Pencil で触ったときはスクロールさせない。指2本は、つまんで拡大縮小しながら動かす
let pinch = null, pinchRaf = 0;
const isPen = t => t.touchType === 'stylus';
const mid = ([a, b]) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) });
// 指の真ん中にある場所が、指についてくるように見せる（その間にブラウザがスクロールしても合う）
function drawPinch() {
  pinchRaf = 0;
  if (!pinch) return;
  const r = wrapEl.getBoundingClientRect(), n = st.inner, { m, k, lx, ly } = pinch;
  n.style.transform = `translate(${m.x - r.left + wrapEl.scrollLeft - n.offsetLeft - lx * k}px, ${m.y - r.top + wrapEl.scrollTop - n.offsetTop - ly * k}px) scale(${k})`;
}
function endPinch() {
  cancelAnimationFrame(pinchRaf);
  drawPinch();
  const { k, m, z0 } = pinch;
  pinch = null;
  const z = z0 * k;
  setZoom(Math.abs(z - 1) < 0.07 ? 1 : z, m.x, m.y); // だいたい幅に合ったら、ぴったり合わせる
}
wrapEl.addEventListener('touchstart', e => {
  if (g?.pen) { e.preventDefault(); return; } // 書いている間に手のひらが触れても動かさない
  if (e.touches.length === 2 && ![...e.touches].some(isPen)) {
    const m = mid(e.touches), r = st.inner.getBoundingClientRect();
    if (g) endGesture({ pointerId: g.id, clientX: m.x, clientY: m.y }, true); // 指で書き始めていた線はやめる
    pinch = { d0: m.d, m, z0: st.zoom, k: 1, lx: m.x - r.left, ly: m.y - r.top };
    e.preventDefault();
    return;
  }
  if (st.tool === 'hand' || e.target.closest?.('.add-page') || e.target.closest?.('.media-open, .media-seek, .link-open, .lock-btn, .inline-clip')) return;
  if ([...e.touches].some(isPen) || !st.penOnly) e.preventDefault();
}, { passive: false });
wrapEl.addEventListener('touchmove', e => {
  if (pinch && e.touches.length >= 2) {
    pinch.m = mid(e.touches);
    pinch.k = clampZoom(pinch.z0 * pinch.m.d / pinch.d0) / pinch.z0;
    pinchRaf ||= requestAnimationFrame(drawPinch);
    e.preventDefault();
    return;
  }
  if (g?.pen) { e.preventDefault(); return; }
  if (st.tool === 'hand' || e.target.closest?.('.add-page') || e.target.closest?.('.media-open, .media-seek, .link-open, .lock-btn, .inline-clip')) return;
  if ([...e.touches].some(isPen) || !st.penOnly) e.preventDefault();
}, { passive: false });
// 指で2回たたくと元に戻す。ペンで書いている間や直後は、手のひらの誤操作を避けるため効かない
let lastPen = -1e9, tap = null, tapPrev = null, toastT;
for (const n of ['pointerdown', 'pointermove', 'pointerup']) document.addEventListener(n, e => { if (e.pointerType === 'pen') lastPen = performance.now(); }, true);
function toast(msg, ms = 900) {
  $('toast').textContent = msg; $('toast').hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { $('toast').hidden = true; }, ms);
}
wrapEl.addEventListener('touchstart', e => { if (e.touches.length === 1 && e.target.closest?.('.media-seek, .inline-seek')) e.preventDefault(); }, { passive: false }); // バーを動かす間、ページを流さない
wrapEl.addEventListener('touchstart', e => {
  const t = e.touches[0];
  tap = e.touches.length === 1 && !isPen(t) && !(t.radiusX > 40) && (st.penOnly || st.tool === 'hand') && !e.target.closest?.('.media-open, .media-seek, .link-open, .lock-btn, .inline-clip, .add-page, .text-edit')
    ? { x: t.clientX, y: t.clientY, at: performance.now() } : null;
  if (!tap) tapPrev = null;
}, { passive: true });
wrapEl.addEventListener('touchmove', e => { const t = e.touches[0]; if (tap && Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 12) tap = tapPrev = null; }, { passive: true });
wrapEl.addEventListener('touchcancel', () => { tap = tapPrev = null; });
wrapEl.addEventListener('touchend', () => {
  const now = performance.now(), t = tap;
  tap = null;
  if (!t || now - t.at > 250 || now - lastPen < 700) { tapPrev = null; return; }
  if (st.sel) clearSel(); // 指のタップでも選択を外せる
  if (tapPrev && t.at - tapPrev.end < 320 && Math.hypot(t.x - tapPrev.x, t.y - tapPrev.y) < 45) {
    tapPrev = null;
    if (st.undo.length) { $('undo').click(); toast('元に戻しました'); } else toast('これ以上戻せません');
  } else tapPrev = { ...t, end: now };
});
for (const n of ['touchend', 'touchcancel']) wrapEl.addEventListener(n, e => { if (pinch && e.touches.length < 2) endPinch(); });
// Safari のページ全体の拡大を止める
document.addEventListener('gesturestart', e => e.preventDefault());
// トラックパッド・マウスでの Ctrl＋ホイール拡大
wrapEl.addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(st.zoom * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
}, { passive: false });

// ---------------- 文字 ----------------
let te = null;
function openTextEdit(i, it, existing) {
  closeTextEdit();
  const el = st.pageEls[i];
  const s = st.sizes[i];
  const k = parseFloat(el.style.width) / s.w;
  const ta = document.createElement('textarea');
  ta.className = 'text-edit';
  ta.value = it.v || '';
  ta.style.left = `${it.x * k - 8}px`;
  ta.style.top = `${it.y * k - 6}px`;
  ta.style.fontSize = `${Math.max(14, (it.s || 14) * k)}px`;
  ta.style.color = ink.tone(it.c);
  ta.placeholder = '文字を入力';
  el.appendChild(ta);
  te = { i, it, existing, ta, before: ink.clone(items(i)) };
  if (existing) { it._hide = true; ink.drawSvg(el.querySelector('svg.ink'), items(i).filter(x => x !== it)); }
  setTimeout(() => ta.focus(), 30);
  ta.addEventListener('blur', () => setTimeout(closeTextEdit, 0));
  ta.addEventListener('keydown', ev => { if (ev.key === 'Escape') ta.blur(); });
}
function closeTextEdit() {
  if (!te) return;
  const { i, it, existing, ta, before } = te;
  te = null;
  delete it._hide;
  const v = ta.value.replace(/\s+$/, '');
  ta.remove();
  if (existing) {
    if (!v) st.notes.pages[i] = items(i).filter(x => x !== it);
    else it.v = v;
    if (v !== before.find(x => x.id === it.id)?.v) commit(i, before);
  } else if (v) {
    it.v = v; items(i).push(it); commit(i, before);
  }
  drawPage(i);
}

// ---------------- メニュー ----------------
$('menuBtn').onclick = e => {
  e.stopPropagation();
  $('menu').hidden = !$('menu').hidden;
  $('menu').style.top = `${$('menuBtn').closest('.bar').getBoundingClientRect().bottom + 6}px`;
  $('menu').style.maxHeight = `calc(100% - ${$('menu').style.top} - 8px - var(--safe-b))`; // 帯の高さが変わっても、下にはみ出さない
};

// 全画面（使えるブラウザだけボタンを出す）
const root = document.documentElement, fullEl = () => document.fullscreenElement || document.webkitFullscreenElement;
// iPad の全画面は、下へなぞるか、文字を打つと解除される。iPadOS の動きでアプリからは止められないので使わない。
// ホーム画面のアイコンから開けば、はじめから画面いっぱいに出る（下へなぞっても変わらない）
const isPad = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const fromIcon = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
$('fullBtn').hidden = isPad ? fromIcon : !(document.fullscreenEnabled || document.webkitFullscreenEnabled);
$('fullBtn').onclick = async () => {
  if (isPad) {
    say('iPadでは、ホーム画面のアイコンから開くと、画面いっぱいで使えます。下へなぞっても解除されません。\n\n1. Safariの共有ボタン（四角から上向きの矢印）を押す\n2.「ホーム画面に追加」を押す\n3. できたアイコンから開く\n\n大事：Safariで書いた台本は、アイコンのほうには出ないことがあります。先に「保存」でファイルにしておき、アイコンから開いたあと「ファイルから読み込む」で開いてください。');
    return;
  }
  try {
    if (fullEl()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
  } catch (err) { console.error(err); say('全画面にできませんでした。Safari の共有ボタンから「ホーム画面に追加」して開くと、広く使えます。'); }
};
for (const n of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(n, () => {
  $('fullBtn').classList.toggle('on', !!fullEl());
  $('fullBtn').title = fullEl() ? '全画面をやめる' : '全画面';
  $('fullBtn').setAttribute('aria-label', $('fullBtn').title);
});
document.addEventListener('pointerdown', e => { if (!$('menu').hidden && !e.target.closest('#menu, #menuBtn')) $('menu').hidden = true; });
$('back').onclick = async () => {
  closeTextEdit();
  stopSound(); closePlayer(); closePop(); calc.close(); cal.close(); find.close(); onWin.close(); lay.close();
  if (st.doc?.kind === 'note') { try { st.doc.thumb = await noteThumb(); } catch (e) { console.error(e); } }
  await saveNow(); st.doc = null; st.pdf?.destroy?.(); st.pdf = null; io?.disconnect(); $('pages').textContent = ''; renderHome(); };
$('mRename').onclick = async () => {
  $('menu').hidden = true;
  const n = await ask('名前', [{ label: 'やめる', value: null }, { label: '変える', value: '__input', primary: true }], { input: st.doc.name });
  if (n && n.trim()) { st.doc.name = n.trim(); $('docTitle').textContent = st.doc.name; await db.putDoc(st.doc); }
};

$('mImport').onclick = async () => {
  $('menu').hidden = true;
  if (st.ver.hide) return say('この版のPDFの書き込みは、もう取り込んであります。');
  const n = await countAnnots(st.pdf);
  if (!n) return say('このPDFには、取り込める書き込みがありません。');
  const ok = await ask(`PDFの書き込み ${n} 件を、アプリの書き込みとして取り込みます。`, [{ label: 'やめる', value: false }, { label: '取り込む', value: true, primary: true }]);
  if (!ok) return;
  busy('書き込みを取り込んでいます…', 0);
  const pages = await importNotes(st.pdf, p => busy(null, p));
  for (const k in pages) {
    const before = ink.clone(items(+k));
    items(+k).push(...pages[k]);
    st.undo.push({ i: +k, before, after: ink.clone(items(+k)) });
  }
  st.ver.hide = true;
  await db.putDoc(st.doc);
  await saveNow();
  busy(false);
  st.pageEls.forEach((el, i) => { el.querySelector('canvas.pdf').dataset.w = ''; drawPage(i); });
  rerenderVisible();
  updateUndo();
};

$('mExport').onclick = async () => {
  $('menu').hidden = true;
  closeTextEdit();
  await saveNow();
  const mode = await ask('PDFの書き出し方を選んでください。\n\n編集できるPDF：書き込みを「注釈」として入れます。このアプリで開き直すと、書き込みとして取り込めます。注釈の編集に対応したアプリなら、消したり動かしたりもできます。\n※GoodNotesに読み込むと、書き込みは見えますが編集はできません（GoodNotesの仕様）。\n\n焼き込んだPDF：書き込みを台本と一体にします。どのアプリでも同じに見えますが、あとから消せません。', [
    { label: 'やめる', value: null },
    { label: '焼き込んだPDF', value: 'flat' },
    { label: '編集できるPDF', value: 'edit', primary: true },
  ]);
  if (!mode) return;
  const editable = mode === 'edit';
  try {
    busy('PDFを作っています…', 0);
    const bytes = await exportPdf(st.buf, st.notes, st.ver.hide, p => busy(null, p), editable);
    busy(false);
    const name = `${st.doc.name}_${editable ? '書き込み_編集可' : '書き込み'}.pdf`.replace(/[\\/:*?"<>|]/g, '_');
    const file = new File([bytes], name, { type: 'application/pdf' });
    await offerFile(file);
  } catch (err) {
    busy(false);
    console.error(err);
    say('PDFを作れませんでした。\n' + (err?.message || err));
  }
};

// ---- 保存ボタン：台本と書き込み（全部の版。動画と音の中身は入れない）を、決めた保存先へ1つのファイルで保存する ----
const canDir = 'showDirectoryPicker' in window; // PC の Chrome・Edge など。iPad の Safari は、アプリがフォルダを覚えることができない
// iPad では、「ショートカット」に決まったフォルダへ入れてもらう。はじめに1回だけ、使う人が作る
const PLACE = 'いつもの場所に保存';
async function placeGuide() {
  const ol = document.createElement('ol'), a = document.createElement('a'), box = document.createElement('div');
  ol.className = 'steps';
  for (const t of [
    '下の「ショートカットを開く」を押します。新しいショートカットの画面が出ます。',
    '「ファイルを保存」を探して追加します。',
    '追加した「ファイルを保存」の中を開き、「保存先を尋ねる」をオフにして、いつものフォルダを選びます。',
    '「ファイルが存在する場合は上書き」をオンにします。',
    `名前を「${PLACE}」にして、ⓘ の中の「共有シートに表示」をオンにします。`,
  ]) { const li = document.createElement('li'); li.textContent = t; ol.appendChild(li); }
  a.className = 'btn'; a.href = 'shortcuts://create-shortcut'; a.textContent = 'ショートカットを開く';
  box.append(ol, a);
  return ask(`はじめに1回だけ、iPadの「ショートカット」で準備します。\n次からは、保存ボタンを押して「${PLACE}」を選ぶだけです。`, [{ label: 'やめる', value: false }, { label: '準備ができた', value: true, primary: true }], { body: box });
}
async function chooseSaveTo() {
  const dir = canDir && await db.getSaveDir().catch(() => null), box = document.createElement('div');
  box.className = 'choices';
  const add = (v, title, note) => {
    const b = document.createElement('button'), s = document.createElement('small');
    b.className = 'btn two' + (st.saveTo === v ? ' primary' : '');
    b.textContent = title; s.textContent = note; b.appendChild(s);
    b.onclick = () => st.closeDlg(v);
    box.appendChild(b);
  };
  if (canDir) add('dir', 'いつもの場所に保存する', dir ? `いまの場所：${dir.name}（押すと選び直せます）` : 'フォルダを1つ選ぶと、次からは押すだけでそこに入ります');
  else if (isPad) add('place', 'いつもの場所に保存する', `保存ボタンのあと「${PLACE}」を押すと、決めたフォルダに入ります。はじめに1回だけ準備がいります`);
  add('share', '保存のたびに場所を選ぶ', '共有の画面が開きます。「"ファイル"に保存」で、iCloud Drive などのフォルダを選びます');
  add('dl', 'ダウンロードの場所へ、すぐ保存', 'iPadでは、「設定」の Safari の「ダウンロード」で選んだ場所に入ります');
  const v = await ask('「保存」ボタンを押したときの保存先を決めます。', [{ label: 'やめる', value: null }], { body: box });
  if (!v || (v === 'place' && !await placeGuide())) return false;
  if (v === 'dir') {
    try { await db.putSaveDir(await window.showDirectoryPicker({ mode: 'readwrite' })); } catch (e) { if (e.name !== 'AbortError') { console.error(e); say('フォルダを選べませんでした。'); } return false; }
  }
  st.saveTo = v;
  savePrefs();
  return true;
}
$('mSaveTo').onclick = async () => { $('menu').hidden = true; if (await chooseSaveTo()) toast('保存先を決めました'); };

const safeName = v => v.replace(/[\\/:*?"<>|]/g, '_');
let saving = false;
// title: ファイルの名前（中の台本の名前も同じになる）、vids: 入れる版、doc: 一覧から保存するときの台本
async function saveFile(title, vids, doc = st.doc) {
  if (saving) return;
  saving = true;
  try {
    closeTextEdit();
    if (!(st.saveTo && (st.saveTo !== 'dir' || canDir)) && !await chooseSaveTo()) return;
    const name = safeName(`${title}.ks`);
    let dir = null;
    if (st.saveTo === 'dir') {
      dir = await db.getSaveDir();
      if (!dir || await dir.requestPermission({ mode: 'readwrite' }) !== 'granted') { say('保存先のフォルダを使えませんでした。メニューの「保存先を決める」で選び直してください。'); return; }
      // この台本から保存したものでない同じ名前のファイルは、だまって上書きしない
      if (doc.savedAs !== name && await dir.getFileHandle(name).then(() => true, () => false)
        && !await ask(`「${dir.name}」に「${name}」がもうあります。上書きしますか？\n前の中身は元に戻せません。`, [{ label: 'やめる', value: false }, { label: '上書きする', value: true, primary: true }])) return;
    }
    busy('保存しています…', 0.5);
    await saveNow();
    const stamp = doc.updated;
    const file = new File([await packDoc(doc, vids || doc.versions.map(v => v.vid), title)], name, { type: 'application/octet-stream' });
    let done = true;
    if (dir) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(file); await w.close();
      if (title === doc.name) doc.savedAs = name; // この下の markFiled で保存する
      busy(false);
      toast(`「${dir.name}」に保存しました`);
    } else if (['share', 'place'].includes(st.saveTo) && navigator.canShare?.({ files: [file] })) {
      busy(false);
      try { await navigator.share({ files: [file] }); } catch (e) { done = e.name !== 'AbortError' && await offerFile(file); } // 時間がかかると、もう一度押さないと開けないことがある
    } else { busy(false); downloadFile(file); toast('ダウンロードしました'); }
    if (done && (!vids || doc.versions.every(v => vids.includes(v.vid)))) await markFiled(doc, stamp); // 前の版を入れなかったときは、保存済みにしない
  } catch (err) {
    busy(false);
    console.error(err);
    say('保存できませんでした。\n' + (err?.message || err));
  } finally { saving = false; }
}
$('saveBtn').onclick = $('mSave').onclick = () => { $('menu').hidden = true; saveFile(st.doc.name); };
$('mSaveAs').onclick = async () => {
  $('menu').hidden = true;
  const d = new Date(), n = st.doc.versions.length;
  const v = await ask(`新しい名前で、別のファイルとして保存します。開いている台本は、そのまま変わりません。${n > 1 ? `\nこの台本には ${n} つの版があります。前の版も入れますか？` : ''}`, [
    { label: 'やめる', value: null },
    ...(n > 1 ? [{ label: '今の版だけ', value: 'cur' }] : []),
    { label: n > 1 ? '全部の版' : '保存', value: 'all', primary: true },
  ], { input: `${st.doc.name}_${d.getMonth() + 1}-${d.getDate()}` });
  const title = $('dlgInput').value.trim().slice(0, 100);
  if (v && title) await saveFile(title, v === 'cur' ? [st.ver.vid] : null);
};

// ---- アプリを人に教える ----
const APP_URL = 'https://shimakatakensuke.github.io/daihon-note/';
const SHARE_PIN = '1234'; // むやみに広がらないための目かくし。公開しているプログラムを読めばわかるので、鍵にはならない
$('mPenTest').onclick = () => { $('menu').hidden = true; penTest(ask); };
$('mShareApp').onclick = async () => {
  $('menu').hidden = true;
  for (let msg = '暗証番号を入れてください。'; ; msg = '暗証番号が違います。もう一度入れてください。') {
    const pin = await ask(msg, [{ label: 'やめる', value: null }, { label: '開く', value: '__input', primary: true }], { input: '', numeric: true, secret: true });
    if (pin == null) return;
    if (pin.normalize('NFKC').trim() === SHARE_PIN) break;
  }
  const box = document.createElement('div'), qr = new Image(), url = document.createElement('p');
  box.className = 'share-app'; qr.src = 'qr.svg'; qr.alt = 'アプリを開くQRコード'; url.textContent = APP_URL;
  box.append(qr, url);
  const v = await ask('このアプリを人に教えます。カメラでQRコードを読んでもらうか、リンクを送ってください。\n教えるのはアプリだけです。あなたの台本や書き込みは送られません。', [
    { label: '閉じる', value: null },
    { label: 'リンクをコピー', value: 'copy', primary: !navigator.share },
    ...(navigator.share ? [{ label: 'リンクを送る', value: 'share', primary: true }] : []),
  ], { body: box });
  if (v === 'share') {
    try { await navigator.share({ title: 'ks_note', text: '台本に書き込めるアプリです。Safari で開いて「ホーム画面に追加」すると使いやすくなります。', url: APP_URL }); } catch (e) { if (e.name !== 'AbortError') console.error(e); }
  } else if (v === 'copy') {
    try { await navigator.clipboard.writeText(APP_URL); toast('コピーしました'); } catch (e) { say(APP_URL); }
  }
};

// できたファイルを共有シートかダウンロードで渡す → 渡せたか
// 題名や文は渡さない。iPad は、それを「テキスト」という別のファイルにして保存してしまう
async function offerFile(...files) {
  const canShare = navigator.canShare?.({ files });
  const v = await ask(files.length > 1 ? `${files.length} 個のファイルを渡せます。` : `「${files[0].name}」ができました。`, [
    { label: '閉じる', value: null },
    ...(canShare ? [{ label: '共有・ファイルに保存', value: 'share', primary: true }] : []),
    { label: 'ダウンロード', value: 'dl', primary: !canShare },
  ]);
  if (v === 'share') {
    try { await navigator.share({ files }); } catch (e) { if (e.name === 'AbortError') return false; files.forEach(downloadFile); }
  } else if (v === 'dl') files.forEach(downloadFile);
  return !!v;
}
function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

$('mVersions').onclick = async () => {
  $('menu').hidden = true;
  const box = document.createElement('div');
  const vs = [...st.doc.versions].reverse();
  for (const v of vs) {
    const row = document.createElement('div');
    row.className = 'ver-row' + (v.vid === st.ver.vid ? ' cur' : '');
    row.innerHTML = '<div><b></b><div class="sub" style="font-size:13px;color:var(--muted)"></div></div><div class="spacer"></div>';
    row.querySelector('b').textContent = v.label;
    row.querySelector('.sub').textContent = `${fmtDate(v.date)}・${v.pages}ページ${v.from ? '・前の版から書き込みを移した' : ''}`;
    if (v.vid !== st.ver.vid) {
      const o = document.createElement('button'); o.className = 'btn'; o.textContent = '表示';
      o.onclick = async () => { st.closeDlg(null); await saveNow(); openDoc(st.doc.id, v.vid); };
      const d = document.createElement('button'); d.className = 'btn'; d.textContent = '削除';
      d.onclick = async () => {
        st.closeDlg(null);
        const ok = await ask(`版「${v.label}」を削除します。この版の書き込みも消え、元に戻せません。`, [{ label: 'やめる', value: false }, { label: '削除する', value: true, primary: true }]);
        if (ok) { await db.deleteVersion(st.doc, v.vid); }
      };
      row.append(o, d);
    }
    box.appendChild(row);
  }
  ask('版の履歴（新しい順）', [{ label: '閉じる', value: null, primary: true }], { body: box });
};

// ---------------- 新しい稿へ移す ----------------
let rv = null;

$('newVersion').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  $('menu').hidden = true;
  if (!f) return;
  closeTextEdit();
  await saveNow();
  try {
    busy('新しい稿を読み込んでいます…', 0);
    const newBuf = await f.arrayBuffer();
    const newPdf = await openPdf(newBuf);
    busy('古い稿のページを調べています…', 0);
    const A = await mig.pageFeatures(st.pdf, p => busy(null, p));
    busy('新しい稿のページを調べています…', 0);
    const B = await mig.pageFeatures(newPdf, p => busy(null, p));
    // あとから入れたページは元の台本にないので、対応づけには使わず、そのまま引き継ぐ
    const script = A.map((_, i) => i).filter(i => !st.notes.ins.includes(i));
    const sim = mig.similarity(script.map(i => A[i]), B), m0 = mig.align(sim);
    const S = {}, match = new Array(A.length).fill(-1);
    script.forEach((i, k) => { S[i] = sim[k]; match[i] = m0[k]; });
    const rows = [];
    const oldIdx = st.notes.order.filter(i => st.notes.pages[i]?.length || st.notes.ins.includes(i));
    busy('書き込みの位置を合わせています…', 0);
    const grayCache = new Map();
    for (let k = 0; k < oldIdx.length; k++) {
      const oi = oldIdx[k];
      const row = { oi, target: match[oi], auto: match[oi], sim: match[oi] >= 0 ? S[oi][match[oi]] : null, items: st.notes.pages[oi] || [], ins: st.notes.ins.includes(oi) };
      if (row.target >= 0) await computeShifts(row, newPdf, grayCache);
      rows.push(row);
      busy(null, (k + 1) / oldIdx.length);
      await tick();
    }
    busy(false);
    rv = { newBuf, newPdf, name: stem(f.name), rows, S, match, grayCache, thumbs: new Map() };
    openReview();
  } catch (err) {
    busy(false);
    console.error(err);
    say('新しい稿を読み込めませんでした。\n' + (err?.message || err));
  }
};

async function gray(pdf, key, i, cache) {
  const k = key + i;
  if (!cache.has(k)) cache.set(k, await mig.grayPage(pdf, i));
  // 使い終わった画像はため込みすぎない
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return cache.get(k);
}

async function computeShifts(row, newPdf, cache) {
  const A = await gray(st.pdf, 'o', row.oi, cache);
  const B = await gray(newPdf, 'n', row.target, cache);
  row.groups = mig.pageShifts(A, B, row.items);
  row.low = row.sim != null && row.sim < 0.45; // ページの見た目が大きく違う
  rowWarn(row);
}
// まだ確かめていない、自信のない所が残っているか
function rowWarn(row) {
  row.warn = (row.groups || []).some(g => (g.warn || row.low) && !g.ok && !g.cut);
}

function movedItems(row) {
  const out = [], warnBoxes = [], away = []; // away: 別のページへ移すもの [{ to, items, box }]
  for (const g of row.groups || []) {
    if (g.cut) continue;
    const to = destOf(row, g), list = [], box = { x: g.box.x + g.dx, y: g.box.y + g.dy, w: g.box.w, h: g.box.h }, warn = g.warn && !g.ok;
    for (const it of g.items) {
      const c = ink.clone([it])[0];
      ink.moveItem(c, g.dx, g.dy);
      list.push(c);
    }
    if (to !== row.target) away.push({ to, items: list, box: warn ? box : null });
    else { out.push(...list); if (warn) warnBoxes.push(box); }
  }
  return { out, warnBoxes, away };
}

function openReview() {
  show('review');  const list = $('rvList');
  list.textContent = '';
  const nNew = rv.newPdf.numPages;
  rv.io?.disconnect();
  rv.io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { fillRow(e.target); rv.io.unobserve(e.target); } }), { root: list, rootMargin: '200px' });
  for (const row of rv.rows) {
    const r = document.createElement('div');
    r.className = 'rv-row';
    r.innerHTML = `
      <div class="rv-side"><div class="cap"><b>古い稿 ${posOf(row.oi) + 1}枚目</b><span>書き込み ${row.items.length}</span></div><div class="rv-thumb old"></div></div>
      <div class="rv-mid">→<input class="rv-target" type="number" min="1" max="${nNew}" inputmode="numeric" aria-label="移す先のページ"><span class="chip"></span></div>
      <div class="rv-side"><div class="cap"><b class="tcap"></b><span class="why"></span></div><div class="rv-thumb new"></div></div>`;
    row.el = r;
    const inp = r.querySelector('.rv-target');
    inp.value = row.target >= 0 ? row.target + 1 : '';
    inp.placeholder = 'なし';
    inp.onchange = async () => {
      const v = parseInt(inp.value, 10);
      row.target = v >= 1 && v <= nNew ? v - 1 : -1;
      inp.value = row.target >= 0 ? row.target + 1 : '';
      row.sim = row.target >= 0 ? rv.S[row.oi]?.[row.target] ?? null : null;
      row.manual = row.target !== row.auto;
      if (row.target >= 0) { busy('位置を合わせています…', 0.5); await computeShifts(row, rv.newPdf, rv.grayCache); busy(false); }
      else row.groups = null;
      if (row.manual) { row.low = false; rowWarn(row); }
      fillRow(r, true);
      summary();
    };
    r._row = row;
    // 絵を押すと、押した所にいちばん近い書き込みから、大きく見比べる
    for (const [sel, side] of [['.rv-thumb.old', 'old'], ['.rv-thumb.new', 'new']]) r.querySelector(sel).onclick = async e => {
      if (row.target < 0) { say(row.ins ? 'あとから入れたページなので、そのまま引き継ぎます。' : '移す先がありません。まん中の枠に、新しい稿の何枚目かを入れると見比べられます。'); return; }
      const s = side === 'old' ? st.sizes[row.oi] : (await rv.newPdf.getPage(row.target + 1)).getViewport({ scale: 1 }), w = s.w || s.width, h = s.h || s.height;
      const q = e.currentTarget?.getBoundingClientRect() || r.querySelector(sel).getBoundingClientRect(), k = Math.min(q.width / w, q.height / h);
      const x = (e.clientX - q.left - (q.width - w * k) / 2) / k, y = (e.clientY - q.top - (q.height - h * k) / 2) / k;
      const steps = checkSteps(), d = v => { const b = v.g.box, [dx, dy] = side === 'new' ? [v.g.dx, v.g.dy] : [0, 0]; return Math.hypot(Math.max(0, b.x + dx - x, x - b.x - b.w - dx), Math.max(0, b.y + dy - y, y - b.y - b.h - dy)); };
      let best = -1;
      steps.forEach((v, i) => { if (v.row === row && (best < 0 || d(v) < d(steps[best]))) best = i; });
      if (best >= 0) startCheck(steps, best);
    };
    list.appendChild(r);
    rowStatus(row);
    rv.io.observe(r);
  }
  summary();
}

function rowStatus(row) {
  const r = row.el;
  const keep = row.target < 0 && row.ins, none = row.target < 0 && !keep;
  r.classList.toggle('none', none);
  r.classList.toggle('warn', !none && !!row.warn);
  const chip = r.querySelector('.chip');
  chip.className = 'chip' + (none ? ' none' : row.warn ? ' warn' : '');
  chip.textContent = keep ? '入れたページ' : none ? '移す先なし' : row.warn ? '要確認' : row.manual ? '手で指定' : '自動';
  r.querySelector('.tcap').textContent = keep ? 'そのまま引き継ぐ' : none ? (rv && $('rvAppend').checked ? '最後に付ける' : '移さない') : `新しい稿 ${row.target + 1}枚目`;
  const moved = (row.groups || []).filter(g => !g.cut && Math.hypot(g.dx, g.dy) > 2).length;
  const cuts = (row.groups || []).filter(g => g.cut).length, gone = (row.groups || []).filter(g => !g.cut && destOf(row, g) !== row.target).length;
  r.querySelector('.why').textContent = none ? '' : [moved ? `位置を合わせた ${moved} か所` : '', gone ? `別のページへ ${gone} か所` : '', cuts ? `切り取り ${cuts} か所` : '', row.warn ? '枠の中を確認' : ''].filter(Boolean).join('・');
  r.hidden = $('rvOnlyWarn').checked && !none && !row.warn;
}

function summary() {
  const n = rv.rows.length;
  const none = rv.rows.filter(r => r.target < 0 && !r.ins).length, kept = rv.rows.filter(r => r.target < 0 && r.ins).length;
  const warn = rv.rows.filter(r => r.target >= 0 && r.warn).length;
  $('rvSummary').innerHTML = `<span>書き込みのあるページ <b>${n - kept}</b></span>${kept ? `<span>入れたページ <b>${kept}</b></span>` : ''}<span>自動で移せる <b>${n - none - warn - kept}</b></span><span style="color:var(--warn)">要確認 <b>${warn}</b></span><span style="color:#ff8a8e">移す先なし <b>${none}</b></span><span style="color:var(--muted)">古い稿 ${st.pdf.numPages}ページ → 新しい稿 ${rv.newPdf.numPages}ページ</span>`;
  rv.rows.forEach(rowStatus);
  const left = checkSteps(true).length;
  $('rvCheck').hidden = !left;
  $('rvCheck').textContent = `要確認を順に見る（${left}か所）`;
}
// 見比べる順番：ページの順、ページの中は上から
function checkSteps(only) {
  return rv.rows.filter(r => r.target >= 0).flatMap(row => [...(row.groups || [])].sort((a, b) => a.box.y - b.box.y).filter(g => !only || ((g.warn || row.low) && !g.ok && !g.cut)).map(g => ({ row, g })));
}
function startCheck(steps, at) {
  const pages = new Map(), edited = new Set();
  openCompare({
    nNew: rv.newPdf.numPages,
    oldName: row => `${posOf(row.oi) + 1}枚目`,
    ink: row => row.items,
    page(side, i) { // 大きくしても読めるように細かく描く。直前の数ページだけ覚えておく
      const key = side + i, old = pages.get(key);
      if (old) { pages.delete(key); pages.set(key, old); return old; }
      const p = (async () => {
        const page = await (side === 'old' ? st.pdf : rv.newPdf).getPage(i + 1), { width: w, height: h } = page.getViewport({ scale: 1 });
        return { w, h, canvas: await renderPage(page, document.createElement('canvas'), Math.min(4, Math.sqrt(7e6 / (w * h))), side === 'old' ? !st.ver.hide : true) };
      })();
      pages.set(key, p);
      p.catch(() => pages.delete(key));
      while (pages.size > 4) { const [k, v] = pages.entries().next().value; pages.delete(k); v.then(o => { if (!o.canvas.isConnected) o.canvas.width = o.canvas.height = 0; }).catch(() => {}); }
      return p;
    },
    async shift(row, g, to) {
      const r = mig.findShift(await gray(st.pdf, 'o', row.oi, rv.grayCache), await gray(rv.newPdf, 'n', to, rv.grayCache), g.box);
      return r && r.score >= 0.55 ? [r.dx, r.dy] : [0, 0];
    },
    changed(row) { edited.add(row); rowWarn(row); },
    busy: on => (on ? busy('ページを描いています…', 0.5) : busy(false)),
    toast: t => toast(t, 1500),
    close() {
      for (const p of pages.values()) p.then(o => { o.canvas.width = o.canvas.height = 0; }).catch(() => {});
      if (!rv) return;
      for (const row of edited) fillRow(row.el, true).catch(console.error);
      summary();
    },
  }, steps, at);
}
$('rvCheck').onclick = () => { const s = checkSteps(true); if (s.length) startCheck(s, 0); };

async function thumb(pdf, key, i) {
  const k = key + i;
  if (!rv.thumbs.has(k)) {
    rv.thumbs.set(k, (async () => {
      const page = await pdf.getPage(i + 1);
      const vp = page.getViewport({ scale: 1 });
      const c = await renderPage(page, document.createElement('canvas'), 520 / vp.width, key === 'o' ? !st.ver.hide : true);
      const u = c.toDataURL('image/jpeg', 0.72);
      c.width = c.height = 0;
      return u;
    })());
  }
  return rv.thumbs.get(k);
}

async function fillRow(r, again) {
  const row = r._row;
  rowStatus(row);
  const oldBox = r.querySelector('.rv-thumb.old');
  if (!again || !oldBox.childElementCount) {
    const s = st.sizes[row.oi];
    oldBox.innerHTML = '<img alt="">';
    oldBox.querySelector('img').src = await thumb(st.pdf, 'o', row.oi);
    const svg = ink.el('svg', { viewBox: `0 0 ${s.w} ${s.h}` });
    ink.drawSvg(svg, row.items, false);
    oldBox.appendChild(svg);
  }
  const nb = r.querySelector('.rv-thumb.new');
  nb.textContent = '';
  if (row.target < 0) return;
  const vp = (await rv.newPdf.getPage(row.target + 1)).getViewport({ scale: 1 });
  nb.innerHTML = '<img alt="">';
  nb.querySelector('img').src = await thumb(rv.newPdf, 'n', row.target);
  const svg = ink.el('svg', { viewBox: `0 0 ${vp.width} ${vp.height}` });
  const { out, warnBoxes } = movedItems(row);
  ink.drawSvg(svg, out, false);
  for (const b of warnBoxes) svg.appendChild(ink.el('rect', { x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10, fill: 'none', stroke: '#f0a020', 'stroke-width': 3, 'stroke-dasharray': '6 4' }));
  nb.appendChild(svg);
}

$('rvOnlyWarn').onchange = () => rv.rows.forEach(rowStatus);
$('rvAppend').onchange = () => rv.rows.forEach(rowStatus);
$('rvCancel').onclick = () => { rv.io?.disconnect(); rv.newPdf.destroy(); rv = null; show('viewer'); };

$('rvApply').onclick = async () => {
  try {
    busy('新しい版を作っています…', 0.1);
    const pages = {};
    const warn = {};
    const orphans = [], cuts = [];
    for (const row of rv.rows) {
      if (row.target >= 0) {
        const { out, warnBoxes, away } = movedItems(row);
        for (const it of out) it.id = db.uid();
        for (const v of away) {
          (pages[v.to] ||= []).push(...v.items.map(it => ({ ...it, id: db.uid() })));
          if (v.box) (warn[v.to] ||= []).push(v.box);
        }
        for (const g of row.groups || []) if (g.cut) cuts.push({ items: g.items, from: `前の稿 ${pLabel(row.oi)}` });
        (pages[row.target] ||= []).push(...out);
        // ページの中身が大きく変わっているときは、書き込み全体を枠で囲んで知らせる
        if (row.warn && !warnBoxes.length && out.length) warnBoxes.push(ink.unionBox(out));
        if (warnBoxes.length) (warn[row.target] ||= []).push(...warnBoxes);
      } else orphans.push(row);
    }
    let buf = rv.newBuf;
    const extra = [], ins = [], placed = new Map(), tail = new Map();
    const keepRows = orphans.filter(r => r.ins || $('rvAppend').checked);
    if (keepRows.length) {
      busy('移す先がないページを最後に付けています…', 0.4);
      buf = await appendPages(rv.newBuf, st.buf, keepRows.map(r => r.oi), st.ver.hide);
      keepRows.forEach((row, k) => {
        const idx = rv.newPdf.numPages + k;
        pages[idx] = ink.clone(row.items).map(it => ({ ...it, id: db.uid() }));
        if (row.ins) { ins.push(idx); placed.set(row.oi, idx); } else { extra.push(idx); tail.set(row.oi, idx); }
      });
    }
    // 入れたページは、前にあったページの移り先の後ろへ置く
    const order = Array.from({ length: rv.newPdf.numPages }, (_, i) => i);
    const to = new Map(rv.match.map((t, oi) => [oi, t]));
    for (const row of rv.rows) to.set(row.oi, row.target);
    let last = -1;
    for (const oi of st.notes.order) {
      if (placed.has(oi)) { order.splice(order.indexOf(last) + 1, 0, placed.get(oi)); last = placed.get(oi); }
      else if (to.get(oi) >= 0) last = to.get(oi);
    }
    order.push(...extra);
    for (const [oi, i] of [...placed, ...tail]) to.set(oi, i);
    const moved = moveToc(st.notes.toc, st.notes.order, to);
    busy('保存しています…', 0.8);
    const vid = db.uid();
    const now = Date.now();
    const pdfCheck = await openPdf(buf);
    const nPages = pdfCheck.numPages;
    pdfCheck.destroy();
    await db.putPdf(vid, buf);
    await db.putNotes(vid, { pages, extra, warn, ins, order, toc: moved.toc });
    st.doc.versions.push({ vid, label: rv.name, date: now, pages: nPages, hide: false, from: st.ver.vid });
    st.doc.current = vid;
    touched(st.doc);
    await db.putDoc(st.doc);
    if (cuts.length) await shelf.addAll(cuts);
    const nWarn = Object.values(warn).reduce((a, b) => a + b.length, 0);
    rv.io?.disconnect(); rv.newPdf.destroy(); rv = null;
    busy(false);
    await openDoc(st.doc.id);
    say(`新しい稿に書き込みを移しました。${nWarn ? `\nオレンジの点線の枠（${nWarn} か所）は位置が合っているか確かめてください。書き込みを直すか「選択」で動かすと枠は消えます。` : ''}${cuts.length ? `\n切り取った ${cuts.length} か所は、上の帯の切り取りリストから置けます。` : ''}${ins.length ? `\nあとから入れたページ（${ins.length} ページ）も引き継ぎました。` : ''}${moved.near ? `\n目次の ${moved.near} 項目は、元のページが新しい稿にないので、すぐ前のページに付けました。` : ''}${extra.length ? `\n移す先がなかった ${extra.length} ページは最後に付けました。` : ''}\n前の版はメニューの「版の履歴」から見られます。`);
  } catch (err) {
    busy(false);
    console.error(err);
    say('移せませんでした。\n' + (err?.message || err));
  }
};

// ---------------- 写真・ファイルを入れる ----------------
// 大きな写真は縮めてから貼る（保存できる量と動作の軽さのため）
// page: 1ページにするとき。字が読めるように細かく残し、すきまは白にする
async function imageSrc(file, page) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const m = new Image(); m.onload = () => res(m); m.onerror = () => rej(new Error('この画像は開けませんでした。JPEG か PNG を使ってください。')); m.src = url; });
    const iw = img.naturalWidth || 800, ih = img.naturalHeight || 600, k = Math.min(1, (page === true ? 2800 : page || 1800) / Math.max(iw, ih));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, c.width, c.height);
    let src = !page && /png|svg|gif|webp/.test(file.type) ? c.toDataURL('image/png') : ''; // 透明を残す
    if (!src || src.length > 2e6) {
      x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      src = c.toDataURL('image/jpeg', 0.85);
    }
    const out = { src, r: c.height / c.width };
    c.width = c.height = 0;
    return out;
  } finally { URL.revokeObjectURL(url); }
}
async function placeImage(file) {
  busy('画像を読み込んでいます…', 0.5);
  const { src, r } = await imageSrc(file);
  busy(false);
  const i = currentPage(), s = st.sizes[i], [cx, cy] = viewCenter(i);
  const w = Math.min(s.w * 0.4, s.h * 0.6 / r), h = w * r;
  st.tool = 'select';
  addItems(i, [{ t: 'i', id: db.uid(), x: Math.max(0, Math.min(s.w - w, cx - w / 2)), y: Math.max(0, Math.min(s.h - h, cy - h / 2)), w, h, src, ph: 1 }]);
}
// 選んだ画像と PDF を、選んだ順に新しいページとして追加。from: どのページの後ろか（null なら今のページ）、list: ページ一覧から
const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name), isPic = f => f.type.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name);
async function addPages(files, from, list) {
  $('menu').hidden = true;
  if (!files.length || adding) return;
  adding = true;
  closeTextEdit();
  const bad = [];
  try {
    busy('ファイルを読み込んでいます…', 0);
    let buf = null, n = 0;
    // 今の台本より幅の広いページを追加すると、ほかのページが縮んで見えるので、幅は合わせる
    const boxW = Math.max(...st.sizes.map(s => s.w)), boxH = Math.max(boxW, ...st.sizes.map(s => s.h)), added = {};
    for (const [k, f] of files.entries()) {
      busy(null, k / files.length * 0.7);
      try {
        if (await isBundle(f)) { bad.push(`${f.name}：保存した台本です。「ファイルから読み込む」で開いてください`); continue; }
        if (!isPdf(f) && !isPic(f)) { bad.push(`${f.name}：PDF と画像だけ入れられます。Word などは PDF に書き出してください`); continue; }
        let one, pages = 1, ink = {};
        if (isPdf(f)) {
          one = await f.arrayBuffer();
          const pdf = await openPdf(one);
          pages = pdf.numPages;
          ink = await importNotes(pdf, () => { /* 進み具合はファイルごとに出す */ });
          pdf.destroy();
        } else { const { src, r } = await imageSrc(f, true); one = await imagePdf(src, r, boxW, boxH); }
        buf = buf ? await appendPages(buf, one, Array.from({ length: pages }, (_, v) => v), false) : one;
        for (const v in ink) added[n + +v] = ink[v];
        n += pages;
      } catch (err) { console.error(err); bad.push(`${f.name}：開けませんでした`); }
    }
    busy(false);
    if (n) {
      const last = st.notes.order.at(-1);
      let at = from ?? currentPage();
      if (at !== last) at = await ask(`${n}ページを追加します。どこに入れますか？\n順番は「ページ一覧」であとから変えられます。`, [{ label: 'やめる', value: null }, { label: 'いちばん後ろ', value: last }, { label: `${list ? '選んでいる' : '今の'}ページ（${pLabel(at)}）の後ろ`, value: at, primary: true }]);
      if (at != null) {
        busy('ページを追加しています…', 0.8);
        const base = st.sizes.length;
        await insertPages(buf, n, added, at);
        if (list) { ovFrom = base; showOverview(base); }
        toast(`${n}ページ追加しました`, 1600);
      }
    }
    if (bad.length) say('入れられなかったファイルがあります。\n' + bad.join('\n'));
  } catch (err) {
    busy(false);
    console.error(err);
    say('ページを追加できませんでした。\n' + (err?.message || err));
  }
  adding = false;
}
// PDF の n ページを、at ページの後ろに入れる
async function insertPages(add, n, added, at) {
  await saveNow();
  const base = st.sizes.length, { undo, redo, zoom } = st;
  const idxs = Array.from({ length: n }, (_, k) => k);
  const buf = await appendPages(st.buf, add, idxs, true);
  const notes = { ...st.notes, pages: { ...st.notes.pages }, ins: [...st.notes.ins, ...idxs.map(k => base + k)], order: [...st.notes.order] };
  for (const k in added) notes.pages[base + +k] = added[k];
  notes.order.splice(posOf(at) + 1, 0, ...idxs.map(k => base + k));
  await db.putPdfNotes(st.ver.vid, buf, notes);
  st.ver.pages = base + n;
  touched(st.doc);
  await db.putDoc(st.doc);
  await openDoc(st.doc.id, null, base);
  // 前からあるページの番号は変わらないので、「元に戻す」は続けて使える
  Object.assign(st, { undo, redo });
  updateUndo();
  if (st.zoom !== zoom) { setZoom(zoom); scrollToPage(base); }
}
let adding = false;
async function addBlank(size, paper, at) {
  if (adding) return; // 続けて押しても1ページずつ
  adding = true;
  closeTextEdit();
  try {
    busy('ページを追加しています…', 0.4);
    await insertPages(await blankPdf(...size, paper), 1, {}, at);
  } catch (err) {
    busy(false);
    console.error(err);
    say('ページを追加できませんでした。\n' + (err?.message || err));
  }
  adding = false;
}
$('mBlank').onclick = async () => {
  $('menu').hidden = true;
  const at = currentPage();
  const pick = await askPaper(`今のページ（${pLabel(at)}）の後ろに、ページを追加します。紙を選んで、向きを押してください。`, st.doc.paper || 'plain');
  if (!pick) return;
  if (st.doc.kind === 'note') st.doc.paper = pick.paper; // 次に「＋ ページを追加」を押したときも同じ紙にする
  await addBlank(pick.size, pick.paper, at);
};
$('addPhoto').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  $('menu').hidden = true;
  if (!f) return;
  closeTextEdit();
  try {
    if (isPic(f)) await placeImage(f);
    else say('貼れるのは画像です。PDF は「画像・PDFをページとして追加」から入れてください。');
  } catch (err) {
    busy(false);
    console.error(err);
    say('写真を貼れませんでした。\n' + (err?.message || err));
  }
};
let addTo = null; // ノートのいちばん下のボタンから選んだとき、足す場所
$('addFile').onclick = e => { if (e.isTrusted) addTo = null; };
$('addFile').onchange = e => { const fs = [...e.target.files], at = addTo; e.target.value = ''; addTo = null; addPages(fs, at); };
$('ovAdd').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; addPages(fs, ovFrom, true); };

// ---------------- ページ一覧 ----------------
function showOverview(current = currentPage()) {
  closeTextEdit(); clearSel();
  show('overview');
  openOverview({
    order: st.notes.order, current, size: i => st.sizes[i],
    label(i, order) { const v = st.nums ? pageNames(st.nums, order).get(i) : { n: 1, t: order.indexOf(i) + 1 }; return v.n ? `p.${v.t}` : v.t; },
    badge: i => [st.doc.kind !== 'note' && st.notes.ins.includes(i) && '入れたページ', st.notes.extra?.includes(i) && '移す先なし'].filter(Boolean).join('・'),
    async fill(i, box) {
      const pdf = st.pdf;
      if (!st.thumbs.has(i)) {
        st.thumbs.set(i, (async () => {
          const tmp = await renderPage(await pdf.getPage(i + 1), document.createElement('canvas'), 320 / st.sizes[i].w, !st.ver.hide), c = document.createElement('canvas');
          paint(c, tmp, st.paperCol);
          tmp.width = tmp.height = 0;
          const u = c.toDataURL('image/jpeg', 0.75);
          c.width = c.height = 0;
          return u;
        })());
      }
      const img = document.createElement('img');
      img.draggable = false;
      try { img.src = await st.thumbs.get(i); } catch (e) { st.thumbs.delete(i); return; }
      if (pdf !== st.pdf) return;
      const svg = ink.el('svg', { class: 'ink', viewBox: `0 0 ${st.sizes[i].w} ${st.sizes[i].h}` });
      ink.drawSvg(svg, st.notes.pages[i] || []);
      box.replaceChildren(img, svg);
    },
    canRemove: i => st.notes.ins.includes(i) && st.sizes.length > 1,
    onOrder(order) { st.notes.order = order; scheduleSave(); },
    onOpen: hideOverview,
    async onRemove(i) {
      const ok = await ask(`このページ（${pLabel(i)}）を外します。書き込み${st.notes.toc?.some(e => e.i === i) ? 'と、このページの目次' : ''}も消え、元に戻せません。`, [{ label: 'やめる', value: false }, { label: '外す', value: true, primary: true }]);
      if (!ok) return;
      try {
        busy('ページを外しています…', 0.4);
        await saveNow();
        const buf = await removePage(st.buf, i), n = st.notes;
        const shift = list => (list || []).filter(v => v !== i).map(v => (v > i ? v - 1 : v));
        const keys = o => Object.fromEntries(Object.entries(o || {}).filter(([k]) => +k !== i).map(([k, v]) => [+k > i ? k - 1 : +k, v]));
        const near = n.order[Math.max(0, posOf(i) - 1)];
        const key = k => { const [p, y] = k.split('_').map(Number); return p === i ? null : `${p > i ? p - 1 : p}_${y}`; };
        const on = n.on && { ...n.on, fix: Object.fromEntries(Object.entries(n.on.fix || {}).map(([k, v]) => [key(k), v]).filter(([k]) => k)), sh: (n.on.sh || []).map(e => ({ ...e, k: key(e.k) })).filter(e => e.k) };
        await db.putPdfNotes(st.ver.vid, buf, { ...n, on, pages: keys(n.pages), warn: keys(n.warn), extra: shift(n.extra), ins: shift(n.ins), order: shift(n.order), toc: (n.toc || []).filter(e => e.i !== i).map(e => ({ ...e, i: e.i > i ? e.i - 1 : e.i })) });
        st.ver.pages--;
        touched(st.doc);
        await db.putDoc(st.doc);
        await openDoc(st.doc.id);
        showOverview(near === i ? st.notes.order[0] : near > i ? near - 1 : near);
      } catch (err) {
        busy(false);
        console.error(err);
        say('ページを外せませんでした。\n' + (err?.message || err));
      }
    },
  });
}
let ovFrom = 0;
function hideOverview(i) {
  closeOverview();
  show('viewer');
  applyOrder();
  for (const k of renumberQ()) drawPage(k);
  layout();
  scrollToPage(i);
  updatePageInd();
  rerenderVisible();
}
$('ovBtn').onclick = () => { ovFrom = currentPage(); showOverview(ovFrom); };
$('ovClose').onclick = () => hideOverview(st.pageEls[ovFrom] ? ovFrom : st.notes.order[0]);

const icon = d => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

// ---------------- Q（きっかけ） ----------------
function dropAt(cx, cy) {
  const page = document.elementFromPoint(cx, cy)?.closest('.page');
  if (!page) return null;
  closeTextEdit();
  const i = +page.dataset.i, [x, y] = toPage({ clientX: cx, clientY: cy }, i);
  return { i, x, y };
}
const NUM_BASE = 12.6; // 100% のときの Q と番号の大きさ（pt）
function dropNum(cx, cy, size) {
  const at = dropAt(cx, cy);
  if (at) addItems(at.i, [{ t: 'n', a: 1, id: db.uid(), x: +at.x.toFixed(2), y: +at.y.toFixed(2), n: '1', c: st.hues.pen, s: NUM_BASE * size }]);
}
function dropQ(cx, cy, size) {
  const at = dropAt(cx, cy);
  if (at) addItems(at.i, [{ t: 'n', q: 1, id: db.uid(), x: +at.x.toFixed(2), y: +at.y.toFixed(2), n: 'Q', c: st.hues.pen, s: NUM_BASE * size, m: '', ms: '' }]);
}
// 小数点の Q：すぐ前の Q に合わせて .1〜.9 を出し、選んだ番号を置く。あとから Q が増減したら、整数の部分だけ合わせる（cue.renumber）
function dropDec(cx, cy, size) {
  const at = dropAt(cx, cy);
  if (!at) return;
  const it = { t: 'n', id: db.uid(), x: +at.x.toFixed(2), y: +at.y.toFixed(2), n: 'Q0.1', c: st.hues.pen, s: NUM_BASE * size, m: '', ms: '' };
  openDec(at.i, it, n => addItems(at.i, [{ ...it, n }]));
}
function openDec(i, it, put) {
  const base = cue.baseAt(st.notes.pages, st.notes.order, i, it), grid = document.createElement('div');
  const used = new Set(Object.values(st.notes.pages).flat().filter(v => v.id !== it.id && cue.isDec(v)).map(v => v.n));
  grid.className = 'pop-dec';
  for (let k = 1; k <= 9; k++) {
    const b = document.createElement('button'), n = `Q${base}.${k}`;
    b.className = 'btn'; b.textContent = n;
    if (used.has(n)) { b.classList.add('used'); b.append(Object.assign(document.createElement('small'), { textContent: '使用中' })); }
    b.onclick = () => { closePop(); put(n); };
    grid.append(b);
  }
  const p = st.pageEls[i].getBoundingClientRect(), k = pageScale(i), b = ink.bbox(it);
  const r = new DOMRect(p.left + b.x * k, p.top + b.y * k, b.w * k, b.h * k), pop = $('pop');
  openPop({ getBoundingClientRect: () => r }, '入れる番号を選ぶ', grid);
  if (r.bottom + 10 + pop.offsetHeight > innerHeight - 10) pop.style.top = `${Math.max(10, r.top - 10 - pop.offsetHeight)}px`; // 下に入らなければ上に出す
}
// 置いた小数点の Q の番号を選び直す
function changeDec(i, it) {
  openDec(i, it, n => {
    const before = ink.clone(items(i)), now = items(i).find(v => v.id === it.id);
    if (!now || now.n === n) return;
    now.n = n;
    commit(i, before);
    drawPage(i);
  });
}

// 囲み：落とした所の数字や言葉を見つけて、今選んでいる色で囲む
const markCol = () => st.color;
async function dropMark(cx, cy) {
  const at = dropAt(cx, cy);
  if (!at) return;
  const { i, x, y } = at, page = await st.pdf.getPage(i + 1), c = document.createElement('canvas');
  let b = null;
  try {
    await renderPage(page, c, 3, false);
    b = findWords(c, 3, await pageTexts(i).catch(() => []), items(i), x, y);
  } catch (e) { console.error(e); } finally { c.width = c.height = 0; }
  if (!b) { b = { x: x - 25, y: y - 9, w: 50, h: 18 }; toast('文字が見つからないので、ここに置きました', 1800); }
  const it = { t: 'b', id: db.uid(), c: markCol() }, before = ink.clone(items(i)), under = items(i).findLastIndex(v => v.t === 'i') + 1;
  for (const k of ['x', 'y', 'w', 'h']) it[k] = +b[k].toFixed(2);
  items(i).splice(under, 0, it); // 手書きや番号の下に敷く
  commit(i, before);
  setSel(i, new Set([it.id]));
}

let ql = null; // 開いている Qリストの行: [{ q, i, near, print, inp }]
// all: 空白に見えるものも残す（文字情報が壊れた PDF では、空白に見えても字があることがある）
async function pageTexts(i, all) {
  const page = await st.pdf.getPage(i + 1), vp = page.getViewport({ scale: 1 });
  return (await page.getTextContent({ disableNormalization: !!all })).items.filter(t => (all ? t.str : t.str?.trim())).map(t => {
    const [x, y] = vp.convertToViewportPoint(t.transform[4], t.transform[5]), h = t.height || Math.hypot(t.transform[2], t.transform[3]);
    return { s: t.str, x, y: y - h, w: t.width, h };
  });
}
async function openQlist() {
  $('menu').hidden = true;
  closeTextEdit(); clearSel();
  const rows = [];
  for (const i of st.notes.order) {
    const qs = cue.sortQ(items(i));
    if (!qs.length) continue;
    const near = cue.nearby(items(i));
    let texts = [];
    try { texts = await pageTexts(i); } catch (e) { console.error(e); }
    const bad = cue.garbled(texts);
    // 映像と音は、いちばん近い Q の行に出す
    const play = new Map();
    for (const m of items(i)) {
      if (m.t !== 'i' || !(m.f || m.u)) continue;
      let to = null, bd = 90;
      for (const q of qs) { const a = ink.bbox(q), d = cue.gap(m, a) + Math.abs(m.y + m.h / 2 - a.y - a.h / 2) * 0.3; if (d < bd) { bd = d; to = q.id; } }
      if (to) play.set(to, [...(play.get(to) || []), m]);
    }
    for (const q of qs) {
      const p = cue.printedNear(q, texts);
      // 文字情報が壊れた PDF では、印刷も絵として読む（scan）
      rows.push({ q, i, near: near.get(q.id), play: play.get(q.id) || [], print: bad ? '' : p?.text || '', scan: bad && p ? p.lines : null });
    }
  }
  if (!rows.length) { say('Qがまだありません。\n右上の「記号」を出し、「Q」を台本の置きたい場所へドラッグしてください。'); return; }
  ql = rows;
  show('qlist');
  const box = $('qRows');
  box.textContent = '';
  setTimeout(() => markPlaying(), 0);
  for (const r of rows) {
    const d = document.createElement('div');
    d.className = 'q-row';
    d.innerHTML = '<button class="q-go"><span></span><small></small></button><div class="q-ink"></div><input type="text" placeholder="言葉を書く"><div><div class="q-print"></div></div>';
    d.querySelector('.q-go span').textContent = r.q.n;
    d.querySelector('.q-go small').textContent = pLabel(r.i);
    d.querySelector('.q-go').onclick = () => { closeQlist(); scrollToPage(r.i); };
    r.printEl = d.querySelector('.q-print');
    for (const m of r.play) {
      const b = document.createElement('button');
      b.className = 'btn q-play';
      b.textContent = `${m.ln ? '↗' : m.ft === 'a' ? '♪' : '▶'} ${m.f ? m.fn : m.ln || 'リンク'}${m.ta || m.tb ? `（${clock(m.ta || 0)}〜${m.tb ? clock(m.tb) : ''}）` : ''}`;
      b.dataset.m = m.id;
      b.onclick = () => openMedia(m);
      r.printEl.after(b);
    }
    r.printEl.textContent = r.print ? `台本：${r.print}` : '';
    const show = [...r.near.strokes, ...r.near.texts];
    if (show.length) {
      const b = ink.unionBox(show), svg = ink.el('svg', { class: 'ink', viewBox: `${b.x - 2} ${b.y - 2} ${b.w + 4} ${b.h + 4}` });
      ink.drawSvg(svg, show, false);
      d.querySelector('.q-ink').appendChild(svg);
    } else d.querySelector('.q-ink').style.visibility = 'hidden';
    r.inp = d.querySelector('input');
    r.inp.value = r.q.m || '';
    r.inp.onchange = () => { r.q.m = r.inp.value.trim(); r.q.ms = 'edit'; scheduleSave(); learn(r).catch(console.error); };
    box.appendChild(d);
  }
  const saved = await ocrSaved();
  $('qHint').textContent = saved ? '読み取りは間違えることがあります。直した言葉は、次から同じ字を見つけると自動で使います。'
    : '「手書きを読み取る」を押すと、Qの近くの手書きを文字にします。初回だけ約30MBを読み込みます（Wi-Fiがおすすめ）。書いた内容は外に送りません。';
  if (saved && ql === rows) readQlist();
}
// 直した言葉を、字の形と一緒に覚える（短い言葉だけ）。言葉が2つ以上あるときは、空白で区切った数が同じなら1つずつ覚える
const shapeable = ss => (ss.length && ss.length <= 14 ? shapeOf(ss) : null);
async function learn(r) {
  const ws = r.near.words, typed = r.near.texts.length;
  const vs = ws.length === 1 ? [r.q.m] : r.q.m.split(/\s+/);
  if (typed || vs.length !== ws.length) return;
  let list = await db.getWords();
  ws.forEach((ss, k) => {
    const p = vs[k] && shapeable(ss);
    if (!p) return;
    list = list.filter(w => !(w.n === ss.length && shapeDist(w.p, p) < 0.02));
    list.push({ v: vs[k], n: ss.length, p });
  });
  await db.putWords(list.slice(-300));
  // 表のほかの行にも同じ字があれば、直した言葉に置き換える
  const learned = list.slice(-ws.length);
  const same = (ql || []).filter(o => o !== r && o.q.ms !== 'edit' && o.near.words.some(ss => recall(learned, ss) != null));
  for (const o of same) o.q.ms = '';
  if (same.length) await readQlist();
}
// 覚えた字の中から、いちばん似たもの
function recall(words, ss) {
  const p = shapeable(ss);
  let v = null, d = 0.035;
  if (p) for (const w of words) if (Math.abs(w.n - ss.length) <= 1) { const e = shapeDist(w.p, p); if (e < d) { d = e; v = w.v; } }
  return v;
}
// 手書きの四角で文字を入れる。直した字は、Qリストと同じ所に覚える
const writeText = opt => askWrite({
  ...opt,
  recall: async ss => recall(await db.getWords(), ss),
  learn(ss, v) {
    const p = shapeable(ss);
    if (p) db.getWords().then(l => db.putWords([...l.filter(w => !(w.n === ss.length && shapeDist(w.p, p) < 0.02)), { v, n: ss.length, p }].slice(-300))).catch(console.error);
  },
});
let reading = false;
async function readQlist() {
  if (reading) return;
  reading = true;
  const rows = ql;
  const prep = async () => {
    if (ready) return;
    busy('読み取りの準備をしています…（初回だけ時間がかかります）', 0);
    await loadOcr(f => busy(null, f));
    ready = true;
  };
  try {
    const words = await db.getWords();
    let k = 0, page = null;
    for (const r of rows) {
      const sign = cue.inkSign(r.near), typed = r.near.texts.map(t => t.v.trim()).join(' ');
      const want = sign + typed;
      if (r.q.ms !== 'edit' && r.q.ms !== want.slice(0, 60)) {
        const out = [typed];
        for (const ss of r.near.words) {
          let v = recall(words, ss);
          if (v == null) {
            await prep();
            busy(`手書きを読み取っています…（${r.q.n}）`, k / rows.length);
            await tick();
            v = await readInk(ss);
          }
          out.push(v);
        }
        const text = out.filter(Boolean).join(' ');
        if (ql !== rows) break;
        if (r.q.ms !== 'edit') { r.q.m = text; r.q.ms = want.slice(0, 60); r.inp.value = text; }
      }
      if (r.scan) {
        const key = `${st.ver.vid}:${r.i}:${r.scan.map(l => `${Math.round(l.x)},${Math.round(l.y)}`).join(';')}`;
        if (!scanned.has(key)) {
          await prep();
          busy(`台本の文字を読み取っています…（${r.q.n}）`, k / rows.length);
          await tick();
          if (page?.i !== r.i) page = { i: r.i, c: await renderPage(await st.pdf.getPage(r.i + 1), document.createElement('canvas'), 3, false) };
          const t = [];
          for (const l of r.scan) t.push(await readPrint(page.c, { x: l.x * 3, y: l.y * 3, w: l.w * 3, h: l.h * 3 }));
          scanned.set(key, t.join(''));
        }
        r.print = scanned.get(key); r.scan = null;
        r.printEl.textContent = r.print ? `台本：${r.print}` : '';
      }
      k++;
    }
    scheduleSave();
  } catch (err) {
    console.error(err);
    busy(false);
    say('読み取れませんでした。\n' + (err?.message || err));
  }
  busy(false);
  reading = false;
}
let ready = false;
const scanned = new Map(); // 絵から読んだ印刷の言葉（開いている間だけ覚える）
function closeQlist() { if (document.activeElement?.blur) document.activeElement.blur(); ql = null; $('qRows').textContent = ''; show('viewer'); rerenderVisible(); }
const qTable = () => [['Q', 'ページ', '言葉', '台本の印刷'], ...ql.map(r => [r.q.n, pageName(r.i).t, r.inp.value.trim(), r.print])];
$('mQlist').onclick = openQlist;
$('qRead').onclick = readQlist;
$('qClose').onclick = closeQlist;
$('qCopy').onclick = async () => {
  const t = qTable().map(r => r.map(v => v.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
  try { await navigator.clipboard.writeText(t); say('Qリストをコピーしました。Excel やスプレッドシート、メモに貼り付けられます。'); } catch (e) { say('コピーできませんでした。「CSVで保存」を使ってください。'); }
};
$('qCsv').onclick = () => {
  const t = '\ufeff' + qTable().map(r => r.map(v => `"${v.replace(/"/g, '""')}"`).join(',')).join('\r\n');
  offerFile(new File([t], `${st.doc.name}_Qリスト.csv`, { type: 'text/csv' }));
};

// ---------------- 映像（四角に入れる） ----------------
async function dropMedia(cx, cy, video) {
  const at = dropAt(cx, cy);
  if (!at) return;
  const { i, x, y } = at, s = st.sizes[i];
  const old = [...items(i)].reverse().find(it => it.t === 'i' && it.ph && it.ft !== 'a' && !it.ln && ink.hit(it, x, y, 0));
  const others = items(i).filter(it => it.t === 'i' && it.ph);
  // 新しく置く場所。台本の四角が空いていればその中、埋まっていれば、前に置いたものに重ならない近くの場所
  let box = null, like = old; // like: 大きさをそろえる相手
  if (!old) {
    const c = await renderPage(await st.pdf.getPage(i + 1), document.createElement('canvas'), 2, false);
    box = findBox(c, 2, x, y);
    c.width = c.height = 0;
    if (box && others.some(o => overlaps(box, o))) { like = box; box = null; }
  }
  box ||= freeBox(s, x, y, others, ...(like ? [like.w, like.h] : []));
  let swap = false; // すでにある映像の上に置いたとき、それと入れ替えるか（ふつうは別に置く）
  const body = document.createElement('div');
  body.className = 'choices';
  const pick = (label, accept, kind) => {
    const l = document.createElement('label'), f = document.createElement('input');
    l.className = 'btn'; f.type = 'file'; f.accept = accept; f.hidden = true;
    l.append(label, f);
    f.onchange = () => { if (f.files[0]) st.closeDlg({ kind, file: f.files[0] }); };
    body.appendChild(l);
  };
  const act = (label, kind) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.onclick = () => st.closeDlg({ kind }); body.appendChild(b); };
  if (video) {
    pick('動画を選ぶ（iPad・クラウドのファイル）', 'video/*', 'video');
    act('リンクを入れる（YouTube など）', 'link');
  } else pick('静止画を選ぶ（写真・スクショ）', 'image/*', 'image');
  if (old) {
    const seg = document.createElement('div'), extra = [];
    seg.className = 'seg';
    const sw = [['別に置く', false], ['前のものと入れ替える', true]].map(([label, v]) => {
      const b = document.createElement('button');
      b.className = 'btn'; b.textContent = label;
      b.onclick = () => { swap = v; show2(); };
      seg.appendChild(b);
      return [b, v];
    });
    const show2 = () => { for (const [b, v] of sw) { b.classList.toggle('on', v === swap); b.setAttribute('aria-pressed', v === swap); } for (const b of extra) b.hidden = !swap; };
    body.prepend(seg);
    const more = (label, kind) => { act(label, kind); extra.push(body.lastChild); };
    if (video) more(old.u ? 'リンクだけ変える（絵は残す）' : '今の絵にリンクを付ける', 'relink');
    if (video && old.u) more('リンクを外す（絵は残す）', 'unlink');
    if (video && old.f) more('動画を外す（絵は残す）', 'unfile');
    show2();
  }
  const r = await ask(old ? '前に置いた映像と重なっています。' : video ? 'ここに動画を入れます。' : 'ここに静止画を入れます。', [{ label: 'やめる', value: null }], { body });
  if (!r) return;
  try {
    const base = swap ? old : null;
    if (base) box = { x: base.x, y: base.y, w: base.w, h: base.h };
    let pic = null, u, file = null; // 新しい絵や動画に、前のもののリンクや動画を引き継がない
    if (r.kind === 'image') { busy('画像を読み込んでいます…', 0.5); pic = await imageSrc(r.file); busy(false); }
    else if (r.kind === 'video') {
      const v = await pickFrame(r.file, box.h / box.w);
      if (!v) return;
      pic = v.pic;
      if (v.keep) { file = await keepMedia(r.file, 'v'); if (!file) return; }
    } else if (r.kind === 'link' || r.kind === 'relink') {
      const v = await ask('リンクを貼り付けてください。\nYouTube・Vimeo・Googleドライブの動画は、このアプリの中で再生できます。', [{ label: 'やめる', value: null }, { label: '決定', value: '__input', primary: true }], { input: base?.u || '' });
      if (v == null || !v.trim()) return;
      u = toUrl(v);
      if (!u) { say('リンクとして読めませんでした。https:// で始まるものを貼り付けてください。'); return; }
      if (r.kind === 'link') { busy('リンクを入れています…', 0.5); pic = await linkImage(u, box.h / box.w); busy(false); }
    }
    if (!pic && !base) return;
    const before = ink.clone(items(i));
    const it = base ? { ...base, id: db.uid() } : { t: 'i', id: db.uid(), ph: 1 };
    if (pic) Object.assign(it, fitIn(box, pic.r), { src: pic.src });
    if (u) it.u = u; else delete it.u;
    for (const k of ['f', 'ft', 'fn', 'fz']) if (file) it[k] = file[k]; else delete it[k];
    for (const k of ['ta', 'tb', 'mk', 'mn']) delete it[k]; // 始まりと終わりと覚えた位置は、前の動画のもの
    // 入れ替えは同じ重なり順のまま。新しいものは、先に書いた手書きの下に敷く。ただし、ほかの絵の下には隠さない
    const list = items(i), under = list.findLastIndex(v => v.t === 'i' && overlaps(it, v, 0)) + 1;
    st.notes.pages[i] = base ? list.map(v => (v.id === base.id ? it : v)) : [...list.slice(0, under), it, ...list.slice(under)];
    clearSel();
    drawPage(i);
    commit(i, before);
    if (file) toast('▶ の長押しで、始まりと終わりを決められます', 2600);
  } catch (err) {
    busy(false);
    console.error(err);
    say('入れられませんでした。\n' + (err?.message || err));
  }
}
// 動画を見ながら、貼る場面を選ぶ
async function pickFrame(file, ratio) {
  const url = URL.createObjectURL(file), v = document.createElement('video');
  Object.assign(v, { className: 'clip', controls: true, playsInline: true, muted: true, preload: 'auto', src: url });
  v.setAttribute('playsinline', '');
  let bad = false;
  v.onerror = () => { bad = true; st.closeDlg(false); };
  try {
    const ok = await ask(`台本に出す場面で止めてください。\n${st.copyMedia ? `「動画も入れる」を選ぶと、ネットがなくても台本の上で再生できます（${sizeText(file.size)} を使います）。` : '「動画も入れる」を選ぶと、台本の上で再生できます。コピーはしないので、元の動画は台本と同じフォルダに置いておいてください。'}`,
      [{ label: 'やめる', value: false }, { label: '場面の絵だけ', value: 'pic' }, { label: '動画も入れる', value: 'keep', primary: true }], { body: v });
    if (bad) throw new Error('この動画は開けませんでした。スクショを撮って、「静止画」のアイコンから入れてください。');
    if (!ok) return null;
    if (v.readyState < 2 || !v.videoWidth) {
      if (ok === 'keep') return { keep: true, pic: card('▶ 動画', file.name, ratio) };
      throw new Error('動画の場面がまだ出ていません。少し再生して、場面が見えてから押してください。');
    }
    return { keep: ok === 'keep', pic: shot(v, v.videoWidth, v.videoHeight) };
  } finally { v.onerror = null; v.pause(); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); } // load() で前の動画を手放す（iPad は同時に開ける数が少ない）
}
// ---- 取り込んだ動画と音 ----
// 押した瞬間に再生できるよう、台本を開いたときに用意しておく（iPad は、押してから読みに行くと再生を止めることがある）
const mediaUrls = new Map();
async function addMediaUrl(id) {
  if (mediaUrls.has(id)) return;
  const m = await db.getMedia(id);
  if (m) mediaUrls.set(id, URL.createObjectURL(m.blob));
}
function dropMediaUrl(id) { const u = mediaUrls.get(id); if (u) { URL.revokeObjectURL(u); mediaUrls.delete(id); } }
async function loadMediaUrls() {
  stopSound(); closePlayer();
  const ids = new Set(Object.values(st.notes.pages).flat().map(it => it.f).filter(Boolean));
  for (const [id, url] of mediaUrls) if (!ids.has(id) && !st.clip?.items.some(it => it.f === id)) { URL.revokeObjectURL(url); mediaUrls.delete(id); }
  for (const id of ids) await addMediaUrl(id);
}
// ふつうはコピーせず、選んだファイルをそのまま使う（アプリを閉じると、次は選び直し）。メニューの設定で、アプリの中にコピーを残せる
async function keepMedia(file, ft) {
  const id = db.uid();
  return await storeMedia([id], file) ? { f: id, ft, fn: file.name.slice(0, 200), fz: file.size } : null;
}
async function storeMedia(ids, file) {
  const type = mediaType(file), need = file.size * ids.length;
  if (!type) { say(`「${file.name}」は再生できない形式です。\n動画は MP4・MOV、音は MP3・M4A・WAV などを使ってください。`); return false; }
  if (!st.copyMedia) {
    for (const id of ids) { dropMediaUrl(id); db.holdMedia(id, file.slice(0, file.size, type), file.name); await addMediaUrl(id); }
    return true;
  }
  const { quota, usage } = await navigator.storage?.estimate?.().catch(() => ({})) || {};
  if (quota && need > quota - usage) { say(`空きが足りません（「${file.name}」は ${sizeText(file.size)}）。短く切るか、リンクにしてください。`); return false; }
  busy(`取り込んでいます…（${sizeText(file.size)}）`, 0.5);
  try {
    db.persist();
    for (const id of ids) {
      dropMediaUrl(id);
      await db.putMedia(id, file.slice(0, file.size, type), file.name);
      await addMediaUrl(id);
    }
    return true;
  } catch (err) {
    console.error(err);
    throw new Error(err?.name === 'QuotaExceededError' ? '空きが足りず、取り込めませんでした。短く切るか、リンクにしてください。' : 'ファイルを取り込めませんでした。' + (err?.message || ''));
  } finally { busy(false); }
}

// ---- 動画・音のファイル（保存した台本のファイルには入らないので、別に渡して、受け取った側でつなぐ） ----
const sameName = (a, b) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
// 選ばれたファイルが、どの動画・音のものか。名前で決め、同じ名前が複数あるときは大きさで見分ける。名前が変わっていても、大きさが同じなら同じものとみなす
function matchMedia(list, file) {
  const named = list.filter(m => sameName(m.fn, file.name)), exact = named.filter(m => m.fz === file.size);
  if (exact.length) return exact;
  if (named.length) return new Set(named.map(m => m.fz)).size === 1 ? named : [];
  return list.filter(m => m.fz === file.size);
}
// fresh: 古いコピーがあっても、選んだフォルダの中のものを使う（元の動画を差し替えたとき、新しいほうが出るように）
async function mediaDialog(msg, files, fresh) {
  await saveNow();
  for (;;) {
    const list = await usedMedia(st.doc.versions.map(v => v.vid));
    if (files && fresh && !st.copyMedia) for (const m of list) { m.had = m.have; m.have = false; }
    const lack = list.filter(m => !m.have);
    if (!list.length) { say('この台本には、取り込んだ動画や音はありません。'); return; }
    if (files && !lack.length) { toast('動画・音は、もう全部そろっています', 1800); return; }
    let r = files && { files };
    const dir = fresh && !!files; // フォルダの中の関係ないファイルは、いちいち知らせない
    files = null; fresh = false;
    if (!r) {
      const body = document.createElement('div'), rows = document.createElement('div');
      body.className = 'choices'; rows.className = 'media-list';
      const pick = (label, only, cls, folder) => {
        const l = document.createElement('label'), f = document.createElement('input');
        l.className = cls; f.type = 'file'; f.hidden = true; f.multiple = !only; f.webkitdirectory = !!folder;
        // accept は付けない。audio/* を付けると、iPad で音のファイルが薄くなって選べないことがある。種類は選んだあとに確かめる
        l.append(label, f);
        f.onchange = () => { const got = visible(f.files); if (got.length) st.closeDlg({ files: got, only, folder }); };
        return l;
      };
      const hint = document.createElement('small');
      hint.textContent = 'フォルダを選ぶ画面では、中のファイルは押せません。フォルダを開いて、そのまま「開く」を押してください。';
      body.append(pick('フォルダを選ぶ', null, 'btn primary', true), hint, pick('ファイルをまとめて選ぶ（zip も）', null, 'btn'));
      for (const m of lack) {
        const row = document.createElement('div'), name = document.createElement('span');
        name.textContent = `${m.ft === 'a' ? '♪' : '▶'} ${m.fn || '（名前なし）'}`;
        row.append(name, pick('選ぶ', m, 'btn'));
        rows.append(row);
      }
      body.append(rows);
      r = await ask(msg || `${lack.length} 個の動画・音が、まだ選ばれていません。`, [{ label: 'あとで', value: null }], { body });
      if (!r) return;
    }
    try {
      const { got, n, rest } = await linkMedia(lack, r.files, r.only);
      if (!got) return;
      for (const m of lack) m.have ||= !!m.had; // フォルダになくても、前のコピーがあれば使える
      if (lack.every(m => m.have)) { toast('動画・音がそろいました', 1800); return; }
      msg = `${n ? `${n} 個つながりました。` : 'つながるものがありませんでした。'}${rest.length && !dir && !r.folder ? `\n名前が合わなかったファイル：${rest.slice(0, 8).join('、')}${rest.length > 8 ? ' ほか' : ''}` : ''}\n残りは、下の「選ぶ」から1つずつ選んでください。`;
    } catch (err) { busy(false); console.error(err); say(err?.message || String(err)); return; }
  }
}
// 選ばれたファイル（zip の中身も）を、足りない動画・音 lack につなぐ
const ZIP_LIST = 'media.json', base = name => name.split('/').pop();
async function linkMedia(lack, files, only) {
  const all = [], rest = [];
  for (const file of files) {
    if (!await isZip(file)) { if (only || mediaType(file)) all.push({ name: file.name, read: () => file }); continue; }
    const inside = await readZip(file), list = inside.find(v => v.name === ZIP_LIST);
    let ids = {};
    if (list) try { ids = JSON.parse(await (await list.read()).text()); } catch (e) { /* 一覧が読めなければ、名前で合わせる */ }
    for (const v of inside) if (v !== list && mediaType({ name: v.name, type: '' })) all.push({ ...v, ids: Array.isArray(ids?.[v.name]) ? ids[v.name] : null });
  }
  // 名前が合うものを先に（大きさだけ同じ別のファイルを、先につながないように）
  const fits = v => (v.ids || lack.some(m => sameName(m.fn, base(v.name))) ? 0 : 1);
  all.sort((a, b) => fits(a) - fits(b));
  let n = 0;
  for (const { name, read, ids } of all) {
    const need = lack.filter(m => !m.have);
    if (!need.length) break;
    let hit = only ? [only] : ids ? need.filter(m => ids.includes(m.f)) : null;
    if (hit && !hit.length) continue;
    const raw = await read(), file = raw instanceof File ? raw : new File([raw], base(name), { type: mediaType({ name, type: '' }) || '' });
    hit ||= matchMedia(need, file);
    if (!hit.length) { rest.push(file.name); continue; }
    if (!await storeMedia(hit.map(m => m.f), file)) return { got: false };
    for (const m of hit) m.have = true;
    if (only) only.have = true;
    n += hit.length;
  }
  return { got: true, n, rest };
}
// まとめて zip で書き出す：台本（.ks）、動画・音（全部の版）、今の版の静止画
$('mZip').onclick = async () => {
  $('menu').hidden = true;
  closeTextEdit();
  try {
    await saveNow();
    const vids = st.doc.versions.map(v => v.vid), media = await usedMedia(vids), lack = media.filter(m => !m.have);
    if (lack.length) {
      const names = [...new Set(lack.map(m => m.fn || '（名前なし）'))];
      const v = await ask(`次の動画・音は、まだ選ばれていないので zip に入りません。\n${names.slice(0, 8).join('、')}${names.length > 8 ? ' ほか' : ''}`, [
        { label: 'やめる', value: null }, { label: 'ないまま書き出す', value: 'go' }, { label: '動画・音を選ぶ', value: 'pick', primary: true }]);
      if (v === 'pick') { await mediaDialog('zip に入れる動画・音を選んでください。そろったら、もう一度「まとめて zip で書き出す」を押してください。'); return; }
      if (!v) return;
    }
    busy('zip を作っています…', 0);
    const doc = st.doc, stamp = doc.updated, ks = safeName(`${doc.name}.ks`);
    const files = [{ name: ks, blob: await packDoc(doc, vids) }], ids = {}, used = new Set([ZIP_LIST, ks]), seen = new Map();
    const free = name => { let k = 1, v = name; const [, a, b] = /^(.*?)(\.\w+)?$/s.exec(name); while (used.has(v)) v = `${a} (${++k})${b || ''}`; used.add(v); return v; };
    for (const m of media) {
      if (!m.have) continue;
      const { blob } = await db.getMedia(m.f), key = `${m.fn}\n${blob.size}`;
      let name = seen.get(key); // 同じものを2か所で使っていても1つだけ
      if (!name) { name = free((m.fn || (m.ft === 'a' ? '音' : '動画')).replace(/[\\/:*?"<>|]/g, '_')); seen.set(key, name); files.push({ name, blob }); ids[name] = []; }
      ids[name].push(m.f);
    }
    for (const f of [...times.linked(), ...plans.linked()]) files.push({ name: free(f.name.replace(/[\\/:*?"<>|]/g, '_')), blob: f.blob });
    const pics = new Set();
    for (const i of st.notes.order) for (const it of items(i)) {
      if (it.t !== 'i' || !it.ph || it.f || it.u || pics.has(it.src)) continue;
      pics.add(it.src);
      files.push({ name: free(`静止画/${pLabel(i)}.${it.src.startsWith('data:image/png') ? 'png' : 'jpg'}`), blob: await (await fetch(it.src)).blob() });
    }
    const zip = await makeZip([...files, { name: ZIP_LIST, blob: new Blob([JSON.stringify(ids)]) }], p => busy(null, p));
    busy(false);
    if (await offerFile(new File([zip], safeName(`${doc.name}.zip`), { type: 'application/zip' }))) await markFiled(doc, stamp);
  } catch (err) { busy(false); console.error(err); say('zip を作れませんでした。\n' + (err?.message || err)); }
};
const sound = new Audio();
let playing = null, soundOut = null; // 再生中の音（書き込みの id）と、止める位置（秒）
function markPlaying(root = document) {
  for (const n of root.querySelectorAll('.media-open[data-m], .q-play[data-m]')) n.classList.toggle('playing', n.dataset.m === playing);
}
function stopSound() { if (playing == null) return; playing = null; sound.pause(); markPlaying(); }
sound.onended = stopSound;
// 終わりの位置に来たら止める
function watchSound() {
  if (playing == null || soundOut == null) return;
  if (sound.currentTime >= soundOut) stopSound(); else requestAnimationFrame(watchSound);
}
sound.ontimeupdate = () => { if (playing != null && soundOut != null && sound.currentTime >= soundOut) stopSound(); }; // 画面が隠れている間
// 頭出し。読み込む前に決めた位置から始まらないブラウザのために、読み込めたときにも合わせる
function cueAt(a, t) {
  a.currentTime = t;
  a.onloadedmetadata = () => { a.onloadedmetadata = null; if (Math.abs(a.currentTime - t) > 0.3) a.currentTime = t; };
}
function findItem(id) {
  for (const [i, list] of Object.entries(st.notes.pages)) { const it = list.find(v => v.id === id); if (it) return { i: +i, it }; }
  return null;
}
// from: 覚えた位置。鳴っている途中なら、止めずにそこへ飛ぶ
function toggleSound(it, from) {
  const out = from != null && it.tb != null && from >= it.tb - 0.05 ? null : it.tb ?? null; // 決めた終わりより後の位置を選んだときは、最後まで
  if (playing === it.id) {
    if (from == null) { stopSound(); return; }
    if (sound.readyState) sound.currentTime = from; else cueAt(sound, from);
    const idle = soundOut == null;
    soundOut = out;
    if (idle) watchSound();
    return;
  }
  stopSound(); closeSoundEdit();
  const url = mediaUrls.get(it.f);
  if (!url) { mediaDialog(`「${it.fn || '音'}」は、まだ選ばれていません。\n入っているフォルダかファイルを選ぶと再生できます。`); return; }
  inline?.v.pause();
  playing = it.id;
  sound.onloadedmetadata = null;
  sound.src = url;
  if (from ?? it.ta) cueAt(sound, from ?? it.ta); // 覚えた位置か、決めた始まりから（決めていなければ頭から）
  soundOut = out;
  sound.play().catch(err => {
    if (err?.name === 'AbortError' || playing !== it.id) return; // 止めた・別の音に替えた
    stopSound();
    console.error(err);
    say('この音は再生できませんでした。MP3 か M4A に変えて試してください。');
  });
  markPlaying();
  watchSound();
}

// ---- 動画・音の始まりと終わり（▶ の長押しで開く） ----
const clock = t => `${Math.floor(t / 60)}:${(Math.floor(t % 60 * 10) / 10).toFixed(1).padStart(4, '0')}`;
let soundEdit = false; // 音の画面を開いているか
// いつも見えていて、ペンでもつかめるスクロールバー（iPad のものは消えてしまい、つかめない）。list を包んで返す
function withBar(list) {
  const box = document.createElement('div'), bar = document.createElement('div'), thumb = document.createElement('i');
  box.className = 'sb'; bar.className = 'sb-bar'; bar.setAttribute('aria-hidden', 'true'); bar.append(thumb); box.append(list, bar);
  const sizes = () => { const H = bar.clientHeight, all = list.scrollHeight, h = Math.max(36, H * list.clientHeight / (all || 1)); return { H, h: Math.min(H, h), far: all - list.clientHeight }; };
  const show = () => { const { H, h, far } = sizes(); bar.classList.toggle('none', far < 2); thumb.style.height = `${far < 2 ? H : h}px`; thumb.style.transform = `translateY(${far < 2 ? 0 : list.scrollTop / far * (H - h)}px)`; };
  let grab = null; // { id, dy }
  const move = e => { const { H, h, far } = sizes(); if (H > h) list.scrollTop = (e.clientY - bar.getBoundingClientRect().top - grab.dy) / (H - h) * far; };
  bar.onpointerdown = e => {
    if (e.button || grab) return;
    e.preventDefault();
    const t = thumb.getBoundingClientRect(), on = e.clientY >= t.top && e.clientY <= t.bottom;
    grab = { id: e.pointerId, dy: on ? e.clientY - t.top : t.height / 2 };
    try { bar.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
    bar.classList.add('on');
    if (!on) move(e);
  };
  bar.onpointermove = e => { if (grab?.id === e.pointerId) move(e); };
  bar.onpointerup = bar.onpointercancel = e => { if (grab?.id === e.pointerId) { grab = null; bar.classList.remove('on'); } };
  bar.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  list.addEventListener('scroll', show, { passive: true });
  new ResizeObserver(show).observe(list);
  new MutationObserver(show).observe(list, { childList: true });
  return box;
}

// 左上の窓の右側の「言葉」。登録した言葉を、左の番号の行へドラッグすると名前になる。全部の台本で共通
function wordsBox(setName) {
  const box = document.createElement('div'), head = document.createElement('div'), list = document.createElement('div'), add = document.createElement('button'), edit = document.createElement('button');
  let words = [], editing = false;
  box.className = 'words'; head.className = 'words-head'; list.className = 'words-list';
  add.className = edit.className = 'btn'; add.textContent = '＋ 言葉'; add.setAttribute('aria-label', '言葉を登録する');
  const rowAt = (x, y) => document.elementFromPoint(x, y)?.closest('.mark-row');
  // 縦に動かしたら一覧のスクロール、横に動かすか少し押し続けたらドラッグ。ペンはいつもドラッグ
  const dragOn = (c, w) => {
    let wait = null, held = false;
    const start = e => {
      wait = null; held = true;
      const ghost = document.createElement('div');
      ghost.className = 'word-ghost'; ghost.textContent = w;
      let row = null;
      const over = ev => { const r = rowAt(ev.clientX, ev.clientY); if (r !== row) { row?.classList.remove('over'); r?.classList.add('over'); row = r; } };
      const off = () => { row?.classList.remove('over'); held = false; for (const n of ['pointerup', 'pointercancel']) c.removeEventListener(n, off); c.removeEventListener('pointermove', over); };
      c.addEventListener('pointermove', over);
      startDrag({ button: 0, pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, preventDefault() {} }, c, ghost, (x, y) => {
        const r = rowAt(x, y);
        if (r) setName([...r.parentNode.children].indexOf(r), w);
        else if (document.elementFromPoint(x, y)?.closest('#player')) toast('左の番号の行へドラッグしてください', 1600);
        else wordDrop.drop(w, x, y); // 台本の上なら、文字として置く
      }, '#fff');
      for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, off);
      over(e);
    };
    const drop = () => { if (wait) { clearTimeout(wait.t); wait = null; return true; } return false; };
    c.addEventListener('pointerdown', e => {
      if (e.button || editing || held) return;
      if (e.pointerType !== 'touch') { e.preventDefault(); start(e); return; }
      wait = { id: e.pointerId, x: e.clientX, y: e.clientY, t: setTimeout(() => start(e), 250) };
    });
    c.addEventListener('pointermove', e => {
      if (!wait || e.pointerId !== wait.id) return;
      const dx = Math.abs(e.clientX - wait.x), dy = Math.abs(e.clientY - wait.y);
      if (Math.hypot(dx, dy) < 6) return;
      drop();
      if (dx > dy * 0.8 || list.scrollHeight <= list.clientHeight) start(e);
    });
    c.addEventListener('pointerup', () => { if (drop()) toast('左の番号の行へドラッグしてください', 1600); });
    c.addEventListener('pointercancel', drop);
    let t0 = null;
    c.addEventListener('touchstart', e => { t0 = e.touches[0]; }, { passive: true });
    c.addEventListener('touchmove', e => { // 横へ動かし始めたら、スクロールに取られないようにする
      const t = e.touches[0], pen = t.touchType === 'stylus';
      if (held || pen || list.scrollHeight <= list.clientHeight || (t0 && Math.abs(t.clientX - t0.clientX) > Math.abs(t.clientY - t0.clientY) * 0.8)) e.preventDefault();
    }, { passive: false });
  };
  const draw = () => {
    edit.textContent = editing ? '完了' : '整理'; edit.hidden = !words.length;
    if (!words.length) { const p = document.createElement('p'); p.textContent = 'よく使う名前を登録すると、ここに並びます。'; list.replaceChildren(p); return; }
    list.replaceChildren(...words.map(w => {
      const c = document.createElement('div'), s = document.createElement('span');
      c.className = 'word'; s.textContent = w; c.append(s);
      if (editing) {
        const x = document.createElement('button');
        x.textContent = '×'; x.setAttribute('aria-label', `「${w}」を消す`);
        x.onclick = () => { words = words.filter(v => v !== w); if (!words.length) editing = false; keep(); };
        c.append(x);
      } else dragOn(c, w);
      return c;
    }));
  };
  const keep = () => { draw(); db.putNames(words).catch(err => { console.error(err); say('言葉を保存できませんでした。'); }); };
  add.onclick = async () => {
    const pen = document.createElement('button');
    pen.className = 'btn write-open'; pen.textContent = '✎ 手で書いて入れる';
    pen.onclick = async () => { const v = await writeText({ title: '登録する言葉', value: $('dlgInput').value, next: '次の言葉', join: '、', max: 1000 }); if (v != null) $('dlgInput').value = v; };
    const v = await ask('登録する言葉を入れてください。\n「、」で区切ると、まとめて登録できます。\n登録した言葉は、どの台本でも使えます。', [{ label: 'やめる', value: null }, { label: '登録する', value: '__input', primary: true }], { input: '', body: pen });
    if (!v) return;
    const more = v.split(/[、,，\n]/).map(s => s.trim().slice(0, 60)).filter(Boolean), old = words.length;
    words = [...new Set([...words, ...more])].slice(0, 300);
    keep();
    if (words.length > old) list.scrollTop = list.scrollHeight;
  };
  edit.onclick = () => { editing = !editing; draw(); };
  head.append(add, edit); box.append(head, withBar(list));
  draw();
  db.getNames().then(l => { words = [...new Set([...l, ...words])]; draw(); }).catch(console.error);
  return box;
}

// 左上の窓の「覚えた位置」。a: 動画か音、jump(t): その位置から再生
let marksUI = null; // { draw }
function marksPanel(id, a, jump) {
  const box = document.createElement('div'), list = document.createElement('div'), opts = document.createElement('div');
  const btn = (text, fn, label) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; if (label) b.setAttribute('aria-label', label); b.onclick = fn; return b; };
  const cur = () => findItem(id)?.it || {};
  const pair = (key, off, on) => {
    const d = document.createElement('div'), set = v => () => { const f = findItem(id); if (!f || !!f.it[key] === v) return; const before = ink.clone(items(f.i)); if (v) f.it[key] = 1; else delete f.it[key]; drawPage(f.i); commit(f.i, before); };
    d.className = 'seg'; d.append(btn(off, set(false)), btn(on, set(true)));
    d.show = () => [...d.children].forEach((b, k) => { const v = !!cur()[key] === !!k; b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); });
    return d;
  };
  const names = pair('mn', '番号で表示', '名前で表示');
  const change = (n, m) => editMarks(id, l => l.map((o, k) => (k === n ? { ...o, ...m } : o)));
  const order = btn('時間の順に並べ直す', () => editMarks(id, l => [...l].sort((p, q) => p.t - q.t)));
  let was = null;
  const draw = () => {
    const mk = cur().mk || [], key = JSON.stringify([mk.length, mk.map(m => m.t)]);
    names.show();
    opts.hidden = all.disabled = !mk.length;
    order.hidden = mk.every((m, n) => !n || mk[n - 1].t <= m.t);
    if (key !== was) {
      const y = list.scrollTop, more = was !== null && mk.length > JSON.parse(was)[0];
      was = key;
      list.replaceChildren(...mk.map((m, n) => {
        const r = document.createElement('div'), t = document.createElement('b'), inp = document.createElement('input');
        const nudge = d => () => { const v = Math.max(0, Math.round((cur().mk[n].t + d) * 100) / 100); a.pause(); a.currentTime = v; change(n, { t: v }); };
        r.className = 'mark-row'; t.textContent = clock(m.t);
        inp.placeholder = '名前'; inp.maxLength = 60; inp.setAttribute('aria-label', `${n + 1}番の名前`);
        inp.onchange = () => change(n, { n: inp.value.trim() || undefined });
        inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) inp.blur(); };
        r.append(btn(String(n + 1), () => jump(cur().mk[n].t), `${n + 1}番から再生`), inp, btn('✎', async () => { const v = await writeText({ title: `${n + 1}番の名前`, value: cur().mk?.[n]?.n || '' }); if (v == null || cur().mk?.[n]?.t !== m.t) return; change(n, { n: v || undefined }); inp.value = v; }, `${n + 1}番の名前を手で書く`), btn('−', nudge(-0.1), '0.1秒前へ'), t, btn('＋', nudge(0.1), '0.1秒後へ'), btn('×', () => editMarks(id, l => l.filter((_, k) => k !== n)), `${n + 1}番を消す`));
        r.firstChild.classList.add('primary');
        return r;
      }));
      if (!mk.length) { const p = document.createElement('p'); p.textContent = '覚えた位置が、ここに並びます。'; list.append(p); }
      list.scrollTop = more ? list.scrollHeight : y; // 覚えたばかりのものが見えるように
    }
    [...list.querySelectorAll('.mark-row')].forEach((r, n) => { const inp = r.querySelector('input'); if (document.activeElement !== inp) inp.value = mk[n].n || ''; });
  };
  box.className = 'marks'; list.className = 'mark-list';
  const foot = document.createElement('div');
  opts.className = 'mark-opts'; opts.append(names); foot.className = 'mark-foot'; foot.append(order, opts);
  const cols = document.createElement('div'), left = document.createElement('div');
  cols.className = 'mark-cols'; left.className = 'mark-left';
  // 名前をまとめて台本へドラッグすると、文字で並ぶ
  const all = btn('全部を台本へ', e => { if (!e.detail) toast('ここから台本までドラッグしてください', 1800); });
  all.classList.add('mark-all'); all.prepend('⠿ '); all.setAttribute('aria-label', '名前を全部、台本へドラッグして文字で並べる');
  all.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  all.addEventListener('pointerdown', e => {
    if (e.button || all.disabled) return;
    const marks = (cur().mk || []).map(m => ({ ...m })), ghost = document.createElement('div');
    ghost.className = 'cal-ghost'; ghost.style.fontSize = `${wordDrop.size()}px`;
    ghost.textContent = markLabel(marks[0], 0, st.lay.kind) + (marks.length > 1 ? ` ほか${marks.length - 1}個` : '');
    // 動かしはじめたら窓を隠して、下の台本にも置けるようにする。隠した窓は、置いたあと「決定」で閉じ、やめたら戻す
    const win = $('player');
    let dx = 0, moved = false, placed = false;
    startDrag(e, all, ghost, (x, y) => { if (moved && document.elementFromPoint(x, y)?.closest('.page')) placed = dropMarks(marks, x, y, dx); else toast('ここから台本までドラッグしてください', 1800); }, wordDrop.color());
    dx = ghost.offsetWidth / 2 - 4;
    const move = v => { if (moved || v.pointerId !== e.pointerId || Math.hypot(v.clientX - e.clientX, v.clientY - e.clientY) < 8) return; moved = true; a.pause(); win.classList.add('away'); };
    const end = v => {
      if (v.pointerId !== e.pointerId) return;
      all.removeEventListener('pointermove', move);
      for (const n of ['pointerup', 'pointercancel']) all.removeEventListener(n, end);
      if (!placed) win.classList.remove('away');
    };
    all.addEventListener('pointermove', move);
    for (const n of ['pointerup', 'pointercancel']) all.addEventListener(n, end); // startDrag の後に入れるので、置いたあとに動く
  });
  const acts = document.createElement('div');
  acts.className = 'mark-acts'; acts.append(btn('＋ 位置を覚える', () => addMark(id, a.currentTime), 'この位置を覚える'), all);
  left.append(acts, withBar(list));
  cols.append(left, wordsBox((n, w) => { change(n, { n: w }); const inp = list.children[n]?.querySelector('input'); if (inp) inp.value = w; }));
  box.append(cols, foot);
  marksUI = { draw };
  draw();
  return box;
}

function closeSoundEdit() { if (soundEdit) closePlayer(); }
// from: 動画を、この位置で止めて開く（決めていなければ、決めた範囲をすぐ再生する）
function openRange(id, from) {
  const it = findItem(id)?.it, first = it, url = it && mediaUrls.get(it.f);
  if (!it) return;
  const film = it.ft !== 'a', what = film ? '動画' : '音', bad = film ? 'この動画は再生できませんでした。MP4（H.264）に変えて試してください。' : 'この音は再生できませんでした。MP3 か M4A に変えて試してください。';
  if (!url) { mediaDialog(`「${it.fn || '音'}」は、まだ選ばれていません。\n入っているフォルダかファイルを選ぶと再生できます。`); return; }
  stopSound(); closeInline();
  const a = film ? document.createElement('video') : new Audio(), box = document.createElement('div'), now = document.createElement('b'), bar = document.createElement('input'), track = document.createElement('div'), top = document.createElement('div');
  const mk = (text, fn, label) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; if (label) b.setAttribute('aria-label', label); b.onclick = fn; return b; };
  const row = (...n) => { const d = document.createElement('div'); d.className = 'snd-row'; d.append(...n); return d; };
  const cur = () => findItem(id)?.it || {};
  const dur = () => (Number.isFinite(a.duration) ? a.duration : 0);
  let end = null, raf = 0; // end: 「この範囲を再生」のときに止める位置
  const put = (ta, tb) => { // 始まりと終わりを書き込みに入れる
    const f = findItem(id);
    if (!f) { closePlayer(); return; }
    ta = Math.max(0, Math.round(ta * 100) / 100);
    if (tb != null) tb = Math.round(tb * 100) / 100;
    if (dur() && ta > dur() - 0.1) return;
    if (tb != null && dur() && tb >= dur() - 0.02) tb = null;
    if (tb != null && tb < ta + 0.1) { toast('終わりは、始まりより後にしてください', 1800); return; }
    const before = ink.clone(items(f.i));
    if (ta) f.it.ta = ta; else delete f.it.ta;
    if (tb != null) f.it.tb = tb; else delete f.it.tb;
    commit(f.i, before);
    draw();
  };
  const draw = () => {
    const { ta = 0, tb } = cur(), d = dur() || 1;
    now.textContent = `${clock(a.currentTime)} / ${clock(dur())}`;
    if (document.activeElement !== bar || !a.paused) bar.value = a.currentTime;
    track.style.setProperty('--a', `${ta / d * 100}%`); track.style.setProperty('--b', `${(tb ?? d) / d * 100}%`);
    inT.textContent = clock(ta); outT.textContent = tb == null ? '最後まで' : clock(tb);
    play.textContent = a.paused ? '▶ 再生' : '■ 止める';
    wrap?.classList.toggle('paused', a.paused);
    wave?.draw();
  };
  const loop = () => {
    draw();
    if (end != null && a.currentTime >= end) { a.pause(); end = null; }
    if (!a.paused) raf = requestAnimationFrame(loop);
  };
  // 自動で始められないとき（NotAllowedError）は、再生ボタンを押してもらう
  const go = () => { stopSound(); return a.play().then(() => { cancelAnimationFrame(raf); loop(); }, e => { if (!['AbortError', 'NotAllowedError'].includes(e?.name) && !a.error) say(bad); }); };
  const inT = document.createElement('b'), outT = document.createElement('b');
  const play = mk('▶ 再生', () => { end = null; if (a.paused) go(); else a.pause(); });
  const range = mk('この範囲を再生', () => { const { ta = 0, tb } = cur(); a.currentTime = ta; end = tb ?? null; go(); });
  const tune = (k, d) => () => {
    const { ta = 0, tb } = cur();
    if (k === 'a') { put(ta + d, tb); a.currentTime = cur().ta || 0; } else { put(ta, (tb ?? dur()) + d); if (film) { a.pause(); a.currentTime = cur().tb ?? dur(); } } // 動画は、終わりの場面を見せる
  };
  bar.type = 'range'; bar.min = 0; bar.step = 0.01; bar.max = 1; bar.value = 0; bar.setAttribute('aria-label', '再生位置');
  bar.oninput = () => { end = null; a.currentTime = +bar.value; now.textContent = `${clock(+bar.value)} / ${clock(dur())}`; };
  track.className = 'snd-track'; track.append(bar);
  box.className = 'snd-edit';
  let wrap = null, wave = null;
  if (!film) { wave = waveBox({ time: () => a.currentTime, dur, item: cur, seek: t => { end = null; a.currentTime = t; draw(); } }); track.prepend(wave.el); track.classList.add('has-wave'); }
  if (film) {
    wrap = document.createElement('div'); wrap.className = 'clip-wrap';
    Object.assign(a, { className: 'clip', playsInline: true });
    a.setAttribute('playsinline', '');
    a.onclick = () => play.click();
    a.onerror = () => { closePlayer(); say(bad); };
    const tool = (cls, label, d, fn) => { const b = document.createElement('button'); b.className = cls; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = icon(d); b.onclick = fn; wrap.append(b); };
    wrap.append(a);
    tool('grab-frame', 'この場面を台本の絵にする', CAMERA, () => useFrame(id, a));
    tool('grab-frame big-view', '画面いっぱいで見る', '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', () => {
      try { if (a.requestFullscreen) a.requestFullscreen().catch(() => { /* 使えない環境 */ }); else a.webkitEnterFullscreen?.(); } catch (_) { /* まだ読み込めていない */ }
    });
    a.onfullscreenchange = () => { a.controls = document.fullscreenElement === a; };
    box.classList.add('film'); top.append(wrap);
  }
  top.className = 'snd-top'; top.append(now, track, row(play, range));
  const ends = document.createElement('div'), reset = mk('', () => put(0, null)), long = document.createElement('span');
  ends.className = 'snd-ends'; long.textContent = '始まりと終わりを'; reset.append(long, '元に戻す');
  ends.append(
    row(mk('ここから始める', () => put(a.currentTime, cur().tb)), mk('−', tune('a', -0.1), '始まりを0.1秒前へ'), inT, mk('＋', tune('a', 0.1), '始まりを0.1秒後へ')),
    row(mk('ここで終わる', () => put(cur().ta || 0, a.currentTime)), mk('−', tune('b', -0.1), '終わりを0.1秒前へ'), outT, mk('＋', tune('b', 0.1), '終わりを0.1秒後へ')),
    reset);
  box.append(top, marksPanel(id, a, t => { end = null; a.currentTime = t; go(); }), ends);
  let asked = false;
  a.preload = 'auto'; a.src = url;
  const head = from ?? (it.ta || 0);
  if (head) a.currentTime = head;
  a.onloadedmetadata = () => { bar.max = dur(); if (Math.abs(a.currentTime - head) > 0.3) a.currentTime = head; draw(); if (wave && !asked) { asked = true; db.getMedia(it.f).then(m => m?.blob && wave.load(m.blob, it.fn || '', dur())); } };
  a.onpause = a.onseeked = draw;
  const ui = marksUI;
  openPlayer(first.fn || what, box);
  marksUI = { draw: () => { ui.draw(); wave?.draw(); } }; // openPlayer が前の窓を閉じるので、入れ直す
  soundEdit = !film;
  playerEnd = () => { cancelAnimationFrame(raf); a.onerror = a.onloadedmetadata = a.onpause = a.onseeked = null; a.pause(); a.removeAttribute('src'); a.load(); soundEdit = false; };
  draw();
  if (film && from == null) { end = it.tb ?? null; go(); }
}

async function dropSound(cx, cy, size) {
  const at = dropAt(cx, cy);
  if (!at) return;
  const body = document.createElement('div'), l = document.createElement('label'), f = document.createElement('input');
  body.className = 'choices'; l.className = 'btn'; f.type = 'file'; f.hidden = true;
  // accept は付けない（iPad で音のファイルが選べなくなることがある）
  f.onchange = () => { if (f.files[0]) st.closeDlg(f.files[0]); };
  l.append('音のファイルを選ぶ', f); body.appendChild(l);
  const file = await ask('ここに音を入れます。iPadの中や、iCloud Drive などのクラウドから選べます。' + (st.copyMedia ? '' : '\nコピーはしないので、元のファイルは台本と同じフォルダに置いておいてください。'), [{ label: 'やめる', value: null }], { body });
  if (!file) return;
  try {
    const m = await keepMedia(file, 'a');
    if (!m) return;
    const c = soundCard(file.name.replace(/\.\w+$/, '')), h = 18 * size, w = h / c.r, s = st.sizes[at.i];
    addItems(at.i, [{ t: 'i', id: db.uid(), ph: 1, x: Math.max(0, Math.min(s.w - w, at.x - h / 2)), y: Math.max(0, at.y - h / 2), w, h, src: c.src, ...m }]);
    toast('▶ の長押しで、始まりと終わりを決められます', 2600);
  } catch (err) { say(err.message); }
}

// 映像は左上の小さな窓で再生する。開いたまま書き込める
function placePlayer() {
  if ($('player').hidden) return;
  const bar = document.querySelector('.screen:not([hidden]) .bar');
  const top = (bar?.getBoundingClientRect().bottom || 0) + 10, room = innerHeight - top - 10;
  $('player').style.top = `${top}px`;
  $('player').style.maxHeight = `${room}px`;
  $('player').style.setProperty('--room', `${room}px`);
  $('player').classList.toggle('low', innerWidth >= 700); // 全部が画面に収まるように詰める
}
new ResizeObserver(() => requestAnimationFrame(placePlayer)).observe(document.querySelector('.bar.tools'), { box: 'border-box' }); // 向きを変えて帯の高さが変わったあとに合わせる
window.addEventListener('resize', placePlayer);
let playerEnd = null;
function closePlayer() {
  closeInline();
  const end = playerEnd; playerEnd = null; end?.(); marksUI = null;
  const v = $('playerBody').querySelector('video');
  if (v) { v.onerror = null; v.pause(); v.removeAttribute('src'); v.load(); }
  $('playerBody').textContent = '';
  $('player').hidden = true;
  $('player').classList.remove('away');
}
$('playerClose').onclick = closePlayer;
function openPlayer(title, ...nodes) {
  closePlayer(); lay.close();
  $('playerTitle').textContent = title;
  $('playerBody').append(...nodes);
  $('player').hidden = false;
  placePlayer();
}

// 台本に貼ってある絵を、いま止まっている場面に替える（動画はそのまま再生できる）
function useFrame(id, v) {
  v.pause();
  const f = findItem(id);
  if (!f) { say('この動画は、台本から消されています。'); return; }
  if (v.readyState < 2 || !v.videoWidth) { say('まだ場面が読み込めていません。少し待ってから押してください。'); return; }
  const pic = shot(v, v.videoWidth, v.videoHeight), before = ink.clone(items(f.i));
  Object.assign(f.it, fitIn(f.it, pic.r), { src: pic.src });
  drawPage(f.i);
  commit(f.i, before);
  toast('台本の絵を、この場面に替えました', 1500);
}

const CAMERA = '<path d="M4 8h3.5l1.5-2.5h6L16.5 8H20a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.6"/>';
// 動画を、台本に置いた場所と大きさのまま再生する。画面のどこかを押すと一時停止、もう一度押すと続き
let inline = null; // { id, i, v, box }
function closeInline() {
  if (!inline) return;
  const { v, box } = inline;
  inline = null;
  v.onerror = v.onended = v.onpause = v.onplay = v.ontimeupdate = v.onloadedmetadata = v.onseeked = null;
  v.pause(); v.removeAttribute('src'); v.load();
  box.remove();
}
// 動かした・大きさを変えた・元に戻したときに、絵の場所に合わせる
function placeInline() {
  const it = items(inline.i).find(v => v.id === inline.id), s = st.sizes[inline.i], b = inline.box;
  if (!it?.f) { closeInline(); return; }
  Object.assign(b.style, { left: `${it.x / s.w * 100}%`, top: `${it.y / s.h * 100}%`, width: `${it.w / s.w * 100}%`, height: `${it.h / s.h * 100}%`, transform: it.ro ? `rotate(${it.ro}deg)` : '' });
  const k = ink.seekSize(it);
  b.style.setProperty('--sh', `${k.h / it.h * 100}cqh`); b.style.setProperty('--sp', `${k.pad / it.w * 100}cqw`);
}
// held: 台本の絵のバーを押したときの、その指やペン。from: 覚えた位置
function playInline(it, held, from) {
  const url = mediaUrls.get(it.f), page = findItem(it.id);
  if (!url || !page) { openMedia(it); return; }
  stopSound(); closePlayer();
  const v = document.createElement('video'), box = document.createElement('div');
  Object.assign(v, { playsInline: true, src: url });
  v.setAttribute('playsinline', '');
  box.className = 'inline-clip';
  const add = (cls, label, d, fn) => {
    const b = document.createElement('button');
    b.className = cls; b.title = label; b.setAttribute('aria-label', label); b.innerHTML = icon(d);
    b.onclick = e => { e.stopPropagation(); fn(); };
    box.append(b);
  };
  box.append(v);
  let hit = null; // 押した瞬間の位置（指を離すまでの遅れを入れない）
  add('ic-mark', 'この位置を覚えて、下にボタンを置く', '<path d="M12 5v14M5 12h14"/>', () => { addMark(it.id, hit ?? v.currentTime); hit = null; });
  box.lastChild.onpointerdown = () => { hit = v.currentTime; };
  add('ic-close', '動画を閉じる', '<path d="M6 6l12 12M18 6L6 18"/>', closeInline);
  add('ic-grab', 'この場面を台本の絵にする', CAMERA, () => useFrame(it.id, v));
  add('ic-window', '左上の窓で見る・名前や始まりと終わりを決める', '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M3 12h9V4.5"/>', () => openRange(it.id, v.currentTime));
  box.onclick = () => { if (v.paused) { stopSound(); v.play().catch(() => { /* もう一度押してもらう */ }); } else v.pause(); };
  // 再生位置のバー。始まりと終わりを決めてあれば、その間だけを動く
  const seek = document.createElement('div'), track = document.createElement('i'), time = document.createElement('span');
  seek.className = 'inline-seek'; seek.setAttribute('aria-label', '再生位置'); time.className = 'inline-time';
  seek.append(track); box.append(seek, time);
  const late = t => { const tb = findItem(it.id)?.it.tb; return tb != null && t >= tb - 0.05; };
  let past = from != null && late(from); // 決めた終わりより後の位置を選んだときは、最後まで再生する
  let at = null, drag = null, sent = -1; // at: 行きたい所（0〜1）、drag: 動かしている間
  const span = () => { const c = findItem(it.id)?.it || it, d = Number.isFinite(v.duration) ? v.duration : 0; return [Math.min(c.ta || 0, d), Math.min(past ? d : c.tb ?? d, d)]; };
  const draw = () => {
    const [a, b] = span(), len = b - a, p = at ?? (len > 0 ? Math.max(0, Math.min(1, (v.currentTime - a) / len)) : 0);
    track.style.setProperty('--p', p);
    time.textContent = len > 0 ? `${clock(at == null ? v.currentTime : a + p * len)} / ${clock(b)}` : '';
  };
  // 前の場面が出てから次へ進める（iPad で重くならないように）。now: 待たずに合わせる
  const jump = now => {
    const [a, b] = span();
    if (at == null || !(b > a) || (v.seeking && !now)) return;
    const t = Math.max(a, Math.min(b - 0.05, a + at * (b - a)));
    if (t !== sent) { sent = t; v.currentTime = t; }
    if (!drag) at = null;
  };
  const scrub = (e, go) => {
    if (drag) return;
    const ac = drag = new AbortController(), opt = { signal: ac.signal, capture: true };
    const move = ev => {
      const r = track.getBoundingClientRect(), th = (findItem(it.id)?.it.ro || 0) * Math.PI / 180;
      at = Math.max(0, Math.min(1, ((ev.clientX - r.left - r.width / 2) * Math.cos(th) + (ev.clientY - r.top - r.height / 2) * Math.sin(th)) / (track.offsetWidth || 1) + 0.5));
      jump(); draw();
    };
    sent = -1;
    v.pause(); box.classList.add('scrub');
    try { wrapEl.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
    const mine = fn => ev => { if (ev.pointerId !== e.pointerId) return; ev.stopPropagation(); if (inline?.v !== v) ac.abort(); else fn(ev); };
    wrapEl.addEventListener('pointermove', mine(move), opt);
    const end = mine(() => {
      const last = at > 0.995; // いちばん後ろで離したら、最後の場面で止めておく
      ac.abort(); drag = null; box.classList.remove('scrub');
      jump(true); draw();
      if (go && !last) v.play().catch(() => box.classList.add('paused'));
    });
    wrapEl.addEventListener('pointerup', end, opt); wrapEl.addEventListener('pointercancel', end, opt);
    move(e);
  };
  seek.onpointerdown = e => { e.stopPropagation(); e.preventDefault(); if (e.button === 0) { stopSound(); scrub(e, !v.paused); } };
  seek.onclick = e => e.stopPropagation();
  v.onseeked = () => { jump(); draw(); };
  // 決めた終わりまで来たら、元の絵に戻す
  const atEnd = () => { if (drag || past) return false; const tb = findItem(it.id)?.it.tb; if (inline?.v === v && tb != null && v.currentTime >= tb) { closeInline(); return true; } return false; };
  const watch = () => { if (inline?.v !== v || atEnd()) return; draw(); if (!v.paused) requestAnimationFrame(watch); };
  v.onpause = () => box.classList.add('paused');
  v.onplay = () => { box.classList.remove('paused'); watch(); };
  v.ontimeupdate = atEnd;
  v.onended = () => { if (!drag) closeInline(); };
  if (held) v.preload = 'auto';
  if (!held && (from ?? it.ta)) cueAt(v, from ?? it.ta);
  v.addEventListener('loadedmetadata', () => { jump(true); draw(); });
  v.onerror = () => { closeInline(); say('この動画は再生できませんでした。MP4（H.264）に変えて試してください。'); };
  const go = t => { past = late(t); at = null; sent = -1; stopSound(); v.currentTime = t; v.play().catch(() => box.classList.add('paused')); };
  inline = { id: it.id, i: page.i, v, box, go };
  placeInline();
  clearSel();
  st.pageEls[page.i].append(box);
  if (held) { box.classList.add('paused'); scrub(held, true); } else v.play().catch(() => box.classList.add('paused'));
}

function openMedia(it) {
  if (it.ln) { openUrl(it.u); return; }
  if (it.f && it.ft === 'a') { $('playerBody').querySelector('video')?.pause(); toggleSound(it); return; }
  stopSound(); closeInline();
  if (it.f) { openRange(it.id); return; }
  const u = toUrl(it.u);
  if (!u) return;
  const p = player(u), body = [], a = document.createElement('a');
  if (p) {
    const f = document.createElement(p.kind === 'video' ? 'video' : 'iframe');
    f.className = 'clip';
    if (p.kind === 'video') { f.controls = true; f.playsInline = true; } else { f.allow = 'fullscreen; picture-in-picture; encrypted-media'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin'; }
    f.src = p.src;
    body.push(f);
  }
  a.className = 'open-link'; a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = `ブラウザで開く：${u}`;
  openPlayer(p ? '映像' : 'リンク', ...body, a);
}

// ---------------- リンク（ネットのページ） ----------------
function openUrl(s) {
  const u = toUrl(s);
  if (!u) return;
  const a = document.createElement('a');
  a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer';
  document.body.appendChild(a); a.click(); a.remove();
}
const hostOf = u => new URL(u).hostname.replace(/^www\./, '');
async function askLink(old) {
  let v = old?.u || '', name = old && old.ln !== hostOf(old.u) ? old.ln : '';
  for (let msg = '開きたいページのURLを貼り付けてください。';;) {
    const body = document.createElement('label'), n = document.createElement('input');
    body.className = 'link-name'; n.type = 'text'; n.value = name; n.maxLength = 60; n.placeholder = '例：大会の公式サイト';
    body.append('ボタンに出す名前（なくてもよい）', n);
    v = await ask(msg, [{ label: 'やめる', value: null }, { label: '決定', value: '__input', primary: true }], { input: v, body });
    if (v == null) return null;
    name = n.value.trim();
    const u = toUrl(v);
    if (u) return { u, ln: name || hostOf(u) };
    msg = 'URLとして読めませんでした。https:// で始まるものを貼り付けてください。';
  }
}
async function dropLink(cx, cy, size) {
  const at = dropAt(cx, cy);
  if (!at) return;
  const l = await askLink();
  if (!l) return;
  const c = linkCard(l.ln), h = 18 * size, w = h / c.r, s = st.sizes[at.i];
  addItems(at.i, [{ t: 'i', id: db.uid(), ph: 1, x: Math.max(0, Math.min(s.w - w, at.x - h / 2)), y: Math.max(0, at.y - h / 2), w, h, src: c.src, ...l }]);
  toast('青い丸を押すと開きます。長押しで直せます', 2600);
}
async function editLink(i, id) {
  const old = items(i).find(it => it.id === id), l = old && await askLink(old);
  if (!l || !items(i).some(it => it.id === id)) return;
  const before = ink.clone(items(i)), c = linkCard(l.ln);
  st.notes.pages[i] = items(i).map(it => (it.id === id ? { ...it, ...l, src: c.src, w: it.h / c.r } : it));
  clearSel(); drawPage(i);
  commit(i, before);
}
// 台本に印刷された URL と、打った文字の中の URL には、後ろに開くボタンを出す
function typedLinks(i) {
  const out = [];
  for (const it of items(i)) if (it.t === 'x') {
    const us = urlsIn(it.v), b = us.length && ink.bbox(it);
    us.forEach(({ u }, k) => out.push({ u, x: b.x + b.w + k * 18, y: b.y, w: 0, h: Math.min(b.h, 18) }));
  }
  return out;
}
function linkBtn(i, l) {
  const s = st.sizes[i], r = 7, cx = Math.min(s.w - r, l.x + l.w + r + 2), cy = Math.max(r, Math.min(s.h - r, l.y + l.h / 2)), n = ink.el('g', { class: 'link-open' }), t = ink.el('title', {});
  n.dataset.u = l.u; t.textContent = `開く：${l.u}`;
  n.append(t, ink.el('circle', { cx, cy, r: r * 1.6, fill: 'transparent' }), ink.el('circle', { cx, cy, r, fill: '#2f7cf6' }),
    ink.el('path', { d: `M${cx - 2.6} ${cy + 2.6}L${cx + 2.6} ${cy - 2.6}M${cx - 1.6} ${cy - 2.6}H${cx + 2.6}V${cy + 1.6}`, fill: 'none', stroke: '#fff', 'stroke-width': 1.5 }));
  return n;
}

// ---------------- 台本の文字を読む（ページ番号・検索・URL） ----------------
function loadTexts() {
  if (st.texts) return st.texts;
  const pdf = st.pdf;
  st.texts = (async () => {
    const out = [], links = {}, vid = st.ver.vid;
    for (let i = 0; i < pdf.numPages; i++) {
      if (st.pdf !== pdf) return null; // 別の台本を開いた
      let texts = [];
      const ls = [];
      try {
        texts = await pageTexts(i);
        for (const t of texts) for (const { u, a, b } of urlsIn(t.s)) ls.push({ u, x: t.x + t.w * a / t.s.length, y: t.y, w: t.w * (b - a) / t.s.length, h: t.h });
        const page = await pdf.getPage(i + 1), vp = page.getViewport({ scale: 1 });
        for (const a of await page.getAnnotations()) if (a.subtype === 'Link' && toUrl(a.url)) {
          const [x0, y0, x1, y1] = vp.convertToViewportRectangle(a.rect), b = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
          const twin = ls.findIndex(l => overlaps(l, b, 0));
          if (twin >= 0) ls.splice(twin, 1); // 文字と重なっていれば、埋め込まれたほうを使う
          ls.push({ ...b, u: a.url });
        }
      } catch (e) { if (st.pdf === pdf) console.error(e); }
      out.push(texts);
      if (ls.length) links[i] = ls;
    }
    if (st.pdf !== pdf) return null;
    st.named = pdf;
    const ours = new Set([...(st.notes.ins || []), ...(st.notes.extra || [])]); // アプリで入れたページや、前の稿のページは数えない
    st.nums = st.doc.kind === 'note' ? null : printedPages(out.map((t, i) => (ours.has(i) ? null : t)), st.sizes);
    st.cues = st.doc.kind === 'note' ? [] : findTimes(out.map((t, i) => (ours.has(i) ? null : t)), st.notes.order).map(e => (cue.garbled(out[e.i]) ? { ...e, title: '' } : e));
    drawOn();
    st.links = links;
    if (st.nums) { nameAll(); updatePageInd(); }
    for (const i in links) drawPage(+i);
    // 文字情報が壊れたページは、絵から読んだものを使う。前に読んであれば、それを出す
    const saved = await db.getRead(vid).catch(() => null) || {}, bad = new Map();
    const index = out.map((t, i) => {
      if (!cue.garbled(t)) return indexPage(t);
      const sign = signOf(t);
      if (!saved[sign]) bad.set(i, sign);
      return readIndex(saved[sign] || []);
    });
    return { pdf, vid, index, saved, bad, none: out.filter(t => !t.length).length };
  })();
  return st.texts;
}

const readIndex = lines => { const x = indexPage(lines); return { ...x, key: loose(x.key), read: true }; };
// ページの中身の目印（ページを足したり外したりして番号が変わっても、読んだものを使えるように）
function signOf(texts) {
  let h = 5381;
  for (const t of texts) for (const c of `${t.s}${Math.round(t.x)},${Math.round(t.y)}`) h = ((h * 33) ^ c.codePointAt(0)) >>> 0;
  return `${texts.length}-${h.toString(36)}`;
}
// 文字情報が壊れたページを、今のページから順に絵から読む。書いている間は待つ
let readJob = null; // { data, done, total }
async function readBad(data) {
  if (readJob) return;
  const job = readJob = { data, done: 0, total: data.bad.size }, alive = () => st.pdf === data.pdf;
  const idle = async () => {
    do await new Promise(r => setTimeout(r, g || pinch || performance.now() - lastPen < 800 ? 200 : 0)); while (alive() && (g || pinch || performance.now() - lastPen < 800));
    return alive();
  };
  let fresh = 0;
  try {
    $('findInfo').textContent = '読み取りの準備をしています…';
    await loadOcr(f => { if (alive()) $('findInfo').textContent = `読み取りの準備をしています…（初回だけ）${Math.round(f * 100)}%`; });
    if (!alive()) return;
    $('findInfo').textContent = '';
    const known = new Map(), cur = posOf(currentPage()), todo = [...data.bad.keys()].sort((a, b) => (posOf(a) < cur) - (posOf(b) < cur) || posOf(a) - posOf(b));
    for (const i of todo) {
      if (!await idle()) return;
      const c = await renderPage(await data.pdf.getPage(i + 1), document.createElement('canvas'), 3, false), sign = data.bad.get(i);
      const lines = await readPage(c, 3, await pageTexts(i, true), known, idle);
      c.width = c.height = 0;
      if (!lines || !alive()) return;
      data.saved[sign] = lines; data.index[i] = readIndex(lines); data.bad.delete(i);
      job.done++; fresh++;
      if (fresh >= 10) { fresh = 0; await db.putRead(data.vid, data.saved); if (!$('find').hidden && st.hitAt < 0) await search(); }
      findNote(data);
    }
  } catch (err) {
    console.error(err);
    if (alive()) say('文字を読み取れませんでした。\n' + (err?.message || err));
  } finally {
    readJob = null;
    if (job.done) await db.putRead(data.vid, data.saved).catch(console.error);
    if (alive() && !$('find').hidden) { if (st.hitAt < 0) await search(); else findNote(data); }
  }
}
// 検索の窓の下に、探せないページのことを出す
async function findNote(data) {
  const n = data.bad.size, box = $('findNote');
  box.textContent = '';
  if (readJob?.data === data) { box.textContent = `絵から文字を読み取っています… ${readJob.done} / ${readJob.total} ページ（書き込みながらで大丈夫です）`; return; }
  if (data.none && st.doc.kind !== 'note') box.append(`文字の情報がない ${data.none} 枚は探せません。`);
  if (!n) return;
  const b = document.createElement('button'), saved = await ocrSaved();
  if (box.querySelector('button') || st.pdf !== data.pdf) return;
  b.className = 'btn primary'; b.textContent = '文字を読み取る';
  b.onclick = () => { readBad(data); findNote(data); };
  box.append(`このPDFは、中の文字の情報が壊れているページが ${n} 枚あります。絵から読み取ると探せるようになります。数分かかりますが、この台本では1回だけです${saved ? '' : '（初めてのときは、約30MBを読み込みます。Wi-Fiがおすすめ）'}。`, b);
}

// ---------------- 言葉の検索 ----------------
const FIND_MAX = 500;
let findT, findRun = 0;
const findWin = floatWin({ box: $('find'), head: $('findHead'), btn: $('findBtn'), close: $('findClose'), top: () => underBar(), left: () => 12, onOpen: () => { search(); $('findInput').focus(); } });
const find = { close() { if ($('find').hidden) return; findWin.close(); clearHits(); } };
$('findClose').onclick = find.close;
const openFind = $('findBtn').onclick;
$('findBtn').onclick = () => { if ($('find').hidden) openFind(); else find.close(); };
function clearHits() {
  findRun++;
  clearTimeout(findT);
  const on = new Set((st.hits || []).map(h => h.i));
  st.hits = []; st.hitAt = -1;
  $('findList').textContent = ''; $('findInfo').textContent = ''; $('findNote').textContent = '';
  if (st.notes) for (const i of on) drawPage(i);
}
async function search() {
  clearTimeout(findT);
  const raw = $('findInput').value, q = plain(raw);
  if (!q) { clearHits(); findBtns(); const r = findRun, data = await loadTexts(); if (r === findRun && data && !$('find').hidden) findNote(data); return; }
  const run = ++findRun;
  if (!readJob) $('findInfo').textContent = '探しています…';
  const data = await loadTexts();
  if (run !== findRun || !data) return;
  const old = new Set((st.hits || []).map(h => h.i)), hits = [];
  for (const i of st.notes.order) {
    const own = [];
    for (const it of items(i)) {
      const s = it.t === 'x' ? it.v : cue.isQ(it) ? `${it.n} ${it.m || ''}`.trim() : it.t === 'i' ? it.fn || it.ln || '' : '';
      if (s && plain(s).includes(q)) own.push({ i, boxes: [ink.bbox(it)], before: '', hit: s.replace(/\s+/g, ' ').slice(0, 60), after: '', mine: true });
    }
    hits.push(...[...findIn(data.index[i], data.index[i].read ? loose(q) : q).map(h => ({ ...h, i })), ...own].sort((a, b) => a.boxes[0].y - b.boxes[0].y || a.boxes[0].x - b.boxes[0].x));
  }
  const more = hits.length > FIND_MAX;
  st.hits = hits.slice(0, FIND_MAX); st.hitAt = -1;
  for (const i of new Set([...old, ...st.hits.map(h => h.i)])) drawPage(i);
  const list = document.createDocumentFragment();
  if (looksUrl(raw)) {
    const b = document.createElement('button');
    b.className = 'find-row url'; b.textContent = `↗ ブラウザで開く：${raw.trim()}`;
    b.onclick = () => openUrl(raw);
    list.appendChild(b);
  }
  st.hits.forEach((h, k) => {
    const b = document.createElement('button'), p = document.createElement('b'), t = document.createElement('span'), m = document.createElement('mark');
    b.className = 'find-row'; p.textContent = pLabel(h.i); m.textContent = h.hit;
    t.append(h.before, m, h.after, h.mine ? '（書き込み）' : '');
    b.append(p, t);
    b.onclick = () => { $('findInput').blur(); goHit(k); };
    list.appendChild(b);
  });
  $('findList').replaceChildren(list);
  $('findList').scrollTop = 0;
  findNote(data);
  $('findInfo').textContent = `${hits.length ? `${more ? `${FIND_MAX}件以上` : `${hits.length}件`}見つかりました。` : '見つかりませんでした。'}`;
  findBtns();
}
function findBtns() { $('findPrev').disabled = $('findNext').disabled = !st.hits?.length; }
function goHit(k) {
  const h = st.hits[k];
  if (!h) return;
  const old = st.hits[st.hitAt]?.i, b = h.boxes[0], wrap = $('pages'), el = st.pageEls[h.i], s = pageScale(h.i);
  st.hitAt = k;
  if (old != null && old !== h.i) drawPage(old);
  drawPage(h.i);
  wrap.scrollTop = el.offsetTop + b.y * s - wrap.clientHeight * 0.35;
  wrap.scrollLeft = el.offsetLeft + (b.x + b.w / 2) * s - wrap.clientWidth / 2;
  $('findInfo').textContent = `${k + 1} / ${st.hits.length}件`;
  [...$('findList').querySelectorAll('.find-row:not(.url)')].forEach((r, n) => { r.classList.toggle('on', n === k); if (n === k) r.scrollIntoView({ block: 'nearest' }); });
}
// まだ選んでいなければ、今のページから先（前）でいちばん近いもの
function stepHit(d) {
  const n = st.hits?.length;
  if (!n) return;
  if (st.hitAt >= 0) { goHit((st.hitAt + d + n) % n); return; }
  const cur = posOf(currentPage()), k = d > 0 ? st.hits.findIndex(h => posOf(h.i) >= cur) : st.hits.findLastIndex(h => posOf(h.i) <= cur);
  goHit(k >= 0 ? k : d > 0 ? 0 : n - 1);
}
const searchSoon = () => { clearTimeout(findT); findT = setTimeout(search, 250); };
$('findInput').oninput = e => { if (!e.isComposing) searchSoon(); };
$('findInput').addEventListener('compositionend', searchSoon);
$('findInput').onkeydown = async e => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  const d = e.shiftKey ? -1 : 1;
  if (st.hitAt < 0) await search();
  stepHit(d);
};
$('findPrev').onclick = () => stepHit(-1);
$('findNext').onclick = () => stepHit(1);

// ---------------- 目次 ----------------
const toc = initToc({
  btn: $('tocBtn'),
  list: () => st.notes.toc || [],
  setList: l => { st.notes.toc = l; },
  order: () => st.notes.order,
  name: pageName, label: pLabel, current: currentPage,
  ready() { const pdf = st.pdf; return st.doc.kind === 'note' || st.named === pdf ? null : waitNames(pdf); },
  go: i => { closeTextEdit(); scrollToPage(i); },
  save: scheduleSave,
  open: box => openPop($('tocBtn'), '目次', box),
  close: closePop,
  isOpen: () => popBtn === $('tocBtn'),
});
// 印刷されたページ番号が読めるまで待つ → その間に別の台本を開いたら false
async function waitNames(pdf) {
  loadTexts().catch(() => { st.named = pdf; });
  while (st.pdf === pdf && st.named !== pdf) await new Promise(r => setTimeout(r, 100));
  return st.pdf === pdf;
}

// ---------------- 電卓 ----------------
const underBar = () => (document.querySelector('.screen:not([hidden]) .bar')?.getBoundingClientRect().bottom || 0) + 4;
// 電卓の答えと、カレンダーの日付を、台本へドラッグして文字で置く
const wordDrop = {
  top: underBar,
  size: () => width('text') * pageScale(currentPage()),
  color: () => ink.tone(st.hues.pen),
  hint: text => toast(text, 1800),
  drop(text, cx, cy) {
    const at = dropAt(cx, cy);
    if (!at) return;
    const it = { t: 'x', id: db.uid(), x: 0, y: 0, v: text, c: st.hues.pen, s: width('text') }, b = ink.bbox(it), s = st.sizes[at.i];
    it.x = +Math.max(0, Math.min(s.w - b.w, at.x - b.w / 2)).toFixed(2);
    it.y = +Math.max(0, Math.min(s.h - b.h, at.y - b.h / 2)).toFixed(2);
    addItems(at.i, [it]);
  },
};
const calc = initCalc(wordDrop);

// 動画と音の覚えた位置の名前を、まとめて文字で並べる。「決定」を押すまでは、見本だけを出す
const lay = initLay({
  top: underBar,
  get: () => st.lay,
  keep(v) { st.lay = v; savePrefs(); },
  back: () => $('player').classList.remove('away'),
  add(page, list) {
    if (!page.isConnected) { toast('台本が変わったので、置けませんでした', 1800); return; }
    closeTextEdit();
    if (!$('player').hidden) closePlayer(); // 決定したら、動画や音の窓も閉じる
    const gs = new Map(); // 字と四角の組
    for (const it of list) if (it.g != null && !gs.has(it.g)) gs.set(it.g, db.uid());
    addItems(+page.dataset.i, list.map(it => ({ ...it, id: db.uid(), ...(it.g != null ? { g: gs.get(it.g) } : {}) })));
  },
});
// dx: 指から、文字の左の端まで（画面のpx）
function dropMarks(marks, cx, cy, dx) {
  const at = dropAt(cx, cy);
  if (!at) return false;
  const s = width('text'), z = st.sizes[at.i];
  lay.open({ page: st.pageEls[at.i], W: z.w, H: z.h, x: at.x - dx / pageScale(at.i), y: at.y - s * 0.65, s, c: st.hues.pen, bc: markCol(), marks, cx, cy });
  return true;
}

// ---------------- カレンダー ----------------
const cal = initCalendar(wordDrop);
initClock();

// ---------------- タイムテーブル ----------------
// 帯が1段か2段かで、ボタンを置く所を変える
// 高さでは決めない（iPad は、時計や電池の分の余白が機種で違う）。右の組が左端のボタンより下にあれば2段
const barRows = () => document.querySelector('.bar.tools').classList.toggle('one', document.querySelector('.bar.tools .tail').offsetTop < $('back').offsetTop + $('back').offsetHeight / 2);
new ResizeObserver(barRows).observe(document.querySelector('.bar.tools'), { box: 'border-box' });
addEventListener('resize', () => requestAnimationFrame(barRows));
const board = (more, most) => initBoard({
  ask, say, busy, isPdf, isPic, ...more,
  closeDlg: v => st.closeDlg(v),
  toPic: async f => (await fetch((await imageSrc(f, most)).src)).blob(),
  changed() { touched(st.doc); db.putDoc(st.doc).catch(console.error); showUnfiled(); },
});
const times = board({ word: 'タイムテーブル', box: 'times', pre: 'tt', btn: $('ttBtn'), get: db.getTimes, put: db.putTimes }, true);
// 仕込図は字が細かいので、写真も大きめに残す
const plans = board({ word: '仕込図', box: 'plan', pre: 'pl', btn: $('plBtn'), get: db.getPlans, put: db.putPlans, names: true }, 4000);
const linkBoards = async (files, fresh) => await times.link(files, fresh) + await plans.link(files, fresh);

// ---------------- 本番の時間 ----------------
// 台本に書かれた時間と今の時刻から、今のあたりのページへ飛ぶ。巻き・押しの分だけ直した時間を、元の時間のそばに赤で出す
// st.notes.on: { fix: { 時間: 分 か -1 }, sh: [{ k: 時間, d: 分 }], at: ずらした時刻 }（中身は cuetime.js）
let onUndo = [];
const onRows = () => (st.cues ? planTimes(st.cues, st.notes.order, st.notes.on) : []);
const nowMin = rows => { const d = new Date(); return alignNow(rows, d.getHours() * 60 + d.getMinutes()); };
const lag = d => (d ? `${Math.abs(d)}分${d > 0 ? '押し' : '巻き'}` : '時間どおり');
// 画面のまん中より上で、いちばん近い時間（今見ているコーナー）
function rowInView(rows) {
  const i = currentPage(), r = st.pageEls[i].getBoundingClientRect(), v = $('pages').getBoundingClientRect(), at = posOf(i), y = (v.top + v.height / 2 - r.top) / pageScale(i);
  return rows.findLast(e => e.state === 'ok' && (posOf(e.i) < at || (e.i === i && e.y <= y))) || null;
}
function redTime(e) {
  const g = ink.el('g', { class: 'on-red' }), h = Math.max(9, Math.min(16, e.h)), s = hm(e.t + e.d), w = h * (s.length * 0.62 + 0.5), hh = h * 1.25;
  const y = e.y + e.h + 1.5 + hh < st.sizes[e.i].h ? e.y + e.h + 1.5 : e.y - hh - 1.5;
  const t = ink.el('text', { x: e.x + w / 2, y: y + hh * 0.79, 'font-size': h, 'text-anchor': 'middle' });
  t.textContent = s;
  g.append(ink.el('rect', { x: e.x, y, width: w, height: hh, rx: 2 }), t);
  return g;
}
function drawOn() { // 直した時間が変わったとき、全部のページの赤い時間を出し直す
  document.querySelectorAll('#pages .on-red').forEach(n => n.remove());
  for (const e of onRows()) if (e.state === 'ok' && e.d) st.pageEls[e.i].querySelector('svg.ink').appendChild(redTime(e));
}
function setOn(fn) {
  onUndo.push(JSON.stringify(st.notes.on || null));
  const on = { fix: {}, sh: [], ...st.notes.on };
  fn(on);
  st.notes.on = on;
  scheduleSave(); drawOn(); showOn();
}
const shiftTo = (row, d) => setOn(on => { on.sh = shiftFrom(onRows(), on.sh, row, d); on.at = Date.now(); });
function goRow(e) {
  closeTextEdit(); scrollToPage(e.i);
  if (e.y > st.sizes[e.i].h * 0.3) $('pages').scrollTop += (e.y - st.sizes[e.i].h * 0.1) * pageScale(e.i); // 1ページに時間がいくつもある表
}
async function fixRow(e) {
  const v = await ask(`台本に書かれた時間を直します（${pLabel(e.i)} の ${hm(e.t)}）。\n例: 12:33`, [{ label: 'やめる', value: null }, { label: '使わない', value: 'off' }, { label: '決定', value: '__input', primary: true }], { input: hm(e.t) });
  if (v === null) return;
  const t = v === 'off' ? -1 : parseTime(v);
  if (t === null) { say('時間を読み取れませんでした。「12:33」のように入れてください。'); return; }
  setOn(on => { on.fix = { ...on.fix, [e.k]: t }; });
}
function showOn() {
  if ($('on').hidden || !st.doc) return;
  const rows = onRows(), ok = rows.filter(e => e.state === 'ok'), ready = st.named === st.pdf;
  $('onMain').hidden = !ok.length;
  $('onNone').hidden = !!ok.length;
  $('onNone').textContent = ready ? 'この台本からは、本番の時間を読み取れませんでした。行の頭に「10:07」のような時間が、3つ以上そろって書かれた台本で使えます。紙をスキャンした台本では使えません。' : '台本の時間を読み取っています…';
  if (!ok.length) return;
  const now = nowMin(rows), at = rowAt(rows, now), see = rowInView(rows) || ok[0], odd = rows.filter(e => e.state === 'odd').length, d = (at || ok[0]).d;
  $('onLag').textContent = lag(d);
  $('onLag').classList.toggle('late', !!d);
  $('onNow').textContent = at ? `今は ${hm(at.t)} のところ（${pLabel(at.i)}）` : `はじまりは ${hm(ok[0].t + ok[0].d)}（${pLabel(ok[0].i)}）`;
  $('onStart').textContent = `「${hm(see.t)}」が今始まった`;
  $('onFrom').textContent = `${hm(see.t)} から先`;
  $('onUndo').disabled = !onUndo.length;
  $('onClear').disabled = !st.notes.on?.sh?.length;
  $('onOdd').hidden = !odd;
  $('onOdd').textContent = `順番の合わない時間が ${odd}か所あります。一覧で直せます`;
  if ($('onList').hidden) return;
  $('onList').replaceChildren(...rows.map(e => {
    const row = document.createElement('div'), go = document.createElement('button'), fix = document.createElement('button'), t = document.createElement('b'), r = document.createElement('b'), s = document.createElement('span');
    row.className = `on-row ${e.state}${e === at ? ' on' : ''}`;
    t.textContent = hm(e.t); r.className = 'red'; r.textContent = e.state === 'ok' && e.d ? hm(e.t + e.d) : '';
    s.textContent = `${pLabel(e.i)}　${e.state === 'odd' ? '順番が合いません' : e.state === 'off' ? '使わない' : e.title}`;
    go.className = 'on-go'; go.append(t, r, s); go.onclick = () => goRow(e);
    fix.className = 'btn'; fix.textContent = '直す'; fix.onclick = () => fixRow(e);
    row.append(go, fix);
    return row;
  }));
}
// 窓の下の端を bottom に合わせる。時計が下にあって横が重なるときは、時計の上に収める。一覧の高さは、空きに合わせる
function fitOn(bottom) {
  const w = $('on'), l = $('onList'), r = w.getBoundingClientRect(), c = $('clock').getBoundingClientRect();
  const under = c.width && c.top > innerHeight / 2 && r.left < c.right && r.right > c.left, end = under ? c.top - 10 : innerHeight - 4;
  if (!l.hidden) { l.style.maxHeight = '0'; l.style.maxHeight = `${Math.max(132, Math.min(innerHeight * 0.4, end - underBar() - w.offsetHeight))}px`; }
  w.style.top = `${Math.max(underBar(), Math.min(bottom ?? r.top + w.offsetHeight, end) - w.offsetHeight)}px`;
}
// 時計のそばに置く。時計が上にあれば下、下にあれば上
const onWin = floatWin({ box: $('on'), head: $('onHead'), btn: $('clockCue'), close: $('onClose'), top: underBar, left: () => { const c = $('clock').getBoundingClientRect(); return c.left + c.width / 2 > innerWidth / 2 ? c.right - $('on').offsetWidth : c.left; }, onOpen: () => {
  showOn();
  const c = $('clock').getBoundingClientRect();
  requestAnimationFrame(() => fitOn(c.top > innerHeight / 2 ? c.top - 10 : c.bottom + 10 + $('on').offsetHeight));
  loadTexts().then(showOn).catch(console.error);
} });
$('onGo').onclick = () => {
  const rows = onRows(), at = rowAt(rows, nowMin(rows));
  goRow(at || rows.find(e => e.state === 'ok'));
  if (!at) toast('まだ始まる前の時刻です', 1800);
};
$('onStart').onclick = () => { const rows = onRows(), e = rowInView(rows) || rows.find(v => v.state === 'ok'), d = nowMin(rows) - e.t; shiftTo(e, d); toast(`${hm(e.t)} から先を、${d ? lag(d) + 'に' : '時間どおりに'}しました`, 1800); };
for (const [id, n] of [['onLess', -1], ['onMore', 1]]) $(id).onclick = () => { const rows = onRows(), e = rowInView(rows) || rows.find(v => v.state === 'ok'); shiftTo(e, e.d + n); };
$('onUndo').onclick = () => { if (!onUndo.length) return; const v = JSON.parse(onUndo.pop()); if (v) st.notes.on = v; else delete st.notes.on; scheduleSave(); drawOn(); showOn(); };
$('onClear').onclick = () => setOn(on => { on.sh = []; });
$('onAll').onclick = $('onOdd').onclick = e => {
  const l = $('onList');
  l.hidden = e.currentTarget === $('onAll') && !l.hidden;
  $('onAll').textContent = l.hidden ? '時間の一覧を出す' : '時間の一覧をしまう';
  showOn();
  fitOn();
  (e.currentTarget === $('onOdd') ? l.querySelector('.odd') : l.querySelector('.on'))?.scrollIntoView({ block: 'nearest' });
};
setInterval(showOn, 5000);
let onT = null;
$('pages').addEventListener('scroll', () => { if ($('on').hidden || onT) return; onT = setTimeout(() => { onT = null; showOn(); }, 200); }, { passive: true });

// ---------------- 起動 ----------------
loadPrefs(); setTips(st.tips);
setPaper(st.paperCol);
initPalette({
  ask,
  fixed: [
    { label: 'Q', title: 'Q（上から順に番号が付く）', w: s => 20 * s, h: s => NUM_BASE * s, drop: dropQ },
    { label: 'Q1.5', title: '小数点のQ（前のQに合わせて .1〜.9 を選ぶ。Qが増減すると整数だけ自動で合う）', w: s => 32 * s, h: s => NUM_BASE * s, drop: dropDec },
    { label: '1', boxed: true, title: '番号（上から順に 1, 2, 3 と付く）', w: s => 13 * s, h: s => NUM_BASE * s, drop: dropNum },
    { icon: icon('<rect x="2.5" y="6" width="19" height="12" fill="currentColor" fill-opacity=".5" stroke-width="2.4"/><path stroke="#1b1b1b" d="M8 9.5h5M10.5 9.5v5.5M14.5 11.5h3M16 11.5V15"/>'), title: '囲み（数字や言葉に落とすと、四角で囲んで塗る）', w: () => 40, h: () => 20, drop: dropMark, color: markCol },
    { icon: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z" fill="currentColor"/>'), title: '動画（ファイルやリンク）', w: () => 64, h: () => 36, drop: (x, y) => dropMedia(x, y, true), color: '#1b1b1b' },
    { icon: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4 17l5-4 3 2.5 4-4 4.5 4"/>'), title: '静止画（写真・スクショ）', w: () => 64, h: () => 36, drop: (x, y) => dropMedia(x, y, false), color: '#1b1b1b' },
    { icon: icon('<path d="M9 18V5.5l10-2V16"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="16.5" cy="16" r="2.5" fill="currentColor"/>'), title: '音楽や効果音', w: s => 60 * s, h: s => 18 * s, drop: dropSound, color: '#1b1b1b' },
    { icon: icon('<path d="M10 14a4 4 0 0 0 5.7 0l3.3-3.3a4 4 0 0 0-5.7-5.7L12 6.3"/><path d="M14 10a4 4 0 0 0-5.7 0L5 13.3A4 4 0 0 0 10.7 19l1.3-1.3"/>'), title: 'リンク（ネットのページを開くボタン）', w: s => 60 * s, h: s => 18 * s, drop: dropLink, color: '#1b1b1b' },
  ],
  color: () => ink.tone(st.hues.pen), tone: ink.tone,
  pageScale: () => pageScale(currentPage()),
  drop(lines, cx, cy, widths) {
    const page = document.elementFromPoint(cx, cy)?.closest('.page');
    if (!page) return;
    const i = +page.dataset.i, [x, y] = toPage({ clientX: cx, clientY: cy }, i), gid = db.uid();
    closeTextEdit();
    addItems(i, lines.map((p, n) => ({ t: 's', id: db.uid(), k: 'pen', c: st.hues.pen, w: widths ? +Math.max(0.3, widths[n]).toFixed(2) : width('pen'), p: p.map((v, k) => +(v + (k % 2 ? y : x)).toFixed(2)), g: gid })));
  },
}).catch(console.error);
db.persist();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* 使えない環境 */ });
  // ネットなしで使うためのものが、全部そろったかを一覧の下に出す
  navigator.serviceWorker.ready.then(r => {
    const c = new MessageChannel();
    c.port1.onmessage = e => { $('offline').textContent = e.data ? '・ネットなしでも使えます' : '・ネットなしで使う準備が、まだできていません。ネットにつないで開き直してください'; };
    r.active.postMessage('ready?', [c.port2]);
  }).catch(() => { /* 使えない環境 */ });
}
renderHome();
window.ksReady = true; // 起動できた（index.html の見張りが見る）
try { sessionStorage.removeItem('ks-repair'); } catch (e) { /* 使えない環境 */ }
// 使わなくなった動画と音を片付ける（消した直後に元へ戻す場合があるので、1日たったものだけ）
setTimeout(() => db.cleanMedia(864e5).catch(console.error), 5000);
