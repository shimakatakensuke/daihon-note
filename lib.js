// 外部ライブラリの読み込み（pdf.js / pdf-lib）
const PDFJS_VER = '4.10.38';
const PDFJS = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/legacy/build/`;
const PDFLIB = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';

let pdfjsP = null;
export function pdfjs() {
  if (!pdfjsP) {
    pdfjsP = import(PDFJS + 'pdf.min.mjs').then(m => {
      m.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
      return m;
    });
  }
  return pdfjsP;
}

export async function openPdf(buf) {
  const lib = await pdfjs();
  // pdf.js は渡したバッファを手放す（detach）ので、コピーを渡す
  return lib.getDocument({
    data: new Uint8Array(buf.slice(0)),
    cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/standard_fonts/`,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
}

let pdflibP = null;
export function pdflib() {
  if (!pdflibP) {
    pdflibP = new Promise((resolve, reject) => {
      if (window.PDFLib) return resolve(window.PDFLib);
      const s = document.createElement('script');
      s.src = PDFLIB;
      s.onload = () => resolve(window.PDFLib);
      s.onerror = () => { pdflibP = null; reject(new Error('pdf-lib を読み込めませんでした（ネット接続を確認してください）')); };
      document.head.appendChild(s);
    });
  }
  return pdflibP;
}

// ページの一部だけを描く。x, y, w, h は scale 倍したときの px
export async function renderPart(page, scale, x, y, w, h) {
  const lib = await pdfjs(), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w)); canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale, offsetX: -x, offsetY: -y }), annotationMode: lib.AnnotationMode.ENABLE }).promise;
  return canvas;
}

// ページを canvas に描く。annots=false なら PDF に元からある書き込みは描かない
export async function renderPage(page, canvas, scale, annots) {
  const lib = await pdfjs();
  const vp = page.getViewport({ scale });
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const task = page.render({
    canvasContext: ctx,
    viewport: vp,
    annotationMode: annots ? lib.AnnotationMode.ENABLE : lib.AnnotationMode.DISABLE,
  });
  await task.promise;
  return canvas;
}
