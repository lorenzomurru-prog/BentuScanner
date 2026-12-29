/* Lettore di PDF: pagine a scorrimento, zoom con le dita, testo selezionabile, ricerca e collegamenti.
   Il disegno delle pagine è di pdf.js (Mozilla, Apache 2.0), scaricato al primo PDF aperto. */
'use strict';

const Lettore = (() => {
  const ZOOM_MAX = 6, MARGINE = 10, AREA_MAX = 12e6; // oltre, l'iPhone non disegna
  let libreria = null, S = null, R = null, avvisa = {};
  let aperto = null, compito = null, pdf = null, voce = null, pagine = [], z = 1, base = 0, occhio = null, turno = 0, testi = [], trovati = [], scelto = -1, ora = 0, cercata = '';

  const carica = () => libreria ||= import(new URL('pdf/pdf.min.js', document.baseURI).href).then(l => {
    l.GlobalWorkerOptions.workerSrc = new URL('pdf/pdf.worker.min.js', document.baseURI).href; return l;
  }).catch(e => { libreria = null; throw e; });

  // apre un file; la password si chiede finché non è giusta e resta solo in memoria
  async function avvia(blob, chiedi) {
    const l = await carica(), qui = p => new URL(p, document.baseURI).href, s = { protetto: false, password: '' };
    s.compito = l.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), wasmUrl: qui('pdf/'), standardFontDataUrl: qui('pdf/caratteri/'), verbosity: 0 });
    s.compito.onPassword = async (rispondi, motivo) => { s.protetto = true; const p = await chiedi(motivo === l.PasswordResponses.INCORRECT_PASSWORD); if (p === null) rispondi(new Error('rinuncia')); else { s.password = p; rispondi(p); } };
    return s;
  }
  // chi crea un PDF può bloccarne le modifiche: qui si rispetta
  const PERMESSI = { firma: [8, 32], unire: [8, 16] };
  const consente = async (d, che) => { const p = await d.getPermissions().catch(() => null); const si = p && new Set(p); return !si || PERMESSI[che].some(x => si.has(x)); };
  async function ritratto(g, lato) {
    const v1 = g.getViewport({ scale: 1 }), v = g.getViewport({ scale: lato / Math.max(v1.width, v1.height) }), c = document.createElement('canvas');
    c.width = Math.ceil(v.width); c.height = Math.ceil(v.height); await g.render({ canvas: c, viewport: v }).promise; return c;
  }
  // un secondo documento, senza mostrarlo: serve per le miniature
  async function sfoglia(blob, chiedi) {
    const s = await avvia(blob, chiedi), d = await s.compito.promise;
    return { quante: d.numPages, password: s.password, protetto: s.protetto, consente: che => consente(d, che), miniatura: async (n, lato) => { const g = await d.getPage(n), c = await ritratto(g, lato); g.cleanup(); return c; }, chiudi: () => s.compito.destroy().catch(() => {}) };
  }

  /* ---------- Disposizione ---------- */

  const largaPag = () => base * z;
  function misura(p) { p.el.style.width = largaPag() + 'px'; p.el.style.height = largaPag() * p.r + 'px'; p.el.style.setProperty('--total-scale-factor', largaPag() / p.w); }
  function disponi() {
    base = Math.min(S.clientWidth - MARGINE * 2, 900);
    R.style.width = Math.max(S.clientWidth, largaPag() + MARGINE * 2) + 'px';
    pagine.forEach(misura);
  }
  async function conosci(p) {
    if (p.pagina) return p.pagina;
    const g = await pdf.getPage(p.n), v = g.getViewport({ scale: 1 }), r = v.height / v.width;
    if (p.pagina) return p.pagina;
    p.pagina = g; p.w = v.width;
    if (Math.abs(r - p.r) > 1e-4) {
      const sopra = p.el.offsetTop + p.el.offsetHeight < S.scrollTop, prima = p.el.offsetHeight;
      p.r = r; misura(p); if (sopra) S.scrollTop += p.el.offsetHeight - prima;
    } else misura(p);
    return g;
  }

  /* ---------- Disegno ---------- */

  async function disegna(p) {
    const mio = turno, g = await conosci(p); if (mio !== turno || !p.vicina) return;
    const v1 = g.getViewport({ scale: 1 }); let k = largaPag() / v1.width * Math.min(3, devicePixelRatio || 1);
    k = Math.min(k, Math.sqrt(AREA_MAX / (v1.width * v1.height)));
    if (p.k && Math.abs(p.k / k - 1) < .02) return;
    p.lavoro?.cancel(); p.k = k;
    const v = g.getViewport({ scale: k }), c = document.createElement('canvas'); c.width = Math.floor(v.width); c.height = Math.floor(v.height);
    const lavoro = p.lavoro = g.render({ canvas: c, viewport: v });
    try { await lavoro.promise; } catch (e) { c.width = 0; if (e.name !== 'RenderingCancelledException') { console.warn('Pagina', p.n, e.message); p.k = 0; } return; }
    if (mio !== turno || !p.vicina) { c.width = 0; return; }
    p.tela?.remove(); p.tela = c; p.el.prepend(c); p.el.classList.add('pronta');
    if (!p.strato) await strati(p, g, v1, mio);
  }
  async function strati(p, g, v, mio) {
    const l = await carica(), t = p.strato = document.createElement('div'), testo = await testoDi(p);
    if (mio !== turno || !p.vicina) { p.strato = null; return; }
    t.className = 'textLayer';
    p.scritte = new l.TextLayer({ textContentSource: testo.grezzo, container: t, viewport: v }); await p.scritte.render();
    const rif = document.createElement('div'); rif.className = 'collegamenti';
    for (const a of await g.getAnnotations()) {
      if (a.subtype !== 'Link' || !(a.url || a.dest)) continue;
      const [x0, y0, x1, y1] = riquadro(v, a.rect), e = document.createElement('a');
      e.style.cssText = `left:${Math.min(x0, x1) / v.width * 100}%;top:${Math.min(y0, y1) / v.height * 100}%;width:${Math.abs(x1 - x0) / v.width * 100}%;height:${Math.abs(y1 - y0) / v.height * 100}%`;
      if (a.url) { if (!/^(https?|mailto|tel):/i.test(a.url)) continue; e.href = a.url; e.target = '_blank'; e.rel = 'noopener noreferrer'; e.title = a.url; }
      else { e.href = '#'; e.setAttribute('aria-label', 'Vai al punto indicato'); e.onclick = async ev => { ev.preventDefault(); const n = await destinazione(a.dest); if (n) vaiA(n); }; }
      rif.append(e);
    }
    if (mio !== turno || !p.vicina) { p.strato = null; return; }
    p.segni = document.createElement('div'); p.segni.className = 'segni'; p.rif = rif;
    p.el.append(p.segni, t, rif); evidenzia(p);
  }
  async function destinazione(d) {
    try { if (typeof d === 'string') d = await pdf.getDestination(d); return d ? (typeof d[0] === 'number' ? d[0] : await pdf.getPageIndex(d[0])) + 1 : 0; } catch { return 0; }
  }
  function lascia(p) {
    p.lavoro?.cancel(); p.lavoro = null; p.k = 0; p.scritte?.cancel?.(); p.scritte = null;
    if (p.tela) { p.tela.remove(); p.tela.width = p.tela.height = 0; p.tela = null; }
    for (const s of ['strato', 'segni', 'rif']) { p[s]?.remove(); p[s] = null; }
    p.el.classList.remove('pronta');
  }
  let attesa = 0;
  const ridisegna = () => { clearTimeout(attesa); attesa = setTimeout(() => pagine.forEach(p => p.vicina && disegna(p)), 140); };

  const riquadro = (v, [a, b, c, d]) => [...v.convertToViewportPoint(a, b), ...v.convertToViewportPoint(c, d)];

  /* ---------- Testo e ricerca ---------- */

  function testoDi(p) {
    return testi[p.n] ||= (async () => {
      const g = await conosci(p), grezzo = await g.getTextContent(); let s = ''; const pezzi = [];
      for (const i of grezzo.items) { if (i.str === undefined) continue; pezzi.push(s.length); s += i.str + (i.hasEOL ? '\n' : ''); }
      return { grezzo, s, pezzi };
    })();
  }
  // minuscole e senza accenti, tenendo una lettera per ogni lettera di partenza
  const liscia = s => [...Array(s.length)].map((_, i) => { const c = s[i] === '\n' ? ' ' : s[i].normalize('NFD')[0].toLowerCase(); return c.length === 1 ? c : s[i]; }).join('');
  async function cerca(q) {
    const mio = turno, giusta = cercata = liscia(q.trim()); trovati = []; scelto = -1;
    pagine.forEach(evidenzia);
    if (!giusta) return 0;
    for (const p of pagine) {
      const t = await testoDi(p); if (mio !== turno || cercata !== giusta) return null;
      const s = t.liscio ||= liscia(t.s); let i = -1, primi = trovati.length;
      while ((i = s.indexOf(giusta, i + 1)) >= 0 && trovati.length < 2000) trovati.push({ p, da: i, a: i + giusta.length });
      if (trovati.length > primi) evidenzia(p);
    }
    if (trovati.length) { const k = trovati.findIndex(t => t.p.n >= ora); porta(k < 0 ? 0 : k); }
    return trovati.length;
  }
  function evidenzia(p) {
    if (!p.segni || !p.scritte) return;
    testi[p.n].then(({ pezzi, grezzo }) => {
      const div = p.scritte?.textDivs; if (!div || !p.segni) return;
      const qui = p.el.getBoundingClientRect(), voci = grezzo.items.filter(i => i.str !== undefined), segni = [];
      const segno = (x, y, w, h, classe) => { const m = document.createElement('i'); m.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%`; m.className = classe; segni.push(m); };
      const marca = (t, classe) => voci.forEach((v, k) => {
        const da = Math.max(t.da - pezzi[k], 0), a = Math.min(t.a - pezzi[k], v.str.length), nodo = div[k]?.firstChild;
        if (da >= a || !nodo) return;
        const r = document.createRange(); try { r.setStart(nodo, da); r.setEnd(nodo, a); } catch { return; }
        const b = r.getBoundingClientRect(); segno((b.left - qui.left) / qui.width, (b.top - qui.top) / qui.height, b.width / qui.width, b.height / qui.height, classe);
      });
      for (const t of trovati) if (t.p === p) marca(t, t === trovati[scelto] ? 'questo' : '');
      if (voce?.p === p) { if (voce.quadri) for (const [x0, y0, x1, y1] of voce.quadri) segno(x0, y0, x1 - x0, y1 - y0, 'voce'); else marca(voce, 'voce'); }
      p.segni.replaceChildren(...segni);
    });
  }
  // a che altezza della pagina sta un carattere del testo
  async function quota(p, da) {
    const t = await testi[p.n], v = p.pagina.getViewport({ scale: 1 }), voci = t.grezzo.items.filter(i => i.str !== undefined);
    let j = t.pezzi.findIndex((x, i) => x + voci[i].str.length > da); if (j < 0) j = 0; if (!voci[j]) return 0;
    return v.convertToViewportPoint(voci[j].transform[4], voci[j].transform[5])[1] / v.height;
  }
  async function porta(k) {
    if (!trovati.length) return 0;
    const prima = trovati[scelto]?.p; scelto = (k + trovati.length) % trovati.length;
    const { p, da } = trovati[scelto], q = await quota(p, da);
    S.scrollTo({ top: p.el.offsetTop + q * p.el.offsetHeight - S.clientHeight * .4 });
    if (prima && prima !== p) evidenzia(prima); evidenzia(p);
    return scelto + 1;
  }
  // le parole con il loro posto, come quelle lette dalle foto: servono a trovare le scadenze
  async function parole(n) {
    const p = pagine[n - 1], t = await testoDi(p), v = p.pagina.getViewport({ scale: 1 }), r = [];
    for (const i of t.grezzo.items) {
      if (!i.str?.trim()) continue;
      const [a, b, c, d] = riquadro(v, [i.transform[4], i.transform[5], i.transform[4] + i.width, i.transform[5] + (i.height || 8)]), x0 = Math.min(a, c), largo = Math.abs(c - a), re = /\S+/g; let m;
      while ((m = re.exec(i.str))) r.push([m[0], (x0 + largo * m.index / i.str.length) / v.width, Math.min(b, d) / v.height, (x0 + largo * (m.index + m[0].length) / i.str.length) / v.width, Math.max(b, d) / v.height]);
    }
    return { parole: r, proporzione: v.width / v.height, testo: t.s };
  }

  /* ---------- Movimento e zoom ---------- */

  const vaiA = (n, quota = 0, dolce) => { const p = pagine[Math.max(1, Math.min(pagine.length, n)) - 1]; if (p) S.scrollTo({ top: p.el.offsetTop - MARGINE - (quota ? 0 : avvisa.testa || 0) + quota * p.el.offsetHeight, behavior: dolce ? 'smooth' : 'instant' }); };
  function dove() {
    if (S.scrollTop < 8) return 1; if (S.scrollTop + S.clientHeight > S.scrollHeight - 8) return pagine.length;
    const m = S.scrollTop + S.clientHeight * .4; let a = 0, b = pagine.length - 1;
    while (a < b) { const c = (a + b + 1) >> 1; if (pagine[c].el.offsetTop <= m) a = c; else b = c - 1; }
    return a + 1;
  }
  const posto = () => { const p = pagine[ora - 1]; return p ? { n: ora, q: Math.max(0, (S.scrollTop + MARGINE - p.el.offsetTop) / p.el.offsetHeight) } : null; };
  function ingrandisci(nuovo, x = S.clientWidth / 2, y = S.clientHeight / 2, dx = x, dy = y) {
    nuovo = Math.max(1, Math.min(ZOOM_MAX, nuovo));
    // il punto sotto le dita resta sotto le dita
    const cima = S.scrollTop + y, p = pagine.find(p => p.el.offsetTop + p.el.offsetHeight + MARGINE > cima) || pagine[pagine.length - 1];
    const fx = (S.scrollLeft + x - p.el.offsetLeft) / p.el.offsetWidth, fy = (cima - p.el.offsetTop) / p.el.offsetHeight;
    z = nuovo; disponi();
    S.scrollLeft = p.el.offsetLeft + fx * p.el.offsetWidth - dx; S.scrollTop = p.el.offsetTop + fy * p.el.offsetHeight - dy;
    S.classList.toggle('ingrandito', z > 1.01); ridisegna();
  }
  function gesti() {
    let pizzico = null, tocco = null, conto = 0;
    const centro = t => { const r = S.getBoundingClientRect(); return [(t[0].clientX + t[1].clientX) / 2 - r.left, (t[0].clientY + t[1].clientY) / 2 - r.top]; }, distanza = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    S.addEventListener('touchstart', e => {
      if (e.touches.length === 2) { const [x, y] = centro(e.touches); pizzico = { d: distanza(e.touches), x, y, s: 1, dx: x, dy: y }; tocco = null; R.style.transformOrigin = `${S.scrollLeft + x}px ${S.scrollTop + y}px`; }
      else if (e.touches.length === 1) tocco = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }, { passive: true });
    S.addEventListener('touchmove', e => {
      if (!pizzico || e.touches.length !== 2) return;
      e.preventDefault(); const [x, y] = centro(e.touches);
      pizzico.s = Math.max(.8 / z, Math.min(ZOOM_MAX / z, distanza(e.touches) / pizzico.d)); pizzico.dx = x; pizzico.dy = y;
      R.style.transform = `translate(${x - pizzico.x}px,${y - pizzico.y}px) scale(${pizzico.s})`;
    }, { passive: false });
    const fine = e => {
      if (pizzico) { if (e.touches.length < 2) { const g = pizzico; pizzico = null; R.style.transform = ''; ingrandisci(z * g.s, g.x, g.y, g.dx, g.dy); } return; }
      if (!tocco || e.type !== 'touchend') return;
      const t = e.changedTouches[0], mosso = Math.hypot(t.clientX - tocco.x, t.clientY - tocco.y), lungo = Date.now() - tocco.t; tocco = null;
      if (mosso > 12 || lungo > 350 || e.target.closest('a,button,input')) return;
      if (conto) { clearTimeout(conto); conto = 0; const r = S.getBoundingClientRect(); e.preventDefault(); ingrandisci(z > 1.05 ? 1 : 2.2, t.clientX - r.left, t.clientY - r.top); }
      else conto = setTimeout(() => { conto = 0; if (getSelection().isCollapsed) avvisa.tocco?.(); }, 260);
    };
    S.addEventListener('touchend', fine, { passive: false }); S.addEventListener('touchcancel', fine);
    S.addEventListener('gesturestart', e => e.preventDefault()); // Safari
    S.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = S.getBoundingClientRect(); ingrandisci(z * Math.exp(-e.deltaY * (e.deltaMode ? .05 : .008)), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    let fermo = 0;
    S.addEventListener('scroll', () => { fermo ||= requestAnimationFrame(() => { fermo = 0; if (!pagine.length) return; const n = dove(); if (n !== ora) { ora = n; avvisa.pagina?.(n, pagine.length); } avvisa.scorre?.(S.scrollTop); }); }, { passive: true });
    let largo = 0;
    new ResizeObserver(() => { if (!pagine.length || S.clientWidth === largo || !S.clientWidth) return; largo = S.clientWidth; const q = posto(); disponi(); if (q) vaiA(q.n, q.q); ridisegna(); }).observe(S);
  }

  /* ---------- Apertura e chiusura ---------- */

  function chiudi() {
    turno++; occhio?.disconnect(); occhio = null; pagine.forEach(lascia); pagine = []; testi = []; trovati = []; scelto = -1; ora = 0; z = 1; cercata = '';
    S?.classList.remove('ingrandito'); if (R) R.replaceChildren(); compito?.destroy().catch(() => {}); compito = pdf = aperto = voce = null;
  }
  async function apri(blob, posizione, opz) {
    if (!S) { S = opz.scorri; R = opz.rotolo; avvisa = opz; gesti(); }
    chiudi(); const mio = turno, s = await avvia(blob, opz.password); if (mio !== turno) { s.compito.destroy().catch(() => {}); return null; }
    aperto = s; compito = s.compito; const d = await compito.promise;
    if (mio !== turno) { d.destroy?.(); return null; }
    pdf = d; const prima = await d.getPage(1), v = prima.getViewport({ scale: 1 }); if (mio !== turno) return null;
    pagine = Array.from({ length: d.numPages }, (_, i) => { const el = document.createElement('div'); el.className = 'pag'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Pagina ' + (i + 1)); return { n: i + 1, el, r: v.height / v.width, w: v.width }; });
    R.replaceChildren(...pagine.map(p => p.el)); disponi();
    // con pochi fogli le misure si leggono subito: così le pagine non saltano
    if (pagine.length <= 60) await Promise.all(pagine.map(conosci)); if (mio !== turno) return null;
    ora = 0; if (posizione) vaiA(posizione.n, posizione.q); else S.scrollTop = 0;
    ora = dove(); avvisa.pagina?.(ora, pagine.length);
    const di = new Map(pagine.map(p => [p.el, p]));
    occhio = new IntersectionObserver(voci => { for (const e of voci) { const p = di.get(e.target); p.vicina = e.isIntersecting; if (p.vicina) disegna(p); else lascia(p); } }, { root: S, rootMargin: '90% 0px' });
    pagine.forEach(p => occhio.observe(p.el));
    return { pagine: pagine.length, protetto: s.protetto };
  }
  const copertina = async (lato = 460) => ritratto(await conosci(pagine[0]), lato);
  const tela = async (n, lato) => ritratto(await conosci(pagine[n - 1]), lato);
  // la pagina sotto un punto dello schermo
  const sotto = y => pagine.find(p => { const r = p.el.getBoundingClientRect(); return y >= r.top - MARGINE && y <= r.bottom + MARGINE; });
  // da quote della pagina vista a punti del PDF, anche se è ruotata
  async function punti(n, quote) { const v = (await conosci(pagine[n - 1])).getViewport({ scale: 1 }); return quote.map(([x, y]) => v.convertToPdfPoint(x * v.width, y * v.height)); }
  // la frase che si sta leggendo ad alta voce
  async function parla(x) {
    const prima = voce?.p; voce = x && pagine[x.n - 1] ? { ...x, p: pagine[x.n - 1] } : null;
    if (prima && prima !== voce?.p) evidenzia(prima); if (!voce) return;
    const v = voce, mio = turno; evidenzia(v.p); const q = v.quadri ? v.quadri[0]?.[1] ?? 0 : await quota(v.p, v.da); if (mio !== turno || v !== voce) return;
    const y = v.p.el.offsetTop + q * v.p.el.offsetHeight - S.scrollTop; if (y < 90 || y > S.clientHeight * .62) S.scrollTo({ top: S.scrollTop + y - S.clientHeight * .3, behavior: Math.abs(y) > S.clientHeight * 1.8 ? 'instant' : 'smooth' });
  }
  return { carica, apri, chiudi, copertina, tela, sfoglia, sotto, punti, parla, testo: async n => (await testoDi(pagine[n - 1])).s, consente: che => consente(pdf, che), permessi: async () => { const p = await pdf.getPermissions().catch(() => null); return p && [...p]; }, get password() { return aperto?.password || ''; }, parole, cerca, porta, vaiA, posto, ingrandisci, prossimo: d => porta(scelto + d), get zoom() { return z; }, get quante() { return pagine.length; }, get turno() { return turno; } };
})();
