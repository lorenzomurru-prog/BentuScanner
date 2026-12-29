/* BentuScanner: tutto gira nel browser, nessuna foto lascia il dispositivo. */
'use strict';
{
const $ = id => document.getElementById(id);
const INDIRIZZO = 'https://lorenzomurru-prog.github.io/BentuScanner/'; // indirizzo pubblico da cui si installa l'app
const dentroClaude = !!window.claude?.use;
const puoCondividere = (() => { try { return !dentroClaude && !!navigator.canShare?.({ files: [new File(['%PDF'], 'prova.pdf', { type: 'application/pdf' })] }); } catch { return false; } })();
const LATO_ORIGINALE = 3200, LATO_PAGINA = 2340;
const NOMI_FILTRI = { pulito: 'Pulito', bn: 'Bianco e nero', grigio: 'Grigi', originale: 'Originale' };

/* ---------- Archivio locale ---------- */

const Archivio = (() => {
  const memoria = { documenti: new Map(), pagine: new Map(), file: new Map() };
  let dove = 'browser';
  const db = new Promise((ok, no) => {
    const r = indexedDB.open('bentuscanner', 1);
    r.onupgradeneeded = () => { for (const s of ['documenti', 'pagine', 'file']) r.result.createObjectStore(s); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('bloccato'));
  }).catch(() => { dove = 'memoria'; return null; });
  const usa = async (s, modo, f) => {
    const d = await db;
    if (!d) return f(null, memoria[s]);
    return new Promise((ok, no) => {
      const t = d.transaction(s, modo), r = f(t.objectStore(s));
      t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error('Spazio esaurito'));
    });
  };
  return {
    pronto: async () => { await db; return dove; },
    leggi: (s, k) => usa(s, 'readonly', (o, m) => o ? o.get(k) : m.get(k)),
    tutti: s => usa(s, 'readonly', (o, m) => o ? o.getAll() : [...m.values()]),
    scrivi: (s, k, v) => usa(s, 'readwrite', (o, m) => { if (o) o.put(v, k); else m.set(k, v); }),
    togli: (s, k) => usa(s, 'readwrite', (o, m) => { if (o) o.delete(k); else m.delete(k); })
  };
})();
const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const salvaDoc = d => (d.agg = Date.now(), Archivio.scrivi('documenti', d.id, d));
const salvaPag = p => Archivio.scrivi('pagine', p.id, p);
const leggiDoc = id => Archivio.leggi('documenti', id);
const leggiPag = id => Archivio.leggi('pagine', id);

/* ---------- Avvisi ---------- */

let timerAvviso = 0, chiusura = null;
function avviso(testo, annulla, dopo, etichetta = 'Annulla') {
  if (chiusura) { const c = chiusura; chiusura = null; c(); }
  clearTimeout(timerAvviso);
  const [t, b] = $('avviso').children;
  t.textContent = testo; b.textContent = etichetta; b.hidden = !annulla;
  $('avviso').hidden = true; void $('avviso').offsetWidth; $('avviso').hidden = false; // riparte l'animazione
  chiusura = dopo || null;
  const via = () => { $('avviso').hidden = true; const c = chiusura; chiusura = null; if (c) c(); };
  b.onclick = () => { chiusura = null; clearTimeout(timerAvviso); $('avviso').hidden = true; annulla(); };
  timerAvviso = setTimeout(via, annulla ? 7000 : 4500);
}
async function conAttesa(testo, f) {
  const [b, p] = $('attesa').firstElementChild.children;
  const passo = (t, quota) => { b.textContent = t; if (quota === undefined) p.removeAttribute('value'); else p.value = quota; };
  passo(testo); $('attesa').hidden = false;
  try { return await f(passo); }
  catch (e) { console.error(e); avviso(e.umano || 'Qualcosa non ha funzionato: ' + (e.message || e)); }
  finally { $('attesa').hidden = true; }
}
const errore = t => Object.assign(new Error(t), { umano: t });

/* ---------- Motore (Web Worker) ---------- */

const motore = new Worker('motore.js'), attese = new Map();
let contatore = 0, baseCorrente = '', fila = Promise.resolve();
motore.onmessage = e => { const a = attese.get(e.data.id); attese.delete(e.data.id); if (a) e.data.errore ? a[1](new Error(e.data.errore)) : a[0](e.data.ris); };
motore.onerror = e => { for (const a of attese.values()) a[1](new Error('motore di scansione non avviato')); attese.clear(); console.error(e.message); };
const chiama = (op, dati = {}) => new Promise((ok, no) => {
  const id = ++contatore; attese.set(id, [ok, no]);
  motore.postMessage({ id, op, ...dati }, dati.img ? [dati.img.data.buffer] : []);
});
const inFila = f => { const r = fila.then(f, f); fila = r.catch(() => {}); return r; };

/* ---------- Immagini ---------- */

async function apri(blob) {
  const u = URL.createObjectURL(blob), i = new Image();
  i.src = u;
  try { await i.decode(); } catch { URL.revokeObjectURL(u); throw errore('Questa immagine non si apre: prova con una foto JPG o PNG.'); }
  i.fine = () => URL.revokeObjectURL(u);
  return i;
}
function suTela(i, max) {
  const w = i.naturalWidth || i.width, h = i.naturalHeight || i.height, k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, c.width, c.height);
  return c;
}
const pixel = c => ({ data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height });
const libera = c => { c.width = c.height = 0; }; // iOS tiene poca memoria per le tele
const inJpeg = (c, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('memoria insufficiente')), 'image/jpeg', q));
function telaDa({ data, w, h }, c = document.createElement('canvas')) {
  c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  return c;
}

async function originale(p, max = LATO_ORIGINALE) {
  const i = await apri(await Archivio.leggi('file', p.id + '-o')), c = suTela(i, max);
  i.fine(); return c;
}
const chiaveBase = p => p.id + JSON.stringify(p.angoli) + p.giri;
async function filtraPagina(p) {
  // raddrizza solo se serve: cambiare filtro riusa la pagina già pronta
  const k = chiaveBase(p), dati = { filtro: p.filtro, luce: p.luce, contrasto: p.contrasto };
  if (baseCorrente !== k) {
    const c = await originale(p), img = pixel(c);
    Object.assign(dati, { angoli: p.angoli.map(a => [a[0] * c.width, a[1] * c.height]), giri: p.giri, lato: LATO_PAGINA, img });
    libera(c); baseCorrente = k;
  }
  try { return await chiama('filtra', dati); } catch (e) { baseCorrente = ''; throw e; }
}
const elabora = p => inFila(async () => {
  let r = await filtraPagina(p);
  if (p.filtroAuto) { // sulle tessere «Pulito» sbianca il volto: restano i colori veri
    const f = eTessera({ rw: r.w, rh: r.h }) ? 'originale' : p.filtroAuto;
    if (f !== p.filtro) { p.filtro = f; r = await filtraPagina(p); }
  }
  const c = telaDa(r), m = suTela(c, 460);
  p.rw = r.w; p.rh = r.h; p.vers = (p.vers || 0) + 1;
  await Archivio.scrivi('file', p.id + '-r', await inJpeg(c, 0.92));
  await Archivio.scrivi('file', p.id + '-m', await inJpeg(m, 0.8));
  libera(c); libera(m); await salvaPag(p);
});
const cerca = c => inFila(async () => {
  const m = suTela(c, 1000), w = m.width, h = m.height, r = await chiama('trova', { img: pixel(m) });
  libera(m);
  return r ? { angoli: r.angoli.map(a => [a[0] / w, a[1] / h]), sicuro: true } : { angoli: [[.04, .04], [.96, .04], [.96, .96], [.04, .96]], sicuro: false };
});

/* ---------- Nuove pagine ---------- */

const dataBreve = t => new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
let docAperto = null, pagAperta = null, daSostituire = null;

async function aggiungi(files, dalVivo) {
  // chi dalla fotocamera dal vivo passa a quella del telefono non perde gli scatti già fatti
  if (vistaOra === 'camera') { dalVivo = true; files = [...scatti, ...files]; scatti = []; Scatto.spegni(); }
  files = [...files].filter(f => !f.type || f.type.startsWith('image/'));
  if (!files.length) return avviso('Questo file non si può aprire: scegli una foto o un PDF.');
  await conAttesa('Cerco i bordi del foglio', async passo => {
    let d = docAperto && await leggiDoc(docAperto.id);
    if (!d) d = { id: nuovoId(), nome: 'Scansione del ' + new Date().toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }), auto: true, creato: Date.now(), pagine: [] };
    let ultima, errate = 0; const incerte = [];
    for (const [n, f] of files.entries()) {
      if (files.length > 1) passo(`Pagina ${n + 1} di ${files.length}`, n / files.length);
      try {
        const i = await apri(f), c = suTela(i, LATO_ORIGINALE); i.fine();
        const t = await cerca(c), p = { id: nuovoId(), doc: d.id, angoli: t.angoli, sicuro: t.sicuro, giri: 0, filtro: localStorage.filtro || 'pulito', filtroAuto: localStorage.filtro || 'pulito', luce: 0, contrasto: 0 };
        if (files.length === 1 && !(dalVivo && t.sicuro)) p.nuova = true; else if (!t.sicuro) incerte.push(d.pagine.length + 1);
        await Archivio.scrivi('file', p.id + '-o', await inJpeg(c, 0.92)); libera(c);
        await elabora(p); d.pagine.push(p.id); ultima = p;
        await salvaDoc(d);
        if (testoAttivo()) mettiInCoda(p.id);
      } catch (e) { console.error(e); if (files.length === 1) throw e; errate++; }
    }
    if (!ultima) throw errore('Nessuna di queste foto si è aperta.');
    if (errate) avviso(errate === 1 ? 'Una foto non si è aperta e l\'ho saltata.' : errate + ' foto non si sono aperte e le ho saltate.');
    if (incerte.length) avviso((incerte.length === 1 ? 'Non ho trovato i bordi a pagina ' : 'Non ho trovato i bordi alle pagine ') + incerte.join(', ') + ': apri e tocca Ritaglia.');
    if (ultima.nuova) vai('ritaglio-' + ultima.id, dalVivo); else if (dalVivo) torna('doc-' + d.id); else vai('doc-' + d.id);
  });
}
let senzaCamera = false;
const dalVivoPossibile = () => !dentroClaude && !senzaCamera && Scatto.possibile();
const tocco = () => { try { navigator.vibrate?.(8); } catch { /* non c'è su iPhone */ } };
for (const [k, id] of [['foto', 'file-foto'], ['galleria', 'file-galleria'], ['pdf', 'file-pdf']]) {
  for (const b of document.querySelectorAll(`[data-${k}]`)) b.onclick = () => { tocco(); b.closest('dialog')?.close(); if (k === 'foto' && dalVivoPossibile()) vai('camera-' + (docAperto?.id || 'nuova')); else $(id).click(); };
  $(id).onchange = async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) await ricevi(f); };
}
// foto e PDF possono arrivare insieme: dai pulsanti, trascinati, incollati o da un'altra app
const ePdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
async function ricevi(files) {
  files = [...files]; const pdf = files.filter(ePdf), resto = files.filter(f => !ePdf(f));
  if (pdf.length) await conAttesa(pdf.length > 1 ? 'Apro i PDF' : 'Apro il PDF', async () => {
    let d; for (const f of pdf) d = await archiviaPdf(f);
    if (resto.length) return; if (pdf.length === 1) vai('leggi-' + d.id); else { vai('archivio'); avviso(pdf.length + ' PDF aggiunti all\'archivio'); }
  });
  if (resto.length || !pdf.length) await aggiungi(resto);
}
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) ricevi(e.dataTransfer.files); });
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) ricevi(f); });

/* ---------- Schermate ---------- */

// si torna indietro nella cronologia se la schermata prima è quella voluta: niente passi doppi
let qui = '', primaDiQui = '';
const torna = h => primaDiQui === h ? history.back() : vai(h, true);
const vai = (h, sostituisci) => {
  if (location.hash === '#' + h) return mostra();
  if (sostituisci) location.replace(location.href.split('#')[0] + '#' + h); else location.hash = h;
};
let indirizzi = [];
const vista = async id => { const b = await Archivio.leggi('file', id); if (!b) return ''; const u = URL.createObjectURL(b); indirizzi.push(u); return u; };

