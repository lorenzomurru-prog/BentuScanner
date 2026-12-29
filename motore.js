/* Motore di scansione: trova il foglio, lo raddrizza, lo ripulisce.
   Gira in un Web Worker; in Node si carica con require() per le prove. */
'use strict';

/* ---------- Rilevamento del foglio ---------- */

const LATO_LAVORO = 420; // le linee si cercano su un'immagine piccola

function riduci(src, w, h, W, H) {
  // media ad area: src RGBA -> 3 canali float
  const out = [0, 1, 2].map(() => new Float32Array(W * H));
  const n = new Float32Array(W * H);
  for (let y = 0; y < h; y++) {
    const Y = Math.min(H - 1, (y * H / h) | 0);
    for (let x = 0; x < w; x++) {
      const j = Y * W + Math.min(W - 1, (x * W / w) | 0), i = (y * w + x) * 4;
      out[0][j] += src[i]; out[1][j] += src[i + 1]; out[2][j] += src[i + 2]; n[j]++;
    }
  }
  for (const c of out) for (let i = 0; i < c.length; i++) c[i] /= n[i] || 1;
  return out;
}

function estremo(a, W, H, r, segno) {
  // filtro massimo (segno 1) o minimo (segno -1), separabile
  const t = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = -1e9;
    for (let k = Math.max(0, x - r), e = Math.min(W - 1, x + r); k <= e; k++) { const v = a[y * W + k] * segno; if (v > m) m = v; }
    t[y * W + x] = m;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = -1e9;
    for (let k = Math.max(0, y - r), e = Math.min(H - 1, y + r); k <= e; k++) { const v = t[k * W + x]; if (v > m) m = v; }
    o[y * W + x] = m * segno;
  }
  return o;
}

function sfoca(a, W, H, passate) {
  let s = a;
  for (let p = 0; p < passate; p++) {
    const t = new Float32Array(W * H), o = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, l = x ? -1 : 0, r = x < W - 1 ? 1 : 0;
      t[i] = (s[i + l] + 2 * s[i] + s[i + r]) / 4;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, u = y ? -W : 0, d = y < H - 1 ? W : 0;
      o[i] = (t[i + u] + 2 * t[i] + t[i + d]) / 4;
    }
    s = o;
  }
  return s;
}

function gradiente(canali, W, H) {
  // per ogni pixel tiene il canale con il salto più forte
  const gx = new Float32Array(W * H), gy = new Float32Array(W * H), m = new Float32Array(W * H);
  for (const c of canali) for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const a = c[i - W - 1], b = c[i - W], d = c[i - W + 1], e = c[i - 1], f = c[i + 1], g = c[i + W - 1], k = c[i + W], l = c[i + W + 1];
    const X = d + 2 * f + l - a - 2 * e - g, Y = g + 2 * k + l - a - 2 * b - d, M = Math.hypot(X, Y);
    if (M > m[i]) { m[i] = M; gx[i] = X; gy[i] = Y; }
  }
  return { gx, gy, m };
}

function incrocio(a, b) {
  const d = a.c * b.s - a.s * b.c;
  if (Math.abs(d) < 1e-6) return null;
  return [(a.r * b.s - b.r * a.s) / d, (b.r * a.c - a.r * b.c) / d];
}

function area(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}

function ordina(q) {
  // alto-sinistra, alto-destra, basso-destra, basso-sinistra
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const o = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0;
  for (let i = 1; i < 4; i++) if (o[i][0] + o[i][1] < o[k][0] + o[k][1]) k = i;
  return [0, 1, 2, 3].map(i => o[(k + i) % 4]);
}

function convesso(q) {
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 0) return false;
  }
  return true;
}

/* Rete neurale DocCornerNet, da scanic (MIT, © 2025 marquaye) e
   DocCornerNet-CoordClass (MIT, mapo80): dice dov'è il foglio con qualche
   pixel di errore; le linee qui sotto lo mettono a fuoco. */
let rete = null;
const LATO_RETE = 224;

function avviaRete(modulo, pesi) {
  const x = new WebAssembly.Instance(modulo, {}).exports, dove = x.init();
  if (x.weights_len() * 4 !== pesi.byteLength) throw new Error('pesi della rete non validi');
  new Uint8Array(x.memory.buffer, dove, pesi.byteLength).set(new Uint8Array(pesi));
  rete = x;
}

