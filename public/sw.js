// v6 (2026-12-24): bumped for the BBCode [rules]/[rule] shout tags so
// phones drop caches from before that deploy and load the fresh bundle.
// v5 (2026-12-16): bumped for the Two Friends logo (Option B) so phones
// install the fresh service worker and drop old caches holding the old
// logo/manifest. Push handlers below use the new icon + badge defaults.
const CACHE = 'friends-bd-v6';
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
    // The server sends url/replyUrl either top-level or under data.
    const payloadData = data.data || {};
    const url = data.url || payloadData.url || '/';
    const replyUrl = data.replyUrl || payloadData.replyUrl;
    // Actions come from the payload when present. Otherwise default to
    // View, plus Reply when a replyUrl is available. NOTE: these are
    // deep-link actions — tapping Reply opens the reply page in the app.
    // True inline reply (typing inside the notification) is NOT
    // implemented; the notification cannot carry a text input here.
    const actions = Array.isArray(data.actions) && data.actions.length
      ? data.actions
      : (replyUrl
        ? [{ action: 'view', title: 'View' }, { action: 'reply', title: 'Reply' }]
        : [{ action: 'view', title: 'View' }]);
    const options = {
      body: data.body || '',
      icon: data.icon || '/icon-192.png',
      badge: data.badge || '/badge-96.png',
      data: { url, replyUrl: replyUrl || undefined, type: data.type || payloadData.type || undefined },
      vibrate: [200, 100, 200],
      tag: data.tag || 'default',
      renotify: !!data.tag,
      actions,
    };
    e.waitUntil(self.registration.showNotification(title, options));
  } catch (_) {}
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  // 'reply' opens the reply page; anything else (incl. 'view' and a tap
  // on the notification body) opens the notification URL.
  const targetUrl = (e.action === 'reply' && data.replyUrl) ? data.replyUrl : (data.url || '/');
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const target = new URL(targetUrl, self.location.origin).href;
      for (const client of list) {
        try {
          if (new URL(client.url).href === target) return client.focus();
        } catch (_) {}
      }
      return clients.openWindow(targetUrl);
    })
  );
});