let giro = 0, vistaOra = null, pdfAperto = null;
const VISTE = { archivio: 0, doc: 1, leggi: 1, componi: 2, camera: 2, pagina: 2, ritaglio: 3 }, calma = matchMedia('(prefers-reduced-motion: reduce)');
const capo = d => d && (d.tipo === 'pdf' ? d.id : d.pagine[0]);
async function mostra() {
  let [, tipo, id] = location.hash.match(/^#(doc|leggi|componi|camera|pagina|ritaglio)-(\w+)$/) || [, 'archivio']; const mio = ++giro;
  let d = null, p = null;
  if (tipo === 'doc' || tipo === 'leggi') d = await leggiDoc(id);
  if (tipo === 'camera' && id !== 'nuova') d = await leggiDoc(id);
  if (tipo === 'componi') d = await leggiDoc(id.split('_')[0]);
  if (tipo === 'pagina' || tipo === 'ritaglio') { p = await leggiPag(id); d = p && await leggiDoc(p.doc); }
  if (mio !== giro) return;
  if (tipo !== 'archivio' && tipo !== 'camera' && !d) return vai('archivio', true);
  if (d && (tipo === 'doc' || tipo === 'leggi') && (d.tipo === 'pdf') !== (tipo === 'leggi')) return vai((d.tipo === 'pdf' ? 'leggi-' : 'doc-') + id, true);
  // il foglio che resta in vista fra una schermata e l'altra
  const legame = (p || pagAperta)?.id || capo(d || docAperto || pdfAperto), prima = vistaOra;
  const apre = [prima, tipo].includes('archivio') && [prima, tipo].some(v => v === 'doc' || v === 'leggi');
  const segna = v => {
    const e = legame && v && $(v).querySelector(`[data-foglio="${legame}"]`), s = apre && (v === 'archivio' ? e?.closest('.carta') : $(v)), presi = [[e, 'foglio'], [s, 'scheda']].filter(([x]) => x);
    for (const [x, nome] of presi) x.style.viewTransitionName = nome; return () => { for (const [x] of presi) x.style.viewTransitionName = ''; };
  };
  const cambia = () => {
    primaDiQui = qui; qui = tipo === 'archivio' ? tipo : tipo + '-' + id;
    const lasciato = pdfAperto; Voce.ferma(); if (prima === 'leggi') lasciaLettore(); if (prima === 'camera') Scatto.spegni(); if (prima === 'componi') lasciaComponi();
    docAperto = ['doc', 'pagina', 'ritaglio', 'camera'].includes(tipo) ? d : null; pdfAperto = tipo === 'leggi' ? d : null; pagAperta = p; vistaOra = tipo;
    if (lasciato?.provvisorio && lasciato.id !== d?.id) buttaDoc(lasciato);
    const vecchi = indirizzi; indirizzi = []; setTimeout(() => vecchi.forEach(u => URL.revokeObjectURL(u)), 1500);
    for (const v in VISTE) $(v).hidden = v !== tipo;
    if (d) $('doc').dataset.tinta = $('leggi').dataset.tinta = tintaDi(d.id); coloraBarra();
    scrollTo(0, 0);
    return { archivio: mostraArchivio, doc: mostraDoc, leggi: mostraLeggi, componi: () => mostraComponi(id), camera: () => mostraCamera(), pagina: mostraPagina, ritaglio: mostraRitaglio }[tipo]();
  };
  if (!document.startViewTransition || calma.matches || document.hidden || !prima || prima === tipo) return cambia();
  document.documentElement.dataset.verso = VISTE[tipo] >= VISTE[prima] ? 'avanti' : 'indietro';
  const vecchio = segna(prima); let lavoro, nuovo;
  const t = document.startViewTransition(async () => {
    lavoro = cambia(); lavoro.catch(() => {});
    await Promise.race([lavoro, new Promise(r => setTimeout(r, 220))]);
    vecchio(); nuovo = segna(tipo);
  });
  t.ready.catch(() => {}); t.finished.catch(() => {}).then(() => { nuovo?.(); });
  t.updateCallbackDone.then(() => { passaggio = { t, da: performance.now() }; }, () => {}); t.finished.catch(() => {}).then(() => { if (passaggio?.t === t) passaggio = null; });
  await t.updateCallbackDone; await lavoro;
}
addEventListener('hashchange', mostra);
// mentre una schermata entra i tocchi finirebbero nel vuoto: chiudono l'animazione e arrivano
// al pulsante che c'è sotto. I primi istanti si saltano: è il secondo colpo di un doppio tocco.
let passaggio = null, perso = false;
addEventListener('pointerdown', e => { perso = !!passaggio && e.target === document.documentElement && performance.now() - passaggio.da > 200; if (perso) passaggio.t.skipTransition(); }, true);
addEventListener('click', e => { if (!perso || e.target !== document.documentElement) return; perso = false; requestAnimationFrame(() => document.elementFromPoint(e.clientX, e.clientY)?.closest('button,a,label,input')?.click()); }, true);
for (const b of document.querySelectorAll('[data-vai]')) b.onclick = () => vai(b.dataset.vai);
const el = (tag, attr = {}, ...figli) => { const e = document.createElement(tag); for (const k in attr) k in e ? e[k] = attr[k] : e.setAttribute(k, attr[k]); e.append(...figli); return e; };
const icona = n => { const t = document.createElement('template'); t.innerHTML = `<svg><use href="#i-${n}"/></svg>`; return t.content; };
const quante = n => n === 1 ? '1 pagina' : n + ' pagine';
// ogni documento ha il suo blu: lo ritrova quando si apre, e due schede vicine non lo hanno mai uguale
const tinte = new Map(), sceglieTinta = id => [...id].reduce((t, c) => t * 31 + c.charCodeAt(0) >>> 0, 7) % 4, tintaDi = id => tinte.get(id) ?? sceglieTinta(id);
function tingi(lista) { let prima = -1; for (const d of lista) { let t = sceglieTinta(d.id); if (t === prima) t = (t + 1) % 4; tinte.set(d.id, t); prima = t; } }
// la barra del telefono prende il colore della schermata
const barra = document.querySelector('meta[name=theme-color]'), buio = matchMedia('(prefers-color-scheme: dark)');
function coloraBarra() { if (vistaOra) barra.content = getComputedStyle($(vistaOra)).backgroundColor; }
buio.addEventListener('change', coloraBarra);

/* Archivio */
let docs = [], testi = new Map(), scade = new Map(), tipoMostrato = 'tutti';
const TIPI = { tutti: 'Tutti', scansioni: 'Scansioni', pdf: 'PDF' };
// un selettore a segmenti che comanda (e segue) una scelta
function segmenti(contenitore, voci, ora, scegli) {
  contenitore.replaceChildren(...Object.entries(voci).map(([k, t]) => el('button', { type: 'button', role: 'radio', 'aria-checked': k === ora, textContent: t, onclick: () => { tocco(); scegli(k); } })));
}
async function mostraArchivio() {
  const mio = giro;
  docs = (await Archivio.tutti('documenti')).filter(d => !d.cestino && !d.provvisorio).sort((a, b) => b.agg - a.agg);
  const pagine = await Archivio.tutti('pagine'), diChi = new Map(docs.flatMap(d => d.pagine.map(p => [p, d])));
  testi = new Map([...pagine.filter(p => p.testo).map(p => [p.id, p.testo.toLowerCase()]), ...docs.filter(d => d.testo).map(d => [d.id, d.testo.toLowerCase()])]);
  if (mio !== giro) return;
  const pieno = docs.length > 0, misti = docs.some(d => d.tipo === 'pdf') && docs.some(d => d.tipo !== 'pdf');
  $('vuoto').hidden = pieno; $('cerca-apri').hidden = $('dove').hidden = !pieno; $('tipi').hidden = !misti; $('unisci').disabled = docs.length < 2; if (!misti) tipoMostrato = 'tutti'; if (!pieno) chiudiCerca();
  const scegli = k => { tipoMostrato = k; segmenti($('tipi'), TIPI, k, scegli); elencoDoc(); }; segmenti($('tipi'), TIPI, tipoMostrato, scegli);
  const date = new Map(), metti = (d, g) => { if (d && !d.nascosti?.includes(g)) date.set(d.id + g, { d, g }); }, oggi = oggiIso();
  for (const p of pagine) if (p.parole && diChi.has(p.id)) for (const g of trovaScadenze(p.parole, p.rw / p.rh)) metti(diChi.get(p.id), g);
  for (const d of docs) for (const [g] of d.scadenze || []) if (g >= oggi) metti(d, g);
  const voci = [...date.values()].sort((a, b) => a.g < b.g ? -1 : 1); scade = new Map(voci.map(v => [v.d.id, v.g]).reverse());
  // le prime schede mostrano già la loro scadenza: in alto vanno quelle dei documenti più in basso
  mostraProssime(voci.filter(v => docs.indexOf(v.d) > 2).slice(0, 8), oggi);
  await elencoDoc();
}
const oggiIso = () => { const o = new Date(), due = n => String(n).padStart(2, '0'); return `${o.getFullYear()}-${due(o.getMonth() + 1)}-${due(o.getDate())}`; };
const bollo = g => { const x = new Date(g + 'T12:00'); return el('time', { dateTime: g }, el('b', { textContent: x.getDate() }), x.toLocaleDateString('it-IT', { month: 'short' })); };
function mostraProssime(voci, oggi) {
  $('prossime').hidden = !voci.length;
  $('prossime').lastElementChild.replaceChildren(...voci.map(({ d, g }) => {
    const giorno = new Date(g + 'T12:00'), n = Math.round((giorno - new Date(oggi + 'T12:00')) / 864e5);
    return el('button', { className: 'data', onclick: () => vai((d.tipo === 'pdf' ? 'leggi-' : 'doc-') + d.id) },
      bollo(g),
      el('span', {}, el('b', { textContent: d.nome }), el('small', { textContent: n === 0 ? 'Scade oggi' : n === 1 ? 'Scade domani' : n < 90 ? `Scade tra ${n} giorni` : 'Scade nel ' + giorno.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }) })));
  }));
}
const bloccato = () => { const s = icona('lucchetto').firstChild; s.classList.add('chiuso'); return s; };
async function elencoDoc() {
  const q = $('cerca').value.trim().toLowerCase(), mio = giro;
  const trovati = docs.filter(d => (tipoMostrato === 'tutti' || (d.tipo === 'pdf') === (tipoMostrato === 'pdf')) && (!q || d.nome.toLowerCase().includes(q) || testi.get(d.id)?.includes(q) || d.pagine.some(p => testi.get(p)?.includes(q))));
  tingi(trovati);
  const carte = await Promise.all(trovati.map(async (d, i) => {
    const pdf = d.tipo === 'pdf', id = capo(d), n = pdf ? d.quante : d.pagine.length, u = id ? await vista(id + '-m') : '', g = scade.get(d.id);
    const foglio = el('i', { 'data-foglio': id || '' }, ...(u ? [el('img', { alt: '', src: u })] : d.protetto ? [bloccato()] : []));
    const c = el('button', { className: 'carta' + (n > 1 ? ' piu' : ''), 'data-tinta': tintaDi(d.id), onclick: () => vai((pdf ? 'leggi-' : 'doc-') + d.id) },
      el('span', {}, el('b', { textContent: d.nome }), el('small', { textContent: [pdf && 'PDF', n && quante(n), dataBreve(d.agg)].filter(Boolean).join(', ') })), foglio, ...(g ? [bollo(g)] : []));
    if (g) c.lastChild.setAttribute('aria-label', 'Scade il ' + dataLunga(g)); c.style.setProperty('--i', Math.min(i, 8)); return c;
  }));
  if (mio !== giro) return;
  $('elenco').replaceChildren(...carte);
  if (carte.length) setTimeout(() => $('elenco').classList.remove('entra'), 1200); // l'ingresso a ventaglio si vede solo all'apertura
  $('nessuno').hidden = !q || trovati.length > 0;
}
$('cerca').oninput = elencoDoc;
const chiudiCerca = () => { $('cerca-zona').hidden = true; $('cerca-apri').setAttribute('aria-expanded', false); $('cerca').value = ''; tipoMostrato = 'tutti'; };
$('cerca-apri').onclick = () => { tocco(); if ($('cerca-zona').hidden) { $('cerca-zona').hidden = false; $('cerca-apri').setAttribute('aria-expanded', true); $('cerca').focus(); } else { chiudiCerca(); mostraArchivio(); } };
$('cerca').onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); $('cerca-apri').click(); $('cerca-apri').focus(); } };
$('piu').onclick = () => { tocco(); $('aggiungi-finestra').showModal(); $('aggiungi-testa').focus(); };