function chiediRete(src, w, h) {
  if (!rete) return null;
  const N = LATO_RETE, o = new Uint8ClampedArray(N * N * 4), c = riduci(src, w, h, N, N);
  for (let i = 0; i < N * N; i++) { o[i * 4] = c[0][i]; o[i * 4 + 1] = c[1][i]; o[i * 4 + 2] = c[2][i]; o[i * 4 + 3] = 255; }
  new Uint8Array(rete.memory.buffer, rete.rgba_ptr(), o.length).set(o);
  rete.run_rgba();
  const f = Float32Array.from(new Float32Array(rete.memory.buffer, rete.output_ptr(), 9)), p = 1 / (1 + Math.exp(-f[8]));
  if (!f.every(Number.isFinite) || p < 0.5) return null;
  const q = ordina([0, 1, 2, 3].map(i => [f[i * 2] * w, f[i * 2 + 1] * h]));
  return convesso(q) && area(q) > 0.03 * w * h ? { q, p } : null;
}

function stacco(canali, W, H, q) {
  // differenza di colore tra dentro e fuori, sul lato dove si vede di più.
  // Se è nulla non c'è nessun bordo: il foglio riempie la foto, o l'immagine
  // è già pulita, e ritagliare farebbe perdere del testo.
  const mx = q.reduce((s, p) => s + p[0], 0) / 4, my = q.reduce((s, p) => s + p[1], 0) / 4;
  let max = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], v = [];
    for (let n = 1; n < 24; n++) {
      const x = a[0] + (b[0] - a[0]) * n / 24, y = a[1] + (b[1] - a[1]) * n / 24, l = Math.hypot(mx - x, my - y) || 1, ux = (mx - x) / l * 7, uy = (my - y) / l * 7;
      const x1 = Math.floor(x + ux), y1 = Math.floor(y + uy), x2 = Math.floor(x - ux), y2 = Math.floor(y - uy);
      if (Math.min(x1, y1, x2, y2) < 0 || Math.max(x1, x2) >= W || Math.max(y1, y2) >= H) continue;
      v.push(Math.max(...canali.map(c => Math.abs(c[y1 * W + x1] - c[y2 * W + x2]))));
    }
    v.sort((p, z) => p - z); if (v.length) max = Math.max(max, v[v.length >> 1]);
  }
  return max;
}
const chiudi = (c, W, H) => sfoca(estremo(estremo(c, W, H, 4, 1), W, H, 4, -1), W, H, 2);
const fotoIntera = (w, h) => ({ angoli: [[0, 0], [w, 0], [w, h], [0, h]], voto: 0.5, intera: true });

function trovaFoglio(src, w, h) {
  const idea = w >= LATO_RETE && h >= LATO_RETE ? chiediRete(src, w, h) : null;
  if (idea) idea.fuoco = rifinisci(src, w, h, idea.q, Math.max(w, h) * 0.014);
  const linea = trovaLinee(src, w, h, idea);
  if (linea) return linea;
  const k = Math.min(1, LATO_LAVORO / Math.max(w, h)), W = Math.round(w * k), H = Math.round(h * k);
  const canali = riduci(src, w, h, W, H).map(c => chiudi(c, W, H));
  if (!idea) {
    // niente linee e niente rete: se è tutto carta chiara, è già il foglio
    let chiari = 0; for (let i = 0; i < W * H; i++) if (canali[1][i] > 225) chiari++;
    return chiari > 0.9 * W * H ? fotoIntera(w, h) : null;
  }
  return stacco(canali, W, H, idea.fuoco.map(p => [p[0] * k, p[1] * k])) < 5 ? fotoIntera(w, h) : { angoli: idea.fuoco, voto: 0.3 };
}

// per l'inquadratura dal vivo: rete e messa a fuoco, otto volte più svelte
// della ricerca completa. Sulla foto scattata si rifà il lavoro per intero.
function seguiFoglio(src, w, h) {
  if (!rete) return trovaFoglio(src, w, h);
  const idea = chiediRete(src, w, h);
  return idea && { angoli: rifinisci(src, w, h, idea.q, Math.max(w, h) * 0.014), voto: idea.p };
}

