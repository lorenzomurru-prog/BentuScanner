/* Uso senza rete. A ogni modifica dei file va cambiata VERSIONE. */
const VERSIONE = 'bentuscanner-5';
const BASE = ['./', 'index.html', 'stile.css', 'scadenze.js', 'app.js', 'motore.js', 'rete.wasm', 'angoli.bin', 'manifest.webmanifest', 'caratteri/montserrat.woff2', 'icone/icona-192.png', 'icone/icona-32.png', 'icone/icona-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('bentuscanner-') && n !== VERSIONE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // prima la copia locale; quello che manca (il lettore del testo) si aggiunge al primo uso
  e.respondWith(caches.open(VERSIONE).then(async c => {
    const gia = await c.match(e.request, { ignoreSearch: true });
    if (gia) return gia;
    const r = await fetch(e.request);
    if (r.ok && r.status === 200) c.put(e.request, r.clone());
    return r;
  }));
});
