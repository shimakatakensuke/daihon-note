// PDF に元からある書き込みの取り込み / PDF への書き出し / ページの付け足し
import { pdfjs, pdflib, renderPage } from './lib.js';
import { drawCanvas, bbox, rawBox, pathD, MARK } from './ink.js';
import { uid } from './db.js';

const SKIP = new Set(['Link', 'Widget', 'Popup']);

function colorHex(c) {
  if (!c || c.length < 3) return '#1b1b1b';
  return '#' + [0, 1, 2].map(i => Math.round(c[i]).toString(16).padStart(2, '0')).join('');
}

// inkLists は版によって [[{x,y}...]] か [Float32Array] のどちらか
function inkPaths(a) {
  const out = [];
  for (const l of a.inkLists || []) {
    const flat = [];
    if (l && typeof l[0] === 'number') { for (let i = 0; i < l.length; i++) flat.push(l[i]); }
    else for (const pt of l || []) flat.push(pt.x, pt.y);
    if (flat.length >= 2) out.push(flat);
  }
  return out;
}

// 1ページ分の注釈を読む。戻り値 { items, count }
export async function readPageAnnots(page, wantImages = true) {
  const lib = await pdfjs();
  const annots = (await page.getAnnotations({ intent: 'display' })).filter(a => !SKIP.has(a.subtype));
  if (!annots.length) return { items: [], count: 0 };
  const vp = page.getViewport({ scale: 1 });
  const items = [];
  const others = [];
  for (const a of annots) {
    const paths = a.subtype === 'Ink' ? inkPaths(a) : [];
    if (paths.length) {
      const c = colorHex(a.color);
      const w = Math.max(0.5, a.borderStyle?.width || 1);
      const hl = (a.opacity != null && a.opacity < 0.8) || w >= 6;
      for (const p of paths) {
        const q = [];
        for (let i = 0; i < p.length; i += 2) {
          const [x, y] = vp.convertToViewportPoint(p[i], p[i + 1]);
          q.push(+x.toFixed(2), +y.toFixed(2));
        }
        items.push({ t: 's', id: uid(), k: hl ? 'hl' : 'pen', c, w, p: q });
      }
    } else {
      others.push(a);
    }
  }
  if (others.length && wantImages) items.push(...await annotImages(lib, page, vp, others, items));
  return { items, count: annots.length };
}

// ペン以外（スタンプ・図形・文字など）は、見た目をそのまま画像として切り出す
async function annotImages(lib, page, vp, annots, inkItems) {
  const S = 2.5;
  const base = await renderPage(page, document.createElement('canvas'), S, false);
  const full = await renderPage(page, document.createElement('canvas'), S, true);
  const W = base.width, H = base.height;
  const b = base.getContext('2d').getImageData(0, 0, W, H).data;
  const f = full.getContext('2d').getImageData(0, 0, W, H).data;
  // ペンの線は別に持っているので、切り出しから外す
  const mask = document.createElement('canvas');
  mask.width = W; mask.height = H;
  const mc = mask.getContext('2d');
  await drawCanvas(mc, inkItems.map(it => ({ ...it, w: it.w + 2.5, k: 'pen' })), S);
  const m = mc.getImageData(0, 0, W, H).data;

  const out = [];
  for (const a of annots) {
    const r = vp.convertToViewportRectangle(a.rect);
    const x0 = Math.max(0, Math.floor(Math.min(r[0], r[2]) * S) - 2);
    const y0 = Math.max(0, Math.floor(Math.min(r[1], r[3]) * S) - 2);
    const x1 = Math.min(W, Math.ceil(Math.max(r[0], r[2]) * S) + 2);
    const y1 = Math.min(H, Math.ceil(Math.max(r[1], r[3]) * S) + 2);
    const w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) continue;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const cx = c.getContext('2d');
    const img = cx.createImageData(w, h);
    let n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((y + y0) * W + (x + x0)) * 4, o = (y * w + x) * 4;
        const d = Math.abs(f[i] - b[i]) + Math.abs(f[i + 1] - b[i + 1]) + Math.abs(f[i + 2] - b[i + 2]);
        if (d > 24 && m[i + 3] === 0) {
          img.data[o] = f[i]; img.data[o + 1] = f[i + 1]; img.data[o + 2] = f[i + 2];
          img.data[o + 3] = Math.min(255, d * 2);
          n++;
        }
      }
    }
    if (n < 6) continue;
    cx.putImageData(img, 0, 0);
    out.push({ t: 'i', id: uid(), x: +(x0 / S).toFixed(2), y: +(y0 / S).toFixed(2), w: +(w / S).toFixed(2), h: +(h / S).toFixed(2), src: c.toDataURL('image/png') });
  }
  return out;
}