function trovaLinee(src, w, h, idea) {
  const k = Math.min(1, LATO_LAVORO / Math.max(w, h));
  const W = Math.round(w * k), H = Math.round(h * k), cx = W / 2, cy = H / 2;
  const base = riduci(src, w, h, W, H);
  // la chiusura morfologica cancella il testo e lascia il bordo della carta
  const chiusi = base.map(c => chiudi(c, W, H));
  const { gx, gy, m } = gradiente(chiusi, W, H);

  // assottigliamento dei bordi
  const bordo = new Float32Array(W * H), forze = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, v = m[i];
    if (v < 8) continue;
    const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
    const d = ax > 2.4 * ay ? 1 : ay > 2.4 * ax ? W : gx[i] * gy[i] > 0 ? W + 1 : W - 1;
    if (v >= m[i - d] && v > m[i + d]) { bordo[i] = v; forze.push(v); }
  }
  if (forze.length < 40) return null;
  forze.sort((a, b) => a - b);
  const alto = Math.max(24, forze[(forze.length * 0.8) | 0]), basso = Math.max(10, alto * 0.18);

  // Hough con direzione: ogni linea sa da che parte sta il chiaro
  const R = Math.ceil(Math.hypot(W, H) / 2) + 2, NR = 2 * R + 1, NT = 360;
  const acc = new Float32Array(NT * NR), C = new Float32Array(NT), S = new Float32Array(NT);
  for (let t = 0; t < NT; t++) { C[t] = Math.cos(t * Math.PI / 180); S[t] = Math.sin(t * Math.PI / 180); }
  const punti = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x;
    if (bordo[i] < basso) { bordo[i] = 0; continue; }
    const p = Math.min(1, 0.35 + bordo[i] / alto), t0 = Math.round(Math.atan2(gy[i], gx[i]) * 180 / Math.PI);
    punti.push(i);
    for (let dt = -5; dt <= 5; dt++) {
      const t = (t0 + dt + 720) % 360;
      acc[t * NR + Math.round((x + .5 - cx) * C[t] + (y + .5 - cy) * S[t]) + R] += p;
    }
  }
  const linee = [], minimo = Math.min(W, H) * 0.14;
  const acc2 = new Float32Array(acc.length);
  for (let t = 0; t < NT; t++) for (let r = 1; r < NR - 1; r++) acc2[t * NR + r] = acc[t * NR + r - 1] + acc[t * NR + r] + acc[t * NR + r + 1];
  for (let n = 0; n < 26; n++) {
    let best = 0, bi = -1;
    for (let i = 0; i < acc2.length; i++) if (acc2[i] > best) { best = acc2[i]; bi = i; }
    if (best < minimo) break;
    const t = (bi / NR) | 0, r = bi % NR - R;
    linee.push({ t, c: C[t], s: S[t], r, voti: best });
    for (let dt = -7; dt <= 7; dt++) {
      const tt = (t + dt + 360) % 360;
      for (let dr = -7; dr <= 7; dr++) { const q = r + R + dr; if (q >= 0 && q < NR) acc2[tt * NR + q] = 0; }
    }
  }
  // i lati proposti dalla rete entrano in gara come le altre linee
  const guida = idea && idea.q.map(p => [p[0] * k - cx, p[1] * k - cy]);
  if (guida) for (let i = 0; i < 8; i++) {
    const Q = i < 4 ? guida : idea.fuoco.map(p => [p[0] * k - cx, p[1] * k - cy]);
    const a = Q[i % 4], b = Q[(i + 1) % 4], n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const c = -(b[1] - a[1]) / n, s = (b[0] - a[0]) / n, r = a[0] * c + a[1] * s;
    linee.push({ c, s, r }, { c: -c, s: -s, r: -r });
  }
  // i bordi della foto valgono come lati di riserva, per i fogli tagliati
  const vero = linee.length;
  linee.push({ t: 0, c: 1, s: 0, r: 1 - cx, finto: 1 }, { t: 180, c: -1, s: 0, r: 1 - cx, finto: 1 },
    { t: 90, c: 0, s: 1, r: 1 - cy, finto: 1 }, { t: 270, c: 0, s: -1, r: 1 - cy, finto: 1 });

  // quanto bordo reale c'è lungo ogni linea (somme cumulate)
  const L = 2 * R + 1;
  for (const l of linee.slice(0, vero)) {
    const cum = new Float32Array(L + 1);
    for (let j = 0; j < L; j++) {
      const u = j - R, px = cx + l.c * l.r - l.s * u, py = cy + l.s * l.r + l.c * u;
      let ok = 0;
      for (let d = -3; d <= 3 && !ok; d++) {
        const x = Math.floor(px + l.c * d), y = Math.floor(py + l.s * d);
        if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
        const i = y * W + x;
        if (bordo[i] && gx[i] * l.c + gy[i] * l.s > 0.93 * m[i]) ok = Math.min(1, 0.55 + 0.45 * bordo[i] / alto);
      }
      cum[j + 1] = cum[j] + ok;
    }
    l.cum = cum;
  }
  const lungo = (l, p) => -(p[0]) * l.s + p[1] * l.c;
  const quota = (l, a, b) => {
    const i = Math.max(0, Math.min(L, Math.round(a + R))), j = Math.max(0, Math.min(L, Math.round(b + R)));
    return j > i ? (l.cum[j] - l.cum[i]) / (b - a) : 0;
  };

  // lungo il bordo interno un foglio cambia colore al massimo un paio di
  // volte (una fascia, un logo); quadretti e venature cambiano di continuo
  const croma = new Float32Array(W * H * 2);
  for (let i = 0; i < W * H; i++) {
    const s = chiusi[0][i] + chiusi[1][i] + chiusi[2][i] + 30;
    croma[i * 2] = chiusi[0][i] / s; croma[i * 2 + 1] = chiusi[1][i] / s;
  }
  const macchie = (q, mx, my) => {
    let tot = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      let R = -1, G = 0, somma = 0, m1 = 0, m2 = 0;
      for (let n = 1; n < 28; n++) {
        const t = n / 28; let x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        const d = Math.hypot(mx - x, my - y) || 1; x += (mx - x) / d * 7; y += (my - y) / d * 7;
        const X = Math.floor(x + cx), Y = Math.floor(y + cy);
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const j = (Y * W + X) * 2, r = croma[j], g = croma[j + 1];
        if (R >= 0) { const v = Math.abs(r - R) + Math.abs(g - G); somma += v; if (v > m1) { m2 = m1; m1 = v; } else if (v > m2) m2 = v; }
        R = r; G = g;
      }
      tot += Math.max(0, somma - m1 - m2 - 0.12);
    }
    return Math.min(0.45, tot * 0.45);
  };

  const coppie = [];
  for (let i = 0; i < linee.length; i++) for (let j = i + 1; j < linee.length; j++) {
    const a = linee[i], b = linee[j], cos = a.c * b.c + a.s * b.s;
    if (Math.abs(cos) < 0.8) continue;
    const dist = Math.abs(a.r - Math.sign(cos) * b.r);
    if (dist > Math.min(W, H) * 0.16) coppie.push([a, b, (a.finto || 0) + (b.finto || 0), cos < 0]);
  }
  let top = null;
  const fuori = 0.1 * Math.max(W, H); // un angolo può cadere poco fuori dalla foto
  for (let i = 0; i < coppie.length; i++) for (let j = i + 1; j < coppie.length; j++) {
    const [a, b, f1, op1] = coppie[i], [c, d, f2, op2] = coppie[j];
    if (f1 + f2 > 2) continue;
    if (Math.abs(a.c * c.c + a.s * c.s) > 0.6 || Math.abs(b.c * d.c + b.s * d.s) > 0.6) continue;
    const q = [incrocio(a, c), incrocio(c, b), incrocio(b, d), incrocio(d, a)];
    if (q.some(p => !p || Math.abs(p[0]) > cx + fuori || Math.abs(p[1]) > cy + fuori)) continue;
    const A = Math.abs(area(q)) / (W * H);
    if (A < 0.07) continue;
    if (!convesso(q) && !convesso(q.slice().reverse())) continue;
    let somma = 0, min = 1, oltre = 0;
    const lati = [[a, q[3], q[0]], [c, q[0], q[1]], [b, q[1], q[2]], [d, q[2], q[3]]];
    for (const [l, p1, p2] of lati) {
      let v = 0.37;
      if (!l.finto) {
        let u = lungo(l, p1), z = lungo(l, p2); if (u > z) [u, z] = [z, u];
        const len = z - u, e = Math.max(8, len * 0.12);
        v = quota(l, u + len * 0.03, z - len * 0.03);
        oltre += (quota(l, u - e - 5, u - 5) + quota(l, z + 5, z + e + 5)) / 2;
      }
      somma += v; if (v < min) min = v;
    }
    if (min < 0.3) continue;
    // polarità: il foglio è tutto più chiaro (o tutto più scuro) dello sfondo
    let dentro = 0, reali = 0;
    const mx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, my = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    for (const [l] of lati) if (!l.finto) { reali++; if (mx * l.c + my * l.s > l.r) dentro++; }
    const pol = dentro === reali ? 0.08 : dentro === 0 ? 0.03 : 0;
    let voto = (somma / 4 * 0.7 + min * 0.3 + pol - oltre / 4 * 0.3) * Math.pow(A, 0.32);
    if (guida) {
      const o = ordina(q), d = o.reduce((t, p, n) => t + Math.hypot(p[0] - guida[n][0], p[1] - guida[n][1]), 0) / 4 / Math.max(W, H);
      voto += 0.4 * idea.p * Math.exp(-((d / 0.025) ** 2));
    }
    if (top && voto <= top.voto) continue;
    voto -= macchie(q, mx, my);
    if (!top || voto > top.voto) top = { voto, q, min, somma, A };
  }
  if (!top || top.voto < 0.3) return null;

  const salto = stacco(chiusi, W, H, top.q.map(p => [p[0] + cx, p[1] + cy]));
  if (salto < 5) return fotoIntera(w, h);

  const q = ordina(top.q.map(p => [(p[0] + cx) / k, (p[1] + cy) / k]));
  return { angoli: rifinisci(src, w, h, q, 3.5 / k), voto: top.voto };
}

