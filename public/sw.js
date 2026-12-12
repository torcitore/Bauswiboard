'use strict';
// Service worker di Bauswi: riceve le notifiche push e le mostra.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Bauswi', {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  const tap = { type: 'notifica', url: target, at: Date.now() };
  event.waitUntil((async () => {
    // Su iPhone navigate() e openWindow() a volte perdono l'indirizzo: lo lascio anche qui, l'app lo legge quando torna davanti.
    try { await (await caches.open('bauswi-notifica')).put('/notifica-toccata', new Response(JSON.stringify(tap))); } catch {}
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) { // app già aperta: ci pensa lei ad andare alla scheda, senza ricaricare
      try { await open.focus(); } catch {}
      open.postMessage(tap);
      return;
    }
    await self.clients.openWindow(target);
  })());
});