export async function countAnnots(pdf) {
  let n = 0;
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    n += (await page.getAnnotations({ intent: 'display' })).filter(a => !SKIP.has(a.subtype)).length;
  }
  return n;
}

// PDF の注釈（リンクとフォーム以外）を消す
function stripAnnots(L, page) {
  const { PDFName, PDFArray } = L;
  const arr = page.node.lookup(PDFName.of('Annots'));
  if (!(arr instanceof PDFArray)) return;
  const keep = [];
  for (let i = 0; i < arr.size(); i++) {
    const a = arr.lookup(i);
    const st = a?.lookup?.(PDFName.of('Subtype'))?.toString?.() || '';
    if (st === '/Link' || st === '/Widget') keep.push(arr.get(i));
  }
  if (keep.length) page.node.set(PDFName.of('Annots'), page.doc.context.obj(keep));
  else page.node.delete(PDFName.of('Annots'));
}

const rgbOf = (L, hex) => {
  const n = parseInt(String(hex || '#000').slice(1), 16);
  return L.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

// 1つのアイテムを小さな PNG にする（日本語の文字など）
async function itemPng(doc, it) {
  const S = 4;
  const b = bbox(it);
  const pad = 2;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil((b.w + pad * 2) * S));
  c.height = Math.max(1, Math.ceil((b.h + pad * 2) * S));
  const ctx = c.getContext('2d');
  ctx.translate(-(b.x - pad) * S, -(b.y - pad) * S);
  await drawCanvas(ctx, [it], S);
  const bytes = dataUrlBytes(c.toDataURL('image/png'));
  return { img: await doc.embedPng(bytes), x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
}
function dataUrlBytes(u) {
  const s = atob(u.slice(u.indexOf(',') + 1));
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

const f2 = v => (Math.round(v * 100) / 100).toString();

// 線を PDF の描画命令にする（画面と同じ、中点を通る2次曲線 → 3次曲線に変換）
function strokeOps(p, H) {
  const n = p.length / 2;
  const P = i => [p[i * 2], H - p[i * 2 + 1]];
  if (n === 1) { const [x, y] = P(0); return `${f2(x)} ${f2(y)} m ${f2(x + 0.01)} ${f2(y)} l`; }
  let [sx, sy] = P(0);
  let o = `${f2(sx)} ${f2(sy)} m`;
  if (n === 2) { const [x, y] = P(1); return `${o} ${f2(x)} ${f2(y)} l`; }
  for (let i = 1; i < n - 1; i++) {
    const [cx, cy] = P(i), [nx, ny] = P(i + 1);
    const ex = (cx + nx) / 2, ey = (cy + ny) / 2;
    o += ` ${f2(sx + (2 / 3) * (cx - sx))} ${f2(sy + (2 / 3) * (cy - sy))} ${f2(ex + (2 / 3) * (cx - ex))} ${f2(ey + (2 / 3) * (cy - ey))} ${f2(ex)} ${f2(ey)} c`;
    sx = ex; sy = ey;
  }
  const [lx, ly] = P(n - 1);
  return `${o} ${f2(lx)} ${f2(ly)} l`;
}

// 画面の向きのページ座標（左下原点・上向き、大きさ w×h）→ PDF の座標。ページの回転と表示範囲のずれを吸収する
function pageMatrix(p) {
  const b = p.getCropBox(), r = ((p.getRotation().angle % 360) + 360) % 360;
  if (r === 90) return { w: b.height, h: b.width, m: [0, 1, -1, 0, b.x + b.width, b.y] };
  if (r === 180) return { w: b.width, h: b.height, m: [-1, 0, 0, -1, b.x + b.width, b.y + b.height] };
  if (r === 270) return { w: b.height, h: b.width, m: [0, -1, 1, 0, b.x, b.y + b.height] };
  return { w: b.width, h: b.height, m: [1, 0, 0, 1, b.x, b.y] };
}

// 傾き（時計回りの度）を PDF の座標（上向き）の行列にする
function tiltMatrix(it, H) {
  const b = rawBox(it), cx = b.x + b.w / 2, cy = H - b.y - b.h / 2, a = -it.ro * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
}

// リンクを付けた絵は、PDF でも押して開けるようにする
function addLinks(L, doc, p, items) {
  const { h: H, m } = pageMatrix(p);
  const T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  for (const it of items) {
    if (it.t !== 'i' || !it.u) continue;
    const b = bbox(it), [x0, y0] = T(b.x, H - b.y - b.h), [x1, y1] = T(b.x + b.w, H - b.y);
    p.node.addAnnot(doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)].map(v => +f2(v)), Border: [0, 0, 0], F: 4,
      A: { Type: 'Action', S: 'URI', URI: L.PDFString.of(it.u.replace(/\\/g, '%5C').replace(/\(/g, '%28').replace(/\)/g, '%29')) },
    })));
  }
}

