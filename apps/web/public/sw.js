// Service worker mínimo de LucaBot (X1 v2): permite instalar la web como app. NO cachea el API ni las páginas:
// todo pasa a la red; solo guarda el ícono y el manifest para que la instalación funcione sin conexión.
const CACHE = 'lucabot-estatico-v1';
const ESTATICOS = ['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icon.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ESTATICOS)).catch(() => undefined)); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/entrar') || url.pathname.startsWith('/salir')) return; // nunca el API ni la sesión
  if (!ESTATICOS.includes(url.pathname)) return; // páginas y _next: red normal
  e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
});
