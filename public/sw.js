const CACHE = 'friends-bd-v3';
const STATIC_ASSETS = ['/', '/login', '/signup', '/welcome'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
  );
  e.waitUntil(clients.claim());
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (e.request.url.includes('/api/')) {
    e.respondWith(fetch(e.request).catch(() => new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
    return;
  }
  // Cross-origin requests (fonts, CDNs) pass through untouched.
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  // Navigations (HTML documents, incl. '/'): NETWORK-FIRST so a deploy is
  // never served as a stale cached page. The old cache-first handler served
  // pre-deploy index.html whose hashed JS bundle Vercel had already pruned
  // (old bundle URLs return the SPA fallback HTML instead of JS), breaking
  // the first visit after every deploy. The cache is only the offline fallback.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => caches.match(e.request))
    );
    return;
  }

  // Vite emits hashed, immutable assets under /assets/ (one hash per deploy):
  // cache-first is safe here because the URL itself changes on every deploy.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        if (cached) return cached;
        return fetch(e.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // All other same-origin GETs (unhashed CSS, manifest, images, sw.js):
  // network-first with cache fallback, so unversioned files never go stale.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request))
  );
});

self.addEventListener('push', (e) => {
  if (!e.data) return;
  try {
    const data = e.data.json();
    const title = data.title || 'FriendsBD';
    const options = {
      body: data.body || '',
      icon: data.icon || '/friends_bd_logo.png',
      badge: '/friends_bd_logo.png',
      data: { url: data.url || '/' },
      vibrate: [200, 100, 200],
      tag: data.tag || 'default'
    };
    e.waitUntil(self.registration.showNotification(title, options));
  } catch (_) {}
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil(clients.openWindow(url));
});