const embedImage = (doc, src) => (src.startsWith('data:image/jpeg') ? doc.embedJpg(dataUrlBytes(src)) : doc.embedPng(dataUrlBytes(src)));

// 書き込みを PDF の注釈として入れる
//  ペン・マーカー → Ink 注釈（注釈の編集に対応したアプリで消したり動かしたりできる）
//  番号・文字・画像 → Stamp 注釈（見た目は画像）
async function addAnnots(L, doc, p, items) {
  const ctx = doc.context;
  const { PDFString, PDFHexString, PDFName } = L;
  const { h: H, m } = pageMatrix(p);
  const T = (x, y) => [+f2(m[0] * x + m[2] * y + m[4]), +f2(m[1] * x + m[3] * y + m[5])];
  const now = PDFString.fromDate(new Date());
  const author = PDFHexString.fromText('ks_note');
  const add = dict => p.node.addAnnot(ctx.register(ctx.obj(dict)));
  const form = (box, ops, resources) => ctx.register(ctx.flateStream(ops, { Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: box, Matrix: m, Resources: resources }));
  const rectOf = box => {
    const [x0, y0] = T(box[0], box[1]), [x1, y1] = T(box[2], box[3]);
    return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
  };

  for (const it of items) {
    if (it.t === 's') {
      const hl = it.k === 'hl';
      const b = bbox(it);
      const box = [b.x, H - b.y - b.h, b.x + b.w, H - b.y].map(v => +f2(v));
      const c = rgbOf(L, it.c);
      const col = [c.red, c.green, c.blue].map(v => +v.toFixed(3));
      const ops = `q ${hl ? '/GS0 gs ' : ''}${col.join(' ')} RG ${f2(it.w)} w ${hl ? 0 : 1} J 1 j ${strokeOps(it.p, H)} S Q`;
      const res = hl ? { ExtGState: { GS0: { Type: 'ExtGState', CA: 0.38, BM: 'Multiply' } } } : {};
      const line = [];
      for (let k = 0; k < it.p.length; k += 2) line.push(...T(it.p[k], H - it.p[k + 1]));
      add({
        Type: 'Annot', Subtype: 'Ink', Rect: rectOf(box), InkList: [line], C: col,
        BS: { Type: 'Border', W: +f2(it.w), S: 'S' }, CA: hl ? 0.38 : 1, F: 4,
        AP: { N: form(box, ops, res) }, NM: PDFString.of(it.id), T: author, M: now,
      });
    } else {
      let img, x, y, w, h;
      if (it.t === 'i') { img = await embedImage(doc, it.src); ({ x, y, w, h } = it); }
      else ({ img, x, y, w, h } = await itemPng(doc, it));
      const o = it.t === 'i' ? bbox(it) : { x, y, w, h }, tilt = it.t === 'i' && it.ro ? `${tiltMatrix(it, H).map(v => v.toFixed(5)).join(' ')} cm ` : ''; // 番号と文字は、傾けた絵になっている
      const box = [o.x, H - o.y - o.h, o.x + o.w, H - o.y].map(v => +f2(v));
      const ops = `q ${tilt}${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(H - y - h)} cm /Im0 Do Q`;
      add({
        Type: 'Annot', Subtype: 'Stamp', Name: PDFName.of('Draft'), Rect: rectOf(box), F: 4,
        AP: { N: form(box, ops, { XObject: { Im0: img.ref } }) }, NM: PDFString.of(it.id), T: author, M: now,
      });
    }
  }
}

