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
function avviso(testo, annulla, dopo) {
  if (chiusura) { const c = chiusura; chiusura = null; c(); }
  clearTimeout(timerAvviso);
  const [t, b] = $('avviso').children;
  t.textContent = testo; b.hidden = !annulla; $('avviso').hidden = false;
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

async function aggiungi(files) {
  files = [...files].filter(f => !f.type || f.type.startsWith('image/'));
  if (!files.length) return avviso('Scegli una o più foto.');
  await conAttesa('Cerco i bordi del foglio', async passo => {
    let d = docAperto && await leggiDoc(docAperto.id);
    if (!d) d = { id: nuovoId(), nome: 'Scansione del ' + new Date().toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }), auto: true, creato: Date.now(), pagine: [] };
    let ultima, errate = 0; const incerte = [];
    for (const [n, f] of files.entries()) {
      if (files.length > 1) passo(`Pagina ${n + 1} di ${files.length}`, n / files.length);
      try {
        const i = await apri(f), c = suTela(i, LATO_ORIGINALE); i.fine();
        const t = await cerca(c), p = { id: nuovoId(), doc: d.id, angoli: t.angoli, sicuro: t.sicuro, giri: 0, filtro: localStorage.filtro || 'pulito', filtroAuto: localStorage.filtro || 'pulito', luce: 0, contrasto: 0 };
        if (files.length === 1) p.nuova = true; else if (!t.sicuro) incerte.push(d.pagine.length + 1);
        await Archivio.scrivi('file', p.id + '-o', await inJpeg(c, 0.92)); libera(c);
        await elabora(p); d.pagine.push(p.id); ultima = p;
        await salvaDoc(d);
        if (testoAttivo()) mettiInCoda(p.id);
      } catch (e) { console.error(e); if (files.length === 1) throw e; errate++; }
    }
    if (!ultima) throw errore('Nessuna di queste foto si è aperta.');
    if (errate) avviso(errate === 1 ? 'Una foto non si è aperta e l\'ho saltata.' : errate + ' foto non si sono aperte e le ho saltate.');
    if (incerte.length) avviso((incerte.length === 1 ? 'Non ho trovato i bordi a pagina ' : 'Non ho trovato i bordi alle pagine ') + incerte.join(', ') + ': apri e tocca Ritaglia.');
    vai(files.length === 1 ? 'ritaglio-' + ultima.id : 'doc-' + d.id);
  });
}
for (const b of document.querySelectorAll('[data-foto]')) b.onclick = () => $('file-foto').click();
for (const b of document.querySelectorAll('[data-galleria]')) b.onclick = () => $('file-galleria').click();
for (const id of ['file-foto', 'file-galleria']) $(id).onchange = async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) await aggiungi(f); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) aggiungi(e.dataTransfer.files); });
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) aggiungi(f); });

/* ---------- Schermate ---------- */

const vai = (h, sostituisci) => {
  if (location.hash === '#' + h) return mostra();
  if (sostituisci) location.replace('#' + h); else location.hash = h;
};
let indirizzi = [];
const vista = async id => { const b = await Archivio.leggi('file', id); if (!b) return ''; const u = URL.createObjectURL(b); indirizzi.push(u); return u; };

