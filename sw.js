/* Uso senza rete. A ogni modifica dei file va cambiata VERSIONE; LIBRERIE solo se cambiano pdf/ o testo/. */
const VERSIONE = 'bentuscanner-7', LIBRERIE = 'librerie-1';
const BASE = ['./', 'index.html', 'stile.css', 'scadenze.js', 'lettore.js', 'penna.js', 'scatto.js', 'voce.js', 'app.js', 'motore.js', 'rete.wasm', 'angoli.bin', 'manifest.webmanifest', 'caratteri/montserrat.woff2', 'icone/icona-192.png', 'icone/icona-32.png', 'icone/icona-180.png'];
const LETTORE = ['pdf/pdf.min.js', 'pdf/pdf.worker.min.js', 'pdf/pdf-lib.min.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(BASE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('bentuscanner-') && n !== VERSIONE || n.startsWith('librerie-') && n !== LIBRERIE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'scorta') e.waitUntil(caches.open(LIBRERIE).then(async c => { for (const u of LETTORE) if (!await c.match(u)) await c.add(u).catch(() => {}); })); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (e.request.method === 'POST' && u.pathname.endsWith('/ricevi')) return e.respondWith(ricevi(e.request));
  if (e.request.method !== 'GET') return;
  // prima la copia locale; le librerie grandi si aggiungono al primo uso e restano fra una versione e l'altra
  e.respondWith(caches.open(/\/(pdf|testo)\//.test(u.pathname) ? LIBRERIE : VERSIONE).then(async c => {
    const gia = await c.match(e.request, { ignoreSearch: true });
    if (gia) return gia;
    const r = await fetch(e.request);
    if (r.ok && r.status === 200) c.put(e.request, r.clone());
    return r;
  }));
});
// un'altra app ha condiviso dei file con BentuScanner: restano sul dispositivo finché la pagina non li apre
async function ricevi(richiesta) {
  try {
    const files = (await richiesta.formData()).getAll('file').filter(f => f && f.size), c = await caches.open('ricevuti');
    for (const k of await c.keys()) await c.delete(k);
    await Promise.all(files.map((f, i) => c.put('ricevuto-' + i, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-nome': encodeURIComponent(f.name || '') } }))));
  } catch (e) { console.warn('Condivisione non ricevuta:', e.message); }
  return Response.redirect('./?ricevuti=1', 303);
}
