// App 外殼的 Service Worker：只快取外殼本身（不快取 GAS 資料，資料永遠即時）
// B59：主程式由外殼自己存在 app-bundle 快取，這裡只負責保留它
const CACHE = 'todo-app-v58';   // B60：主程式改由這裡直接當成頁面提供（不再用 document.write）
const SHARE_CACHE = 'shared-files';   // B48：分享進來的檔案只暫放到網頁讀走為止（讀完立刻刪除）
const BUNDLE_CACHE = 'app-bundle';   // B59：外殼存的主程式（只有手機）；換版本時不要刪掉
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== SHARE_CACHE && k !== BUNDLE_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// B48：從其他 App「分享」到這裡（網址或檔案）
async function handleShare(req) {
  const fd = await req.formData();
  const files = fd.getAll('file').filter(f => f && typeof f === 'object' && f.size > 0);
  if (files.length) {
    const f = files[0];
    if (f.size > 20 * 1024 * 1024) return Response.redirect('./?share_text=' + encodeURIComponent('⚠️ 檔案太大（上限 20 MB）'), 303);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const c = await caches.open(SHARE_CACHE);
    await c.put('./__shared/' + id, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || '檔案') } }));
    return Response.redirect('./?viewer=' + id, 303);
  }
  const q = new URLSearchParams(), sh = { at: Date.now() };
  ['title', 'text', 'url'].forEach(k => { const v = fd.get(k); if (v && typeof v === 'string') { q.set('share_' + k, v); sh[k] = v; } });
  if (!sh.title && !sh.text && !sh.url) {   // B53：欄位名稱不同時（APK 包裝），把所有文字欄位合併當成分享文字
    const parts = []; for (const [k, v] of fd.entries()) if (typeof v === 'string' && v.trim()) parts.push(v.trim());
    if (parts.length) { sh.text = parts.join(' ').substring(0, 2000); q.set('share_text', sh.text); }
  }
  // B53：APK 已經開著時頁面不一定會重新載入 → 先暫存一份，網頁回到畫面時來拿（拿完立刻刪除，3 分鐘後失效）
  try { const c = await caches.open(SHARE_CACHE); await c.put('./__shared/pending-share', new Response(JSON.stringify(sh), { headers: { 'Content-Type': 'application/json' } })); } catch (e) {}
  return Response.redirect('./?' + q.toString(), 303);
}

// B60：打開 App（網址列的頁面）時，手機上若已存好主程式，就直接把主程式當成這一頁回傳
//   → 和以前一樣是「正常載入的網頁」，版面、安全區域、手勢都跟原本相同；沒存好就回傳登入外殼
//   只提供有「__bundleV2」標記的主程式（會自己檢查新版本）；舊的主程式交給外殼先更新
async function serveApp(req) {
  try {
    const c = await caches.open(BUNDLE_CACHE), r = await c.match('./__app-bundle');
    if (r) {
      const b = await r.json();
      if (b && b.html && b.html.indexOf('__bundleV2') >= 0) return new Response(b.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
  } catch (e) {}
  return fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./', copy)); return res; })
    .catch(() => caches.match('./', { ignoreSearch: true }).then(r => r || caches.match('./index.html')));
}
function isAppPage(url) {
  const base = new URL(self.registration.scope).pathname;
  return url.pathname === base || url.pathname === base + 'index.html';
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && e.request.method === 'GET' && e.request.mode === 'navigate' && isAppPage(url)) {
    e.respondWith(serveApp(e.request));
    return;
  }
  if (url.origin === self.location.origin && e.request.method === 'POST' && url.searchParams.has('share-target')) {
    e.respondWith(handleShare(e.request).catch(() => Response.redirect('./', 303)));
    return;
  }
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;   // GAS 等外部請求不攔截
  if (url.pathname.indexOf('/__shared/') >= 0) return;
  e.respondWith(
    fetch(e.request)
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
