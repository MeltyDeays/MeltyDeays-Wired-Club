// Service Worker Oficial PWA & Web Push de MeltyDeays Wired Club (v2.9.101)
const CACHE_NAME = 'wired-club-v2.9.101';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './faq.html',
  './privacidad.html',
  './terminos.html',
  './favicon.svg',
  './manifest.webmanifest',
  './styles.css',
  './css/core.css',
  './css/client.css',
  './css/admin.css',
  './css/responsive.css',
  './css/modals/index.css',
  './css/modals/base.css',
  './css/modals/auth.css',
  './css/modals/voucher.css',
  './css/modals/confirm-redeem.css',
  './css/modals/lightbox.css',
  './css/modals/preorder.css',
  './css/modals/admin.css',
  './css/modals/invoice.css',
  './css/modals/users.css',
  './css/modals/print-sheet.css',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon.svg',
  './assets/icons/apple-touch-icon.png'
];

// 1. Instalación y precaching del shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('[SW] Aviso precaching no-crítico:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// 2. Activación y purga de versiones anteriores de caché
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Interceptor Fetch (Criterio obligatorio Chromium PWA + Resiliencia Offline)
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Ignorar métodos no GET
  if (event.request.method !== 'GET') return;

  // Ignorar extensiones de navegador y esquemas no HTTP(S)
  if (!url.protocol.startsWith('http')) return;

  // Interceptar exclusivamente recursos propios (Same-Origin)
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Forzar revalidación en /js/ y /css/ para neutralizar entradas previas con cache immutable
  const isCodeAsset = url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/') || url.pathname === '/styles.css';
  const fetchPromise = isCodeAsset
    ? fetch(event.request, { cache: 'no-cache' })
    : fetch(event.request);

  // Estrategia Network-First con fallback a CacheStorage local
  event.respondWith(
    fetchPromise
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
          if (cachedResponse) return cachedResponse;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html', { ignoreSearch: true }).then((r) => r || new Response('', { status: 404 }));
          }
          return new Response('', { status: 408, statusText: 'Offline' });
        });
      })
  );
});

// 4. Recepción de eventos push en segundo plano
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'MeltyDeays Wired Club', body: event.data.text() };
    }
  }

  const title = data.title || '⚡ MeltyDeays · The Wired Club';
  const options = {
    body: data.body || '¡Nuevas recompensas y descuentos gaming disponibles en tu club!',
    icon: data.icon || './assets/icons/icon-192.png',
    badge: data.badge || './assets/icons/icon-192.png',
    vibrate: [100, 50, 100],
    data: {
      url: data.url || '/',
      rewardId: data.rewardId || null
    },
    tag: data.tag || 'wired-club-notif',
    renotify: true
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// 5. Clic en notificación
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const rewardId = event.notification.data?.rewardId;
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (rewardId && client.postMessage) {
            client.postMessage({ type: 'OPEN_REWARD_MODAL', rewardId });
          }
          return client.focus();
        }
      }
      const fullUrl = rewardId ? `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}openReward=${rewardId}` : targetUrl;
      if (clients.openWindow) {
        return clients.openWindow(fullUrl);
      }
    })
  );
});
