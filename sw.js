// Visita GO: guarda a página no aparelho para abrir sem internet.
// Ao publicar uma versão nova, troque o número abaixo (v1 -> v2).
const CACHE = 'visita-go-v42';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Abre o que está guardado na hora e, se houver internet, atualiza por trás para a próxima vez.
self.addEventListener('fetch', e => {
  // Só guarda os arquivos do próprio app: ponte e ntfy sempre vão direto pra rede (senão o PC recebia dado velho).
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(res => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }).catch(() => null);
    return hit || (await net) || cache.match('./index.html');
  }));
});