/* Documento */
async function mostraDoc() {
  const d = docAperto, mio = giro;
  $('doc-nome').value = d.nome; adattaNome(); $('opzioni').open = false;
  $('doc-info').textContent = quante(d.pagine.length) + ', ' + dataBreve(d.creato);
  $('pdf').disabled = $('pdf-condividi').disabled = !d.pagine.length;
  $('pdf-formato').value = d.formato || localStorage.formato || 'a4'; if (!$('pdf-formato').value) $('pdf-formato').value = 'a4';
  segnaScelte();
  anticipaPdf(); mostraConsigli();
  const carte = await Promise.all(d.pagine.map(async (id, n) => {
    const sposta = (di, nome, ic) => el('button', { className: 'tondo', 'aria-label': `Sposta pagina ${n + 1} ${nome}`, disabled: !d.pagine[n + di], onclick: async () => { [d.pagine[n], d.pagine[n + di]] = [d.pagine[n + di], d.pagine[n]]; await salvaDoc(d); await mostraDoc(); centra(id); } }, icona(ic));
    return el('div', { className: 'foglio' }, el('button', { className: 'vedi', 'data-foglio': id, 'aria-label': 'Apri pagina ' + (n + 1), onclick: () => vai('pagina-' + id) }, el('img', { alt: '', src: await vista(id + '-m') })),
      el('div', {}, sposta(-1, 'indietro', 'indietro'), el('span', { textContent: n + 1 }), sposta(1, 'avanti', 'avanti')));
  }));
  if (mio !== giro) return;
  $('pagine').replaceChildren(...carte); misuraPagine(); const da = /^pagina-(.+)/.exec(primaDiQui)?.[1]; if (da) centra(da);
}
const centra = id => { const f = $('pagine').querySelector(`[data-foglio="${id}"]`)?.parentNode; if (f) $('pagine').scrollLeft = f.offsetLeft - ($('pagine').clientWidth - f.offsetWidth) / 2; };
// i fogli prendono tutta l'altezza che resta fra il titolo e i tasti
const misuraPagine = () => { const p = $('pagine'); p.style.setProperty('--w', p.clientWidth + 'px'); p.style.setProperty('--h', p.clientHeight + 'px'); };
new ResizeObserver(misuraPagine).observe($('pagine'));
// il nome lungo va a capo
const adattaNome = () => { const n = $('doc-nome'); n.style.height = 'auto'; n.style.height = n.scrollHeight + 'px'; };
$('doc-nome').oninput = () => { adattaNome(); docAperto.nome = $('doc-nome').value.replace(/\s+/g, ' ').trim() || 'Senza nome'; docAperto.auto = false; salvaDoc(docAperto); };
$('doc-nome').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } };
const riadatta = () => { if (vistaOra === 'doc') adattaNome(); }; addEventListener('resize', riadatta); document.fonts?.ready.then(riadatta);
async function buttaPagina(id) { for (const s of ['-o', '-r', '-m']) await Archivio.togli('file', id + s); await Archivio.togli('pagine', id); }
async function buttaDoc(d) { for (const p of d.pagine) await buttaPagina(p); if (d.tipo === 'pdf') for (const s of ['-pdf', '-m']) await Archivio.togli('file', d.id + s); await Archivio.togli('documenti', d.id); }
$('doc-elimina').onclick = () => eliminaDoc(docAperto);
async function eliminaDoc(d) {
  d.cestino = true; await salvaDoc(d); vai('archivio', true);
  avviso(d.tipo === 'pdf' ? 'PDF tolto dall\'archivio' : 'Documento eliminato', async () => { delete d.cestino; await salvaDoc(d); mostra(); }, () => buttaDoc(d));
}

/* Consigli: scadenze trovate nel testo, fronte e retro di una tessera */
const eTessera = p => !!p?.rw && Math.abs(Math.max(p.rw / p.rh, p.rh / p.rw) / 1.586 - 1) < 0.06;
const dataLunga = g => new Date(g + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const consiglio = (d, aggiorna, chiave, ic, testo, nota, fai) => el('div', { className: 'consiglio' },
  el('button', { onclick: fai }, icona(ic), el('span', {}, testo, el('small', { textContent: nota }))),
  el('button', { className: 'tondo', 'aria-label': 'Nascondi: ' + testo, onclick: async () => { d.nascosti = [...(d.nascosti || []), chiave]; await Archivio.scrivi('documenti', d.id, d); aggiorna(); } }, icona('chiudi')));
async function mostraConsigli() {
  const d = docAperto, pagine = await Promise.all(d.pagine.map(leggiPag)), righe = [], viste = new Set(d.nascosti || []);
  if (docAperto !== d) return;
  const riga = (chiave, ...resto) => { if (!viste.has(chiave)) righe.push(consiglio(d, mostraConsigli, chiave, ...resto)); };
  if (pagine.length === 2 && pagine.every(eTessera) && $('pdf-formato').value !== 'doppio') riga('doppio', 'tessera', 'Sembrano i due lati di una tessera', 'Mettili su un solo A4, a grandezza naturale', async () => {
    $('pdf-formato').value = 'doppio'; segnaScelte(); await $('pdf-formato').onchange(); avviso('Fronte e retro sono su un solo foglio A4');
  });
  pagine.forEach((p, n) => { for (const g of trovaScadenze(p?.parole, p?.rw / p?.rh)) { riga(g, 'calendario', 'Scade il ' + dataLunga(g), 'Aggiungi al calendario' + (pagine.length > 1 ? ', pagina ' + (n + 1) : ''), () => apriEvento(d, g)); viste.add(g); } });
  $('consigli').replaceChildren(...righe); $('consigli').hidden = !righe.length;
}
const piuUno = g => { const d = new Date(g + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const cifre = g => g.replace(/-/g, '');
function apriEvento(d, g) {
  $('evento-titolo').value = 'Scade: ' + d.nome; $('evento-data').value = g;
  const aggiorna = () => {
    const t = $('evento-titolo').value.trim() || 'Scadenza', q = $('evento-data').value;
    $('evento-file').disabled = !q; $('evento-google').hidden = !q;
    if (q) $('evento-google').href = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: t, dates: cifre(q) + '/' + cifre(piuUno(q)) });
    return [t, q];
  };
  $('evento-titolo').oninput = $('evento-data').oninput = aggiorna; aggiorna();
  $('evento-google').onclick = () => $('evento').close();
  $('evento-file').onclick = async () => { const [t, q] = aggiorna(); if (await salvaFile(new File([eventoIcs(t, q)], nomeFile(t) + '.ics', { type: 'text/calendar' }))) $('evento').close(); };
  $('evento').showModal();
}
function eventoIcs(titolo, g) {
  const t = titolo.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, ' '), enc = new TextEncoder();
  // le righe oltre 75 byte vanno spezzate, senza tagliare le lettere accentate
  const piega = r => { let s = '', n = 0; for (const c of r) { const b = enc.encode(c).length; if (n + b > 73) { s += '\r\n '; n = 1; } s += c; n += b; } return s; };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BentuScanner//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', 'UID:' + nuovoId() + '@bentuscanner',
    'DTSTAMP:' + new Date().toISOString().replace(/[-:]|\.\d+/g, ''), 'DTSTART;VALUE=DATE:' + cifre(g), 'DTEND;VALUE=DATE:' + cifre(piuUno(g)), 'SUMMARY:' + t, 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + t, 'TRIGGER:-PT15H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].map(piega).join('\r\n') + '\r\n';
}

/* Pagina */
let salvataggio = 0, disegno = false, ancora = false;
async function mostraPagina() {
  const p = pagAperta, n = docAperto.pagine.indexOf(p.id) + 1;
  $('pag-info').textContent = n ? `Pagina ${n} di ${docAperto.pagine.length}` : 'Pagina';
  $('luce').value = p.luce; $('contrasto').value = p.contrasto;
  $('pag-tutte').hidden = docAperto.pagine.length < 2;
  segnaFiltro(); $('tela').dataset.foglio = p.id; $('filtri').classList.add('attesa');
  const mio = giro, c = $('tela'), i = await Archivio.leggi('file', p.id + '-m').then(apri).catch(() => null);
  if (i && mio === giro) { c.width = p.rw || i.naturalWidth; c.height = p.rh || i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); } i?.fine();
  await ridisegna(false);
  const prove = await inFila(() => baseCorrente === chiaveBase(p) ? chiama('anteprime') : null);
  if (mio === giro && prove) for (const [f, img] of prove) telaDa(img, $('f-' + f).querySelector('canvas'));
  if (mio === giro) $('filtri').classList.remove('attesa');
}
$('filtri').replaceChildren(...Object.entries(NOMI_FILTRI).map(([f, nome]) => el('button', { id: 'f-' + f, role: 'radio', onclick: () => { pagAperta.filtro = f; delete pagAperta.filtroAuto; localStorage.filtro = f; segnaFiltro(); ridisegna(true); } }, el('canvas', { width: 60, height: 80 }), nome)));
const segnaFiltro = () => { for (const f in NOMI_FILTRI) $('f-' + f).setAttribute('aria-checked', pagAperta.filtro === f); };
async function ridisegna(cambiata) {
  if (disegno) { ancora = ancora || { cambiata }; ancora.cambiata ||= cambiata; return; }
  disegno = true; const p = pagAperta;
  try { const r = await inFila(() => filtraPagina(p)); if (pagAperta === p) telaDa(r, $('tela')); }
  catch (e) { console.error(e); avviso('Non riesco a mostrare la pagina: ' + e.message); }
  disegno = false;
  if (cambiata) { clearTimeout(salvataggio); salvataggio = setTimeout(() => { salvataggio = 0; elabora(p); }, 500); await salvaPag(p); }
  if (ancora) { const a = ancora; ancora = false; if (pagAperta) await ridisegna(a.cambiata); }
}
async function chiudiSalvataggio(p) { if (salvataggio) { clearTimeout(salvataggio); salvataggio = 0; await elabora(p); } else await fila; }
for (const c of ['luce', 'contrasto']) $(c).oninput = () => { pagAperta[c] = +$(c).value; ridisegna(true); };
$('pag-indietro').onclick = async () => { const d = docAperto; await chiudiSalvataggio(pagAperta); vai('doc-' + d.id); };
$('pag-ritaglia').onclick = async () => { const p = pagAperta; await chiudiSalvataggio(p); vai('ritaglio-' + p.id); };
$('pag-ruota').onclick = () => { const p = pagAperta; p.giri = (p.giri + 1) % 4; scordaTesto(p); ridisegna(true); };
$('pag-tutte').onclick = async () => {
  const p = pagAperta, d = docAperto; await chiudiSalvataggio(p);
  await conAttesa('Applico il filtro', async passo => {
    const altre = d.pagine.filter(x => x !== p.id);
    for (const [n, id] of altre.entries()) { passo(`Pagina ${n + 1} di ${altre.length}`, n / altre.length); const q = await leggiPag(id); Object.assign(q, { filtro: p.filtro, luce: p.luce, contrasto: p.contrasto }); delete q.filtroAuto; await elabora(q); }
    avviso('Filtro applicato a tutte le pagine');
  });
};
$('pag-elimina').onclick = async () => {
  const p = pagAperta, d = docAperto, dove = d.pagine.indexOf(p.id); await chiudiSalvataggio(p);
  d.pagine.splice(dove, 1); await salvaDoc(d); vai('doc-' + d.id, true);
  avviso('Pagina eliminata', async () => { const e = await leggiDoc(d.id); e.pagine.splice(dove, 0, p.id); await salvaDoc(e); mostra(); }, () => buttaPagina(p.id));
};
$('pag-jpg').onclick = async () => {
  const p = pagAperta, n = docAperto.pagine.indexOf(p.id) + 1; await chiudiSalvataggio(p);
  const b = await Archivio.leggi('file', p.id + '-r');
  offri(() => b, docAperto.nome + (n > 1 ? '-' + n : ''), 'jpg', { titolo: 'Immagine pronta' });
};

// con il dito di lato si passa alla pagina vicina
let striscio = null;
$('pag-tavolo').addEventListener('pointerdown', e => { striscio = { x: e.clientX, y: e.clientY }; });
$('pag-tavolo').addEventListener('pointerup', async e => {
  const s = striscio; striscio = null; if (!s || !pagAperta) return;
  const dx = e.clientX - s.x, pp = docAperto.pagine, id = pp[pp.indexOf(pagAperta.id) + (dx < 0 ? 1 : -1)];
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(e.clientY - s.y) * 1.6 || !id) return;
  if (salvataggio) await chiudiSalvataggio(pagAperta); vai('pagina-' + id, true);
});

