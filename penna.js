/* Firma con il dito e unione dei PDF. Riscrive i file con pdf-lib (MIT), caricato al primo uso. */
'use strict';

const Penna = (() => {
  let libreria = null;
  const carica = () => libreria ||= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = new URL('pdf/pdf-lib.min.js', document.baseURI).href;
    s.onload = () => ok(window.PDFLib); s.onerror = () => no(new Error('la prima volta serve la rete per scaricare questa funzione')); document.head.append(s);
  }).catch(e => { libreria = null; throw e; });

  /* ---------- Tratti ---------- */

  // da punti [x, y, spessore] a curve morbide: [spessore, x0, y0, xc, yc, x1, y1]
  function* curve(tratto) {
    const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], t = tratto;
    if (t.length === 1) { yield [t[0][2], t[0][0], t[0][1], t[0][0], t[0][1], t[0][0] + .01, t[0][1]]; return; }
    for (let i = 1; i < t.length; i++) {
      const da = i === 1 ? t[0] : m(t[i - 2], t[i - 1]), a = i === t.length - 1 ? t[i] : m(t[i - 1], t[i]);
      yield [t[i][2], da[0], da[1], t[i - 1][0], t[i - 1][1], a[0], a[1]];
    }
  }
  function blocco(tela, cambiato) {
    let tratti = [], colore = '#0b3d91', vivo = null, sbiadito = null;
    const x = tela.getContext('2d');
    const segna = c => { x.strokeStyle = colore; x.lineCap = 'round'; x.lineWidth = c[0]; x.beginPath(); x.moveTo(c[1], c[2]); x.quadraticCurveTo(c[3], c[4], c[5], c[6]); x.stroke(); };
    const ridisegna = () => {
      const d = Math.min(3, devicePixelRatio || 1), w = tela.clientWidth, h = tela.clientHeight; if (!w) return;
      tela.width = w * d; tela.height = h * d; x.setTransform(d, 0, 0, d, 0, 0);
      if (sbiadito) { // una firma ricordata, adattata al riquadro
        const k = Math.min(w * .86 / sbiadito.W, h * .8 / sbiadito.H); tratti = sbiadito.tratti.map(t => t.map(p => [(w - sbiadito.W * k) / 2 + p[0] * k, (h - sbiadito.H * k) / 2 + p[1] * k, p[2] * k])); sbiadito = null;
      }
      for (const t of tratti) for (const c of curve(t)) segna(c);
      cambiato(tratti.length > 0);
    };
    const punto = e => {
      const r = tela.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, u = vivo[vivo.length - 1];
      if (!u) { vivo.t = e.timeStamp; vivo.push([px, py, 3.2]); return; }
      const lungo = Math.hypot(px - u[0], py - u[1]); if (lungo < 1.2) return;
      // più veloce la mano, più sottile il segno; con una penna vera conta la pressione
      const v = lungo / Math.max(1, e.timeStamp - vivo.t), mira = e.pointerType === 'pen' && e.pressure ? 1.2 + e.pressure * 4 : Math.max(1.5, 4.2 - v * 1.5);
      vivo.t = e.timeStamp; vivo.push([px, py, u[2] * .7 + mira * .3]);
    };
    tela.addEventListener('pointerdown', e => { if (vivo || e.button) return; e.preventDefault(); tela.setPointerCapture(e.pointerId); vivo = []; vivo.id = e.pointerId; tratti.push(vivo); punto(e); });
    tela.addEventListener('pointermove', e => {
      if (!vivo || e.pointerId !== vivo.id) return; const n = vivo.length, tutti = e.getCoalescedEvents?.() || [];
      for (const p of tutti.length ? tutti : [e]) punto(p);
      if (vivo.length > n) { const c = [...curve(vivo)]; for (const k of c.slice(Math.max(0, n - 2))) segna(k); }
    });
    const fine = e => { if (!vivo || e.pointerId !== vivo.id) return; tratti[tratti.length - 1] = [...vivo]; vivo = null; ridisegna(); };
    tela.addEventListener('pointerup', fine); tela.addEventListener('pointercancel', fine);
    return {
      apri(gia) { tratti = []; vivo = null; sbiadito = gia || null; if (gia) colore = gia.colore; ridisegna(); return colore; },
      colora(c) { colore = c; ridisegna(); }, pulisci() { tratti = []; ridisegna(); },
      prendi() { // ritaglia attorno al segno
        const p = tratti.flat(); if (!p.length) return null; const b = 4, x0 = Math.min(...p.map(q => q[0])) - b, y0 = Math.min(...p.map(q => q[1])) - b, tondo = v => Math.round(v * 100) / 100;
        return { W: tondo(Math.max(...p.map(q => q[0])) + b - x0), H: tondo(Math.max(...p.map(q => q[1])) + b - y0), colore, tratti: tratti.map(t => t.map(q => [tondo(q[0] - x0), tondo(q[1] - y0), tondo(q[2])])) };
      }
    };
  }

  /* ---------- Cose da posare: firma o scritta ---------- */

  const metro = document.createElement('canvas').getContext('2d'); metro.font = '100px Helvetica,Arial,sans-serif';
  const scritta = (testo, colore) => ({ testo, colore, W: Math.max(4, metro.measureText(testo).width / 100 * 20), H: 24 });
  function disegno(c) {
    const NS = 'http://www.w3.org/2000/svg', fai = (n, a, su) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); su?.append(e); return e; };
    const s = fai('svg', { viewBox: `0 0 ${c.W} ${c.H}` });
    if (c.testo) { const t = fai('text', { x: 0, y: 18.5, 'font-size': 20, 'font-family': 'Helvetica,Arial,sans-serif', textLength: c.W, fill: c.colore, stroke: 'none' }, s); t.textContent = c.testo; return s; }
    const g = fai('g', { stroke: c.colore, fill: 'none', 'stroke-linecap': 'round' }, s);
    for (const t of c.tratti) for (const [l, x0, y0, xc, yc, x1, y1] of curve(t)) fai('path', { d: `M${x0} ${y0}Q${xc} ${yc} ${x1} ${y1}`, 'stroke-width': l }, g);
    return s;
  }

  /* ---------- Scrittura del PDF ---------- */

  async function leggi(L, blob, password) {
    const dati = await blob.arrayBuffer(), opz = { updateMetadata: false };
    if (password) return L.PDFDocument.load(dati, { ...opz, password });
    try { return await L.PDFDocument.load(dati, opz); }
    catch (e) { if (!/encrypted/i.test(e.message)) throw e; return L.PDFDocument.load(dati, { ...opz, password: '' }); }
  }
  // la copia resta protetta come l'originale: stessa password e, se c'erano, stessi divieti (permessi: i numeri dati da pdf.js)
  const chiudi = (d, password, permessi) => {
    const si = x => !permessi || permessi.includes(x), a = new Uint32Array(4); crypto.getRandomValues(a);
    if (password || permessi) d.encrypt({ userPassword: password || '', ownerPassword: permessi ? a.join('') : password, permissions: { printing: si(2048) ? 'highResolution' : si(4) ? 'lowResolution' : false, modifying: si(8), copying: si(16), annotating: si(32), fillingForms: si(256), contentAccessibility: si(512), documentAssembly: si(1024) } });
    return d.save();
  };
  const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);

  // cose: [{ n, angoli: [alto a sinistra, alto a destra, basso a sinistra] in punti del PDF, W, H, … }]
  async function firma(blob, password, cose, permessi) {
    const L = await carica(), d = await leggi(L, blob, password), font = cose.some(c => c.testo) ? await d.embedFont(L.StandardFonts.Helvetica) : null;
    for (const c of cose) {
      const pag = d.getPage(c.n - 1), [o, a, b] = c.angoli, ops = [L.pushGraphicsState(), L.concatTransformationMatrix((a[0] - o[0]) / c.W, (a[1] - o[1]) / c.W, (b[0] - o[0]) / c.H, (b[1] - o[1]) / c.H, o[0], o[1])];
      if (c.testo) {
        const buono = [...c.testo].filter(k => { try { font.encodeText(k); return true; } catch { return false; } }).join('');
        ops.push(L.beginText(), L.setFillingRgbColor(...rgb(c.colore)), L.setFontAndSize(pag.node.newFontDictionary(font.name, font.ref), 20), L.setTextMatrix(1, 0, 0, -1, 0, 18.5), L.showText(font.encodeText(buono)), L.endText());
      } else {
        ops.push(L.setStrokingRgbColor(...rgb(c.colore)), L.setLineCap(1));
        for (const t of c.tratti) for (const [l, x0, y0, xc, yc, x1, y1] of curve(t)) ops.push(L.setLineWidth(l), L.moveTo(x0, y0), L.appendBezierCurve(x0 + (xc - x0) * 2 / 3, y0 + (yc - y0) * 2 / 3, x1 + (xc - x1) * 2 / 3, y1 + (yc - y1) * 2 / 3, x1, y1), L.stroke());
      }
      pag.pushOperators(...ops, L.popGraphicsState());
    }
    return chiudi(d, password, permessi);
  }
  // una firma digitale già presente non sopravvive a nessuna modifica del file
  async function haFirmaDigitale(blob) {
    const passo = 4e6; for (let i = 0; i < blob.size; i += passo) if (new TextDecoder('latin1').decode(await blob.slice(i, i + passo + 16).arrayBuffer()).includes('/ByteRange')) return true;
    return false;
  }
  // fonti: { chiave: { blob, password } }, fogli: [{ fonte, n, giri }] nell'ordine voluto
  async function unisci(fonti, fogli, titolo, passo = () => {}) {
    const L = await carica(), d = await L.PDFDocument.create(), copie = new Map(); let fatte = 0, password = '';
    for (const k of new Set(fogli.map(f => f.fonte))) {
      const miei = fogli.filter(f => f.fonte === k), da = await leggi(L, fonti[k].blob, fonti[k].password); password ||= fonti[k].password || '';
      const nuove = await d.copyPages(da, miei.map(f => f.n - 1)); miei.forEach((f, i) => copie.set(f, nuove[i])); passo((fatte += miei.length) / fogli.length);
    }
    for (const f of fogli) { const p = copie.get(f); if (f.giri % 4) p.setRotation(L.degrees((p.getRotation().angle + f.giri * 90) % 360)); d.addPage(p); }
    d.setTitle(titolo); d.setCreator('BentuScanner');
    return { byte: await chiudi(d, password), protetto: !!password };
  }
  return { carica, blocco, scritta, disegno, firma, unisci, haFirmaDigitale };
})();
