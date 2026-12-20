// オフラインでも開けるように、アプリとライブラリをキャッシュする
const CACHE = 'daihon-note-v31';
const APP = ['./', 'index.html', 'style.css', 'app.js', 'db.js', 'lib.js', 'ink.js', 'io.js', 'migrate.js', 'bundle.js', 'shapes.js', 'palette.js', 'overview.js', 'q.js', 'ocr.js', 'media.js', 'calc.js', 'calendar.js', 'toc.js', 'paper.js', 'stroke.js', 'pentest.js', 'mark.js', 'zip.js', 'find.js', 'pageread.js', 'qr.svg', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'daihon-ocr').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    // アプリ本体：ネット優先（更新をすぐ反映）、つながらなければキャッシュ
    // no-cache: ブラウザが覚えている古いファイルをそのまま使わず、毎回新しいか確かめる（新旧が混ざると起動できない）
    e.respondWith(fetch(url.href, { cache: e.request.cache === 'reload' ? 'reload' : 'no-cache' }).then(async r => {
      if (!r.ok) return await caches.match(e.request, { ignoreSearch: true }) || r;
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  } else if (url.hostname === 'cdn.jsdelivr.net') {
    // バージョン固定のライブラリ：キャッシュ優先
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    })));
  }
});
