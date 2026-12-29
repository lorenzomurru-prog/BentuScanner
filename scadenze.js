/* Trova le scadenze nel testo letto da una pagina.
   Una data conta solo se la parola giusta le sta accanto o sopra, in colonna:
   così la data della fattura o quella di nascita non vengono proposte. */
'use strict';

const trovaScadenze = (() => {
  const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const NUMERI = /(\d{1,2})\s?([/.-])\s?(\d{1,2})\s?\2\s?(\d{4}|\d{2})(?![\d/-])/g;
  const PAROLE = /(\d{1,2})\s?[°º]?\s+(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*\.?\s+(\d{4})(?!\d)/gi;
  const CHIAVE = /(^|[^a-zà-ù])(scad(enz[ae]|e|ono|rà|ranno|\.)?|entro|valid[a-zà-ù]*\s+([a-z]+\s+)?(fino|sino)|termine|expiry|date of expir[a-z]*|due date)(?![a-zà-ù])/gi;
  // dopo la parola giusta, queste dicono che la data parla d'altro
  const ALTRO = /(^|[^a-zà-ù])(dal|dalla|emess[aoei]|emissione|rilasci[a-z]*|nat[aoi]|nascita|fattura del|periodo|data (?!di scad|scad|ultima|limite))(?![a-zà-ù])/i;
  const GIORNI = /entro\s+(e non oltre\s+)?(i\s+)?[a-z0-9]+\s*(\([a-z0-9]+\)\s*)?(giorn[io]|gg|mes[ei]|or[ae]|settiman[ae])(?![a-zà-ù])/i;

  const dice = t => {
    let ultima = -1, m; CHIAVE.lastIndex = 0;
    while ((m = CHIAVE.exec(t))) ultima = m.index;
    return ultima >= 0 && !ALTRO.test(t.slice(ultima)) && !GIORNI.test(t.slice(ultima).trim());
  };
  const iso = (g, m, a) => {
    a = +a; if (a < 100) a += 2000;
    const d = new Date(Date.UTC(a, m - 1, +g));
    return d.getUTCDate() === +g && d.getUTCMonth() === m - 1 ? d.toISOString().slice(0, 10) : null;
  };
  function dateIn(t) {
    const r = [];
    for (const re of [NUMERI, PAROLE]) {
      let m; re.lastIndex = 0;
      while ((m = re.exec(t))) {
        if (m.index && /[\d/.,-]/.test(t[m.index - 1])) continue;
        const v = re === NUMERI ? iso(m[1], +m[3], m[4]) : iso(m[1], MESI.indexOf(m[2].toLowerCase()) + 1, m[3]);
        if (v) r.push({ iso: v, da: m.index, a: m.index + m[0].length });
      }
    }
    return r.sort((x, y) => x.da - y.da);
  }
  function inRighe(parole) {
    const w = parole.map(([t, x0, y0, x1, y1]) => ({ t, x0, x1, y0, y1, h: y1 - y0, c: (y0 + y1) / 2 })).sort((a, b) => a.c - b.c);
    const alte = w.map(x => x.h).sort((a, b) => a - b), h = alte[alte.length >> 1] || .01, righe = [];
    for (const x of w) {
      const r = righe[righe.length - 1];
      if (r && x.c - r.c < h * .6) { r.w.push(x); r.c += (x.c - r.c) / r.w.length; } else righe.push({ c: x.c, w: [x] });
    }
    for (const r of righe) {
      r.w.sort((a, b) => a.x0 - b.x0); r.t = '';
      for (const x of r.w) { if (r.t) r.t += ' '; x.da = r.t.length; r.t += x.t; }
    }
    return { righe, h };
  }

  // parole: [testo, x0, y0, x1, y1] in frazioni di pagina; proporzione: larghezza / altezza
  return (parole, proporzione = .707, oggi = new Date()) => {
    if (!parole?.length) return [];
    const { righe, h } = inRighe(parole), sinistra = Math.min(...parole.map(p => p[1]));
    const da = `${oggi.getFullYear()}-${String(oggi.getMonth() + 1).padStart(2, '0')}-${String(oggi.getDate()).padStart(2, '0')}`, fino = +da.slice(0, 4) + 30 + da.slice(4), trovate = new Set();
    const largo = h / proporzione; // altezza di una riga, misurata in larghezze di pagina
    righe.forEach((r, n) => {
      let prima = 0;
      for (const d of dateIn(r.t)) {
        const tratto = r.t.slice(prima, d.da); prima = d.a;
        if (d.iso < da || d.iso > fino) continue;
        const i = r.w.findIndex(x => x.da + x.t.length > d.da), j = r.w.findIndex(x => x.da + x.t.length >= d.a);
        const x0 = r.w[i].x0, x1 = r.w[j].x1;
        let ok = dice(tratto);
        if (!ok && i === 0 && n && x0 < sinistra + .08) {
          // frase andata a capo: «... entro il / 15 gennaio 2027»
          const p = righe[n - 1], fine = p.w[p.w.length - 1].x1 > .6 && r.c - p.c < h * 2.6;
          ok = fine && /(^|\s)(entro|scad\S*|termine|fino)(\s+(e|non|oltre|il|al|giorno|del|in|data)){0,5}\s*:?$/i.test(p.t);
        }
        const staccata = (i === 0 || x0 - r.w[i - 1].x1 > largo * 1.3) && (j === r.w.length - 1 || r.w[j + 1].x0 - x1 > largo * 1.1);
        if (!ok && staccata) {
          // tabella o tessera: si risale la colonna fino alla prima scritta
          for (let k = n - 1; k >= 0 && r.c - righe[k].c < .35; k--) {
            const q = righe[k].w, m = q.findIndex(x => x.x1 > x0 && x.x0 < x1 && /[a-zà-ù]{3}/i.test(x.t) && !dateIn(righe[k].t).some(e => x.da < e.a && x.da + x.t.length > e.da));
            if (m < 0) continue;
            let a = m, b = m;
            while (a && q[a].x0 - q[a - 1].x1 < largo * .9) a--;
            while (b < q.length - 1 && q[b + 1].x0 - q[b].x1 < largo * .9) b++;
            ok = dice(q.slice(a, b + 1).map(x => x.t).join(' ')); break;
          }
        }
        if (ok) trovate.add(d.iso);
      }
    });
    return [...trovate].sort();
  };
})();
if (typeof module !== 'undefined') module.exports = trovaScadenze;
