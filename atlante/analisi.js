// Vista «Analisi»: legge le schede prodotte da atlante/schede.py. Ogni testo dei dati entra come nodo di testo, mai come HTML.
export const el = (t, a = {}, ...f) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) k === 'class' ? n.className = v : k.startsWith('on') ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v); n.append(...f.filter((x) => x != null)); return n; };
export const ns = (t, o = {}, x) => { const n = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in o) n.setAttribute(k, o[k]); if (x != null) n.textContent = x; return n; };
export const num = (x, d = 1) => x == null ? 'n.d.' : x.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }).replace('-', '−');
export const segno = (x, d = 1) => (x > 0 ? '+' : '') + num(x, d);
// stessi decimali per tutta la colonna o la serie: «da −1 a 0,20» si legge male
const decimali = (v) => { const n = v.filter((x) => typeof x === 'number').map(Math.abs), m = Math.max(0, ...n); return n.every(Number.isInteger) || m >= 100 ? 0 : m >= 0.1 || n.every((x) => Math.abs(x * 100 - Math.round(x * 100)) < 1e-6) ? 2 : 3; };
const cifre = (x, d = decimali([x])) => typeof x === 'number' ? num(x, d) : x == null ? 'n.d.' : String(x);
const giornate = (n) => `${n} ${n === 1 ? 'giornata' : 'giornate'}`;
const con = (o) => o.unita ? `${o.nome} (${o.unita})` : o.nome;

const SERIE = ['#338ced', '#e76624', '#00a888'];      // ordine fisso; distinguibili anche con daltonismo sul fondo #15181d (verificato)
const TEMI = { differenze: 'Differenze fra luoghi e momenti', correzione: "Correzione per l'ora", sensore: "Sensore dell'auto", luoghi: 'Luoghi e strade', modelli: 'Modelli a confronto' };
const SIMBOLO = { 'utilizzabile': ['●', 'buono'], 'provvisorio': ['◐', 'medio'], 'dati insufficienti': ['○', 'vuoto'], 'non identificabile': ['✕', 'vuoto'] };

