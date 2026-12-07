// Service worker: guarda o app para funcionar sem internet.
// Ao alterar qualquer arquivo do app, aumente a versão abaixo.
const CACHE = 'repertorio-v7';
const ARQUIVOS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'songs.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Arquivos do próprio app: tenta a versão mais nova na internet (até 3 s);
// sem conexão, usa a cópia guardada. Chamadas à API do GitHub passam direto.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/songs.json') && url.search) return; // busca explícita de atualização

  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const guardado = await cache.match(e.request, { ignoreSearch: true });
      const rede = fetch(e.request, { cache: 'no-cache' })
        .then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
      if (!guardado) return rede;
      const limite = new Promise(res => setTimeout(() => res(guardado), 3000));
      return Promise.race([rede.catch(() => guardado), limite]);
    })
  );
});
