/* Lettura ad alta voce con le voci già installate sul dispositivo: il testo non esce da qui. */
'use strict';

const Voce = (() => {
  const S = window.speechSynthesis, PAROLE = { it: 'il di che la un per non sono con del della dei è alla le', en: 'the of and to in is that for with this are be not by', fr: 'le de et les des est une dans pour que pas sur vous', de: 'der die und das ist nicht ein von mit für den auf', es: 'el de que y los en una para con por las del es su' };
  const ABBREVIATE = /(?:^|[\s('’])(?:n|nr|art|artt|sig|sigg|sig\.ra|dott|dr|avv|ing|geom|rag|arch|prof|pag|pagg|es|ecc|cod|tel|spett|egr|gent|ill|c\.a|p\.iva|cfr|vs|ns|all|int|mr|mrs|no|vol|cap|lett|comma|sez|fig)$/i;
  let lavoro = null, giro = 0, ritmo = 1, guardia = 0, sveglia = null;

  /* ---------- Frasi ---------- */

  function frasi(s) {
    const righe = s.split('\n'), piena = Math.max(...righe.map(r => r.trim().length), 1), tagli = []; let i = 0;
    for (const r of righe) { // una riga corta seguita da una maiuscola chiude un titolo o un capoverso
      const dopo = s.slice(i + r.length + 1).trimStart()[0]; i += r.length + 1;
      if (i < s.length && (!r.trim() || (r.trim().length < piena * .72 && dopo && (dopo !== dopo.toLowerCase() || /[\d•\-–€]/.test(dopo))))) tagli.push(i);
    }
    const punti = /[.!?…]+["»”')\]]*(?=\s)|;(?=\s)/g; let m;
    while ((m = punti.exec(s))) { const poi = s.slice(m.index + m[0].length).trimStart()[0] || ''; if (m[0] === '.' && (ABBREVIATE.test(s.slice(Math.max(0, m.index - 12), m.index)) || (poi === poi.toLowerCase() && !/[«"“(]/.test(poi)))) continue; tagli.push(m.index + m[0].length); }
    tagli.push(s.length); tagli.sort((a, b) => a - b); const r = []; let da = 0;
    const metti = (da, a) => {
      while (da < a && /\s/.test(s[da])) da++; while (a > da && /\s/.test(s[a - 1])) a--;
      if (a - da > 230) { // le frasi lunghe si spezzano: alcune voci si fermano a metà
        const pezzo = s.slice(da, da + 210), k = Math.max(pezzo.lastIndexOf(', '), pezzo.lastIndexOf(' - ')), t = k > 80 ? k + 1 : Math.max(pezzo.lastIndexOf(' '), pezzo.lastIndexOf('\n')), q = t > 40 ? t : 210; metti(da, da + q); return metti(da + q, a);
      }
      const t = s.slice(da, a).replace(/(\p{L})-\n(?=\p{Ll})/gu, '$1').replace(/[_.·…]{3,}/g, ', ').replace(/\s+/g, ' ').trim(); if (/[\p{L}\d]/u.test(t)) r.push({ da, a, t });
    };
    for (const t of tagli) { if (t > da) metti(da, t); da = Math.max(da, t); }
    return r;
  }
  function lingua(s) {
    const p = s.toLowerCase().match(/\p{L}+/gu) || []; let meglio = 'it', max = 0;
    for (const k in PAROLE) { const v = new Set(PAROLE[k].split(' ')), n = p.reduce((t, x) => t + v.has(x), 0); if (n > max) { max = n; meglio = k; } }
    return max < 3 ? 'it' : meglio;
  }

  /* ---------- Voci ---------- */

  async function voci() {
    if (!S) return []; let v = S.getVoices();
    for (let i = 0; !v.length && i < 20; i++) { await new Promise(r => setTimeout(r, 100)); v = S.getVoices(); }
    return v.filter(x => x.localService); // le altre mandano il testo a un servizio in rete
  }
  const NOMI = { it: 'italiana', en: 'inglese', fr: 'francese', de: 'tedesca', es: 'spagnola' };
  const pregio = v => (/premium|enhanced|migliorat|natural|neural|siri/i.test(v.name) ? 4 : 0) + (v.default ? 2 : 0) + (/^(it-IT|en-GB|en-US|fr-FR|de-DE|es-ES)$/.test(v.lang.replace('_', '-')) ? 1 : 0) - (/eloquence|compact|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i.test(v.name + v.voiceURI) ? 3 : 0);
  const scegli = (tutte, l) => tutte.filter(v => v.lang.toLowerCase().startsWith(l)).sort((a, b) => pregio(b) - pregio(a))[0];

  /* ---------- Lettura ---------- */

  // opz: { da, quante, testo(n), frase({ n, da, a, t }), stato(s), fine(), problema(messaggio) }
  async function parti(opz) {
    ferma(); const mio = ++giro; lavoro = { ...opz, n: opz.da, i: 0, frasi: null, stato: 'prepara' }; opz.stato('prepara');
    if (!S) { problema('Questo browser non sa leggere ad alta voce.'); return; }
    const sblocca = new SpeechSynthesisUtterance(' '); sblocca.volume = 0; S.speak(sblocca); // su iPhone la voce parte solo dal tocco
    lavoro.voci = await voci(); if (mio !== giro) return;
    if (!lavoro.voci.length) { problema('Su questo dispositivo non c\'è una voce installata. Aggiungine una dalle impostazioni di sintesi vocale.'); return; }
    try { sveglia = await navigator.wakeLock?.request('screen'); } catch { /* lo schermo si può spegnere */ }
    if (mio !== giro) { sveglia?.release().catch(() => {}); return; }
    guardia = setInterval(() => { if (lavoro?.stato === 'legge' && !S.speaking && !S.pending && Date.now() - lavoro.ultimo > 1800) avanti(giro); }, 700);
    pronuncia(mio);
  }
  function problema(t) { const o = lavoro; ferma(); o?.problema(t); }
  async function pagina(mio, verso = 1) {
    const L = lavoro;
    while (!L.frasi?.length) {
      if (L.n < 1 || L.n > L.quante) return false;
      const s = await L.testo(L.n); if (mio !== giro) return null;
      L.frasi = frasi(s || ''); if (L.frasi.length) { L.i = verso < 0 ? L.frasi.length - 1 : Math.min(L.i, L.frasi.length - 1); const l = lingua(s); L.voce = scegli(L.voci, l); L.lingua = l; break; }
      L.frasi = null; L.n += verso; L.i = 0;
    }
    return true;
  }
  async function pronuncia(mio, verso = 1) {
    const L = lavoro; let si; try { si = await pagina(mio, verso); } catch (e) { if (mio === giro) problema(e.umano || 'Non riesco a leggere questa pagina: ' + e.message); return; }
    if (si === null || mio !== giro) return;
    if (!si) { if (verso < 0) { L.n = 1; L.i = 0; L.frasi = null; return pronuncia(mio); } const f = L.detto; ferma(); return f ? L.fine() : L.problema('In questo documento non ho trovato testo da leggere.'); }
    if (!L.voce) { problema(`Il testo sembra in un'altra lingua e qui manca una voce ${NOMI[L.lingua]}: aggiungila dalle impostazioni di sintesi vocale.`); return; }
    const f = L.frasi[L.i], u = L.u = new SpeechSynthesisUtterance(f.t); u.voice = L.voce; u.lang = L.voce.lang; u.rate = ritmo;
    L.detto = true; L.ultimo = Date.now(); L.frase({ n: L.n, ...f }); if (L.stato !== 'legge') { L.stato = 'legge'; L.dillo('legge'); }
    u.onstart = () => { L.ultimo = Date.now(); };
    u.onend = () => avanti(mio, u); u.onerror = e => { if (mio !== giro || L.u !== u || /interrupt|cancel/.test(e.error)) return; if (/not-allowed/.test(e.error)) pausa(); else if ((L.errori = (L.errori || 0) + 1) > 3) problema('La voce si è fermata. Riprova tra poco.'); else avanti(mio, u); };
    S.speak(u);
  }
  function avanti(mio, u) { const L = lavoro; if (mio !== giro || !L || L.stato !== 'legge' || (u && L.u !== u)) return; if (u) L.errori = 0; if (++L.i >= L.frasi.length) { L.n++; L.i = 0; L.frasi = null; } pronuncia(mio); }
  const taci = () => { giro++; S?.cancel(); return giro; };
  // la pausa del browser non è affidabile: ci si ferma e si riparte dall'inizio della frase
  function pausa() { if (lavoro?.stato !== 'legge') return; taci(); lavoro.stato = 'pausa'; lavoro.dillo('pausa'); }
  function riprendi() { if (lavoro?.stato !== 'pausa') return; pronuncia(taci()); }
  function salta(d) {
    const L = lavoro; if (!L?.frasi) return; const mio = taci(); L.i += d;
    if (L.i < 0) { L.n--; L.frasi = null; L.i = 0; } else if (L.i >= L.frasi.length) { L.n++; L.frasi = null; L.i = 0; }
    pronuncia(mio, d);
  }
  function ferma() { clearInterval(guardia); sveglia?.release().catch(() => {}); sveglia = null; const L = lavoro; taci(); lavoro = null; if (L) L.dillo('fermo'); }
  function velocita(v) { ritmo = v; if (lavoro?.stato === 'legge') pronuncia(taci()); }
  return { parti: o => parti({ ...o, dillo: o.stato, stato: o.stato }), pausa, riprendi, salta, ferma, velocita, frasi, lingua, get attiva() { return !!lavoro; }, get stato() { return lavoro?.stato || 'fermo'; } };
})();
if (typeof module !== 'undefined') module.exports = Voce;