/* Ritaglio */
let angoli = [], foto = null, riquadro = null, presa = null;
const punte = [...document.querySelectorAll('.angolo')], lati = [...document.querySelectorAll('.lato')];
async function mostraRitaglio() {
  const mio = giro, p = pagAperta;
  // finché la foto non c'è, «Fatto» salverebbe gli angoli di un'altra pagina
  for (const b of ['rit-fatto', 'rit-auto', 'rit-intera']) $(b).disabled = true;
  if (foto) libera(foto); foto = null;
  const f = await originale(p, 1800); if (mio !== giro) return libera(f);
  foto = f; $('rit-auto').disabled = $('rit-intera').disabled = false;
  angoli = p.angoli.map(a => [...a]); sistema();
  if (p.nuova && !p.sicuro) avviso('Non ho trovato i bordi: sistema tu gli angoli.');
}
function sistema() {
  if ($('ritaglio').hidden || !foto || !foto.width) return;
  const P = $('palco'), W = P.clientWidth, H = P.clientHeight, m = 34, k = Math.min((W - 2 * m) / foto.width, (H - 2 * m) / foto.height);
  const w = foto.width * k, h = foto.height * k, d = Math.min(2, devicePixelRatio || 1), c = $('foto-tela');
  riquadro = { x: (W - w) / 2, y: (H - h) / 2, w, h };
  c.width = w * d; c.height = h * d; c.style.cssText = `left:${riquadro.x}px;top:${riquadro.y}px;width:${w}px;height:${h}px`;
  c.getContext('2d').drawImage(foto, 0, 0, c.width, c.height); segna();
}
new ResizeObserver(sistema).observe($('palco'));
const aSchermo = a => [riquadro.x + a[0] * riquadro.w, riquadro.y + a[1] * riquadro.h];
const valido = q => q.every((a, i) => { const b = q[(i + 1) % 4], c = q[(i + 2) % 4]; return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0.002; });
function segna() {
  const q = angoli.map(aSchermo), P = $('palco');
  $('contorno').firstElementChild.setAttribute('d', `M${q.map(a => a.join()).join('L')}Z`);
  const ok = valido(angoli); $('contorno').classList.toggle('storto', !ok); $('rit-fatto').disabled = !ok;
  q.forEach((a, i) => {
    const b = q[(i + 1) % 4];
    punte[i].style.transform = `translate(${a[0]}px,${a[1]}px)`;
    lati[i].style.transform = `translate(${(a[0] + b[0]) / 2}px,${(a[1] + b[1]) / 2}px) rotate(${Math.atan2(b[1] - a[1], b[0] - a[0])}rad)`;
  });
  const L = $('lente'); L.hidden = !presa || presa.tipo === 'lato';
  if (!L.hidden) {
    // la lente sta dalla parte opposta del dito
    const a = angoli[presa.i], x = L.getContext('2d'), z = 2.6 * foto.width / riquadro.w > 2 ? 100 * foto.width / riquadro.w : 60;
    L.style.left = aSchermo(a)[0] < P.clientWidth / 2 ? P.clientWidth - 142 + 'px' : '12px';
    x.fillStyle = '#04222d'; x.fillRect(0, 0, 260, 260);
    x.drawImage(foto, a[0] * foto.width - z / 2, a[1] * foto.height - z / 2, z, z, 0, 0, 260, 260);
    x.strokeStyle = '#009ac8'; x.lineWidth = 3; x.beginPath();
    for (const o of [(presa.i + 3) % 4, (presa.i + 1) % 4]) { x.moveTo(130, 130); x.lineTo(130 + (angoli[o][0] - a[0]) * foto.width * 260 / z, 130 + (angoli[o][1] - a[1]) * foto.height * 260 / z); }
    x.stroke();
  }
}
const limita = v => Math.max(-0.1, Math.min(1.1, v));
$('palco').onpointerdown = e => {
  if (!riquadro || !foto) return;
  const r = $('palco').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, q = angoli.map(aSchermo);
  let best = 64, scelta = null;
  q.forEach((a, i) => { const d = Math.hypot(a[0] - x, a[1] - y) * 0.8; if (d < best) { best = d; scelta = { tipo: 'angolo', i }; } });
  q.forEach((a, i) => { const b = q[(i + 1) % 4], d = Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y); if (d < Math.min(best, 44)) { best = d; scelta = { tipo: 'lato', i }; } });
  if (!scelta) return;
  presa = { ...scelta, x, y, da: angoli.map(a => [...a]) }; $('palco').setPointerCapture(e.pointerId); segna();
};
$('palco').onpointermove = e => {
  if (!presa) return;
  const r = $('palco').getBoundingClientRect(), dx = (e.clientX - r.left - presa.x) / riquadro.w, dy = (e.clientY - r.top - presa.y) / riquadro.h;
  for (const i of presa.tipo === 'lato' ? [presa.i, (presa.i + 1) % 4] : [presa.i]) angoli[i] = [limita(presa.da[i][0] + dx), limita(presa.da[i][1] + dy)];
  segna();
};
$('palco').onpointerup = $('palco').onpointercancel = () => { presa = null; if (riquadro) segna(); };
punte.forEach((b, i) => { b.onkeydown = e => {
  const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!v) return;
  e.preventDefault(); const s = e.shiftKey ? 10 : 1;
  angoli[i] = [limita(angoli[i][0] + v[0] * s / riquadro.w), limita(angoli[i][1] + v[1] * s / riquadro.h)]; segna();
}; });
$('rit-intera').onclick = () => { angoli = [[0, 0], [1, 0], [1, 1], [0, 1]]; segna(); };
$('rit-auto').onclick = () => conAttesa('Cerco i bordi del foglio', async () => { const t = await cerca(foto); angoli = t.angoli; if (!t.sicuro) avviso('Non ho trovato i bordi: sistema tu gli angoli.'); segna(); });
$('rit-fatto').onclick = () => conAttesa('Raddrizzo la pagina', async () => {
  const p = pagAperta, cambiato = JSON.stringify(p.angoli) !== JSON.stringify(angoli), nuova = p.nuova;
  p.angoli = angoli.map(a => [...a]); delete p.nuova;
  if (cambiato) { scordaTesto(p); await elabora(p); } else await salvaPag(p);
  vai((nuova ? 'doc-' + p.doc : 'pagina-' + p.id), true);
});

/* ---------- Lettura del testo (Tesseract, Apache 2.0) ---------- */

