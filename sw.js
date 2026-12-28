const CACHE_NAME = 'glucotracx-v17';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './foods.js',
  './pdf.js',
  './app.js',
  './manifest.json',
  './icon-192.png?v=2',
  './icon-512.png?v=2'
];

let swRescueTimeout = null;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin === location.origin) {
    event.respondWith(
      fetch(event.request)
        .then(resp => {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
          return resp;
        })
        .catch(() => caches.match(event.request))
    );
  }
});

// Handle background timer & notification messages from app.js
self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SHOW_NOTIFICATION') {
    event.waitUntil(
      self.registration.showNotification(data.title || 'GlucoTracx', {
        body: data.body || '',
        icon: './icon-192.png?v=2',
        badge: './icon-192.png?v=2',
        tag: data.tag || 'glucotracx-alert',
        vibrate: [200, 100, 200, 100, 300],
        requireInteraction: true,
        data: { hash: data.hash || '' }
      })
    );
  } else if (data.type === 'SCHEDULE_RESCUE_TIMER') {
    if (swRescueTimeout) clearTimeout(swRescueTimeout);
    const delay = Math.max(0, Number(data.endTs || 0) - Date.now());
    if (delay > 0 && delay <= 3600000) {
      swRescueTimeout = setTimeout(() => {
        self.registration.showNotification('⏰ 20-Min Rescue Timer Up!', {
          body: '20 minutes have passed. Re-check your blood glucose reading now.',
          icon: './icon-192.png?v=2',
          badge: './icon-192.png?v=2',
          tag: 'gt-rescue-timer',
          vibrate: [250, 100, 250, 100, 300],
          requireInteraction: true,
          data: { hash: '#rescue' }
        });
        swRescueTimeout = null;
      }, delay);
    }
  } else if (data.type === 'CANCEL_RESCUE_TIMER') {
    if (swRescueTimeout) {
      clearTimeout(swRescueTimeout);
      swRescueTimeout = null;
    }
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetHash = (event.notification.data && event.notification.data.hash) || '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (targetHash) client.postMessage({ type: 'NAVIGATE_HASH', hash: targetHash });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html' + targetHash);
      }
    })
  );
});
