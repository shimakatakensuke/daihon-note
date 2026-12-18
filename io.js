// PDF に元からある書き込みの取り込み / PDF への書き出し / ページの付け足し
import { pdfjs, pdflib, renderPage } from './lib.js';
import { drawCanvas, bbox, pathD } from './ink.js';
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

// 書き込みを描き込んだ PDF を作る。線はベクターのまま、画像と文字は小さい画像で入れる
export async function exportPdf(buf, notes, pdfjsDoc, stripOld, onProg) {
  const L = await pdflib();
  const doc = await L.PDFDocument.load(buf, { ignoreEncryption: true });
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const pages = doc.getPages();
  const idxs = Object.keys(notes.pages).map(Number).filter(i => notes.pages[i]?.length && i < pages.length);
  let k = 0;
  for (const i of idxs) {
    const p = pages[i];
    if (stripOld) stripAnnots(L, p);
    const cb = p.getCropBox ? p.getCropBox() : { x: 0, y: 0, ...p.getSize() };
    // ページ座標（左上原点・下向き）→ PDF 座標（左下原点・上向き）
    // 回転指定のあるページはまだ考慮していない（台本PDFでは回転なしが普通）
    const X = x => cb.x + x, Y = y => cb.y + cb.height - y;
    for (const it of notes.pages[i]) {
      if (it.t === 's') {
        const hl = it.k === 'hl';
        p.drawSvgPath(pathD(it.p), {
          x: cb.x, y: cb.y + cb.height,
          borderColor: rgbOf(L, it.c), borderWidth: it.w,
          borderOpacity: hl ? 0.38 : 1,
          borderLineCap: hl ? L.LineCapStyle.Butt : L.LineCapStyle.Round,
          blendMode: hl ? L.BlendMode.Multiply : undefined,
        });
      } else if (it.t === 'n' && /^[\x20-\x7e]*$/.test(String(it.n))) {
        const b = bbox(it);
        p.drawRectangle({ x: X(b.x), y: Y(b.y + b.h), width: b.w, height: b.h, color: L.rgb(1, 1, 1), opacity: 0.55, borderColor: rgbOf(L, it.c), borderWidth: Math.max(1, b.h / 14) });
        const size = b.h * 0.95, txt = String(it.n);
        p.drawText(txt, { x: X(it.x) - font.widthOfTextAtSize(txt, size) / 2, y: Y(it.y + b.h * 0.36), size, font, color: rgbOf(L, it.c) });
      } else if (it.t === 'i') {
        const img = await doc.embedPng(dataUrlBytes(it.src));
        p.drawImage(img, { x: X(it.x), y: Y(it.y + it.h), width: it.w, height: it.h });
      } else {
        const r = await itemPng(doc, it);
        p.drawImage(r.img, { x: X(r.x), y: Y(r.y + r.h), width: r.w, height: r.h });
      }
    }
    onProg?.(++k / idxs.length);
    if (k % 5 === 0) await new Promise(r => setTimeout(r, 0));
  }
  if (stripOld) for (const p of pages) stripAnnots(L, p);
  return doc.save();
}

// 新しい稿の PDF の後ろに、古い稿のページを付け足す
export async function appendPages(newBuf, oldBuf, oldIdxs, stripOld) {
  const L = await pdflib();
  const nd = await L.PDFDocument.load(newBuf, { ignoreEncryption: true });
  const od = await L.PDFDocument.load(oldBuf, { ignoreEncryption: true });
  const copied = await nd.copyPages(od, oldIdxs);
  for (const p of copied) {
    if (stripOld) stripAnnots(L, p);
    nd.addPage(p);
  }
  const out = await nd.save();
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}