function rifinisci(src, w, h, q, raggio) {
  // riposiziona ogni lato sul salto di luce più netto, a piena risoluzione
  const col = (x, y, o) => {
    x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
    const X = x | 0, Y = y | 0, fx = x - X, fy = y - Y, i = (Y * w + X) * 4, j = i + w * 4;
    for (let c = 0; c < 3; c++) o[c] = (src[i + c] * (1 - fx) + src[i + 4 + c] * fx) * (1 - fy) + (src[j + c] * (1 - fx) + src[j + 4 + c] * fx) * fy;
  };
  const A = [0, 0, 0], B = [0, 0, 0];
  const rette = q.map((a, n) => {
    const b = q[(n + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, P = [];
    for (let i = 0; i < 48; i++) {
      const t = 0.05 + 0.9 * i / 47, x = a[0] + dx * t, y = a[1] + dy * t;
      let best = 0, off = 0;
      for (let d = -raggio; d <= raggio; d += 0.5) {
        const px = x + nx * d, py = y + ny * d;
        if (px < 2 || py < 2 || px > w - 3 || py > h - 3) continue;
        let r = 0, v = 0, z = 0;
        for (const s of [-1.5, 0, 1.5]) {
          const ex = dx / len * s, ey = dy / len * s;
          col(px + nx * 1.5 + ex, py + ny * 1.5 + ey, A); col(px - nx * 1.5 + ex, py - ny * 1.5 + ey, B);
          r += A[0] - B[0]; v += A[1] - B[1]; z += A[2] - B[2];
        }
        const g = Math.max(Math.abs(r), Math.abs(v), Math.abs(z)) * (1 - 0.25 * Math.abs(d) / raggio);
        if (g > best) { best = g; off = d; }
      }
      if (best > 12) P.push([t * len, off, best]);
    }
    let m = 0, c = 0;
    if (P.length >= 14) {
      const med = P.map(p => p[1]).sort((u, v) => u - v)[P.length >> 1]; c = med;
      for (let it = 0; it < 12; it++) {
        const sc = Math.max(1, raggio * (it < 4 ? 0.7 : 0.3));
        let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (const [x, y] of P) {
          const r = (y - m * x - c) / sc; if (Math.abs(r) > 1) continue;
          const p = (1 - r * r) ** 2; s += p; sx += p * x; sy += p * y; sxx += p * x * x; sxy += p * x * y;
        }
        const D = s * sxx - sx * sx; if (s < 5 || D < 1e-6) break;
        m = (s * sxy - sx * sy) / D; c = (sy - m * sx) / s;
      }
      if (Math.abs(c) > raggio * 1.3 || Math.abs(m * len + c) > raggio * 1.3) { m = 0; c = 0; }
    }
    const p1 = [a[0] + nx * c, a[1] + ny * c], p2 = [b[0] + nx * (m * len + c), b[1] + ny * (m * len + c)];
    const ex = p2[0] - p1[0], ey = p2[1] - p1[1], e = Math.hypot(ex, ey) || 1;
    return { c: -ey / e, s: ex / e, r: (-ey * p1[0] + ex * p1[1]) / e };
  });
  const o = q.map((p, i) => incrocio(rette[(i + 3) % 4], rette[i]) || p);
  return o.map((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) > raggio * 4 ? q[i] : p)
    .map(p => [Math.max(-w * .12, Math.min(w * 1.12, p[0])), Math.max(-h * .12, Math.min(h * 1.12, p[1]))]);
}

/* ---------- Raddrizzamento ---------- */

function proporzione(q, w, h) {
  // rapporto larghezza/altezza reale del foglio, ricavato dalla prospettiva
  const v = q.map(p => [p[0] - w / 2, p[1] - h / 2, 1]), [m1, m2, m4, m3] = v, L = Math.max(w, h);
  const x = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const p = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = p(x(m1, m4), m3) / p(x(m2, m4), m3), k3 = p(x(m1, m4), m2) / p(x(m3, m4), m2);
  const n2 = m2.map((e, i) => k2 * e - m1[i]), n3 = m3.map((e, i) => k3 * e - m1[i]);
  let f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  // la stima della focale regge solo con prospettiva marcata in entrambi i versi
  const forte = Math.abs(n2[2]) > 0.06 && Math.abs(n3[2]) > 0.06;
  if (!forte || !(f2 > (0.5 * L) ** 2 && f2 < (1.8 * L) ** 2)) f2 = (0.78 * L) ** 2;
  const r = Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f2 + n3[2] ** 2));
  if (!(r > 0.05 && r < 20)) return Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) / Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
  for (const a of [Math.SQRT1_2, Math.SQRT2]) if (Math.abs(r / a - 1) < 0.045) return a;
  for (const a of [85.6 / 53.98, 53.98 / 85.6]) if (Math.abs(r / a - 1) < 0.035) return a; // tessere
  return r;
}