// 書き込みを台本の印刷と同じ層に描き込む
async function drawFlat(L, doc, p, items, font) {
  const { h: H, m } = pageMatrix(p);
  p.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(...m));
  for (const src of items) {
    const tilt = !!src.ro && src.t !== 's', it = tilt ? { ...src, ro: 0 } : src;
    if (tilt) p.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(...tiltMatrix(src, H)));
    if (it.t === 's') {
      const hl = it.k === 'hl';
      p.drawSvgPath(pathD(it.p), {
        x: 0, y: H,
        borderColor: rgbOf(L, it.c), borderWidth: it.w,
        borderOpacity: hl ? 0.38 : 1,
        borderLineCap: hl ? L.LineCapStyle.Butt : L.LineCapStyle.Round,
        blendMode: hl ? L.BlendMode.Multiply : undefined,
      });
    } else if (it.t === 'n' && /^[\x20-\x7e]*$/.test(String(it.n))) {
      const b = bbox(it);
      p.drawRectangle({ x: b.x, y: H - b.y - b.h, width: b.w, height: b.h, color: L.rgb(1, 1, 1), opacity: 0.55, borderColor: rgbOf(L, it.c), borderWidth: Math.max(1, b.h / 14) });
      const size = b.h * 0.95, txt = String(it.n);
      p.drawText(txt, { x: it.x - font.widthOfTextAtSize(txt, size) / 2, y: H - it.y - b.h * 0.36, size, font, color: rgbOf(L, it.c) });
    } else if (it.t === 'b') {
      const box = { x: it.x, y: H - it.y - it.h, width: it.w, height: it.h };
      p.drawRectangle({ ...box, color: rgbOf(L, it.c), opacity: MARK.fill, blendMode: L.BlendMode.Multiply });
      p.drawRectangle({ ...box, borderColor: rgbOf(L, it.c), borderWidth: MARK.line });
    } else if (it.t === 'i') {
      p.drawImage(await embedImage(doc, it.src), { x: it.x, y: H - it.y - it.h, width: it.w, height: it.h });
    } else {
      const r = await itemPng(doc, it);
      p.drawImage(r.img, { x: r.x, y: H - r.y - r.h, width: r.w, height: r.h });
    }
    if (tilt) p.pushOperators(L.popGraphicsState());
  }
  p.pushOperators(L.popGraphicsState());
}

async function loadDoc(L, buf) {
  const d = await L.PDFDocument.load(buf, { ignoreEncryption: true });
  if (d.isEncrypted) throw new Error('このPDFは保護（パスワードや編集の制限）がかかっているので、書き出しやページの追加ができません。保護を外したPDFを使ってください。');
  return d;
}

// ページの順番を入れ替える（リンクなどを残すため、ページ自体は作り直さない）
function reorderPages(L, doc, order) {
  const { PDFName } = L;
  const pages = doc.getPages();
  const root = doc.context.nextRef();
  for (const p of pages) {
    for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
      const v = p.node.getInheritableAttribute(PDFName.of(k));
      if (v) p.node.set(PDFName.of(k), v);
    }
    p.node.set(PDFName.of('Parent'), root);
  }
  doc.context.assign(root, doc.context.obj({ Type: 'Pages', Kids: order.map(i => pages[i].ref), Count: order.length }));
  doc.catalog.set(PDFName.of('Pages'), root);
}

