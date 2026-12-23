// Permette di aprire la pagina, e quindi registrare, anche senza rete. Con la rete vale sempre la versione online.
const NOME = 'atlante-1';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(NOME).then((c) => c.addAll(['./', 'app.js', 'registra.js', 'app.css', 'vendor/maplibre-gl.mjs', 'vendor/maplibre-gl-worker.mjs', 'vendor/maplibre-gl.css']))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), qui = new URL('./', self.location).href;
  if (e.request.method !== 'GET' || !u.href.startsWith(qui)) return;
  e.respondWith((async () => {
    const c = await caches.open(NOME);
    try {
      const r = await Promise.race([fetch(e.request), new Promise((_, no) => setTimeout(() => no(new Error('lenta')), 8000))]);
      if (!r.ok) return (await c.match(e.request, { ignoreSearch: true })) || r;      // sito a metà aggiornamento: meglio l'ultima copia buona
      c.put(e.request, r.clone());
      return r;
    } catch (x) { const v = await c.match(e.request, { ignoreSearch: true }); if (v) return v; throw x; }
  })());
});
