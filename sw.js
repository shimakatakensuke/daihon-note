// オフラインでも開けるように、アプリとライブラリをキャッシュする
// 同じ住所の ver2（ks-note2-…）の保存場所には触らない。OCR のデータ（daihon-ocr）は共用
const CACHE = 'daihon-note-v60';
const APP = ['./', 'index.html', 'style.css', 'app.js', 'db.js', 'lib.js', 'ink.js', 'io.js', 'migrate.js', 'bundle.js', 'shapes.js', 'palette.js', 'shelf.js', 'compare.js', 'help.js', 'clock.js', 'times.js', 'cuetime.js', 'wave.js', 'overview.js', 'q.js', 'ocr.js', 'media.js', 'calc.js', 'lay.js', 'write.js', 'calendar.js', 'toc.js', 'paper.js', 'stroke.js', 'pentest.js', 'mark.js', 'zip.js', 'find.js', 'pageread.js', 'qr.svg', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

// 外のライブラリ。版を変えないかぎり中身も変わらないので、アプリを更新しても消さない（LIB の名前は、版を変えたときだけ変える）
const LIB = 'daihon-note-lib-1';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/'; // lib.js と同じ版
const CORE = [PDFJS + 'legacy/build/pdf.min.mjs', PDFJS + 'legacy/build/pdf.worker.min.mjs', 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'];
// 日本語の文字の表と、標準の字形。これがないと、ネットのない所で初めて開く PDF の字が出ないことがある（合わせて約2MB）
const CMAPS = '78-EUC-H 78-EUC-V 78-H 78-RKSJ-H 78-RKSJ-V 78-V 78ms-RKSJ-H 78ms-RKSJ-V 83pv-RKSJ-H 90ms-RKSJ-H 90ms-RKSJ-V 90msp-RKSJ-H 90msp-RKSJ-V 90pv-RKSJ-H 90pv-RKSJ-V Add-H Add-RKSJ-H Add-RKSJ-V Add-V Adobe-CNS1-0 Adobe-CNS1-1 Adobe-CNS1-2 Adobe-CNS1-3 Adobe-CNS1-4 Adobe-CNS1-5 Adobe-CNS1-6 Adobe-CNS1-UCS2 Adobe-GB1-0 Adobe-GB1-1 Adobe-GB1-2 Adobe-GB1-3 Adobe-GB1-4 Adobe-GB1-5 Adobe-GB1-UCS2 Adobe-Japan1-0 Adobe-Japan1-1 Adobe-Japan1-2 Adobe-Japan1-3 Adobe-Japan1-4 Adobe-Japan1-5 Adobe-Japan1-6 Adobe-Japan1-UCS2 Adobe-Korea1-0 Adobe-Korea1-1 Adobe-Korea1-2 Adobe-Korea1-UCS2 B5-H B5-V B5pc-H B5pc-V CNS-EUC-H CNS-EUC-V CNS1-H CNS1-V CNS2-H CNS2-V ETen-B5-H ETen-B5-V ETenms-B5-H ETenms-B5-V ETHK-B5-H ETHK-B5-V EUC-H EUC-V Ext-H Ext-RKSJ-H Ext-RKSJ-V Ext-V GB-EUC-H GB-EUC-V GB-H GB-V GBK-EUC-H GBK-EUC-V GBK2K-H GBK2K-V GBKp-EUC-H GBKp-EUC-V GBpc-EUC-H GBpc-EUC-V GBT-EUC-H GBT-EUC-V GBT-H GBT-V GBTpc-EUC-H GBTpc-EUC-V H Hankaku Hiragana HKdla-B5-H HKdla-B5-V HKdlb-B5-H HKdlb-B5-V HKgccs-B5-H HKgccs-B5-V HKm314-B5-H HKm314-B5-V HKm471-B5-H HKm471-B5-V HKscs-B5-H HKscs-B5-V Katakana KSC-EUC-H KSC-EUC-V KSC-H KSC-Johab-H KSC-Johab-V KSC-V KSCms-UHC-H KSCms-UHC-HW-H KSCms-UHC-HW-V KSCms-UHC-V KSCpc-EUC-H KSCpc-EUC-V NWP-H NWP-V RKSJ-H RKSJ-V Roman UniCNS-UCS2-H UniCNS-UCS2-V UniCNS-UTF8-H UniCNS-UTF8-V UniCNS-UTF16-H UniCNS-UTF16-V UniCNS-UTF32-H UniCNS-UTF32-V UniGB-UCS2-H UniGB-UCS2-V UniGB-UTF8-H UniGB-UTF8-V UniGB-UTF16-H UniGB-UTF16-V UniGB-UTF32-H UniGB-UTF32-V UniJIS-UCS2-H UniJIS-UCS2-HW-H UniJIS-UCS2-HW-V UniJIS-UCS2-V UniJIS-UTF8-H UniJIS-UTF8-V UniJIS-UTF16-H UniJIS-UTF16-V UniJIS-UTF32-H UniJIS-UTF32-V UniJIS2004-UTF8-H UniJIS2004-UTF8-V UniJIS2004-UTF16-H UniJIS2004-UTF16-V UniJIS2004-UTF32-H UniJIS2004-UTF32-V UniJISPro-UCS2-HW-V UniJISPro-UCS2-V UniJISPro-UTF8-V UniJISX0213-UTF32-H UniJISX0213-UTF32-V UniJISX02132004-UTF32-H UniJISX02132004-UTF32-V UniKS-UCS2-H UniKS-UCS2-V UniKS-UTF8-H UniKS-UTF8-V UniKS-UTF16-H UniKS-UTF16-V UniKS-UTF32-H UniKS-UTF32-V V WP-Symbol';
const FONTS = 'FoxitDingbats.pfb FoxitFixed.pfb FoxitFixedBold.pfb FoxitFixedBoldItalic.pfb FoxitFixedItalic.pfb FoxitSerif.pfb FoxitSerifBold.pfb FoxitSerifBoldItalic.pfb FoxitSerifItalic.pfb FoxitSymbol.pfb LiberationSans-Bold.ttf LiberationSans-BoldItalic.ttf LiberationSans-Italic.ttf LiberationSans-Regular.ttf';
const EXTRA = [...CMAPS.split(' ').map(n => `${PDFJS}cmaps/${n}.bcmap`), ...FONTS.split(' ').map(n => `${PDFJS}standard_fonts/${n}`)];
async function keepLibs() {
  const c = await caches.open(LIB), have = new Set((await c.keys()).map(r => r.url)), lack = [...CORE, ...EXTRA].filter(u => !have.has(u));
  for (let i = 0; i < lack.length; i += 12) await c.addAll(lack.slice(i, i + 12));
}

self.addEventListener('install', e => {
  // ライブラリが取れなくても、アプリの更新は止めない（次に開いたときに、残りを取る）
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP.map(f => new Request(f, { cache: 'reload' })))).then(() => keepLibs().catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('message', e => {
  if (e.data === 'ready?') e.waitUntil(keepLibs().then(() => true, () => false).then(ok => e.ports[0]?.postMessage(ok)));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('daihon-note-') && k !== CACHE && k !== LIB).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    // アプリ本体：ネット優先（更新をすぐ反映）、つながらなければキャッシュ
    // no-cache: ブラウザが覚えている古いファイルをそのまま使わず、毎回新しいか確かめる（新旧が混ざると起動できない）
    e.respondWith(fetch(url.href, { cache: e.request.cache === 'reload' ? 'reload' : 'no-cache' }).then(async r => {
      if (!r.ok) return await caches.match(e.request, { ignoreSearch: true, cacheName: CACHE }) || r;
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true, cacheName: CACHE })));
  } else if (url.hostname === 'cdn.jsdelivr.net') {
    // バージョン固定のライブラリ：キャッシュ優先
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(LIB).then(c => c.put(e.request, copy)); }
      return r;
    })));
  }
});