// 書き込み入りの PDF を作る
//  editable=false: 台本の印刷と同じ層に描き込む（どのアプリでも同じに見える・消せない）
//  editable=true : 注釈として入れる（このアプリで取り込み直せる）
export async function exportPdf(buf, notes, stripOld, onProg, editable = false) {
  const L = await pdflib();
  const doc = await loadDoc(L, buf);
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const pages = doc.getPages();
  const idxs = Object.keys(notes.pages).map(Number).filter(i => notes.pages[i]?.length && i < pages.length);
  // 取り込み済みの元の注釈は、二重にならないよう先に消す（新しく入れる注釈を消さないよう、最初に）
  if (stripOld) for (const p of pages) stripAnnots(L, p);
  let k = 0;
  for (const i of idxs) {
    if (editable) await addAnnots(L, doc, pages[i], notes.pages[i]);
    else await drawFlat(L, doc, pages[i], notes.pages[i], font);
    addLinks(L, doc, pages[i], notes.pages[i]);
    onProg?.(++k / idxs.length);
    if (k % 5 === 0) await new Promise(r => setTimeout(r, 0));
  }
  const order = notes.order;
  if (order?.length === pages.length && order.some((v, j) => v !== j)) { await doc.flush(); reorderPages(L, doc, order); }
  return doc.save();
}

// 何も書いていない1ページの PDF を作る。paper: plain 無地 / ruled 罫線（7mm）/ grid 方眼（5mm）
export async function blankPdf(w, h, paper = 'plain') {
  const L = await pdflib();
  const d = await L.PDFDocument.create();
  const p = d.addPage([w, h]), mm = 72 / 25.4;
  const line = (x0, y0, x1, y1, t = 0.5) => p.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: t, color: L.rgb(0.68, 0.76, 0.86) });
  if (paper === 'ruled') {
    for (let y = h - 20 * mm; y > 10 * mm; y -= 7 * mm) line(10 * mm, y, w - 10 * mm, y);
  } else if (paper === 'grid') {
    // 端の余りが左右・上下で同じになるよう、真ん中に寄せる
    const s = 5 * mm, nx = Math.floor((w + 0.1) / s), ny = Math.floor((h + 0.1) / s), x0 = (w - nx * s) / 2, y0 = (h - ny * s) / 2;
    for (let k = 0; k <= nx; k++) line(x0 + k * s, 0, x0 + k * s, h, 0.4);
    for (let k = 0; k <= ny; k++) line(0, y0 + k * s, w, y0 + k * s, 0.4);
  }
  return toBuffer(await d.save());
}

// 画像（JPEG の data URL）1枚を、そのまま1ページにした PDF を作る。大きさは 幅 mw・高さ mh に収まるところまで。r は 高さ÷幅
export async function imagePdf(src, r, mw, mh) {
  const L = await pdflib();
  const d = await L.PDFDocument.create();
  const w = Math.min(mw, mh / r), h = w * r;
  d.addPage([w, h]).drawImage(await d.embedJpg(dataUrlBytes(src)), { x: 0, y: 0, width: w, height: h });
  return toBuffer(await d.save());
}

// 1ページを取り除いた PDF を作る（中身もファイルに残さない）
export async function removePage(buf, idx) {
  const L = await pdflib();
  const src = await loadDoc(L, buf);
  const out = await L.PDFDocument.create();
  const keep = src.getPageIndices().filter(i => i !== idx);
  for (const p of await out.copyPages(src, keep)) out.addPage(p);
  return toBuffer(await out.save());
}
const toBuffer = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);

// 新しい稿の PDF の後ろに、古い稿のページを付け足す
export async function appendPages(newBuf, oldBuf, oldIdxs, stripOld) {
  const L = await pdflib();
  const nd = await loadDoc(L, newBuf);
  const od = await loadDoc(L, oldBuf);
  const copied = await nd.copyPages(od, oldIdxs);
  for (const p of copied) {
    if (stripOld) stripAnnots(L, p);
    nd.addPage(p);
  }
  return toBuffer(await nd.save());
}