let lettore = null, codaTesto = [], leggendo = null;
const testoAttivo = () => localStorage.testo !== 'no';
$('pdf-testo').checked = testoAttivo();
$('pdf-testo').onchange = e => { localStorage.testo = e.target.checked ? 'si' : 'no'; segnaScelte(); anticipaPdf(); };
function avviaLettore() {
  return lettore ||= (async () => {
    const qui = f => new URL('testo/' + f, document.baseURI).href;
    if (!window.Tesseract) await new Promise((ok, no) => document.head.append(el('script', { src: qui('tesseract.min.js'), onload: ok, onerror: () => no(new Error('lettore non scaricato')) })));
    return Tesseract.createWorker('ita', 1, { workerPath: qui('worker.min.js'), corePath: qui('tesseract-core-simd-lstm.wasm.js'), langPath: qui('').replace(/\/$/, ''), gzip: false, workerBlobURL: false, errorHandler: e => console.warn('Lettore:', e) });
  })().catch(e => { lettore = null; throw e instanceof Error ? e : new Error(String(e)); });
}
const scordaTesto = p => { const c = !!p.parole; delete p.testo; delete p.parole; if (c || testoAttivo()) mettiInCoda(p.id); };
function mettiInCoda(id) {
  if (!codaTesto.includes(id)) codaTesto.push(id);
  leggendo ||= (async () => {
    await new Promise(r => setTimeout(r, 1200)); // prima la schermata, poi il testo
    while (codaTesto.length) { const q = codaTesto.shift(); try { await leggiTesto(q); } catch (e) { console.warn('Testo non letto:', e.message); if (!lettore) codaTesto = []; } }
  })().finally(() => { leggendo = null; });
}
async function perLettore(id) {
  const i = await apri(await Archivio.leggi('file', id + '-r')), c = suTela(i, LATO_PAGINA); i.fine();
  return telaDa(await chiama('senzaGriglia', { img: pixel(c) }), c);
}
const inLettura = new Map();
function leggiTesto(id) {
  if (!inLettura.has(id)) inLettura.set(id, (async () => {
    let p = await leggiPag(id); if (!p || p.parole) return p;
    const L = await avviaLettore(); await fila;
    p = await leggiPag(id); if (!p) return null;
    const chiave = chiaveBase(p), c = await perLettore(id);
    // scontrini e fogli stretti si leggono riga per riga, o gli importi si perdono
    await L.setParameters({ tessedit_pageseg_mode: p.rw / p.rh < 0.5 ? '6' : '3' });
    const { data } = await L.recognize(c, {}, { text: true, blocks: true }); libera(c);
    const righe = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(g => g.lines));
    const parole = righe.flatMap(r => r.words).filter(w => w.confidence > 35 && w.text.trim())
      .map(w => [w.text, w.bbox.x0 / p.rw, w.bbox.y0 / p.rh, w.bbox.x1 / p.rw, w.bbox.y1 / p.rh]);
    // intanto la pagina può essere cambiata: si scrive su quella attuale
    const ora = pagAperta?.id === id ? pagAperta : await leggiPag(id);
    if (!ora || chiaveBase(ora) !== chiave) return ora;
    ora.testo = data.text.trim(); ora.parole = parole; await salvaPag(ora);
    await proponiNome(ora, righe);
    if (!$('doc').hidden && docAperto?.id === ora.doc) mostraConsigli();
    return ora;
  })().finally(() => inLettura.delete(id)));
  return inLettura.get(id);
}
async function proponiNome(p, righe) {
  // il titolo è di solito la riga più alta nella metà superiore del foglio
  const d = docAperto?.id === p.doc ? docAperto : await leggiDoc(p.doc);
  if (!d || !d.auto || d.pagine[0] !== p.id) return;
  const buone = righe.filter(r => r.confidence > 70 && r.bbox.y1 < p.rh * 0.5).map(r => ({ t: r.text.replace(/[^\p{L}\p{N} .,'’°/&-]/gu, '').trim(), h: r.bbox.y1 - r.bbox.y0 })).filter(r => (r.t.match(/\p{L}/gu) || []).length > 3 && r.t.length < 70);
  if (!buone.length) return;
  const m = Math.max(...buone.map(r => r.h)), t = buone.find(r => r.h > m * 0.8).t, prima = d.nome;
  d.nome = t; d.auto = false; await salvaDoc(d);
  if (!$('doc').hidden && docAperto === d) $('doc-nome').value = t;
  if (!$('archivio').hidden) mostraArchivio();
  if ($('avviso').hidden) avviso('Ho chiamato il documento «' + t + '»', async () => { d.nome = prima; await salvaDoc(d); mostra(); });
}
$('pag-testo').onclick = async () => {
  const p = pagAperta; await chiudiSalvataggio(p);
  const q = await conAttesa('Leggo il testo. La prima volta scarico il lettore, circa 6 MB', () => leggiTesto(p.id));
  if (!q) return;
  if (pagAperta?.id === q.id) pagAperta = q;
  $('testo-letto').value = q.testo || 'In questa pagina non ho trovato testo.'; $('testo-copia').disabled = !q.testo;
  $('testo-finestra').showModal();
};
$('testo-copia').onclick = async () => {
  try { await navigator.clipboard.writeText($('testo-letto').value); $('testo-finestra').close(); avviso('Testo copiato'); }
  catch { $('testo-letto').select(); avviso('Copia non permessa qui: il testo è selezionato, copialo a mano.'); }
};
for (const b of document.querySelectorAll('[data-chiudi]')) b.onclick = () => b.closest('dialog').close();
// toccare fuori chiude la finestra
for (const f of document.querySelectorAll('dialog')) f.addEventListener('pointerdown', e => { const r = f.getBoundingClientRect(); if (e.target === f && !f.getAnimations().length && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) { e.preventDefault(); f.close(); } });

/* ---------- Lettore di PDF ---------- */

const esadecimale = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function archiviaPdf(f, altro = {}) {
  const dati = await f.arrayBuffer();
  if (!new TextDecoder('latin1').decode(dati.slice(0, 1024)).includes('%PDF-')) throw errore('«' + f.name + '» non è un PDF valido.');
  // lo stesso file aperto due volte resta uno solo, al punto in cui eri
  const impronta = crypto.subtle ? esadecimale(await crypto.subtle.digest('SHA-256', dati)) : f.name + f.size;
  let d = (await Archivio.tutti('documenti')).find(x => x.impronta === impronta && !x.cestino && !x.provvisorio);
  if (!d) {
    d = { id: nuovoId(), tipo: 'pdf', nome: (f.name || '').replace(/\.pdf$/i, '').trim() || 'Documento PDF', creato: Date.now(), pagine: [], impronta, ...altro };
    await Archivio.scrivi('file', d.id + '-pdf', new Blob([dati], { type: 'application/pdf' }));
  }
  await salvaDoc(d); return d;
}
const scriviDoc = d => Archivio.scrivi('documenti', d.id, d); // senza cambiarne la data
let timerPosto = 0, altezzaPrima = 0;
const immergi = si => $('leggi').classList.toggle('immersa', si && $('firma-barra').hidden && $('voce').hidden && $('leggi-ricerca').hidden && !$('leggi').querySelector('.vetro :focus,.lettura :focus-visible'));
function segnaPagina(n, tot) {
  $('leggi-pagina').textContent = `${n} di ${tot}`; $('leggi-vai').max = tot; $('leggi-vai').value = n; $('leggi-vai').hidden = tot < 2;
  const s = $('striscia'), b = s.children[n - 1]; s.querySelector('[aria-current]')?.removeAttribute('aria-current'); if (!b) return;
  b.setAttribute('aria-current', 'page'); const x = b.offsetLeft - (s.clientWidth - b.offsetWidth) / 2; s.scrollTo({ left: x, behavior: calma.matches || Math.abs(x - s.scrollLeft) > 600 ? 'instant' : 'smooth' });
}
// miniature in fondo al lettore: si disegnano una alla volta, solo quelle in vista
let codaStriscia = Promise.resolve();
const spiaStriscia = new IntersectionObserver(voci => { for (const { target: b, isIntersecting } of voci) { b.vicina = isIntersecting; if (isIntersecting && !b.firstChild) codaStriscia = codaStriscia.then(async () => {
  if (!b.vicina || b.firstChild || !b.isConnected || Lettore.quante < b.n) return; const c = await Lettore.tela(b.n, 150); if (b.isConnected) b.replaceChildren(c); }).catch(e => { if (b.isConnected) console.warn('Miniatura:', e.message); }); } }, { root: $('striscia'), rootMargin: '0px 120px' });
function preparaStriscia(tot) {
  spiaStriscia.disconnect(); $('striscia').hidden = tot < 2;
  $('striscia').replaceChildren(...Array.from({ length: tot < 2 ? 0 : tot }, (_, i) => { const b = el('button', { 'aria-label': 'Pagina ' + (i + 1), onclick: () => { tocco(); Lettore.vaiA(i + 1); } }); b.n = i + 1; return b; }));
  segnaPagina(Lettore.posto()?.n || 1, tot); const mio = giro; setTimeout(() => { if (mio === giro) for (const b of $('striscia').children) spiaStriscia.observe(b); }, 350);
}
function ricordaPosto() { clearTimeout(timerPosto); timerPosto = 0; const d = pdfAperto, q = Lettore.posto(); if (d && q) { d.posto = q; scriviDoc(d); } }
function lasciaLettore() { clearTimeout(timerPosto); finisciFirma(); lettiOra.clear(); spiaStriscia.disconnect(); $('striscia').replaceChildren(); Lettore.chiudi(); $('leggi').classList.remove('immersa'); $('leggi-ricerca').hidden = true; $('leggi-cerca').setAttribute('aria-expanded', false); $('leggi-testo').value = $('leggi-esito').value = ''; }
function chiediPassword(sbagliata) {
  return new Promise(ok => {
    const f = $('segreta'); let detta = null; $('attesa').hidden = true;
    $('segreta-parola').value = ''; $('segreta-nota').textContent = sbagliata ? 'Password sbagliata, riprova.' : 'Serve solo per aprirlo: non viene salvata.';
    $('segreta-si').onclick = () => { detta = $('segreta-parola').value; }; $('segreta-no').onclick = () => f.close();
    f.onclose = () => { f.onclose = null; $('segreta-parola').value = ''; ok(detta); }; f.showModal();
  });
}
async function mostraLeggi() {
  const d = pdfAperto, mio = giro;
  $('leggi-nome').value = d.nome; $('leggi').classList.toggle('notte', localStorage.notte === 'si'); $('leggi-notte').setAttribute('aria-pressed', localStorage.notte === 'si');
  $('leggi-consigli').hidden = true; segnaPagina(1, d.quante || 1); altezzaPrima = 0;
  const lento = setTimeout(() => { if (mio === giro) { $('attesa').querySelector('b').textContent = 'Preparo il lettore'; $('attesa').hidden = false; } }, 700);
  try {
    const b = await Archivio.leggi('file', d.id + '-pdf'); if (!b) throw errore('Questo PDF non è più nell\'archivio.');
    const r = await Lettore.apri(b, d.posto, { scorri: $('scorri'), rotolo: $('rotolo'), testa: 76, password: chiediPassword, pagina: segnaPagina,
      tocco: () => immergi(!$('leggi').classList.contains('immersa')),
      scorre: y => { const di = y - altezzaPrima; if (Math.abs(di) > 14) { immergi(di > 0 && y > 160); altezzaPrima = y; } clearTimeout(timerPosto); timerPosto = setTimeout(ricordaPosto, 400); } });
    if (!r || mio !== giro) return;
    preparaStriscia(r.pagine);
    if (d.quante !== r.pagine) { d.quante = r.pagine; d.protetto = r.protetto; await scriviDoc(d); }
    if (d.daFirmare) { delete d.daFirmare; iniziaFirma(); }
    // di un PDF con password non resta in giro né l'anteprima né il testo
    if (!r.protetto) esaminaPdf(d, mio).catch(e => { if (mio === giro) console.warn('PDF non esaminato:', e.message); });
  } catch (e) {
    if (mio !== giro) return; console.warn('PDF:', e.message);
    const rinuncia = e.message === 'rinuncia', rotto = e.name === 'InvalidPDFException';
    if (rotto && !d.quante) await buttaDoc(d);
    vai('archivio', true); if (!rinuncia) avviso(e.umano || (rotto ? 'Questo PDF è rovinato e non si apre.' : 'Non riesco ad aprire il PDF: ' + (navigator.onLine ? e.message : 'la prima volta serve la rete per scaricare il lettore.')));
  } finally { clearTimeout(lento); if (mio === giro) $('attesa').hidden = true; }
}
// copertina, testo per la ricerca nell'archivio e scadenze: una volta sola, con calma
async function esaminaPdf(d, mio) {
  const consigli = () => { if (mio !== giro) return; const r = (d.scadenze || []).filter(([g]) => g >= oggiIso() && !d.nascosti?.includes(g)).slice(0, 3); $('leggi-consigli').replaceChildren(...r.map(([g, n]) => consiglio(d, consigli, g, 'calendario', 'Scade il ' + dataLunga(g), 'Aggiungi al calendario' + (d.quante > 1 ? ', pagina ' + n : ''), () => apriEvento(d, g)))); $('leggi-consigli').hidden = !r.length; };
  consigli();
  if (!await Archivio.leggi('file', d.id + '-m')) { const c = await Lettore.copertina(); if (mio !== giro) return; await Archivio.scrivi('file', d.id + '-m', await inJpeg(c, 0.82)); libera(c); }
  if (d.scadenze) return;
  let testo = ''; const date = new Map();
  for (let n = 1; n <= Math.min(d.quante, 300) && testo.length < 6e5; n++) {
    const p = await Lettore.parole(n); if (mio !== giro) return;
    testo += p.testo + '\n'; if (n <= 30) for (const g of trovaScadenze(p.parole, p.proporzione)) if (!date.has(g)) date.set(g, n);
    if (n % 5 === 0) { await new Promise(r => setTimeout(r, 30)); if (mio !== giro) return; }
  }
  d.testo = testo.replace(/\s+/g, ' ').trim(); d.scadenze = [...date].sort(); await scriviDoc(d); consigli();
}
$('leggi-nome').oninput = () => { pdfAperto.nome = $('leggi-nome').value.trim() || 'Senza nome'; scriviDoc(pdfAperto); };
$('leggi-nome').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
$('leggi-altro').onclick = () => { $('altro').showModal(); $('altro-testa').focus(); };
$('leggi-elimina').onclick = () => { $('altro').close(); eliminaDoc(pdfAperto); };
$('leggi-unisci').onclick = () => { $('altro').close(); vai('componi-' + pdfAperto.id); };
$('leggi-notte').onclick = () => { const si = $('leggi').classList.toggle('notte'); localStorage.notte = si ? 'si' : 'no'; $('leggi-notte').setAttribute('aria-pressed', si); tocco(); };
$('leggi-piu').onclick = () => Lettore.ingrandisci(Lettore.zoom * 1.35); $('leggi-meno').onclick = () => Lettore.ingrandisci(Lettore.zoom / 1.35);
$('leggi-vai').oninput = e => { $('leggi-pagina').textContent = `${e.target.value} di ${e.target.max}`; Lettore.vaiA(+e.target.value); };
$('leggi-condividi').onclick = async () => { const d = pdfAperto, b = await Archivio.leggi('file', d.id + '-pdf'); offri(() => b, d.nome, 'pdf', { titolo: 'Condividi PDF', doc: d }); };
$('leggi-cerca').onclick = () => {
  const apri = $('leggi-ricerca').hidden; $('leggi-ricerca').hidden = !apri; $('leggi-cerca').setAttribute('aria-expanded', apri);
  if (apri) $('leggi-testo').focus(); else { $('leggi-testo').value = $('leggi-esito').value = ''; Lettore.cerca(''); }
};
let timerCerca = 0, quantiTrovati = 0;
$('leggi-testo').oninput = () => { clearTimeout(timerCerca); timerCerca = setTimeout(async () => { const n = await Lettore.cerca($('leggi-testo').value); if (n === null) return; quantiTrovati = n; $('leggi-esito').value = !$('leggi-testo').value.trim() ? '' : n ? (n < 2000 ? 'trovati ' : 'oltre ') + n : 'nessuno'; }, 250); };
const passaTrovato = async v => { const k = await Lettore.prossimo(v); if (k) $('leggi-esito').value = `${k} di ${quantiTrovati}`; };
$('leggi-prima').onclick = () => passaTrovato(-1); $('leggi-dopo').onclick = () => passaTrovato(1);
$('leggi-testo').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); passaTrovato(e.shiftKey ? -1 : 1); } };
addEventListener('keydown', e => {
  if (vistaOra !== 'leggi' || document.querySelector('dialog[open]')) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') { e.preventDefault(); if ($('leggi-ricerca').hidden) $('leggi-cerca').click(); else $('leggi-testo').select(); }
  else if (e.key === 'Escape' && !$('leggi-ricerca').hidden) $('leggi-cerca').click();
  else if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && !e.metaKey && !e.ctrlKey && '+-'.includes(e.key)) Lettore.ingrandisci(Lettore.zoom * (e.key === '+' ? 1.25 : .8));
});

/* ---------- Firma ---------- */

const lavagna = Penna.blocco($('firma-tela'), si => { $('firma-usa').disabled = !si; $('firma-invito').hidden = si; });
let posate = [];
const segnaColore = c => { for (const b of document.querySelectorAll('[data-colore]')) b.setAttribute('aria-checked', b.dataset.colore === c); };
for (const b of document.querySelectorAll('[data-colore]')) { b.style.setProperty('--c', b.dataset.colore); b.onclick = () => { lavagna.colora(b.dataset.colore); segnaColore(b.dataset.colore); }; }
$('firma-pulisci').onclick = () => lavagna.pulisci();
$('firma-ricorda').onchange = async e => { if (!e.target.checked && await Archivio.leggi('file', 'firma')) { await Archivio.togli('file', 'firma'); avviso('Firma tolta da questo dispositivo'); } };
async function chiediFirma() {
  const gia = await Archivio.leggi('file', 'firma'), f = $('firma-finestra');
  f.showModal(); $('firma-testa').focus(); $('firma-ricorda').checked = !!gia; segnaColore(lavagna.apri(gia));
  return new Promise(ok => {
    let presa = null; $('firma-usa').onclick = async () => { presa = lavagna.prendi(); if (presa && $('firma-ricorda').checked) await Archivio.scrivi('file', 'firma', presa); f.close(); };
    f.onclose = () => { f.onclose = null; ok(presa); };
  });
}
function chiediScritta(prima) {
  const f = $('scritta-finestra'), c = $('scritta-testo'); c.value = prima ?? new Date().toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' }); f.returnValue = '';
  $('scritta-si').value = 'si'; f.showModal(); c.select();
  return new Promise(ok => { f.onclose = () => { f.onclose = null; ok(f.returnValue === 'si' ? c.value.trim() : ''); }; });
}
async function iniziaFirma() {
  const d = pdfAperto, mio = giro; Voce.ferma();
  if (!await Lettore.consente('firma')) return avviso('Chi ha creato questo PDF ne ha bloccato le modifiche: chiedi una copia senza blocco.');
  const f = await chiediFirma(); if (mio !== giro) return;
  if (!f) { if (d.provvisorio) history.back(); return; }
  Penna.carica().catch(() => {}); // intanto si prepara
  $('leggi').classList.remove('immersa', 'notte'); $('leggi').classList.add('firmando'); $('firma-barra').hidden = false; posa(f, .36);
  if (await Penna.haFirmaDigitale(await Archivio.leggi('file', d.id + '-pdf'))) avviso('Questo PDF ha già una firma digitale: nella copia non sarà più valida. L\'originale resta com\'è.');
}
function finisciFirma() {
  if ($('firma-barra').hidden) return; for (const c of posate) c.el.remove(); posate = [];
  $('firma-barra').hidden = true; $('leggi').classList.remove('firmando'); $('leggi').classList.toggle('notte', localStorage.notte === 'si');
}
function sistemaPosa(c) {
  const r = c.el.parentNode.getBoundingClientRect(); c.w = Math.max(.05, Math.min(.95, c.w)); c.h = c.w * r.width * c.H / c.W / r.height;
  if (c.h > .9) { c.w *= .9 / c.h; c.h = .9; } c.x = Math.max(0, Math.min(1 - c.w, c.x)); c.y = Math.max(0, Math.min(1 - c.h, c.y));
  c.el.style.cssText = `left:${c.x * 100}%;top:${c.y * 100}%;width:${c.w * 100}%;height:${c.h * 100}%`;
}
function posa(cosa, w) {
  const s = $('scorri').getBoundingClientRect(), p = Lettore.sotto(s.top + s.height * .42); if (!p) return;
  const r = p.el.getBoundingClientRect(), c = { ...cosa, n: p.n, w, x: (s.left + s.width / 2 - r.left) / r.width - w / 2, y: (s.top + s.height * .42 - r.top) / r.height };
  c.el = el('div', { className: 'posa', tabIndex: 0, role: 'group', 'aria-label': (c.testo ? 'Scritta ' + c.testo : 'Firma') + '. Frecce per spostare, più e meno per la misura, Canc per togliere' }, Penna.disegno(c),
    el('button', { className: 'via', 'aria-label': 'Togli', onclick: () => togliPosa(c) }, icona('chiudi')), el('button', { className: 'tira', 'aria-label': 'Ridimensiona', tabIndex: -1 }));
  p.el.append(c.el); sistemaPosa(c); posate.push(c); $('firma-salva').disabled = false;
  for (const t of ['touchstart', 'touchend']) c.el.addEventListener(t, e => e.stopPropagation(), { passive: true });
  c.el.addEventListener('pointerdown', e => {
    if (e.target.closest('.via') || e.button) return; e.preventDefault(); c.el.focus({ preventScroll: true });
    const q = c.el.getBoundingClientRect(), dx = e.clientX - q.left, dy = e.clientY - q.top, tira = !!e.target.closest('.tira'), w0 = c.w, x0 = e.clientX, id = e.pointerId;
    const muovi = e => {
      if (e.pointerId !== id) return; const S = $('scorri'), v = S.getBoundingClientRect();
      if (tira) { c.w = Math.min(1 - c.x, w0 + (e.clientX - x0) / c.el.parentNode.getBoundingClientRect().width); return sistemaPosa(c); }
      if (e.clientY > v.bottom - 110) S.scrollBy(0, 10); else if (e.clientY < v.top + 90) S.scrollBy(0, -10);
      const p = Lettore.sotto(e.clientY - dy + q.height / 2); if (p && p.n !== c.n) { p.el.append(c.el); c.n = p.n; }
      const r = c.el.parentNode.getBoundingClientRect(); c.x = (e.clientX - dx - r.left) / r.width; c.y = (e.clientY - dy - r.top) / r.height; sistemaPosa(c);
    };
    const fine = e => { if (e.pointerId !== id) return; removeEventListener('pointermove', muovi); removeEventListener('pointerup', fine); removeEventListener('pointercancel', fine); };
    addEventListener('pointermove', muovi); addEventListener('pointerup', fine); addEventListener('pointercancel', fine);
  });
  c.el.addEventListener('keydown', e => {
    const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (m) { c.x += m[0] * .01; c.y += m[1] * .01; } else if (e.key === '+') c.w *= 1.06; else if (e.key === '-') c.w /= 1.06; else if (e.key === 'Delete' || (e.key === 'Backspace' && e.target === c.el)) return togliPosa(c); else return;
    e.preventDefault(); e.stopPropagation(); sistemaPosa(c);
  });
  c.el.focus({ preventScroll: true });
}
function togliPosa(c) { c.el.remove(); posate = posate.filter(x => x !== c); $('firma-salva').disabled = !posate.length; }
$('leggi-firma').onclick = () => { tocco(); iniziaFirma(); };
$('firma-altra').onclick = async () => { const f = await Archivio.leggi('file', 'firma') || posate.findLast?.(c => c.tratti) || await chiediFirma(); if (f && !$('firma-barra').hidden) posa({ W: f.W, H: f.H, colore: f.colore, tratti: f.tratti }, .36); };
$('firma-scritta').onclick = async () => { const t = await chiediScritta(); if (!t || $('firma-barra').hidden) return; const s = Penna.scritta(t, posate.find(c => c.colore)?.colore || '#101820'); posa(s, Math.min(.8, s.W / 560)); };
$('firma-annulla').onclick = () => { const p = pdfAperto?.provvisorio; finisciFirma(); if (p) history.back(); };
$('firma-salva').onclick = () => conAttesa('Preparo la copia firmata', async () => {
  const d = pdfAperto, cose = [];
  for (const c of posate) cose.push({ ...c, el: null, angoli: await Lettore.punti(c.n, [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h]]) });
  const byte = await Penna.firma(await Archivio.leggi('file', d.id + '-pdf'), Lettore.password, cose, await Lettore.permessi());
  const n = await archiviaPdf(new File([byte], (/ firmato( \d+)?$/.test(d.nome) ? d.nome : d.nome + ' firmato') + '.pdf', { type: 'application/pdf' }));
  n.posto = Lettore.posto(); await scriviDoc(n); finisciFirma(); vai('leggi-' + n.id, true);
  avviso(d.provvisorio ? 'PDF firmato e salvato nell\'archivio.' : 'Copia firmata salvata. L\'originale resta com\'era.');
});

