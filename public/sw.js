/* EP Local Pro AI — Service Worker
   Handles background push notifications for EP HUB Channel.
   Also caches Firebase CDN modules so iOS PWA standalone mode
   does not hang on gstatic.com ES module imports. */

// Versioned cache name — bump when changing the Firebase SDK version.
const FIREBASE_CACHE = 'ch-firebase-10.12.0';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  // Delete stale Firebase caches from old SW versions.
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k.startsWith('ch-firebase-') && k !== FIREBASE_CACHE)
          .map(k => caches.delete(k))
      ))
      .then(() => clients.claim())
  );
});

/* Cache-first for versioned Firebase CDN files.
   These URLs are immutable (version is in the path), so once cached
   they can be served forever without re-validation. */
self.addEventListener('fetch', event => {
  if (!event.request.url.includes('gstatic.com/firebasejs/')) return;
  event.respondWith(
    caches.open(FIREBASE_CACHE).then(cache =>
      cache.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(resp => {
          if (resp.ok) cache.put(event.request, resp.clone());
          return resp;
        });
      })
    )
  );
});

self.addEventListener('push', event => {
  if (!event.data) return;
  let payload;
  try { payload = event.data.json(); }
  catch { payload = { title: '📡 EP HUB Channel', body: event.data.text() }; }

  const {
    title  = '📡 EP HUB Channel',
    body   = 'New voice message',
    url    = '/',
    tag    = 'ch-call',
    direct = false
  } = payload;

  const options = {
    body,
    tag,
    renotify:           true,
    requireInteraction: true,
    // Stronger vibrate for direct messages
    vibrate: direct
      ? [500, 100, 500, 100, 500, 100, 500]
      : [300, 100, 300, 100, 300],
    data: { url }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      // Find the specific channel window (match on path + query string)
      const target = new URL(targetUrl, self.location.origin);
      const match  = list.find(c => {
        try {
          const cu = new URL(c.url);
          return cu.pathname === target.pathname && cu.search === target.search;
        } catch { return false; }
      });
      if (match) return match.focus();
      return clients.openWindow(targetUrl);
    })
  );
});