function omografia(q, W, H) {
  // coefficienti che portano il rettangolo W×H sul quadrilatero q
  const [a, b, c, d] = q;
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], dx3 = a[0] - b[0] + c[0] - d[0];
  const dy1 = b[1] - c[1], dy2 = d[1] - c[1], dy3 = a[1] - b[1] + c[1] - d[1];
  const D = dx1 * dy2 - dx2 * dy1, g = (dx3 * dy2 - dx2 * dy3) / D, h = (dx1 * dy3 - dx3 * dy1) / D;
  return [(b[0] - a[0] + g * b[0]) / W, (d[0] - a[0] + h * d[0]) / H, a[0],
    (b[1] - a[1] + g * b[1]) / W, (d[1] - a[1] + h * d[1]) / H, a[1], g / W, h / H];
}

function raddrizza(src, w, h, angoli, giri, latoMax) {
  const r = proporzione(angoli, w, h);
  const dist = (i, j) => Math.hypot(angoli[i][0] - angoli[j][0], angoli[i][1] - angoli[j][1]);
  const larg = Math.max(dist(0, 1), dist(3, 2)), alt = Math.max(dist(0, 3), dist(1, 2));
  let H = Math.max(alt, larg / r), W = H * r;
  const s = Math.min(1, latoMax / Math.max(W, H)); W *= s; H *= s;
  const g = ((giri % 4) + 4) % 4;
  // ruotare = cambiare l'angolo da cui si comincia a leggere
  const q = [0, 1, 2, 3].map(i => angoli[(i - g + 4) % 4]);
  if (g % 2) [W, H] = [H, W];
  W = Math.max(8, Math.round(W)); H = Math.max(8, Math.round(H));
  const m = omografia(q, W, H), out = new Uint8ClampedArray(W * H * 4);
  const campioni = s < 0.62 ? [[.25, .25], [.75, .25], [.25, .75], [.75, .75]] : [[.5, .5]], n = campioni.length;
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) {
    let R = 0, G = 0, B = 0;
    for (let c = 0; c < n; c++) {
      const X = x + campioni[c][0], Y = y + campioni[c][1], z = 1 / (m[6] * X + m[7] * Y + 1);
      let u = (m[0] * X + m[1] * Y + m[2]) * z - .5, v = (m[3] * X + m[4] * Y + m[5]) * z - .5;
      if (u < -2 || v < -2 || u > w + 1 || v > h + 1) { R += 250; G += 250; B += 250; continue; }
      u = u < 0 ? 0 : u > w - 1.001 ? w - 1.001 : u; v = v < 0 ? 0 : v > h - 1.001 ? h - 1.001 : v;
      const ui = u | 0, vi = v | 0, fu = u - ui, fv = v - vi, i = (vi * w + ui) * 4, j = i + w * 4;
      const p = (1 - fu) * (1 - fv), q1 = fu * (1 - fv), r1 = (1 - fu) * fv, t = fu * fv;
      R += src[i] * p + src[i + 4] * q1 + src[j] * r1 + src[j + 4] * t;
      G += src[i + 1] * p + src[i + 5] * q1 + src[j + 1] * r1 + src[j + 5] * t;
      B += src[i + 2] * p + src[i + 6] * q1 + src[j + 2] * r1 + src[j + 6] * t;
    }
    out[o] = R / n; out[o + 1] = G / n; out[o + 2] = B / n; out[o + 3] = 255;
  }
  return { data: out, w: W, h: H };
}

