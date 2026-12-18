/* 九瓶 · 离线缓存 + 已存视频读取
   部署到 https 环境（或本机 localhost）时生效，浏览器安全限制。
   作用：
   1. 装到主屏幕后即使断网也能打开；
   2. 拦截 ./opfs/<id> 的请求，从浏览器存储（OPFS）读出视频，
      支持 Range（拖动进度条）。
*/
const CACHE = 'jiuping-v2';
const ASSETS = ['./', './index.html'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.all(ASSETS.map(u => c.add(u).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

async function opfsHandle(req, url) {
  try {
    const id = decodeURIComponent((url.pathname.split('/opfs/')[1] || ''));
    if (!id) return new Response('bad id', { status: 404 });
    const mime = url.searchParams.get('t') || 'video/mp4';

    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('jiuping');
    const fh = await dir.getFileHandle(id);
    const file = await fh.getFile();
    const size = file.size;

    const range = req.headers.get('range');
    if (range) {
      const m = /bytes=\s*(\d*)\s*-\s*(\d*)/i.exec(range);
      let start = m && m[1] !== '' ? parseInt(m[1], 10) : 0;
      let end = m && m[2] !== '' ? parseInt(m[2], 10) : size - 1;
      if (!isFinite(start) || start < 0) start = 0;
      if (!isFinite(end) || end >= size) end = size - 1;
      if (start > end || start >= size) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      const chunk = file.slice(start, end + 1);
      return new Response(chunk, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
          'Content-Type': mime,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Accept-Ranges': 'bytes'
        }
      });
    }

    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(size),
        'Accept-Ranges': 'bytes'
      }
    });
  } catch (err) {
    return new Response('not found', { status: 404 });
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/opfs/')) {
    e.respondWith(opfsHandle(req, url));
    return;
  }

  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit || caches.match('./index.html'));
      return hit || net;
    })
  );
});