/* ---------- Lettura ad alta voce ---------- */

const lettiOra = new Map(), RITMI = [1, 1.25, 1.5, .75];
// le pagine senza testo sono scansioni: si leggono al momento, come le foto
async function testoPagina(n) {
  const t = await Lettore.testo(n); if (t.replace(/\s/g, '').length > 12) return t;
  if (!lettiOra.has(n)) {
    $('voce-frase').textContent = `Leggo la pagina ${n}…`;
    const L = await avviaLettore(), c = await Lettore.tela(n, LATO_PAGINA), w = c.width, h = c.height; telaDa(await chiama('senzaGriglia', { img: pixel(c) }), c);
    await L.setParameters({ tessedit_pageseg_mode: w / h < 0.5 ? '6' : '3' }); const { data } = await L.recognize(c, {}, { text: true, blocks: true }); libera(c);
    let s = ''; const parole = [];
    for (const b of data.blocks || []) for (const g of b.paragraphs) { for (const r of g.lines) { for (const p of r.words) if (p.confidence > 35 && p.text.trim()) { parole.push([s.length, s.length + p.text.length, p.bbox.x0 / w, p.bbox.y0 / h, p.bbox.x1 / w, p.bbox.y1 / h]); s += p.text + ' '; } s = s.trimEnd() + '\n'; } s += '\n'; }
    lettiOra.set(n, { s, parole });
  }
  return lettiOra.get(n).s;
}
const statoVoce = s => {
  $('voce').hidden = s === 'fermo'; document.body.classList.toggle('parla', s !== 'fermo'); if (s === 'fermo') { $('voce-frase').textContent = ''; if (vistaOra === 'leggi') Lettore.parla(null); for (const f of document.querySelectorAll('.detta')) f.classList.remove('detta'); }
  if (s === 'prepara') $('voce-frase').textContent = 'Preparo la lettura…';
  const v = $('voce-via'); v.replaceChildren(icona(s === 'pausa' ? 'play' : 'pausa')); v.setAttribute('aria-label', s === 'pausa' ? 'Riprendi' : 'Pausa');
};
const problemaVoce = t => avviso(t), fineVoce = () => avviso('Fine del documento');
$('leggi-ascolta').onclick = () => {
  $('leggi').classList.remove('immersa');
  Voce.parti({ da: Lettore.posto()?.n || 1, quante: pdfAperto.quante, testo: testoPagina, stato: statoVoce, fine: fineVoce, problema: problemaVoce,
    frase: f => { $('voce-frase').textContent = f.t; const o = lettiOra.get(f.n); Lettore.parla({ n: f.n, da: f.da, a: f.a, quadri: o && righeDi(o.parole.filter(p => p[0] < f.a && p[1] > f.da)) }); } });
};
// parole vicine sulla stessa riga diventano una striscia sola
function righeDi(parole) { const r = []; for (const [, , x0, y0, x1, y1] of parole) { const u = r[r.length - 1]; if (u && y0 < u[3] && y1 > u[1] && x0 >= u[0]) { u[1] = Math.min(u[1], y0); u[2] = Math.max(u[2], x1); u[3] = Math.max(u[3], y1); } else r.push([x0, y0, x1, y1]); } return r; }
$('doc-ascolta').onclick = () => {
  const d = docAperto;
  Voce.parti({ da: 1, quante: d.pagine.length, testo: async n => { const p = await leggiPag(d.pagine[n - 1]); if (!p?.parole) $('voce-frase').textContent = `Leggo la pagina ${n}…`; return (await leggiTesto(d.pagine[n - 1]))?.testo || ''; }, stato: statoVoce, fine: fineVoce, problema: problemaVoce,
    frase: f => { $('voce-frase').textContent = f.t; [...$('pagine').children].forEach((e, i) => { const si = i === f.n - 1; if (si && !e.classList.contains('detta')) e.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); e.classList.toggle('detta', si); }); } });
};
$('voce-via').onclick = () => Voce.stato === 'pausa' ? Voce.riprendi() : Voce.pausa();
$('voce-prima').onclick = () => Voce.salta(-1); $('voce-dopo').onclick = () => Voce.salta(1); $('voce-chiudi').onclick = () => Voce.ferma();
const segnaRitmo = v => { Voce.velocita(v); $('voce-ritmo').textContent = String(v).replace('.', ',') + '×'; };
segnaRitmo(RITMI.includes(+localStorage.ritmo) ? +localStorage.ritmo : 1);
$('voce-ritmo').onclick = () => { const v = RITMI[(RITMI.indexOf(+(localStorage.ritmo || 1)) + 1) % RITMI.length]; localStorage.ritmo = v; segnaRitmo(v); };

/* ---------- Unire e riordinare ---------- */