/* ---------- Pulizia ---------- */

function sfondoCarta(d, W, H) {
  // colore della carta zona per zona, saltando il testo: serve a togliere le ombre
  const cs = Math.max(6, Math.round(Math.max(W, H) / 90)), gw = Math.ceil(W / cs), gh = Math.ceil(H / cs);
  let g = [0, 1, 2].map(() => new Float32Array(gw * gh));
  const passo = cs > 12 ? 2 : 1, isto = new Uint32Array(64);
  for (let Y = 0; Y < gh; Y++) for (let X = 0; X < gw; X++) {
    isto.fill(0); let n = 0;
    const x1 = Math.min(W, (X + 1) * cs), y1 = Math.min(H, (Y + 1) * cs);
    for (let y = Y * cs; y < y1; y += passo) for (let x = X * cs; x < x1; x += passo) {
      const i = (y * W + x) * 4; isto[(d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 10]++; n++;
    }
    let t = 63, s = 0; while (t > 0 && (s += isto[t]) < n * 0.3) t--;
    let a = 0, b = 0, c = 0, k = 0;
    for (let y = Y * cs; y < y1; y += passo) for (let x = X * cs; x < x1; x += passo) {
      const i = (y * W + x) * 4;
      if ((d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 10 >= t) { a += d[i]; b += d[i + 1]; c += d[i + 2]; k++; }
    }
    const j = Y * gw + X; g[0][j] = a / k; g[1][j] = b / k; g[2][j] = c / k;
  }
  g = g.map(c => sfoca(estremo(estremo(c, gw, gh, 4, 1), gw, gh, 4, -1), gw, gh, 4));
  const max = g.map(c => Array.from(c).sort((a, b) => a - b)[(c.length * 0.95) | 0]);
  g.forEach((c, n) => { const min = Math.max(12, max[n] * 0.24); for (let i = 0; i < c.length; i++) if (c[i] < min) c[i] = min; });
  return { g, gw, gh, cs };
}

const FILTRI = {
  pulito: { nero: .16, bianco: .9, colore: 1.18, nitido: .32 },
  grigio: { nero: .08, bianco: .92, colore: 0, nitido: .28 },
  bn: { nero: .6, bianco: .76, colore: 0, nitido: .45 },
  originale: null
};

function filtra(base, nome, luce, contrasto) {
  const { data: d, w: W, h: H } = base, out = new Uint8ClampedArray(d.length), f = FILTRI[nome];
  const L = (luce || 0) / 100, K = (contrasto || 0) / 100, T = 2048, lut = new Float32Array(T);
  if (!f) {
    const k = Math.pow(2.4, K);
    for (let i = 0; i < 256; i++) lut[i] = ((i / 255 - .5) * k + .5 + L * .5) * 255;
    for (let i = 0; i < d.length; i += 4) { out[i] = lut[d[i]]; out[i + 1] = lut[d[i + 1]]; out[i + 2] = lut[d[i + 2]]; out[i + 3] = 255; }
    return { data: out, w: W, h: H };
  }
  // curva: dal nero dell'inchiostro al bianco della carta
  let n = f.nero, b = f.bianco;
  if (nome === 'bn') { const c = (n + b) / 2 - L * .5 + K * .12, a = (b - n) / 2 * (1 - K * .6); n = c - a; b = c + a; }
  else { n += K * .3 - L * .25; b -= L * .3 + K * .05; if (b - n < .12) b = n + .12; }
  for (let i = 0; i < T; i++) {
    let v = (i / T * 1.25 - n) / (b - n); v = v < 0 ? 0 : v > 1 ? 1 : v;
    lut[i] = (nome === 'bn' ? v * v * (3 - 2 * v) : v) * 255;
  }
  const { g, gw, gh, cs } = sfondoCarta(d, W, H), q = T / 1.25;
  const X0 = new Int32Array(W), FX = new Float32Array(W);
  for (let x = 0; x < W; x++) { const u = Math.max(0, Math.min(gw - 1, (x + .5) / cs - .5)); X0[x] = Math.min(Math.max(0, gw - 2), u | 0); FX[x] = gw > 1 ? u - X0[x] : 0; }
  const righe = [0, 1, 2].map(() => new Float32Array(gw)), dx = gw > 1 ? 1 : 0;
  for (let y = 0; y < H; y++) {
    const v = Math.max(0, Math.min(gh - 1, (y + .5) / cs - .5)), y0 = Math.min(Math.max(0, gh - 2), v | 0), fy = gh > 1 ? v - y0 : 0, dy = gh > 1 ? gw : 0;
    for (let c = 0; c < 3; c++) for (let x = 0; x < gw; x++) righe[c][x] = g[c][y0 * gw + x] * (1 - fy) + g[c][y0 * gw + x + dy] * fy;
    const su = y ? -W * 4 : 0, giu = y < H - 1 ? W * 4 : 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, x0 = X0[x], fx = FX[x], sx = x ? -4 : 0, de = x < W - 1 ? 4 : 0;
      const nit = f.nitido * (4 * d[i + 1] - d[i + su + 1] - d[i + giu + 1] - d[i + sx + 1] - d[i + de + 1]);
      let r = (d[i] + nit) / (righe[0][x0] * (1 - fx) + righe[0][x0 + dx] * fx);
      let v2 = (d[i + 1] + nit) / (righe[1][x0] * (1 - fx) + righe[1][x0 + dx] * fx);
      let b2 = (d[i + 2] + nit) / (righe[2][x0] * (1 - fx) + righe[2][x0 + dx] * fx);
      const l = .3 * r + .59 * v2 + .11 * b2;
      r = l + (r - l) * f.colore; v2 = l + (v2 - l) * f.colore; b2 = l + (b2 - l) * f.colore;
      out[i] = lut[r <= 0 ? 0 : Math.min(T - 1, r * q | 0)];
      out[i + 1] = lut[v2 <= 0 ? 0 : Math.min(T - 1, v2 * q | 0)];
      out[i + 2] = lut[b2 <= 0 ? 0 : Math.min(T - 1, b2 * q | 0)];
      out[i + 3] = 255;
    }
  }
  return { data: out, w: W, h: H };
}

/* ---------- Copia per la lettura del testo ---------- */

function senzaGriglia(d, W, H) {
  // le linee di tabelle e moduli confondono il lettore: si cancellano da una
  // copia. Una linea è un tratto scuro molto lungo e sottile.
  const scuro = new Uint8Array(W * H), via = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) scuro[i] = d[i * 4] * 77 + d[i * 4 + 1] * 151 + d[i * 4 + 2] * 28 < 175 * 256 ? 1 : 0;
  const spesso = Math.max(9, Math.round(Math.max(W, H) / 150));
  let trovate = 0;
  const passa = (N, M, passo, salto, minimo) => {
    // N linee da scorrere, M pixel per linea
    for (let a = 0; a < N; a++) for (let b = 0; b < M;) {
      if (!scuro[a * salto + b * passo]) { b++; continue; }
      let e = b, buco = 0, fine = b;
      while (e < M && buco < 3) { if (scuro[a * salto + e * passo]) { fine = e; buco = 0; } else buco++; e++; }
      if (fine - b >= minimo) {
        let sottili = 0, prove = 0;
        for (let k = b; k <= fine; k += 6) {
          let t = 1, u = a, v = a; prove++;
          while (u > 0 && t <= spesso && scuro[--u * salto + k * passo]) t++;
          while (v < N - 1 && t <= spesso && scuro[++v * salto + k * passo]) t++;
          if (t <= spesso) sottili++;
        }
        if (sottili > prove * 0.6) {
          trovate++;
          for (let k = b; k <= fine; k++) for (let o = -2; o <= 2; o++) if (a + o >= 0 && a + o < N) via[(a + o) * salto + k * passo] = 1;
        }
      }
      b = e;
    }
  };
  passa(H, W, 1, W, Math.max(60, W / 13));
  const righe = trovate; trovate = 0;
  passa(W, H, W, 1, Math.max(75, H / 22));
  for (let i = 0; i < W * H; i++) if (via[i]) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
  return { righe, colonne: trovate };
}