/* ---------- grafici ---------- */
function tacche(a, b, n) {
  const g = (b - a) / (n + 1.5), p = 10 ** Math.floor(Math.log10(g)), s = ([1, 2, 5].find((k) => k * p >= g) ?? 10) * p, v = [];
  for (let i = Math.ceil(a / s - 1e-9); i * s <= b + s * 1e-9; i++) v.push(i * s || 0);
  return { s, v, t: (x) => num(x, Math.max(0, -Math.floor(Math.log10(s) + 1e-9))) };
}
const limiti = (v) => { const a = Math.min(...v), b = Math.max(...v); return b > a ? [a, b] : [a - 0.5, b + 0.5]; };
function segnaposto(k, x, y, r, o) {     // forma diversa per serie: l'identità non sta solo nel colore
  if (k === 1) return ns('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r, ...o });
  if (k === 2) return ns('path', { d: `M${x},${y - r * 1.4}L${x + r * 1.4},${y}L${x},${y + r * 1.4}L${x - r * 1.4},${y}Z`, ...o });
  return ns('circle', { cx: x, cy: y, r, ...o });
}

export function grafico(g, W) {
  // le giornate sono una sequenza nel tempo: restano in orizzontale, con le date all'italiana
  const date = g.x.categorie?.length > 1 && g.x.categorie.every((c) => /^\d{4}-\d\d-\d\d$/.test(c)), cat = date ? g.x.categorie.map((c) => c.split('-').reverse().join('/')) : g.x.categorie, corta = (c) => date ? c.slice(0, 5) : String(c);
  const S = g.serie.length, linee = g.serie.some((s) => s.tipo === 'linea');
  const tutti = g.serie.flatMap((s, k) => s.punti.filter((p) => p[0] != null && p[1] != null).map((p) => ({ s, k, p }))).sort((a, b) => a.p[0] - b.p[0] || a.k - b.k);
  const fig = el('figure', {}, el('h4', {}, g.titolo));
  if (!tutti.length) { fig.append(el('p', { class: 'nota' }, 'Nessun punto da mostrare.')); return fig; }
  const vy = tutti.flatMap(({ p }) => [p[1], p[2], p[3]].filter((v) => v != null)); if (g.zero) vy.push(0);
  let [a, b] = limiti(vy); { const m = (b - a) * 0.05; if (!g.zero || a < 0) a -= m; if (!g.zero || b > 0) b += m; }
  const largo = (t) => String(t).length * 6.7;
  let ty = tacche(a, b, 4);
  let sx = Math.max(...ty.v.map((v) => largo(ty.t(v)))) + 10;
  const passo = cat ? (W - sx - 8) / cat.length : 0;
  // etichette che non entrano affiancate: una riga per categoria, con l'etichetta sopra il segno
  const righe = cat && !date && !linee && cat.length <= 24 && (cat.length === 1 || passo < Math.max(S * 14, ...cat.map((c) => largo(c) + 6)));
  let H, X, Y, y0;
  const V = [], etichetta = (x, y, t, c) => { const m = largo(t) / 2; V.push(ns('text', { x: Math.min(Math.max(x, m + 1), W - m - 1), y, 'text-anchor': 'middle', ...(c ?? {}) }, t)); };
  if (righe) {
    const R = 24 + 14 * S; y0 = 6 + R * cat.length; H = y0 + 20; ty = tacche(a, b, W < 420 ? 4 : 7);
    X = (p) => 10 + (W - 20) * (p[1] - a) / (b - a); Y = (p, k) => 6 + R * p[0] + 24 + 14 * k;
    for (const v of ty.v) { const x = X([0, v]); V.push(ns('line', { class: v === 0 && g.zero ? 'zero' : 'asse', x1: x, x2: x, y1: 4, y2: y0 })); etichetta(x, H - 5, ty.t(v)); }
    const max = Math.floor((W - 12) / 6.7);
    cat.forEach((c, i) => { const t = String(c); V.push(ns('text', { class: 'cat', x: 4, y: 18 + R * i }, t.length > max ? `${t.slice(0, max - 1)}…` : t)); });
  } else {
    H = 200; y0 = H - 22;
    let [c, d] = cat ? [0, 1] : limiti(tutti.map(({ p }) => p[0])); { const m = (d - c) * 0.03; c -= m; d += m; }
    const lato = Math.min(14, passo / S);
    X = (p, k) => cat ? sx + passo * (p[0] + 0.5) + (linee ? 0 : (k - (S - 1) / 2) * lato) : sx + (W - sx - 6) * (p[0] - c) / (d - c);
    Y = (p) => y0 - (y0 - 8) * (p[1] - a) / (b - a);
    for (const v of ty.v) { const y = Y([0, v]); V.push(ns('line', { class: v === 0 && g.zero ? 'zero' : 'asse', x1: sx, x2: W, y1: y, y2: y }), ns('text', { x: sx - 6, y: y + 4, 'text-anchor': 'end' }, ty.t(v))); }
    if (cat) { const ogni = Math.max(1, Math.ceil(Math.max(...cat.map((x) => largo(corta(x)) + 8)) / passo)); cat.forEach((x, i) => { if (i % ogni === 0) etichetta(X([i], (S - 1) / 2), H - 5, corta(x)); }); }
    else { const tx = tacche(c, d, W < 420 ? 4 : 7); for (const v of tx.v) etichetta(X([v]), H - 5, tx.t(v)); }
  }
  const punto = (p, k) => `${X(p, k).toFixed(1)},${Y(p, k).toFixed(1)}`, M = [], fitti = tutti.length > 120;
  g.serie.forEach((s, k) => {
    const c = SERIE[k];
    if (s.tipo === 'linea') {
      const pezzi = [[]]; for (const p of s.punti) p[0] == null || p[1] == null ? pezzi.push([]) : pezzi.at(-1).push(p);
      for (const z of pezzi.filter((q) => q.length)) {
        const f = z.filter((p) => p[2] != null && p[3] != null);
        if (f.length > 1) V.push(ns('path', { d: `M${f.map((p) => punto([p[0], p[3]], k)).join('L')}L${[...f].reverse().map((p) => punto([p[0], p[2]], k)).join('L')}Z`, fill: c, opacity: 0.16 }));
        if (z.length > 1) V.push(ns('path', { d: `M${z.map((p) => punto(p, k)).join('L')}`, fill: 'none', stroke: c, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        else M.push(segnaposto(k, X(z[0], k), Y(z[0], k), 4, { fill: c }));
      }
    } else for (const p of s.punti) {
      if (p[0] == null || p[1] == null) continue;
      if (p[2] != null && p[3] != null) { const q = [p[0], p[2]], r = [p[0], p[3]]; V.push(ns('line', { x1: X(q, k), y1: Y(q, k), x2: X(r, k), y2: Y(r, k), stroke: c, 'stroke-width': 2, 'stroke-linecap': 'round' })); }
      M.push(segnaposto(k, X(p, k), Y(p, k), fitti ? 3 : 4.5, { fill: c, stroke: '#15181d', 'stroke-width': fitti ? 1 : 2, 'paint-order': 'stroke' }));
    }
  });
  const dy = decimali(tutti.flatMap(({ p }) => p.slice(1))), dx = decimali(tutti.map(({ p }) => p[0]));
  const alone = ns('circle', { r: 9, fill: 'none', stroke: '#e6e8eb', 'stroke-width': 2, visibility: 'hidden' });
  const dove = (p) => cat ? String(cat[p[0]] ?? p[0]) : `${g.x.nome} ${cifre(p[0], dx)}${g.x.unita ? ` ${g.x.unita}` : ''}`, u = g.y.unita ? ` ${g.y.unita}` : '';
  const leggi = el('p', { class: 'letto', 'aria-live': 'polite' }, 'Tocca il grafico per leggere un valore.');
  const svg = ns('svg', { class: 'g', viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': `${g.titolo}. ${con(g.y)} per ${con(g.x)}. Usa le frecce per scorrere i valori.` });
  svg.append(...V, ...M, alone);
  let ora = -1;
  const mostra = (i) => {
    ora = i; const { s, k, p } = tutti[i];
    alone.setAttribute('cx', X(p, k)); alone.setAttribute('cy', Y(p, k)); alone.setAttribute('visibility', 'visible');
    leggi.replaceChildren(el('b', {}, `${cifre(p[1], dy)}${u}`), p[2] != null && p[3] != null ? `, da ${cifre(p[2], dy)} a ${cifre(p[3], dy)}${u}` : '', ` · ${dove(p)}`, S > 1 ? ` · ${s.nome}` : '');
  };
  const tocca = (e) => {
    const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * H; let m = Infinity, i = 0;
    tutti.forEach(({ p, k }, j) => { const d = (X(p, k) - x) ** 2 + (Y(p, k) - y) ** 2; if (d < m) { m = d; i = j; } }); mostra(i);
  };
  svg.addEventListener('pointerdown', tocca); svg.addEventListener('pointermove', tocca);
  svg.addEventListener('keydown', (e) => { const v = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (v) { e.preventDefault(); mostra(Math.min(tutti.length - 1, Math.max(0, ora + v))); } });
  if (S > 1) fig.append(el('div', { class: 'chiave' }, ...g.serie.map((s, k) => { const i = ns('svg', { width: 18, height: 12, 'aria-hidden': 'true' }); i.append(s.tipo === 'linea' ? ns('line', { x1: 1, x2: 17, y1: 6, y2: 6, stroke: SERIE[k], 'stroke-width': 2 }) : segnaposto(k, 9, 6, 4, { fill: SERIE[k] })); return el('span', {}, i, s.nome); })));
  fig.append(leggi, el('p', { class: 'nomeasse' }, con(righe ? g.x : g.y)), svg, el('p', { class: 'nomeasse sotto' }, con(righe ? g.y : g.x)));
  if (g.nota) fig.append(el('p', { class: 'nota' }, g.nota));
  const int = tutti.some(({ p }) => p[2] != null);
  fig.append(pigro('Valori del grafico', () => [tabella({ titolo: g.titolo, colonne: [...(S > 1 ? ['Serie'] : []), con(g.x), con(g.y), ...(int ? ['Da', 'A'] : [])],
    righe: tutti.map(({ s, p }) => [...(S > 1 ? [s.nome] : []), cat ? String(cat[p[0]] ?? p[0]) : p[0], p[1], ...(int ? [p[2] ?? null, p[3] ?? null] : [])]) })]));
  return fig;
}

/* ---------- tabelle e schede ---------- */
export function tabella(t) {
  const n = t.colonne.map((_, i) => t.righe.some((r) => typeof r[i] === 'number')), d = t.colonne.map((_, i) => decimali(t.righe.map((r) => r[i])));
  return el('div', { class: t.righe.length > 15 ? 'tab lunga' : 'tab', tabindex: 0, role: 'region', 'aria-label': t.titolo }, el('table', {}, el('tr', {}, ...t.colonne.map((c, i) => el('th', n[i] ? { class: 'n' } : {}, c))),
    ...t.righe.map((r) => el('tr', {}, ...r.map((x, i) => el('td', n[i] ? { class: 'n' } : {}, cifre(x, d[i])))))));
}
// il contenuto si costruisce alla prima apertura: con molte schede la pagina resta leggera
function pigro(titolo, fa, classe = 'altro') {
  const d = el('details', { class: classe }, el('summary', {}, ...[titolo].flat()));
  d.addEventListener('toggle', () => { if (d.open && d.children.length === 1) d.append(...fa()); });
  return d;
}
function corpo(a, mappa) {
  const W = Math.min(720, innerWidth - 32) - 26, b = [el('p', { class: 'domanda' }, a.domanda)];
  if (a.stato === 'dati insufficienti') b.push(el('p', {}, a.sintesi)); else if (a.servono) b.push(el('p', { class: 'serve' }, el('b', {}, 'Che cosa manca: '), a.servono));
  if (a.mappa && Object.keys(a.mappa.valori ?? {}).length) b.push(el('button', { type: 'button', onclick: () => mappa(a.id) }, 'Vedi sulla mappa'));
  for (const g of a.grafici ?? []) b.push(grafico(g, W));
  for (const t of a.tabelle ?? []) b.push(el('h4', {}, t.titolo), t.righe.length ? tabella(t) : el('p', { class: 'nota' }, 'Nessuna riga.'), t.nota ? el('p', { class: 'nota' }, t.nota) : '');
  if (a.limiti?.length) b.push(el('h4', {}, 'Limiti'), el('ul', { class: 'limiti' }, ...a.limiti.map((x) => el('li', {}, x))));
  return [el('div', { class: 'corpo' }, ...b)];
}
function unaScheda(a, mappa) {
  const [s, c] = SIMBOLO[a.stato] ?? ['?', 'vuoto'], stato = el('span', { class: `stato ${c}` }, el('i', { 'aria-hidden': 'true' }, s), ` ${a.stato}`);
  if (a.stato === 'dati insufficienti') return pigro([el('b', {}, a.titolo), el('span', { class: 'sintesi' }, a.servono ?? ''), el('span', { class: 'meta' }, stato, el('span', {}, giornate(a.giornate)))], () => corpo(a, mappa), 'an attesa');
  return pigro([el('b', {}, a.titolo), el('span', { class: 'meta' }, stato, el('span', {}, giornate(a.giornate)), a.esplorativo ? el('span', { class: 'esplora' }, 'esplorativo') : null), el('span', { class: 'sintesi' }, a.sintesi)], () => corpo(a, mappa), 'an');
}
// le schede non dicono da quale modulo vengono: si riconosce dall'inizio dell'id; un id nuovo finisce in «Altre analisi», non sparisce
const PREFISSI = [[/^(differenz|giornate_|zone_)/, 'differenze'], [/^correzione/, 'correzione'], [/^sensore/, 'sensore'], [/^luoghi/, 'luoghi'], [/^(modelli|superfici|climatologia)/, 'modelli']];
const tema = (a) => TEMI[a.modulo ?? PREFISSI.find(([r]) => r.test(a.id))?.[1]] ?? 'Altre analisi';

export function paginaAnalisi(dove, schede, mappa) {
  const P = el('div', { class: 'pagina' }, el('h2', {}, 'Altre domande')); dove.replaceChildren(P);
  if (!schede?.length) { P.append(el('p', { class: 'nota' }, schede ? 'Nessuna analisi disponibile in questo aggiornamento.' : 'Questo pacchetto di dati è precedente alle analisi. Compariranno al prossimo aggiornamento.')); return; }
  const pronte = schede.filter((a) => a.stato !== 'dati insufficienti'), attesa = schede.filter((a) => a.stato === 'dati insufficienti');
  if (!pronte.length) P.append(el('p', { class: 'nota' }, 'Nessuna domanda ha ancora abbastanza giornate per una risposta. Le risposte compariranno qui da sole.'));
  else P.append(el('p', { class: 'nota' }, `Tocca una scheda per aprirla.${pronte.some((a) => a.esplorativo) ? ' «Esplorativo» indica un indizio trovato cercando fra molte possibilità: va confermato con giornate nuove.' : ''}`));
  for (const t of [...Object.values(TEMI), 'Altre analisi']) { const q = pronte.filter((a) => tema(a) === t); if (q.length) P.append(el('h3', {}, t), ...q.map((a) => unaScheda(a, mappa))); }
  if (attesa.length) P.append(el('h3', {}, `In attesa di dati (${attesa.length})`), ...attesa.map((a) => unaScheda(a, mappa)));
}

/* ---------- fascia di calore ----------
   Da lontano una fascia larga poche centinaia di metri diventa un filo illeggibile: qui la si allarga a `raggio` caselle dello schermo, qualunque sia la distanza.
   Q: [x, y, valore, opacità] in caselle. Ritorna per ogni casella il valore (media pesata dei vicini) e l'opacità (piena al centro, sfumata al bordo). */
export function fascia(Q, L, H, raggio) {
  const n = new Float32Array(L * H), s = new Float32Array(L * H), o = new Float32Array(L * H), d = new Float32Array(L * H).fill(1e6);
  for (const [x, y, v, a] of Q) { const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= L || j >= H) continue; const k = j * L + i; n[k]++; s[k] += v; o[k] += a; d[k] = 0; }
  for (let k = 0; k < n.length; k++) if (n[k]) { s[k] /= n[k]; o[k] /= n[k]; n[k] = 1; }      // ogni casella conta uno, non quante celle contiene
  // distanza dal centro della fascia, in due passate
  for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < L; x++, k++) { let m = d[k]; if (x) m = Math.min(m, d[k - 1] + 1); if (y) { m = Math.min(m, d[k - L] + 1); if (x) m = Math.min(m, d[k - L - 1] + 1.414); if (x < L - 1) m = Math.min(m, d[k - L + 1] + 1.414); } d[k] = m; }
  for (let y = H - 1, k = L * H - 1; y >= 0; y--) for (let x = L - 1; x >= 0; x--, k--) { let m = d[k]; if (x < L - 1) m = Math.min(m, d[k + 1] + 1); if (y < H - 1) { m = Math.min(m, d[k + L] + 1); if (x < L - 1) m = Math.min(m, d[k + L + 1] + 1.414); if (x) m = Math.min(m, d[k + L - 1] + 1.414); } d[k] = m; }
  const R = Math.ceil(raggio * 1.5), g = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-2 * ((i - R) / raggio) ** 2));
  const sfuma = (a) => { const b = new Float32Array(L * H), c = new Float32Array(L * H);
    for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < L; x++, k++) if (a[k]) for (let i = Math.max(-R, -x); i <= Math.min(R, L - 1 - x); i++) b[k + i] += a[k] * g[i + R];
    for (let y = 0, k = 0; y < H; y++) for (let x = 0; x < L; x++, k++) if (b[k]) for (let i = Math.max(-R, -y); i <= Math.min(R, H - 1 - y); i++) c[k + i * L] += b[k] * g[i + R];
    return c; };
  const N = sfuma(n), S = sfuma(s), O = sfuma(o), bordo = 0.45 * raggio;
  for (let k = 0; k < n.length; k++) { const q = Math.min(1, Math.max(0, (raggio - d[k]) / bordo)); N[k] = N[k] && q ? (S[k] /= N[k], O[k] / N[k] * q * q * (3 - 2 * q)) : 0; }
  return { valore: S, opacita: N };
}
