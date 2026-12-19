// Avisos com o app fechado (alerta de fungicida)
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({"apiKey":"AIzaSyDs3Evy-CN0vVQg7C3ovUpmvMNjYcqImJA","authDomain":"nsg-estoque.firebaseapp.com","projectId":"nsg-estoque","storageBucket":"nsg-estoque.firebasestorage.app","messagingSenderId":"16667622515","appId":"1:16667622515:web:02a4087e41a37954873e06"});
firebase.messaging();
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then((l) => l.length ? l[0].focus() : clients.openWindow('./'))); });

// Guarda o aplicativo no aparelho para abrir sem internet (versão web/iPhone).
// Página: busca a versão nova na internet; sem sinal, usa a guardada.
const CACHE = 'nsg-app-v2';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html']).catch(() => {}))); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Firebase e Gemini passam direto
  if (url.pathname.endsWith('/versao.json')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put('./index.html', cp)); return r; })
      .catch(() => caches.match('./index.html').then((r) => r || caches.match('./'))));
    return;
  }
  // arquivos do app (com nome único a cada versão): usa o guardado, senão baixa e guarda
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp)); } return r; })));
});