let giro = 0;
async function mostra() {
  const [, tipo, id] = location.hash.match(/^#(doc|pagina|ritaglio)-(\w+)$/) || [, 'archivio'], mio = ++giro;
  let d = null, p = null;
  if (tipo === 'doc') d = await leggiDoc(id);
  if (tipo === 'pagina' || tipo === 'ritaglio') { p = await leggiPag(id); d = p && await leggiDoc(p.doc); }
  if (mio !== giro) return;
  if (tipo !== 'archivio' && !d) return vai('archivio', true);
  docAperto = d; pagAperta = p;
  const vecchi = indirizzi; indirizzi = []; setTimeout(() => vecchi.forEach(u => URL.revokeObjectURL(u)), 1500);
  for (const v of ['archivio', 'doc', 'pagina', 'ritaglio']) $(v).hidden = v !== tipo;
  scrollTo(0, 0);
  await ({ archivio: mostraArchivio, doc: mostraDoc, pagina: mostraPagina, ritaglio: mostraRitaglio })[tipo]();
}
addEventListener('hashchange', mostra);
for (const b of document.querySelectorAll('[data-vai]')) b.onclick = () => vai(b.dataset.vai);
const el = (tag, attr = {}, ...figli) => { const e = document.createElement(tag); for (const k in attr) k in e ? e[k] = attr[k] : e.setAttribute(k, attr[k]); e.append(...figli); return e; };
const icona = n => { const t = document.createElement('template'); t.innerHTML = `<svg><use href="#i-${n}"/></svg>`; return t.content; };
const quante = n => n === 1 ? '1 pagina' : n + ' pagine';

/* Archivio */
let docs = [], testi = new Map();
async function mostraArchivio() {
  const mio = giro;
  docs = (await Archivio.tutti('documenti')).filter(d => !d.cestino).sort((a, b) => b.agg - a.agg);
  testi = new Map((await Archivio.tutti('pagine')).filter(p => p.testo).map(p => [p.id, p.testo.toLowerCase()]));
  if (mio !== giro) return;
  $('vuoto').hidden = docs.length > 0; $('cerca').hidden = !docs.length; $('archivio').classList.toggle('pieno', docs.length > 0);
  await elencoDoc();
}
async function elencoDoc() {
  const q = $('cerca').value.trim().toLowerCase(), mio = giro;
  const trovati = docs.filter(d => !q || d.nome.toLowerCase().includes(q) || d.pagine.some(p => testi.get(p)?.includes(q)));
  const carte = await Promise.all(trovati.map(async d => {
    const img = el('img', { alt: '', src: d.pagine[0] ? await vista(d.pagine[0] + '-m') : '' });
    return el('button', { className: 'cartella', onclick: () => vai('doc-' + d.id) }, el('i', {}, img), el('b', { textContent: d.nome }), el('small', { textContent: quante(d.pagine.length) + ', ' + dataBreve(d.agg) }));
  }));
  if (mio !== giro) return;
  $('elenco').replaceChildren(...carte);
  $('nessuno').hidden = !q || trovati.length > 0;
}
$('cerca').oninput = elencoDoc;

/* Documento */
async function mostraDoc() {
  const d = docAperto, mio = giro;
  $('doc-nome').value = d.nome;
  $('doc-info').textContent = quante(d.pagine.length) + ', ' + dataBreve(d.creato);
  $('pdf').disabled = $('pdf-condividi').disabled = !d.pagine.length;
  $('pdf-formato').value = d.formato || localStorage.formato || 'a4'; if (!$('pdf-formato').value) $('pdf-formato').value = 'a4';
  anticipaPdf(); mostraConsigli();
  const carte = await Promise.all(d.pagine.map(async (id, n) => {
    const sposta = (di, nome, ic) => el('button', { className: 'icona', 'aria-label': `Sposta pagina ${n + 1} ${nome}`, disabled: !d.pagine[n + di], onclick: async () => { [d.pagine[n], d.pagine[n + di]] = [d.pagine[n + di], d.pagine[n]]; await salvaDoc(d); mostraDoc(); } }, icona(ic));
    return el('div', { className: 'foglio' }, el('button', { className: 'vedi', 'aria-label': 'Apri pagina ' + (n + 1), onclick: () => vai('pagina-' + id) }, el('img', { alt: '', src: await vista(id + '-m') })),
      el('div', {}, sposta(-1, 'indietro', 'indietro'), el('span', { textContent: n + 1 }), sposta(1, 'avanti', 'avanti')));
  }));
  if (mio === giro) $('pagine').replaceChildren(...carte);
}
$('doc-nome').oninput = () => { docAperto.nome = $('doc-nome').value.trim() || 'Senza nome'; docAperto.auto = false; salvaDoc(docAperto); };
$('doc-nome').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
async function buttaPagina(id) { for (const s of ['-o', '-r', '-m']) await Archivio.togli('file', id + s); await Archivio.togli('pagine', id); }
async function buttaDoc(d) { for (const p of d.pagine) await buttaPagina(p); await Archivio.togli('documenti', d.id); }
$('doc-elimina').onclick = async () => {
  const d = docAperto; d.cestino = true; await salvaDoc(d); vai('archivio', true);
  avviso('Documento eliminato', async () => { delete d.cestino; await salvaDoc(d); mostra(); }, () => buttaDoc(d));
};

/* Consigli: scadenze trovate nel testo, fronte e retro di una tessera */
const eTessera = p => !!p?.rw && Math.abs(Math.max(p.rw / p.rh, p.rh / p.rw) / 1.586 - 1) < 0.06;
const dataLunga = g => new Date(g + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
async function mostraConsigli() {
  const d = docAperto, pagine = await Promise.all(d.pagine.map(leggiPag)), righe = [], viste = new Set(d.nascosti || []);
  if (docAperto !== d) return;
  const riga = (chiave, ic, testo, nota, fai) => { if (!viste.has(chiave)) righe.push(el('div', { className: 'consiglio' },
    el('button', { onclick: fai }, icona(ic), el('span', {}, testo, el('small', { textContent: nota }))),
    el('button', { className: 'icona', 'aria-label': 'Nascondi: ' + testo, onclick: async () => { d.nascosti = [...(d.nascosti || []), chiave]; await salvaDoc(d); mostraConsigli(); } }, icona('chiudi')))); };
  if (pagine.length === 2 && pagine.every(eTessera) && $('pdf-formato').value !== 'doppio') riga('doppio', 'tessera', 'Sembrano i due lati di una tessera', 'Mettili su un solo A4, a grandezza naturale', async () => {
    $('pdf-formato').value = 'doppio'; await $('pdf-formato').onchange(); avviso('Fronte e retro sono su un solo foglio A4');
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
  segnaFiltro();
  const mio = giro;
  await ridisegna(false);
  const prove = await inFila(() => baseCorrente === chiaveBase(p) ? chiama('anteprime') : null);
  if (mio === giro && prove) for (const [f, img] of prove) telaDa(img, $('f-' + f).querySelector('canvas'));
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
$('pdf-testo').onchange = e => { localStorage.testo = e.target.checked ? 'si' : 'no'; anticipaPdf(); };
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
const nomeFile = s => (s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Scansione');
const peso = b => b < 1e6 ? Math.max(1, Math.round(b / 1e3)) + ' KB' : (b / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' MB';
const chiavePdf = async d => JSON.stringify([d.id, $('pdf-formato').value, $('pdf-qualita').value, $('pdf-testo').checked, ...(await Promise.all(d.pagine.map(leggiPag))).map(p => [p.id, p.vers, !!p.parole])]);
let pdfPronto = null, cantiere = null;
async function creaPdf(d, passo = () => {}) {
  const [lato, q] = QUALITA[$('pdf-qualita').value], conTesto = $('pdf-testo').checked, formato = $('pdf-formato').value, pagine = [], N = d.pagine.length;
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
  return pdfPronto = { chiave: await chiavePdf(d), muto, fai: componiPdf(pagine, formato) };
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
    const d = docAperto?.id === doc.id ? docAperto : await leggiDoc(doc.id); if (!d) return;
    d.nome = n; d.auto = false; await salvaDoc(d); if (docAperto === d) $('doc-nome').value = n;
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
if (!dentroClaude && 'serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(e => console.warn('Uso senza rete non attivo:', e.message));

/* ---------- Avvio ---------- */

(async () => {
  if (await Archivio.pronto() === 'memoria') $('dove').textContent = 'Attenzione: questo browser non permette di conservare le scansioni. Salva in PDF prima di chiudere la pagina.';
  else navigator.storage?.persist?.().catch(() => {});
  for (const d of await Archivio.tutti('documenti')) if (d.cestino) await buttaDoc(d);
  await mostra();
})();
}
