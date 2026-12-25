// Shows a completed mission while the game tab is in the background or closed. No caching.
const TEXT = { he: 'מישהו ביצע משימה! חושדים במישהו?', en: 'Someone completed a mission!' };

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data = {};
    try { data = event.data.json(); } catch { /* An empty push still announces a completion. */ }
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (pages.some((page) => page.focused)) return;
    await self.registration.showNotification('Qovert', {
      body: TEXT[data.lang] || TEXT.he, icon: './icon-192.png', badge: './icon-192.png',
      tag: `mission-${data.missionId || ''}`, renotify: true, vibrate: [320, 120, 360, 120, 320], dir: data.lang === 'en' ? 'ltr' : 'rtl',
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((item) => item.url.startsWith(self.registration.scope));
    if (page) await page.focus();
    else await self.clients.openWindow('./');
  })());
});