let C = null; // { fonti: { id: { d, blob, sfoglia, password } }, fogli: [{ fonte, n, giri, el }] }
async function fontePdf(d, passo) {
  const blob = d.tipo === 'pdf' ? await Archivio.leggi('file', d.id + '-pdf') : (await creaPdf(d, passo, d.formato || localStorage.formato || 'a4')).fai(d.nome);
  if (!blob) throw errore('«' + d.nome + '» non è più nell\'archivio.');
  const s = await Lettore.sfoglia(blob, chiediPassword).catch(e => { throw e.message === 'rinuncia' ? errore('Senza password «' + d.nome + '» non si può unire.') : e; });
  if (!await s.consente('unire')) { s.chiudi(); throw errore('Chi ha creato «' + d.nome + '» ne ha bloccato la copia: non si può unire.'); }
  return { d, blob, sfoglia: s, password: s.password };
}
const spiaFogli = new IntersectionObserver(voci => { for (const v of voci) if (v.isIntersecting) { spiaFogli.unobserve(v.target); miniaturaFoglio(v.target.foglio); } }, { rootMargin: '300px 0px' });
let codaMini = Promise.resolve();
const miniaturaFoglio = f => codaMini = codaMini.then(async () => { if (!C?.fogli.includes(f)) return; const c = await C.fonti[f.fonte].sfoglia.miniatura(f.n, 300); if (f.el.isConnected) { f.el.firstChild.firstChild.replaceWith(c); giraFoglio(f); } }).catch(e => console.warn('Miniatura:', e.message));
async function aggiungiFonti(ids) {
  await conAttesa('Preparo le pagine', async passo => {
    const mio = giro;
    for (const id of ids) {
      if (!C.fonti[id]) { const d = await leggiDoc(id); if (!d) continue; const f = await fontePdf(d, passo); if (mio !== giro || !C) return f.sfoglia.chiudi(); C.fonti[id] = f; }
      for (let n = 1; n <= C.fonti[id].sfoglia.quante; n++) C.fogli.push(nuovoFoglio(id, n));
    }
  });
  if (C) rinumera(true);
}
function nuovoFoglio(fonte, n) {
  const f = { fonte, n, giri: 0 }; f.el = el('button', { className: 'tassello', 'aria-pressed': false }, el('i', {}, el('span')), el('b')); f.el.foglio = f;
  f.el.addEventListener('pointerdown', e => prendiFoglio(e, f));
  f.el.addEventListener('click', () => { if (f.appenaMosso) { f.appenaMosso = false; return; } f.el.setAttribute('aria-pressed', f.el.getAttribute('aria-pressed') !== 'true'); tastiComponi(); });
  f.el.addEventListener('keydown', e => { const v = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!v) return; e.preventDefault(); const i = C.fogli.indexOf(f), j = i + v; if (j < 0 || j >= C.fogli.length) return; C.fogli.splice(i, 1); C.fogli.splice(j, 0, f); rinumera(true); f.el.focus(); });
  return f;
}
const scelti = () => C.fogli.filter(f => f.el.getAttribute('aria-pressed') === 'true');
const giraFoglio = f => { const c = f.el.querySelector('canvas'); if (!c) return; const k = f.giri % 2 ? Math.min(c.offsetWidth / c.offsetHeight, c.offsetHeight / c.offsetWidth) : 1; c.style.rotate = f.giri * 90 + 'deg'; c.style.scale = k; };
function tastiComponi() { const n = scelti().length; $('componi-ruota').disabled = $('componi-togli').disabled = !n; $('componi-info').textContent = quante(C.fogli.length) + (n ? n === 1 ? ', 1 scelta' : `, ${n} scelte` : ''); $('componi-salva').disabled = !C.fogli.length; }
function rinumera(rimetti) {
  if (rimetti) $('fogli').replaceChildren(...C.fogli.map(f => f.el));
  C.fogli.forEach((f, i) => { f.el.lastChild.textContent = i + 1; f.el.setAttribute('aria-label', `Pagina ${i + 1}, da ${C.fonti[f.fonte].d.nome}. Frecce per spostarla`); if (!f.el.querySelector('canvas')) spiaFogli.observe(f.el); });
  tastiComponi();
}
function prendiFoglio(e, f) {
  if (e.button) return; const dito = e.pointerType !== 'mouse', id = e.pointerId, x0 = e.clientX, y0 = e.clientY; let preso = false, attesa = 0, ora = e, corsa = 0;
  const q = f.el.getBoundingClientRect(), dx = x0 - q.left, dy = y0 - q.top;
  const prendi = () => { preso = true; f.appenaMosso = true; f.el.classList.add('presa'); tocco(); corsa = requestAnimationFrame(scorri); };
  const segui = () => {
    f.el.style.translate = ''; const r = f.el.getBoundingClientRect(); f.el.style.translate = `${ora.clientX - dx - r.left}px ${ora.clientY - dy - r.top}px`;
    const sopra = document.elementsFromPoint(ora.clientX, ora.clientY).map(x => x.closest('.tassello')).find(x => x && x !== f.el); if (!sopra || sopra.getAnimations().length) return;
    const i = C.fogli.indexOf(f), j = C.fogli.indexOf(sopra.foglio), prima = new Map(C.fogli.map(g => [g, g.el.getBoundingClientRect()]));
    C.fogli.splice(i, 1); C.fogli.splice(j, 0, f); sopra[i < j ? 'after' : 'before'](f.el); rinumera();
    for (const g of C.fogli) if (g !== f) { const a = prima.get(g), b = g.el.getBoundingClientRect(); if (a.left !== b.left || a.top !== b.top) g.el.animate([{ translate: `${a.left - b.left}px ${a.top - b.top}px` }, { translate: '0 0' }], { duration: calma.matches ? 0 : 220, easing: 'ease' }); }
    f.el.style.translate = ''; const r2 = f.el.getBoundingClientRect(); f.el.style.translate = `${ora.clientX - dx - r2.left}px ${ora.clientY - dy - r2.top}px`;
  };
  const scorri = () => { const v = ora.clientY < 90 ? -9 : ora.clientY > innerHeight - 130 ? 9 : 0; if (v) { scrollBy(0, v); segui(); } corsa = requestAnimationFrame(scorri); };
  const muovi = e => { if (e.pointerId !== id) return; ora = e; if (!preso) { if (Math.hypot(e.clientX - x0, e.clientY - y0) < 8) return; if (dito) return fine(e); prendi(); } segui(); };
  const ferma = e => { if (preso) e.preventDefault(); }; // mentre si trascina la pagina non scorre
  const fine = e => { if (e.pointerId !== id) return; clearTimeout(attesa); cancelAnimationFrame(corsa); removeEventListener('pointermove', muovi); removeEventListener('pointerup', fine); removeEventListener('pointercancel', fine); removeEventListener('touchmove', ferma); f.el.classList.remove('presa'); f.el.style.translate = ''; if (preso) setTimeout(() => { f.appenaMosso = false; }, 60); };
  if (dito) attesa = setTimeout(prendi, 260);
  addEventListener('pointermove', muovi); addEventListener('pointerup', fine); addEventListener('pointercancel', fine); addEventListener('touchmove', ferma, { passive: false });
}
$('fogli').addEventListener('contextmenu', e => e.preventDefault());
async function mostraComponi(ids) { lasciaComponi(); C = { fonti: {}, fogli: [] }; rinumera(true); await aggiungiFonti(ids.split('_')); if (C && !C.fogli.length) vai('archivio', true); }
function lasciaComponi() { if (!C) return; for (const f of Object.values(C.fonti)) f.sfoglia.chiudi(); C = null; $('fogli').replaceChildren(); }
$('componi-indietro').onclick = () => { const d = C && Object.values(C.fonti)[0]?.d; vai(d && Object.keys(C.fonti).length === 1 ? (d.tipo === 'pdf' ? 'leggi-' : 'doc-') + d.id : 'archivio'); };
$('componi-ruota').onclick = () => { for (const f of scelti()) { f.giri = (f.giri + 1) % 4; giraFoglio(f); } };
$('componi-togli').onclick = () => { const prima = [...C.fogli], via = scelti(), io = C; C.fogli = C.fogli.filter(f => !via.includes(f)); rinumera(true); avviso(via.length === 1 ? 'Pagina tolta' : via.length + ' pagine tolte', () => { if (C !== io) return; C.fogli = prima; rinumera(true); }); };
$('componi-aggiungi').onclick = async () => { const ids = await scegliDoc('Aggiungi pagine', 'Le pagine vanno in fondo. Poi le puoi spostare.', 1, 'Aggiungi'); if (ids.length && C) await aggiungiFonti(ids); };
$('componi-salva').onclick = () => conAttesa('Creo il PDF', async passo => {
  const io = C, nomi = [...new Set(io.fogli.map(f => f.fonte))].map(k => io.fonti[k].d.nome), nome = nomi[0] + (nomi.length > 1 ? ' unito' : ' riordinato');
  const { byte, protetto } = await Penna.unisci(io.fonti, io.fogli, nome, q => passo('Creo il PDF', q)), n = await archiviaPdf(new File([byte], nome + '.pdf', { type: 'application/pdf' }));
  vai('leggi-' + n.id, true); avviso(protetto ? 'PDF creato, protetto con la password dell\'originale.' : 'PDF creato. Gli originali restano nell\'archivio.');
});
// scelta di uno o più documenti dell'archivio, o di PDF dal telefono
async function scegliDoc(titolo, nota, minimo, verbo) {
  const f = $('scegli'), presi = []; $('scegli-testa').textContent = titolo; $('scegli-nota').textContent = nota;
  const aggiorna = () => { $('scegli-si').disabled = presi.length < minimo; $('scegli-si').textContent = presi.length > 1 ? `${verbo} ${presi.length} documenti` : verbo; for (const b of $('scegli-elenco').children) { const k = presi.indexOf(b.dataset.id) + 1; b.setAttribute('aria-pressed', k > 0); b.lastChild.textContent = k || ''; } };
  const elenca = async () => {
    const tutti = (await Archivio.tutti('documenti')).filter(d => !d.cestino && !d.provvisorio && (d.tipo === 'pdf' || d.pagine.length)).sort((a, b) => b.agg - a.agg);
    $('scegli-elenco').replaceChildren(...await Promise.all(tutti.map(async d => { const u = await vista(capo(d) + '-m'); return el('button', { 'data-id': d.id, onclick: () => { const k = presi.indexOf(d.id); if (k < 0) presi.push(d.id); else presi.splice(k, 1); aggiorna(); } }, u ? el('img', { alt: '', src: u }) : icona('pdf'), el('span', {}, d.nome, el('small', { textContent: quante(d.quante || d.pagine.length || 1) })), el('em')); }))); aggiorna();
  };
  await elenca(); f.showModal(); $('scegli-testa').focus();
  $('scegli-file').onclick = () => $('file-unisci').click();
  $('file-unisci').onchange = async e => { const l = [...e.target.files]; e.target.value = ''; for (const x of l) try { const d = await archiviaPdf(x); if (!presi.includes(d.id)) presi.push(d.id); } catch (err) { avviso(err.umano || err.message); } await elenca(); };
  return new Promise(ok => { let si = false; $('scegli-si').onclick = () => { si = true; f.close(); }; f.onclose = () => { f.onclose = null; ok(si ? presi : []); }; });
}
$('unisci').onclick = async () => { $('aggiungi-finestra').close(); const ids = await scegliDoc('Unisci documenti', 'Toccali nell\'ordine in cui li vuoi.', 2, 'Unisci'); if (ids.length > 1) vai('componi-' + ids.join('_')); else if (vistaOra === 'archivio') mostraArchivio(); };

/* ---------- Fotocamera dal vivo ---------- */

let scatti = [];
const DETTO = { cerca: 'Inquadra il foglio', visto: 'Tieni fermo', fermo: 'Fermo così', scatta: 'Non muoverti', gira: 'Fatto, gira pagina' };
function contaScatti() { $('camera-fine').disabled = !scatti.length; $('camera-fine').querySelector('span').textContent = scatti.length ? `Fatto (${scatti.length})` : 'Fatto'; if (!scatti.length) for (const i of $('camera-pila').children) i.style.backgroundImage = ''; }
async function mostraCamera(riprende) {
  const mio = giro; if (!riprende) { scatti = []; contaScatti(); } $('camera-guasto').hidden = true; $('camera-luce').hidden = true; $('camera-luce').setAttribute('aria-pressed', false); $('camera-stato').textContent = 'Un attimo'; $('camera-auto').checked = Scatto.auto = localStorage.scattoAuto !== 'no';
  const guasto = t => { senzaCamera = true; Scatto.spegni(); $('camera-stato').textContent = ''; $('camera-guasto').firstChild.textContent = t; $('camera-guasto').hidden = false; };
  try {
    const r = await Scatto.accendi($('camera-video'), $('camera-segni'), {
      trova: img => chiama('segui', { img }), persa: () => guasto('La fotocamera si è scollegata.'),
      stato: (s, q = 0) => { const t = s === 'visto' && !Scatto.auto ? 'Tocca per scattare' : s === 'gira' && !Scatto.auto ? 'Fatto, gira pagina' : DETTO[s]; if ($('camera-stato').textContent !== t) $('camera-stato').textContent = t; $('camera-scatta').style.setProperty('--q', q); },
      scatto: () => { tocco(); const l = $('camera-lampo'); l.classList.remove('via'); void l.offsetWidth; l.classList.add('via'); },
      foto: b => { scatti.push(b); contaScatti(); const u = URL.createObjectURL(b); indirizzi.push(u); const [sotto, sopra] = $('camera-pila').children; sotto.style.backgroundImage = sopra.style.backgroundImage; sopra.style.backgroundImage = `url(${u})`; }
    });
    if (r && mio === giro) $('camera-luce').hidden = !r.luce;
  } catch (e) {
    if (mio !== giro) return; console.warn('Fotocamera:', e.name, e.message);
    guasto({ NotAllowedError: 'Senza il permesso per la fotocamera non posso inquadrare il foglio. Puoi usare la fotocamera del telefono, o dare il permesso dalle impostazioni del browser.', NotFoundError: 'Non trovo una fotocamera su questo dispositivo.', NotReadableError: 'La fotocamera è occupata da un\'altra app.' }[e.name] || 'La fotocamera non si accende: ' + e.message);
  }
}
$('camera-scatta').onclick = () => Scatto.scatta();
$('camera-auto').onchange = e => { Scatto.auto = e.target.checked; localStorage.scattoAuto = e.target.checked ? 'si' : 'no'; };
$('camera-luce').onclick = async () => { const si = $('camera-luce').getAttribute('aria-pressed') !== 'true'; try { await Scatto.luce(si); $('camera-luce').setAttribute('aria-pressed', si); } catch { avviso('La torcia non risponde.'); } };
$('camera-telefono').onclick = $('camera-ripiego').onclick = () => $('file-foto').click();
const esciCamera = () => { const d = docAperto; torna(d ? 'doc-' + d.id : 'archivio'); };
$('camera-chiudi').onclick = () => { const f = scatti, d = docAperto; esciCamera(); if (f.length) avviso(f.length === 1 ? 'Scatto scartato' : f.length + ' scatti scartati', async () => { docAperto = d; await aggiungi(f); }, null, 'Recupera'); };
$('camera-fine').onclick = () => aggiungi([]);
document.addEventListener('visibilitychange', () => { if (vistaOra !== 'camera' || !$('camera-guasto').hidden) return; if (document.hidden) Scatto.spegni(); else mostraCamera(true); });

/* ---------- PDF ---------- */