/* ---------- Collegamento col programma ---------- */

if (typeof module !== 'undefined') module.exports = { trovaFoglio, seguiFoglio, avviaRete, raddrizza, filtra, senzaGriglia, proporzione, ordina, convesso };
else if (typeof WorkerGlobalScope !== 'undefined') {
  let base = null; // ultima pagina raddrizzata, per cambiare filtro al volo
  const pronta = (async () => {
    // se la rete non si carica si continua con le sole linee
    const [m, p] = await Promise.all(['rete.wasm', 'angoli.bin'].map(async f => {
      const r = await fetch(f); if (!r.ok) throw new Error(f + ': ' + r.status); return r.arrayBuffer();
    }));
    avviaRete(await WebAssembly.compile(m), p);
  })().then(() => true, e => { console.warn('Rete non disponibile:', e.message); return false; });

  self.onmessage = async e => {
    const { id, op, img, angoli, giri, lato, filtro, luce, contrasto } = e.data;
    try {
      let ris = null;
      if (op === 'trova') { await pronta; ris = trovaFoglio(img.data, img.w, img.h); }
      else if (op === 'segui') { await pronta; ris = seguiFoglio(img.data, img.w, img.h); }
      else if (op === 'rete') ris = await pronta;
      else if (op === 'senzaGriglia') { const g = senzaGriglia(img.data, img.w, img.h); ris = { data: img.data, w: img.w, h: img.h, ...g }; }
      else {
        if (img) base = raddrizza(img.data, img.w, img.h, angoli, giri, lato);
        if (op === 'filtra') ris = filtra(base, filtro, luce, contrasto);
        if (op === 'anteprime') {
          const k = Math.min(1, 260 / Math.max(base.w, base.h)), w = Math.round(base.w * k), h = Math.round(base.h * k), c = riduci(base.data, base.w, base.h, w, h);
          const d = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < w * h; i++) { d[i * 4] = c[0][i]; d[i * 4 + 1] = c[1][i]; d[i * 4 + 2] = c[2][i]; d[i * 4 + 3] = 255; }
          ris = Object.keys(FILTRI).map(f => [f, filtra({ data: d, w, h }, f, 0, 0)]);
        }
      }
      self.postMessage({ id, ris }, ris && ris.data ? [ris.data.buffer] : []);
    } catch (err) { self.postMessage({ id, errore: String(err && err.message || err) }); }
  };
}
