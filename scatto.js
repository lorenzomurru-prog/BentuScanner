/* Fotocamera dal vivo: segue i bordi del foglio e scatta da sola quando sta fermo. */
'use strict';

const Scatto = (() => {
  const FERMO = 850, TOLLERANZA = .02, AREA_MIN = .14; // millisecondi, quota della diagonale, quota dell'inquadratura
  let V = null, C = null, flusso = null, giro = 0, storia = [], fermoDa = 0, armato = true, persi = 0, impronta = null, occupato = false, auto = true, su = {};
  const piccola = document.createElement('canvas'), minima = document.createElement('canvas'); minima.width = minima.height = 24;
  const piena = document.createElement('canvas'); let pienaDa = 0; // l'ultimo fotogramma intero in cui il foglio era fermo
  const tieni = () => { if (piena.width !== V.videoWidth || piena.height !== V.videoHeight) { piena.width = V.videoWidth; piena.height = V.videoHeight; } piena.getContext('2d').drawImage(V, 0, 0); pienaDa = performance.now(); };
  const possibile = () => !!(navigator.mediaDevices?.getUserMedia && isSecureContext);

  async function accendi(video, tela, opz) {
    spegni(); V = video; C = tela; su = opz; const mio = ++giro; storia = []; armato = true; persi = 0; impronta = null; occupato = false; fermoDa = 0;
    // dove si può scattare una foto vera basta un'anteprima leggera; altrove serve il video più grande possibile
    const foto = 'ImageCapture' in window, f = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: foto ? 1920 : 3840 }, height: { ideal: foto ? 1080 : 2160 } } });
    if (mio !== giro) { f.getTracks().forEach(t => t.stop()); return null; }
    flusso = f; V.srcObject = f; await V.play().catch(() => {}); if (mio !== giro) return null;
    const pista = f.getVideoTracks()[0]; pista.onended = () => { if (mio === giro) su.persa?.(); };
    osserva(mio); return { luce: !!pista.getCapabilities?.().torch };
  }
  function spegni() { giro++; flusso?.getTracks().forEach(t => { t.onended = null; t.stop(); }); flusso = null; piena.width = piena.height = pienaDa = 0; if (V) V.srcObject = null; disegna(null, 0); }
  const luce = si => flusso?.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: si }] });

  /* ---------- Inquadratura ---------- */

  function coglie(max) {
    const w = V.videoWidth, h = V.videoHeight, k = Math.min(1, max / Math.max(w, h)); piccola.width = Math.round(w * k); piccola.height = Math.round(h * k);
    const x = piccola.getContext('2d', { willReadFrequently: true }); x.drawImage(V, 0, 0, piccola.width, piccola.height); return { data: x.getImageData(0, 0, piccola.width, piccola.height).data, w: piccola.width, h: piccola.height };
  }
  function guarda() { // l'aspetto della scena in 24×24 grigi, senza badare alla luminosità generale
    const x = minima.getContext('2d', { willReadFrequently: true }); x.drawImage(piccola, 0, 0, 24, 24); const d = x.getImageData(0, 0, 24, 24).data, g = [];
    for (let i = 0; i < d.length; i += 4) g.push(d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11); const m = g.reduce((a, b) => a + b) / g.length; return g.map(v => v - m);
  }
  const diversa = (a, b) => a.reduce((t, v, i) => t + Math.abs(v - b[i]), 0) / a.length;
  const area = q => Math.abs(q.reduce((t, a, i) => { const b = q[(i + 1) % 4]; return t + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;

  async function osserva(mio) {
    while (mio === giro) {
      const t0 = performance.now();
      if (V.videoWidth && !occupato && !document.hidden) {
        try {
          const img = coglie(480), { w, h } = img; if (auto && fermoDa) tieni(); const r = await su.trova(img); if (mio !== giro) return;
          if (!occupato) valuta(r ? r.angoli.map(a => [a[0] / w, a[1] / h]) : null, w / h);
        } catch (e) { console.warn('Inquadratura:', e.message); }
      }
      await new Promise(ok => setTimeout(ok, Math.max(40, 160 - (performance.now() - t0))));
    }
  }
  function valuta(q, r) {
    const ora = performance.now();
    if (q && area(q) < AREA_MIN) q = null;
    if (!q) {
      if (++persi > 2) { storia = []; fermoDa = 0; armato ||= persi > 4; disegna(null, 0); su.stato?.(armato ? 'cerca' : 'gira'); }
      return;
    }
    persi = 0;
    if (!armato) { // dopo uno scatto si aspetta un foglio nuovo
      if (impronta && diversa(impronta, guarda()) > 14) { armato = true; storia = []; fermoDa = 0; } else { disegna(q, 0, true); su.stato?.('gira'); return; }
    }
    storia.push({ q, ora }); storia = storia.filter(s => ora - s.ora < FERMO + 400);
    const media = q.map((_, i) => [0, 1].map(k => storia.reduce((t, s) => t + s.q[i][k], 0) / storia.length)), d = Math.hypot(r, 1);
    const mosso = Math.max(...q.map((a, i) => Math.hypot((a[0] - media[i][0]) * r, a[1] - media[i][1]) / d));
    if (mosso > TOLLERANZA) { fermoDa = 0; storia = [{ q, ora }]; } else fermoDa ||= ora;
    const quota = auto && fermoDa ? Math.min(1, (ora - fermoDa) / FERMO) : 0;
    disegna(q, quota); su.stato?.(quota > .15 ? 'fermo' : 'visto', quota);
    if (auto && quota >= 1 && storia.length >= 4 && ora - pienaDa < 1500) scatta(true);
  }
  function disegna(q, quota, spento) {
    if (!C) return; const d = Math.min(2, devicePixelRatio || 1), W = C.clientWidth, H = C.clientHeight; if (C.width !== Math.round(W * d) || C.height !== Math.round(H * d)) { C.width = Math.round(W * d); C.height = Math.round(H * d); }
    const x = C.getContext('2d'); x.clearRect(0, 0, C.width, C.height); if (!q || !V.videoWidth) return;
    const k = Math.min(W / V.videoWidth, H / V.videoHeight) * d, ox = (C.width - V.videoWidth * k) / 2, oy = (C.height - V.videoHeight * k) / 2, p = q.map(a => [ox + a[0] * V.videoWidth * k, oy + a[1] * V.videoHeight * k]);
    x.beginPath(); p.forEach((a, i) => x[i ? 'lineTo' : 'moveTo'](...a)); x.closePath(); x.lineJoin = 'round';
    x.fillStyle = spento ? '#ffffff14' : `rgba(0,163,211,${.14 + quota * .22})`; x.fill(); x.lineWidth = (spento ? 2 : 3 + quota * 3) * d; x.strokeStyle = spento ? '#ffffff80' : '#3fc6ee'; x.stroke();
  }

  /* ---------- Scatto ---------- */

  const conLimite = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('scatto troppo lento')), ms))]);
  const inJpeg = c => new Promise(ok => c.toBlob(ok, 'image/jpeg', .95));
  // la foto piena arriva qualche decimo dopo: se intanto il telefono si è mosso il foglio può non esserci più
  async function ancoraLi(foto) {
    const i = await createImageBitmap(foto), k = 480 / Math.max(i.width, i.height), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k);
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0, c.width, c.height); i.close(); const r = await su.trova({ data: x.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height });
    return !!r && area(r.angoli.map(a => [a[0] / c.width, a[1] / c.height])) >= AREA_MIN;
  }
  async function scatta(daSola) {
    if (occupato || !flusso || !V.videoWidth) return; occupato = true; const mio = giro, visto = storia.length > 0;
    try {
      if (!daSola) { coglie(480); tieni(); } const vista = guarda(); su.stato?.('scatta', 1);
      let foto = null;
      if ('ImageCapture' in window) try {
        foto = await conLimite(new ImageCapture(flusso.getVideoTracks()[0]).takePhoto(), 3500);
        if (!foto?.size || (visto && !await ancoraLi(foto))) foto = null;
      } catch (e) { foto = null; console.warn('Foto piena non riuscita, uso il video:', e.message); }
      foto ||= await inJpeg(piena); if (mio !== giro || !foto) return;
      impronta = vista; armato = false; storia = []; fermoDa = 0; persi = 0; su.scatto?.(); su.foto?.(foto);
    } finally { if (mio === giro) occupato = false; }
  }
  return { possibile, accendi, spegni, scatta, luce, get auto() { return auto; }, set auto(v) { auto = v; fermoDa = 0; storia = []; } };
})();