const righello = document.createElement('canvas').getContext('2d'); righello.font = '100px Helvetica,Arial,sans-serif';
const WIN = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151 };
function parolePdf(parole, w, h, ox, oy) {
  // testo invisibile sopra l'immagine: si seleziona e si cerca
  let s = 'BT 3 Tr\n';
  for (const [t, x0, y0, x1, y1] of parole) {
    let e = '';
    for (const c of t) { const n = WIN[c] || c.charCodeAt(0); e += n > 31 && n < 256 ? n.toString(16).padStart(2, '0') : '3f'; }
    const alto = Math.max(1, (y1 - y0) * h), largo = righello.measureText(t).width / 100 * alto;
    s += `/F1 ${alto.toFixed(2)} Tf ${(100 * (x1 - x0) * w / (largo || 1)).toFixed(1)} Tz 1 0 0 1 ${(ox + x0 * w).toFixed(2)} ${(oy + h - y1 * h + alto * 0.2).toFixed(2)} Tm <${e}20> Tj\n`;
  }
  return s + 'ET\n';
}
const MM = 72 / 25.4, A4 = [595.28, 841.89];
function impagina(pagine, formato) {
  // ogni foglio: misure e posto di ciascuna immagine, con y dal basso
  if (formato !== 'doppio') return pagine.map(p => {
    const r = p.w / p.h; let [W, H] = r > 1 ? [A4[1], A4[0]] : A4;
    if (formato === 'foglio') { H = W / r; if (H > 5000) { H = 5000; W = H * r; } }
    const k = Math.min(W / p.w, H / p.h), w = p.w * k, h = p.h * k;
    return { W, H, posti: [{ p, w, h, x: (W - w) / 2, y: (H - h) / 2 }] };
  });
  const [W, H] = A4, bordo = 15 * MM, aria = 12 * MM, fogli = [];
  for (let i = 0; i < pagine.length; i += 2) {
    const posti = pagine.slice(i, i + 2).map(p => {
      const k = eTessera({ rw: p.w, rh: p.h }) ? 85.6 * MM / Math.max(p.w, p.h) : Math.min((W - 2 * bordo) / p.w, ((H - 2 * bordo - aria) / 2) / p.h);
      return { p, w: p.w * k, h: p.h * k };
    });
    let y = (H + posti.reduce((t, q) => t + q.h, 0) + aria * (posti.length - 1)) / 2;
    for (const q of posti) { y -= q.h; q.x = (W - q.w) / 2; q.y = y; y -= aria; }
    fogli.push({ W, H, posti });
  }
  return fogli;
}
function componiPdf(pagine, formato) {
  const enc = new TextEncoder(), pezzi = [], pos = [], fogli = impagina(pagine, formato), f = v => v.toFixed(2);
  let lung = 0, n = 5;
  const metti = x => { const b = typeof x === 'string' ? enc.encode(x) : x; pezzi.push(b); lung += b.length; };
  const ogg = (n, testa, dati) => { pos[n] = lung; metti(`${n} 0 obj\n${testa}\n`); if (dati) { metti('stream\n'); metti(dati); metti('\nendstream\n'); } metti('endobj\n'); };
  const utf16 = s => '<FEFF' + [...Array(s.length)].map((_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase() + '>';
  metti('%PDF-1.4\n'); metti(new Uint8Array([37, 226, 227, 207, 211, 10]));
  ogg(1, '<</Type/Catalog/Pages 2 0 R>>');
  ogg(3, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  const figli = fogli.map(({ W, H, posti }) => {
    const io = n; n += 2 + posti.length;
    const corpo = enc.encode(posti.map(({ p, w, h, x, y }, i) => `q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(y)} cm /I${i} Do Q\n` + (p.parole?.length ? parolePdf(p.parole, w, h, x, y) : '')).join(''));
    ogg(io, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${f(W)} ${f(H)}]/Resources<</XObject<<${posti.map((_, i) => `/I${i} ${io + 2 + i} 0 R`).join('')}>>/Font<</F1 3 0 R>>>>/Contents ${io + 1} 0 R>>`);
    ogg(io + 1, `<</Length ${corpo.length}>>`, corpo);
    posti.forEach(({ p }, i) => ogg(io + 2 + i, `<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.jpeg.length}>>`, p.jpeg));
    return io + ' 0 R';
  });
  ogg(2, `<</Type/Pages/Count ${figli.length}/Kids[${figli.join(' ')}]>>`);
  const corpo = new Blob(pezzi), d = new Date(), due = n => String(n).padStart(2, '0');
  // il titolo chiude il file: si cambia nome senza rifare le pagine
  return titolo => {
    const info = `4 0 obj\n<</Title${utf16(titolo)}/Creator(BentuScanner)/CreationDate(D:${d.getFullYear()}${due(d.getMonth() + 1)}${due(d.getDate())}${due(d.getHours())}${due(d.getMinutes())}${due(d.getSeconds())})>>\nendobj\n`;
    const p = [...pos]; p[4] = lung;
    const coda = `xref\n0 ${p.length}\n0000000000 65535 f \n` + p.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${p.length}/Root 1 0 R/Info 4 0 R>>\nstartxref\n${lung + info.length}\n%%EOF\n`;
    return new Blob([corpo, info, coda], { type: 'application/pdf' });
  };
}
const QUALITA = { bassa: [1240, 0.55], media: [1754, 0.76], alta: [LATO_PAGINA, 0.9] };
for (const k of ['formato', 'qualita']) { const s = $('pdf-' + k); if (localStorage[k]) s.value = localStorage[k]; if (!s.value) s.selectedIndex = 0; s.onchange = async () => {
  // «Fronte e retro» vale per questo documento, le altre scelte per tutti
  if (k === 'formato' && docAperto) { if (s.value === 'doppio') docAperto.formato = 'doppio'; else delete docAperto.formato; await salvaDoc(docAperto); mostraConsigli(); }
  if (s.value !== 'doppio') localStorage[k] = s.value;
  anticipaPdf();
}; }
function segnaScelte() {
  const detto = k => $('pdf-' + k).selectedOptions[0].textContent; $('opzioni-detto').textContent = `${detto('formato')}, qualità ${detto('qualita').toLowerCase()}${$('pdf-testo').checked ? ', ricercabile' : ''}`;
  for (const k of ['formato', 'qualita']) {
    const s = $('pdf-' + k); let g = s.nextElementSibling;
    if (!g) { g = el('div', { className: 'segmenti', role: 'radiogroup', 'aria-label': k === 'formato' ? 'Formato' : 'Qualità' }); s.after(g); s.hidden = true; }
    segmenti(g, Object.fromEntries([...s.options].map(o => [o.value, o.textContent])), s.value, async v => { s.value = v; segnaScelte(); await s.onchange(); });
  }
}
const nomeFile = s => (s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Scansione');
const peso = b => b < 1e6 ? Math.max(1, Math.round(b / 1e3)) + ' KB' : (b / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' MB';
const chiavePdf = async d => JSON.stringify([d.id, $('pdf-formato').value, $('pdf-qualita').value, $('pdf-testo').checked, ...(await Promise.all(d.pagine.map(leggiPag))).map(p => [p.id, p.vers, !!p.parole])]);
let pdfPronto = null, cantiere = null;
async function creaPdf(d, passo = () => {}, formato = $('pdf-formato').value) {
  const [lato, q] = QUALITA[$('pdf-qualita').value], conTesto = $('pdf-testo').checked, pagine = [], N = d.pagine.length;
  await fila; let muto = false;
  for (const [n, id] of d.pagine.entries()) {
    let p = await leggiPag(id);
    if (conTesto && !p.parole && !muto) {
      passo(`Leggo il testo, pagina ${n + 1} di ${N}`, n / N);
      try { p = await leggiTesto(id) || p; } catch (e) { console.warn(e); muto = true; }
    }
    passo(`Preparo la pagina ${n + 1} di ${N}`, n / N);
    const i = await apri(await Archivio.leggi('file', id + '-r')), c = suTela(i, lato); i.fine();
    pagine.push({ w: c.width, h: c.height, jpeg: new Uint8Array(await (await inJpeg(c, q)).arrayBuffer()), parole: conTesto ? p.parole : null });
    libera(c);
  }
  const fatto = { chiave: await chiavePdf(d), muto, fai: componiPdf(pagine, formato) };
  return docAperto === d ? pdfPronto = fatto : fatto;
}
// Il PDF si prepara mentre si guarda il documento, così «Condividi PDF» risponde subito.
let timerPdf = 0;
function anticipaPdf() {
  clearTimeout(timerPdf);
  $('pdf-condividi').hidden = !puoCondividere;
  if (!puoCondividere || !docAperto?.pagine.length || docAperto.pagine.length > 20) return;
  timerPdf = setTimeout(async () => {
    if (cantiere || $('doc').hidden) return;
    const d = docAperto;
    try { if (pdfPronto?.chiave !== await chiavePdf(d)) { cantiere = creaPdf(d); await cantiere; } } catch (e) { console.warn('PDF non anticipato:', e.message); }
    cantiere = null;
    if (docAperto === d && !$('doc').hidden && pdfPronto?.chiave !== await chiavePdf(d)) anticipaPdf();
  }, 700);
}
async function pdfAttuale(passo) {
  if (cantiere) { passo('Preparo il PDF'); await cantiere.catch(() => {}); }
  const d = docAperto;
  return pdfPronto?.chiave === await chiavePdf(d) ? pdfPronto : creaPdf(d, passo);
}
const NOTA_MUTO = 'Il lettore del testo non si è avviato: il PDF contiene solo le immagini.';
const pronto = (titolo, solo) => conAttesa('Preparo il PDF', async passo => { const f = await pdfAttuale(passo); offri(f.fai, docAperto.nome, 'pdf', { titolo, solo, nota: f.muto ? NOTA_MUTO : '', doc: docAperto }); });
$('pdf').onclick = () => pronto('Salva PDF', 'salva');
$('doc-unisci').onclick = () => vai('componi-' + docAperto.id);
$('doc-firma').onclick = () => conAttesa('Preparo il PDF da firmare', async passo => {
  // un PDF di passaggio: sparisce se si rinuncia, o quando la copia firmata è pronta
  const d = docAperto, f = await pdfAttuale(passo), n = await archiviaPdf(new File([f.fai(d.nome)], d.nome + '.pdf', { type: 'application/pdf' }), { provvisorio: true, daFirmare: true });
  vai('leggi-' + n.id);
});
$('pdf-condividi').onclick = () => pronto('Condividi PDF', 'condividi');

/* ---------- Salvare e condividere ---------- */

let scarica = null;
if (dentroClaude) claude.use('downloads').then(d => { scarica = d; }, () => {});
async function salvaFile(f) {
  if (!dentroClaude) {
    const u = URL.createObjectURL(f), a = el('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    return true;
  }
  if (!scarica) { avviso('Qui il salvataggio non è disponibile: apri la pagina nel browser.'); return false; }
  try { await scarica.save({ filename: f.name, data: f }); avviso('File salvato'); return true; }
  catch (e) { if (e.code !== 'declined') avviso({ rate_limited: 'C\'è già una richiesta aperta: riprova tra poco.', host_unavailable: 'Questa app non può salvare file: apri la pagina nel browser.', too_large: 'File troppo grande: scegli una qualità più leggera.' }[e.code] || 'Salvataggio non riuscito.'); return false; }
}
// fai(nome) dà il contenuto; il nome si può cambiare fino all'ultimo
function offri(fai, nome, est, { titolo, nota = '', solo, doc }) {
  const base = nomeFile(nome), campo = $('pronto-nome');
  const scelto = () => nomeFile(campo.value.trim().replace(new RegExp('(\\.' + est + ')+$', 'i'), ''));
  const file = () => { const n = scelto(), b = fai(n); return new File([b], n + '.' + est, { type: b.type }); };
  const chiudi = async () => {
    const n = scelto(); $('pronto').close();
    if (!doc || n === base || !$('pronto-archivio').checked) return;
    const d = [docAperto, pdfAperto].find(x => x?.id === doc.id) || await leggiDoc(doc.id); if (!d) return;
    d.nome = n; d.auto = false; await salvaDoc(d); if (docAperto === d) $('doc-nome').value = n; if (pdfAperto === d) $('leggi-nome').value = n;
  };
  $('pronto-titolo').textContent = titolo; campo.value = base; $('pronto-est').textContent = '.' + est;
  $('pronto-info').textContent = peso(fai(base).size) + (nota ? '. ' + nota : '');
  $('pronto-archivio').checked = true;
  campo.oninput = () => { $('pronto-anche').hidden = !doc || scelto() === base; }; campo.oninput();
  campo.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); campo.blur(); } };
  $('pronto-condividi').hidden = !puoCondividere || solo === 'salva'; $('pronto-salva').hidden = solo === 'condividi';
  $('pronto-condividi').onclick = async () => { try { await navigator.share({ files: [file()] }); await chiudi(); } catch (e) { if (e.name !== 'AbortError') { console.warn(e); $('pronto-salva').hidden = false; avviso('Condivisione non riuscita: usa Salva.'); } } };
  $('pronto-salva').onclick = async () => { if (await salvaFile(file())) await chiudi(); };
  $('pronto').showModal();
}

/* ---------- Installazione ---------- */

let invito = null;
const installata = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('installa').hidden = installata;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); invito = e; });
addEventListener('appinstalled', () => { $('installa').hidden = true; avviso('App installata'); });
$('installa').onclick = async () => {
  if (invito) {
    const i = invito; invito = null;
    try { await i.prompt(); if ((await i.userChoice).outcome === 'accepted') $('installa').hidden = true; return; }
    catch { /* il browser non mostra l'invito: restano i passi a mano */ }
  }
  const passi = dentroClaude ? ['Questa è la pagina di prova.', INDIRIZZO ? 'Apri l\'indirizzo pubblico qui sotto e tocca di nuovo Installa.' : 'L\'installazione si fa dall\'indirizzo pubblico.']
    : iOS ? ['Apri questa pagina in Safari.', 'Tocca Condividi, il quadrato con la freccia in su.', 'Scegli «Aggiungi alla schermata Home».']
    : ['Apri il menu del browser, i tre puntini.', 'Scegli «Installa app» o «Aggiungi a schermata Home».'];
  $('passi').replaceChildren(...passi.map(t => el('li', { textContent: t })));
  $('indirizzo').hidden = !(dentroClaude && INDIRIZZO); if (INDIRIZZO) $('indirizzo').href = $('indirizzo').textContent = INDIRIZZO;
  $('installa-finestra').showModal();
};
if (!dentroClaude && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  const prima = navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (prima) avviso('C\'è una versione nuova', () => location.reload(), null, 'Aggiorna'); });
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Uso senza rete non attivo:', e.message));
  // il lettore di PDF si mette da parte con calma, per averlo anche senza rete
  if (!navigator.connection?.saveData) setTimeout(() => navigator.serviceWorker.ready.then(r => r.active?.postMessage('scorta')), 6000);
}
// «Apri con» dal computer
window.launchQueue?.setConsumer(async l => { if (l.files?.length) ricevi(await Promise.all(l.files.map(f => f.getFile()))); });
// file mandati qui da un'altra app con «Condividi»: li ha messi da parte sw.js
async function raccogli() {
  if (!new URLSearchParams(location.search).has('ricevuti')) return;
  history.replaceState(null, '', location.pathname);
  const c = await caches.open('ricevuti'), files = [];
  for (const k of await c.keys()) { const r = await c.match(k), b = await r.blob(); files.push(new File([b], decodeURIComponent(r.headers.get('x-nome') || 'Documento'), { type: b.type })); await c.delete(k); }
  if (files.length) await ricevi(files); else avviso('Il file non è arrivato: riprova a condividerlo.');
}

/* ---------- Avvio ---------- */

(async () => {
  if (await Archivio.pronto() === 'memoria') $('dove').textContent = 'Attenzione: questo browser non permette di conservare le scansioni. Salva in PDF prima di chiudere la pagina.';
  else navigator.storage?.persist?.().catch(() => {});
  for (const d of await Archivio.tutti('documenti')) if (d.cestino || d.provvisorio) await buttaDoc(d);
  await mostra(); await raccogli();
})();
}
