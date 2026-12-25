// Atlante microclimatico. L'unico dato che lascia il dispositivo è la registrazione avviata a mano, verso il Mac di casa.
import * as maplibregl from './vendor/maplibre-gl.mjs';
import * as registra from './registra.js?v=9429492ffd';
import { el, ns, num, segno, paginaAnalisi } from './analisi.js?v=9e75d0036b';
maplibregl.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href);

const $ = (s) => document.querySelector(s);
const ora = (s) => new Date(s * 1000).toLocaleString('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const media = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/* ---------- accesso ---------- */
const idb = (fn) => new Promise((ok, no) => {
  const r = indexedDB.open('atlante', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('k');
  r.onerror = () => no(r.error);
  r.onsuccess = () => { const q = fn(r.result.transaction('k', 'readwrite').objectStore('k')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); };
});
async function deriva(pw, sale, iter) {
  const b = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sale, iterations: iter }, b, 256);
}
async function decifra(buf, bit) {
  const k = await crypto.subtle.importKey('raw', bit, 'AES-GCM', false, ['decrypt']);
  const chiaro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(24, 36) }, k, buf.slice(36));
  return new Response(new Blob([chiaro]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
/* La password si chiede una volta sola. Sta in due memorie del dispositivo: se il telefono ne svuota una resta l'altra. Non si cancella mai da sola. */
async function ricordata() {
  const a = await idb((s) => s.get('pw')).catch(() => null); let b = null; try { b = localStorage.getItem('atlante-pw'); } catch { /* memoria negata */ }
  const p = a || b; if (p && !(a && b)) await ricorda(p); return p;
}
async function ricorda(p) {
  await idb((s) => s.put(p, 'pw')).catch(() => {}); try { localStorage.setItem('atlante-pw', p); } catch { /* resta IndexedDB */ }
  navigator.storage?.persist?.().catch(() => {});
}
async function prendi(f) { for (let i = 0; i < 3; i++) { if (i) await new Promise((ok) => setTimeout(ok, 1500 * i)); const r = await fetch(f, { cache: 'no-cache' }).catch(() => null); if (r?.ok) { const b = await r.arrayBuffer().catch(() => null); if (b) return b; } else if (r?.status === 404 && f === 'dati.json') return null; } return null; }
function senzaDati() {      // rete o sito assenti: non è un problema di password, quindi non la si chiede
  document.body.append(el('div', { id: 'assenti', role: 'alert' }, el('p', {}, "Non riesco a scaricare i dati. La password non c'entra: controlla la rete e riprova."), el('button', { type: 'button', onclick: () => location.reload() }, 'Riprova')));
}
async function avvio() {
  const buf = await prendi('dati.bin');
  if (!buf) { const j = await prendi('dati.json'); return j ? parti(JSON.parse(new TextDecoder().decode(j))) : senzaDati(); }
  if (new TextDecoder().decode(buf.slice(0, 4)) !== 'ATL1') return senzaDati();
  const sale = new Uint8Array(buf.slice(4, 20)), iter = new DataView(buf).getUint32(20);
  // il sale cambia a ogni pubblicazione: serve la password, non la chiave. Un errore della pagina non deve sembrare una password sbagliata
  const nota = await ricordata(); let dati = null;
  if (nota) try { dati = await decifra(buf, await deriva(nota, sale, iter)); } catch { $('#esito').textContent = 'La password è cambiata: inserisci quella nuova.'; }
  if (dati) return parti(dati);
  $('#accesso').hidden = false;
  $('#accesso').onsubmit = async (e) => {
    e.preventDefault(); $('#esito').textContent = 'Apro…';
    let d; try { d = await decifra(buf, await deriva($('#pw').value, sale, iter)); } catch { $('#esito').textContent = 'Password errata.'; return; }
    await ricorda($('#pw').value);
    $('#pw').value = ''; $('#accesso').hidden = true; parti(d);
  };
}

/* ---------- livelli ---------- */
const POCHE = 5;      // giornate sotto cui un tratto è disegnato sottile; ipotesi da confermare, la stessa soglia della nota «poche giornate»
const BLU = ['#0f4a96', '#1b64be', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'];
const ARANCIO = ['#7a2f08', '#b04a12', '#e76624', '#f08d57', '#f6b48f', '#fbdccb'];
const DIV = ['#338ced', '#2a6bb0', '#2f4d6d', '#4a4a4a', '#70403f', '#b04f50', '#eb6263'];
// righe passaggi: 0 tratto 1 sessione 2 verso 3 t 4 temp 5 comune 6 anomalia 7 inc 8 km/h 9 luce 10 el 11 min_da_sole 12 qualità 13 copertura
const LIV = {
  temp: { nome: 'Temperatura riportata', u: '°C', col: 4, una: true, scala: BLU, nota: 'Valore del veicolo, ognuno al suo orario.' },
  comune: { nome: "Temperatura all'ora comune", u: '°C', col: 5, una: true, scala: BLU, nota: "Stima: riportata all'ora centrale della sessione." },
  rel: { nome: 'Più freddo o più caldo del resto del viaggio', u: '°C', col: 14, scala: DIV, div: true, nota: "Ora comune meno mediana della stessa sessione. Dipende anche dalle strade percorse." },
  anom: { nome: 'Scarto dal riferimento meteo', u: '°C', col: 6, scala: DIV, div: true, nota: 'Auto meno stazione osservata, stesso istante. Contiene anche dislivello ed errore del sensore.' },
  vel: { nome: 'Velocità', u: 'km/h', col: 8, d: 0, scala: ARANCIO, nota: 'Media dei passaggi.' },
  acc: { nome: 'Accelerazione', u: 'm/s²', din: 3, scala: ARANCIO }, dec: { nome: 'Decelerazione', u: 'm/s²', din: 4, scala: ARANCIO },
  sin: { nome: 'Curva a sinistra', u: 'm/s²', din: 5, scala: ARANCIO }, des: { nome: 'Curva a destra', u: 'm/s²', din: 6, scala: ARANCIO },
  quota: { nome: 'Quota', u: 'm', tr: 'quota', d: 0, scala: BLU, nota: 'Modello del terreno a circa 30 m, non misurata dal viaggio.' },
  pend: { nome: 'Pendenza', u: '%', tr: 'pend', scala: DIV, div: true, nota: 'Dal modello del terreno, nel verso di OpenStreetMap. Ponti e gallerie esclusi.' },
};
let D, mappa, scelto = { liv: 'rel', ses: '', fascia: '', regime: '', stagione: '', verso: '', dubbi: true }, valori = new Map(), cursore;
const STAG = { inverno: [12, 1, 2], primavera: [3, 4, 5], estate: [6, 7, 8], autunno: [9, 10, 11] };

function filtrate() {
  return D.sessioni.map((s, i) => ({ s, i })).filter(({ s, i }) => (scelto.ses === '' || i === +scelto.ses) && (!scelto.fascia || s.fascia === scelto.fascia)
    && (!scelto.regime || s.contesto.regime === scelto.regime) && (!scelto.stagione || STAG[scelto.stagione].includes(s.mese))).map((x) => x.i);
}
function calcola() {
  const L = LIV[scelto.liv]; valori = new Map(); let giorni = new Set();
  if (L.an) for (const [i, v] of Object.entries(L.an.valori)) { if (v != null && D.tratti[i]) { const g = L.an.supporto?.[i]; valori.set(+i, { v, g, poco: g != null && g < POCHE }); } }
  else if (L.tr) D.tratti.forEach((t, i) => t[L.tr] != null && valori.set(i, { v: t[L.tr], n: 1 }));
  else if (L.din) {
    const per = Map.groupBy ? Map.groupBy(D.dinamica, (r) => r[0]) : raggruppa(D.dinamica, (r) => r[0]);
    for (const [i, r] of per) valori.set(i, { v: media(r.map((x) => x[L.din])), n: r.length });
  } else {
    const ok = new Set(filtrate());
    const buone = D.passaggi.filter((r) => ok.has(r[1]) && r[L.col] != null && (!scelto.verso || r[2] === +scelto.verso) && (!scelto.dubbi || !(r[12] & D.maschera)));
    for (const [i, r] of raggruppa(buone, (x) => x[0])) {
      // prima la media nella giornata, poi fra giornate: ripassare non aumenta il peso
      const g = [...raggruppa(r, (x) => D.sessioni[x[1]].giorno).entries()];
      g.forEach(([d]) => giorni.add(d));
      valori.set(i, { v: media(g.map(([, q]) => media(q.map((x) => x[L.col])))), n: r.length, g: g.length });
    }
  }
  return giorni.size;
}
const raggruppa = (a, f) => { const m = new Map(); for (const x of a) { const k = f(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return m; };

function disegna() {
  const L = LIV[scelto.liv];
  if (L.una && scelto.ses === '') { scelto.ses = String(D.sessioni.length - 1); $('#sessione').value = scelto.ses; }
  applicabili(L);
  const giorni = calcola(), v = [...valori.values()].map((x) => x.v).sort((a, b) => a - b);
  let a = v[Math.floor(v.length * 0.02)] ?? 0, b = v[Math.ceil(v.length * 0.98) - 1] ?? 1;
  if (L.div) { b = Math.max(Math.abs(a), Math.abs(b), L.an && L.u !== '°C' ? 1e-6 : 0.5); a = -b; } else if (b - a < (L.an ? 1e-6 : 1)) { const m = (a + b) / 2; a = m - 0.5; b = m + 0.5; }
  const rampa = L.scala.flatMap((c, i) => [a + (b - a) * i / (L.scala.length - 1), c]);
  if (mappa?.getSource('tratti')) {
    mappa.getSource('tratti').setData({ type: 'FeatureCollection', features: D.tratti.map((t, i) => ({ type: 'Feature', id: i, geometry: { type: 'LineString', coordinates: t.g }, properties: { v: valori.get(i)?.v ?? null, poco: valori.get(i)?.poco ? 1 : L.an && !valori.has(i) ? 2 : 0 } })) });
    mappa.setPaintProperty('valori', 'line-color', ['case', ['==', ['get', 'v'], null], 'rgba(130,136,145,.35)', ['interpolate', ['linear'], ['to-number', ['get', 'v']], ...rampa]]);
  }
  const leg = $('#legenda'); leg.replaceChildren(el('b', {}, `${L.nome} (${L.u})`));
  if (!v.length) { leg.append(el('p', {}, L.din ? 'Nessuna registrazione iPhone convalidata.' : 'Nessun dato con questi filtri.')); return; }
  const f = L.div ? segno : num, d = L.d ?? (!L.an ? 1 : v.every(Number.isInteger) || b >= 100 ? 0 : b < 1 ? 2 : 1), c = (a + b) / 2;
  leg.append(el('div', { class: 'barra', style: `background:linear-gradient(90deg,${L.scala.join(',')})` }), el('div', { class: 'tacche' }, el('span', {}, f(a, d)), el('span', {}, f(c, d || Number.isInteger(c) || b >= 100 ? d : 1)), el('span', {}, f(b, d))));
  if (L.an) {
    const g = [...valori.values()].map((x) => x.g).filter((x) => x != null), p = [...valori.values()].filter((x) => x.poco).length;
    leg.append(el('p', {}, `${L.stato === 'utilizzabile' ? '' : `Risultato ${L.stato}. `}${valori.size} tratti${g.length ? `, ${Math.min(...g) === Math.max(...g) ? '' : `da ${Math.min(...g)} a `}${Math.max(...g)} giornate ciascuno` : ''}.`),
      p ? el('p', { class: 'sottili' }, `Linea sottile: meno di ${POCHE} giornate (${p} tratti).`) : '', el('details', { class: 'altro' }, el('summary', {}, 'Che cosa mostra'), el('p', {}, L.nota ?? ''), el('p', {}, 'Filo grigio: nessun valore. Sessione e filtri non si applicano.')));
    return;
  }
  leg.append(el('p', {}, (L.nota ?? '95° percentile per tratto, banda 0-1 Hz, media dei passaggi.') + (L.tr || L.din ? '' : ` ${valori.size} tratti, ${giorni} ${giorni === 1 ? 'giornata' : 'giornate'}.${giorni < 5 && !L.una ? ' Poche giornate: solo indicativo.' : ''}`)));
  if (!L.tr) leg.append(el('p', {}, 'Grigio: nessun valore utilizzabile.'));
}

// una mappa già calcolata su tutte le giornate non si può filtrare qui: i comandi si spengono invece di fingere un effetto
function applicabili(L) {
  const fisso = !!(L.an || L.tr || L.din);
  $('#sessione').disabled = fisso; $('#sessione').value = fisso ? '' : scelto.ses;
  document.querySelectorAll('#filtri select, #filtri input').forEach((x) => x.disabled = fisso);
  const n = $('#nofiltri'); if (n) n.hidden = !fisso;
}
function apriLivello(id) { scelto.liv = `analisi:${id}`; $('#livello').value = scelto.liv; $('#scheda').hidden = true; disegna(); vista('mappa'); }

const LUCE = ['sole (senza nuvole)', 'notte', 'ombra del rilievo'];
function scheda(i) {
  const t = D.tratti[i], r = D.passaggi.filter((x) => x[0] === i).sort((a, b) => b[3] - a[3]), q = valori.get(i), L = LIV[scelto.liv];
  const dl = el('dl'), riga = (a, b) => dl.append(el('dt', {}, a), el('dd', {}, b));
  if (q) riga(L.nome, `${(L.div ? segno : num)(q.v, L.d ?? (L.an ? 2 : 1))} ${L.u}`); if (L.an && q?.g != null) riga('Giornate dietro questo valore', q.g < POCHE ? `${q.g}, poche` : String(q.g));
  riga('Quota del terreno', `${num(t.quota, 0)} m`); if (t.pend != null) riga('Pendenza', `${segno(t.pend)} %`);
  riga('Lunghezza', `${num(t.lung, 0)} m`); riga('Passaggi / giornate', `${r.length} / ${new Set(r.map((x) => D.sessioni[x[1]].giorno)).size}`);
  riga('Risoluzione termica effettiva', 'non ancora determinata');
  const tab = el('table', {}, el('tr', {}, ...['Quando', '°C', 'Ora comune', 'km/h', 'Luce', 'Note'].map((x) => el('th', {}, x))));
  for (const x of r.slice(0, 30)) tab.append(el('tr', {}, el('td', {}, ora(x[3])), el('td', {}, num(x[4])), el('td', {}, x[5] == null ? 'n.d.' : `${num(x[5])} ± ${num(x[7])}`), el('td', {}, num(x[8], 0)),
    el('td', {}, LUCE[x[9]]), el('td', {}, D.nomiQ.filter((_, k) => x[12] >> k & 1).join(', '))));
  $('#scheda').replaceChildren(el('button', { class: 'chiudi', type: 'button', onclick: () => $('#scheda').hidden = true }, 'Chiudi'), el('h2', {}, t.nome || 'Strada senza nome'),
    el('p', { class: 'nota' }, [t.zona ? `Zona: ${D.zone[t.zona].nome}.` : 'Fuori dalle zone di confronto.', t.ponte ? 'Ponte.' : '', t.galleria ? 'Galleria.' : ''].join(' ')), dl, el('div', { class: 'tab' }, tab),
    el('p', { class: 'nota' }, '± riguarda solo la correzione temporale (1 sigma), non il sensore.'));
  $('#scheda').hidden = false; $('#scheda').scrollTop = 0;
}

async function creaMappa() {
  let stile = { version: 8, sources: {}, layers: [{ id: 'fondo', type: 'background', paint: { 'background-color': '#0b0d10' } }] };
  try { const r = await fetch('https://tiles.openfreemap.org/styles/dark', { signal: AbortSignal.timeout(8000) }); if (r.ok) stile = await r.json(); } catch { /* senza sfondo i tratti restano leggibili */ }
  const cc = D.tratti.length ? D.tratti.flatMap((t) => t.g) : Object.values(D.zone).flatMap((z) => z.confine.flat());
  const lim = cc.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [180, 90, -180, -90]);
  mappa = new maplibregl.Map({ container: 'mappa', style: stile, bounds: lim, fitBoundsOptions: { padding: { top: 120, bottom: 150, left: 30, right: 30 } }, maxPitch: 75, attributionControl: { compact: true, customAttribution: 'Rilievo: Terrain Tiles (Mapzen, AWS)' } });
  mappa.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  await new Promise((ok) => mappa.once('style.load', ok));
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  const dem = { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13 };
  mappa.addSource('dem', dem); mappa.addSource('dem2', dem);
  const primaEtichetta = mappa.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  mappa.addLayer({ id: 'ombre', type: 'hillshade', source: 'dem2', paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#000', 'hillshade-highlight-color': '#7d8896', 'hillshade-accent-color': '#000' } }, primaEtichetta);
  mappa.addSource('zone', { type: 'geojson', data: { type: 'FeatureCollection', features: Object.values(D.zone).map((z) => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: z.confine } })) } });
  mappa.addLayer({ id: 'zone', type: 'line', source: 'zone', paint: { 'line-color': '#a3a9b2', 'line-width': 1, 'line-dasharray': [3, 3], 'line-opacity': 0.6 } });
  mappa.addSource('tratti', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const spesso = (w) => ['match', ['get', 'poco'], 1, w * 0.4, 2, w * 0.15, w], largo = (k) => ['interpolate', ['linear'], ['zoom'], 10, spesso(3 * k), 14, spesso(7 * k), 17, spesso(16 * k)];
  mappa.addLayer({ id: 'bordo', type: 'line', source: 'tratti', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#000', 'line-width': largo(1.45) } });
  mappa.addLayer({ id: 'valori', type: 'line', source: 'tratti', paint: { 'line-width': largo(1), 'line-color': '#888' } });
  mappa.on('click', (e) => { const r = 14, f = mappa.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['valori'] })[0]; f ? scheda(f.id) : $('#scheda').hidden = true; });
  $('#b3d').onclick = () => {
    const su = $('#b3d').getAttribute('aria-pressed') !== 'true'; $('#b3d').setAttribute('aria-pressed', su);
    mappa.setTerrain(su ? { source: 'dem', exaggeration: 1 } : null); mappa.easeTo({ pitch: su ? 62 : 0, bearing: su ? -25 : 0, duration: 800 });
  };
  disegna();
}

/* ---------- viaggi ---------- */
const LARGO = () => Math.min(720, innerWidth - 32);      // un'unità del disegno = un pixel: il testo resta leggibile
function grafico(p, serie, colore, unita, dec, suCursore) {
  const W = LARGO(), H = 130, sx = 38, y0 = H - 18, v = p[serie], buoni = v.filter((x) => x != null);
  if (!buoni.length) return null;
  let a = Math.min(...buoni), b = Math.max(...buoni); if (b - a < 2) { const m = (a + b) / 2; a = m - 1; b = m + 1; }
  const fine = p.s.at(-1) || 1, X = (s) => sx + (W - sx - 8) * s / fine, Y = (q) => y0 - (y0 - 10) * (q - a) / (b - a);
  let d = ''; v.forEach((q, i) => { if (q != null) d += `${i && v[i - 1] != null && p.tronco[i] === p.tronco[i - 1] ? 'L' : 'M'}${X(p.s[i]).toFixed(1)},${Y(q).toFixed(1)}`; });
  const g = ns('svg', { class: 'g', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${serie} lungo il percorso, da ${num(a, dec)} a ${num(b, dec)} ${unita}` });
  for (const q of [a, b]) g.append(ns('line', { class: 'asse', x1: sx, x2: W - 8, y1: Y(q), y2: Y(q) }), ns('text', { x: sx - 5, y: Y(q) + 4, 'text-anchor': 'end' }, num(q, dec)));
  g.append(ns('text', { x: sx, y: H - 3 }, '0 km'), ns('text', { x: W - 8, y: H - 3, 'text-anchor': 'end' }, `${num(fine / 1000)} km`), ns('path', { d, fill: 'none', stroke: colore, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  const l = ns('line', { stroke: '#e6e8eb', 'stroke-width': 1, y1: 6, y2: y0, visibility: 'hidden' }); g.append(l);
  const muovi = (e) => { const r = g.getBoundingClientRect(), s = ((e.clientX - r.left) / r.width * W - sx) / (W - sx - 8) * fine; let i = p.s.findIndex((x) => x >= s); suCursore(i < 0 ? p.s.length - 1 : i); };
  g.addEventListener('pointermove', muovi); g.addEventListener('pointerdown', muovi);
  g.cursore = (i) => { l.setAttribute('x1', X(p.s[i])); l.setAttribute('x2', X(p.s[i])); l.setAttribute('visibility', 'visible'); };
  return g;
}
function paginaViaggi() {
  const P = el('div', { class: 'pagina' }, el('h2', {}, 'Viaggi')); $('#v-viaggi').replaceChildren(P);
  if (!D.viaggi.length) { P.append(el('p', { class: 'nota' }, 'Nessun viaggio registrato. Compariranno qui da soli dopo il primo viaggio con la Tesla.')); return; }
  for (const v of [...D.viaggi].reverse()) P.append(el('button', { class: 'voce', type: 'button', onclick: () => unViaggio(v) }, v.etichetta,
    el('small', {}, `${num(v.km)} km, ${num(v.minuti, 0)} min${v.buchi ? `, ${v.buchi} interruzioni` : ''}`)));
}
function unViaggio(v) {
  const p = v.profilo, P = el('div', { class: 'pagina' }, el('button', { type: 'button', onclick: paginaViaggi }, 'Tutti i viaggi'), el('h2', { style: 'margin-top:14px' }, v.etichetta)); $('#v-viaggi').replaceChildren(P); $('#v-viaggi').scrollTop = 0;
  const let_ = el('div', { class: 'lettura', 'aria-live': 'off' }, 'Tocca un grafico per leggere i valori e vedere il punto sulla mappa.');
  let g = [], play;
  const cur = (i) => {
    g.forEach((x) => x.cursore(i));
    let_.textContent = `${ora(p.t[i]).slice(-5)} · ${num(p.s[i] / 1000)} km · ${num(p.temp[i])} °C · ${num(p.v[i], 0)} km/h · ${num(p.quota?.[i], 0)} m`;
    cursore ??= new maplibregl.Marker({ element: el('div', { class: 'cursore' }) }).setLngLat([p.lon[i], p.lat[i]]).addTo(mappa); cursore.setLngLat([p.lon[i], p.lat[i]]);
    slider.value = i;
  };
  const slider = el('input', { type: 'range', min: 0, max: (p.s?.length ?? 1) - 1, value: 0, 'aria-label': 'Posizione nel viaggio', style: 'flex:1', oninput: (e) => cur(+e.target.value) });
  const b = el('button', { type: 'button', onclick: () => { if (play) { clearInterval(play); play = null; b.textContent = 'Riproduci'; return; } b.textContent = 'Ferma'; if (+slider.value >= +slider.max) slider.value = 0;
    play = setInterval(() => { if (+slider.value >= +slider.max || !b.isConnected) { clearInterval(play); play = null; b.textContent = 'Riproduci'; } else cur(+slider.value + 1); }, 120); } }, 'Riproduci');
  P.append(let_);
  if (p.s) for (const [k, t, c, u, d] of [['temp', 'Temperatura riportata dal veicolo (°C)', '#338ced', '°C', 1], ['quota', 'Quota del terreno (m)', '#00a888', 'm', 0], ['v', 'Velocità (km/h)', '#e76624', 'km/h', 0]]) {
    const x = p[k] && grafico(p, k, c, u, d, cur); if (x) { g.push(x); P.append(el('h3', {}, t), x); } }
  P.append(el('div', { style: 'display:flex;gap:12px;align-items:center' }, b, slider), !v.sessioni.length ? el('p', { class: 'nota' }, 'Viaggio fuori dalle strade mappate: le misure sono conservate, ma non entrano nella mappa e nelle analisi.') : el('p', {}, el('button', { type: 'button', onclick: () => {
    if (LIV[scelto.liv].an) { scelto.liv = 'rel'; $('#livello').value = 'rel'; }
    scelto.ses = String(D.sessioni.findIndex((s) => s.id === v.sessioni[0])); $('#sessione').value = scelto.ses; disegna(); vista('mappa');
    if (p.lon) mappa.fitBounds([[Math.min(...p.lon), Math.min(...p.lat)], [Math.max(...p.lon), Math.max(...p.lat)]], { padding: 90 }); } }, 'Vedi sulla mappa')));
  const dl = el('dl'), r = (a, b_) => dl.append(el('dt', {}, a), el('dd', {}, b_));
  r('Eventi ricevuti', String(v.eventi)); r('Intervallo mediano', `${num(v.intervallo_mediano_s)} s`); r('Variazioni di temperatura', String(v.variazioni_temp)); r('Interruzioni', String(v.buchi));
  r('Distanza GPS / velocità', num(v.rapporto_gps_velocita, 2)); r('Percorso riconosciuto sulla rete', `${num(v.agganciati * 100, 0)} %`);
  P.append(el('h3', {}, 'Qualità della raccolta'), dl);
  for (const id of v.sessioni) { const s = D.sessioni.find((x) => x.id === id), c = s.correzione; P.append(el('p', { class: 'nota' }, `Sessione delle ${s.ora}, ${s.fascia}, ${s.contesto.regime}. ` + (c.applicata ? `Ora comune: correzione fino a ${num(c.correzione_max)} °C da ${c.baseline}.` : `Ora comune non calcolata: ${c.motivo}.`)
    + (c.disaccordo_c != null ? ` Tratti ripercorsi e stazione differiscono di ${num(c.disaccordo_c)} °C.` : ''))); }
}

/* ---------- confronto ---------- */
function paginaConfronto() {
  const c = D.confronto, e = c.principale, P = el('div', { class: 'pagina' }, el('h2', {}, 'San Raffaele bassa e Gassino')); $('#confronto').replaceChildren(P);
  P.append(el('p', { class: 'nota' }, c.definizione));
  if (e.delta == null) P.append(el('p', { class: 'grande', style: 'font-size:26px' }, e.giornate ? 'Dati insufficienti' : 'Nessun dato ancora'), el('p', {}, `Giornate utili: ${e.giornate}. Ne servono almeno ${e.servono} per una prima stima e 10 per una conclusione.`));
  else {
    P.append(el('p', { class: 'grande' }, `${segno(e.delta)} °C`), el('p', {}, e.stato.length > 12 ? `${e.stato[0].toUpperCase()}${e.stato.slice(1)}.` : `Nei tratti osservati e in queste condizioni, San Raffaele bassa è in media ${e.stato} di Gassino.`));
    const dl = el('dl'), r = (a, b) => dl.append(el('dt', {}, a), el('dd', {}, b));
    r('Intervallo al 95%', `da ${segno(e.ic95[0])} a ${segno(e.ic95[1])} °C`); r('Giornate (efficaci)', `${e.giornate} (${num(e.giornate_efficaci)})`); r('Variabilità fra giornate', `${num(e.dispersione_giorni)} °C`);
    r('San Raffaele visitata per prima', `${num(e.quota_sessioni_A_prima * 100, 0)} % delle sessioni`); P.append(dl, puntiGiorni(c.sessioni, e));
  }
  const A = el('details', { class: 'altro' }, el('summary', {}, 'Dettagli del confronto')); P.append(A);
  if (Object.keys(c.varianti).length) A.append(el('h3', {}, 'Quanto dipende dalle scelte'), tabStime(c.varianti));
  for (const [k, t] of [['fascia', 'Per momento della giornata'], ['regime', 'Per condizioni meteo']]) if (c.strati[k]) A.append(el('h3', {}, t), tabStime(c.strati[k]));
  if (c.sessioni.length) A.append(el('h3', {}, 'Sessioni usate'), el('div', { class: 'tab' }, el('table', {}, el('tr', {}, ...['Giorno', 'Ora', 'Momento', 'Meteo', 'Δ °C', 'Tratti'].map((x) => el('th', {}, x))),
    ...[...c.sessioni].reverse().map((s) => el('tr', {}, ...[s.giorno.split('-').reverse().join('/'), s.ora, s.fascia, s.regime, segno(s.delta), s.tratti.join(' / ')].map((x) => el('td', {}, x)))))));
  A.append(el('h3', {}, 'Che cosa si confronta')); for (const z of Object.values(D.zone)) A.append(el('p', { class: 'nota' }, `${z.nome}: ${z.definizione}.`));
  A.append(el('p', { class: 'nota' }, "La differenza riguarda l'aria lungo le strade percorse, come la riporta l'auto. Non è la temperatura di giardini o case, e non è una normale climatica."));
}
const tabStime = (o) => el('div', { class: 'tab' }, el('table', {}, el('tr', {}, ...['', 'Δ °C', 'Intervallo 95%', 'Giornate'].map((x) => el('th', {}, x))), ...Object.entries(o).map(([k, s]) => el('tr', {}, el('td', {}, k), el('td', {}, s.delta == null ? 'pochi dati' : segno(s.delta)), el('td', {}, s.ic95 ? `${segno(s.ic95[0])} / ${segno(s.ic95[1])}` : ''), el('td', {}, String(s.giornate))))));
function puntiGiorni(ses, e) {
  const W = LARGO(), g = [...raggruppa(ses, (s) => s.giorno)].map(([d, q]) => [d, media(q.map((x) => x.delta))]).sort((a, b) => a[0] < b[0] ? -1 : 1), H = 190, m = Math.max(...g.map((x) => Math.abs(x[1])), Math.abs(e.ic95[0]), Math.abs(e.ic95[1]), 1) * 1.1;
  const X = (i) => 48 + (W - 64) * (i + 0.5) / g.length, Y = (v) => 85 - v / m * 75, d8 = (d) => d.split('-').reverse().join('/');
  const s = ns('svg', { class: 'g', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Differenza per giornata' });
  s.append(ns('rect', { x: 44, width: W - 52, y: Y(e.ic95[1]), height: Y(e.ic95[0]) - Y(e.ic95[1]), fill: '#338ced', opacity: 0.22 }));
  for (const v of [m / 1.1, 0, -m / 1.1]) s.append(ns('line', { class: v ? 'asse' : 'zero', x1: 44, x2: W - 8, y1: Y(v), y2: Y(v) }), ns('text', { x: 38, y: Y(v) + 4, 'text-anchor': 'end' }, v ? segno(v) : '0'));
  s.append(ns('line', { x1: 44, x2: W - 8, y1: Y(e.delta), y2: Y(e.delta), stroke: '#338ced', 'stroke-width': 2 }));
  g.forEach(([d, v], i) => { const c = ns('circle', { cx: X(i), cy: Y(v), r: 5, fill: '#e6e8eb', stroke: '#000', 'stroke-width': 2 }); c.append(ns('title', {}, `${d8(d)}: ${segno(v)} °C`)); s.append(c); });
  s.append(ns('text', { x: 48, y: H - 6 }, d8(g[0][0])), ns('text', { x: W - 8, y: H - 6, 'text-anchor': 'end' }, d8(g.at(-1)[0])));
  return el('div', {}, el('h3', {}, 'Una giornata, un punto'), s, el('p', { class: 'nota' }, 'Linea: media. Fascia: intervallo al 95%. Sotto lo zero San Raffaele bassa è più fredda.'));
}

/* ---------- qualità ---------- */
function paginaQualita() {
  const s = D.stato, P = el('div', { class: 'pagina' }, el('h2', {}, 'Qualità e stato')); $('#v-qualita').replaceChildren(P);
  P.append(el('p', { class: 'nota' }, `Aggiornato il ${ora(D.generato / 1000)}. Versione ${D.versione}, rete stradale ${D.rete}.`));
  if (s.avvisi.length) P.append(el('ul', { class: 'avvisi' }, ...s.avvisi.map((x) => el('li', {}, x))));
  const dl = el('dl'), r = (a, b) => dl.append(el('dt', {}, a), el('dd', {}, b)), h = (x) => x == null ? 'mai' : `${num(x)} ore`;
  r('Eventi Tesla', s.eventi_tesla.toLocaleString('it-IT')); r("Dall'ultimo evento Tesla", h(s.ore_da_ultimo_evento)); r("Dall'ultima osservazione METAR", h(s.ore_da_ultimo_metar)); r('Stazioni ARPA importate', s.stazioni_arpa.length ? s.stazioni_arpa.join(', ') : 'nessuna');
  r('Sessioni senza riferimento meteo', String(s.sessioni_provvisorie ?? 0)); r('Letture Tesla del mese', `${s.letture_mese ?? 0} su ${s.letture_massimo ?? 0}, ${num(s.costo_letture_mese_eur ?? 0, 2)} € prima dello sconto`); if (s.registrazioni_iphone) r('Registrazioni iPhone convalidate', `${s.iphone_convalidate} / ${s.registrazioni_iphone}`); r('Archivio', `${num(s.archivio_mb)} MB`);
  const rt = s.ritardo_tesla; if (rt) r('Ritardo di arrivo Tesla, mediana / massimo', `${num(rt.mediana_s)} s / ${num(rt.massimo_s)} s`);
  for (const x of s.scarto_auto_telefono ?? []) r(`Scarto auto-telefono, ${x.viaggio}`, `${segno(x.scarto_s)} s`);
  P.append(dl, el('p', { class: 'nota' }, "Ogni misura è collocata nel punto in cui era l'auto quando è stata presa. Il ritardo di arrivo non sposta i punti."), el('h3', {}, 'Perché un valore viene segnato'));
  const n = D.nomiQ.map((_, k) => D.passaggi.filter((x) => x[12] >> k & 1).length);
  P.append(el('div', { class: 'tab' }, el('table', {}, ...D.nomiQ.map((q, k) => el('tr', {}, el('td', { style: 'white-space:normal' }, `${q}: ${D.qualita[q]}`), el('td', { class: 'n' }, String(n[k])))))), el('p', { class: 'nota' }, `Su ${D.passaggi.length.toLocaleString('it-IT')} passaggi. Nessun valore viene cancellato.`));
  for (const t of D.telefono) P.append(el('p', { class: 'nota' }, `iPhone ${t.id}: ${t.convalida.valido ? `assi convalidati, ${num(t.convalida.hz, 0)} Hz` : `non usata, ${t.convalida.motivo}`}`));
  P.append(el('h3', {}, 'Limiti'), el('p', { class: 'nota' }, "Temperatura filtrata da Tesla e non calibrata. Ombre calcolate solo dal rilievo, senza nuvole, alberi ed edifici. Riferimento meteo: Brandizzo o Castagneto Po (ARPA, ogni ora, 0,1 °C), altrimenti Caselle (1 °C). Soglie provvisorie fino al pilota."));
}

/* ---------- registrazione dal telefono ---------- */
function paginaRegistra() {
  const P = el('div', { class: 'pagina' }, el('h2', {}, 'Registra dal telefono (facoltativo)')), S = registra.stato; $('#v-registra').replaceChildren(P);
  const b = el('button', { type: 'button', class: 'primario', onclick: async () => { b.disabled = true; try { await (S.attiva ? registra.ferma() : registra.avvia()); } finally { b.disabled = false; } } });
  const dl = el('dl'), avviso = el('ul', { class: 'avvisi', role: 'status' });
  P.append(el('p', { class: 'nota' }, 'I viaggi si registrano da soli con la Tesla: qui non devi premere nulla. Questa registrazione serve solo a confrontare le misure dell’auto con quelle del telefono, e vale per un viaggio alla volta. Se la vuoi fare: telefono fisso nel supporto, questa pagina aperta e schermo acceso. Avvia e ferma da fermo. Se blocchi lo schermo o cambi app la registrazione si interrompe, riprende al ritorno e il buco resta segnato.'), b, avviso, dl);
  const mostra = () => {
    b.textContent = S.attiva ? 'Ferma' : 'Avvia registrazione'; b.setAttribute('aria-pressed', S.attiva);
    const min = S.attiva ? Math.floor((Date.now() - S.inizio) / 1000) : 0, v = [];
    if (S.attiva) v.push(['Durata', `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`], ['Posizioni', S.posizioni.toLocaleString('it-IT')], ['Precisione', S.precisione == null ? 'in attesa' : `${num(S.precisione, 0)} m`], ['Misure di movimento', S.movimenti.toLocaleString('it-IT')]);
    v.push(['Blocchi ancora sul telefono', S.attesa.toLocaleString('it-IT')], ['Ultimo invio confermato', S.ultimoInvio ? new Date(S.ultimoInvio).toLocaleTimeString('it-IT') : 'nessuno da quando hai aperto']);
    dl.replaceChildren(...v.flatMap(([a, c]) => [el('dt', {}, a), el('dd', {}, c)]));
    const a = [S.errore, S.invio, S.attiva && S.sveglio === false ? 'Lo schermo potrebbe spegnersi: tienilo acceso.' : '', D.ricevitore?.url ? '' : 'Invio al Mac non ancora attivo: le registrazioni restano su questo telefono.'].filter(Boolean);
    avviso.replaceChildren(...a.map((x) => el('li', {}, x)));
  };
  registra.prepara(D.ricevitore, mostra); mostra();
  P.append(el('h3', {}, 'Arrivate sul Mac'), el('p', { class: 'nota' }, `Situazione al ${ora(D.generato / 1000)}.`));
  if (!D.arrivi?.length) P.append(el('p', {}, 'Nessuna registrazione arrivata.'));
  else P.append(el('div', { class: 'tab' }, el('table', {}, el('tr', {}, ...['Inizio', 'Minuti', 'Blocchi', 'Esito'].map((x) => el('th', {}, x))), ...D.arrivi.map((r) => el('tr', {}, el('td', {}, r.inizio ? ora(r.inizio) : r.id), el('td', {}, num(r.minuti, 0)), el('td', {}, `${r.arrivati} / ${r.attesi}`), el('td', { style: 'white-space:normal' }, r.esito))))));
}

/* ---------- avvio ---------- */
function vista(v) {
  for (const x of ['mappa', 'viaggi', 'analisi', 'registra', 'qualita']) $(`#v-${x}`).hidden = x !== v;
  document.querySelectorAll('nav button').forEach((b) => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (v === 'mappa') mappa?.resize();
}
function parti(d) {
  D = d; D.nomiQ = Object.keys(D.qualita); D.maschera = ['avvio', 'gps', 'parziale'].reduce((m, q) => m | 1 << D.nomiQ.indexOf(q), 0);
  for (const [, r] of raggruppa(D.passaggi, (x) => x[1])) {      // colonna 14: scarto dalla mediana della sessione, a ora comune
    const t = r.filter((x) => x[5] != null && !(x[12] & D.maschera)).map((x) => x[5]).sort((a, b) => a - b), m = t.length >= 10 ? t[t.length >> 1] : null;
    for (const x of r) x[14] = m == null || x[5] == null ? null : x[5] - m;
  }
  $('#app').hidden = false; $('#demo').hidden = !D.sintetico && D.sessioni.length > 0;
  if (!D.sintetico) $('#demo').textContent = 'Nessun viaggio ancora: i dati veri compariranno qui da soli.';
  document.querySelectorAll('nav button').forEach((b) => b.onclick = () => vista(b.dataset.v));
  for (const [k, L] of Object.entries(LIV)) if (!L.din || D.dinamica.length) $('#livello').append(new Option(L.nome, k));
  const an = (D.analisi ?? []).filter((a) => a.mappa && Object.keys(a.mappa.valori ?? {}).length), gruppo = el('optgroup', { label: 'Dalle analisi' });
  for (const { id, stato, mappa: m } of an) { const k = `analisi:${id}`; LIV[k] = { nome: m.nome, u: m.unita, an: m, scala: m.divergente ? DIV : BLU, div: m.divergente, stato, nota: m.nota }; gruppo.append(new Option(m.nome, k)); }
  if (an.length) $('#livello').append(gruppo);
  $('#sessione').append(new Option('Tutte le sessioni', '')); D.sessioni.map((s, i) => [s, i]).reverse().forEach(([s, i]) => $('#sessione').append(new Option(`${s.giorno.split('-').reverse().join('/')} ${s.ora}`, i)));
  $('#livello').value = scelto.liv;
  $('#livello').onchange = (e) => { scelto.liv = e.target.value; disegna(); };
  $('#sessione').onchange = (e) => { scelto.ses = e.target.value; if (e.target.value === '' && LIV[scelto.liv].una) { scelto.liv = 'rel'; $('#livello').value = 'rel'; } disegna(); };
  const sel = (t, k, o) => el('label', {}, t, el('select', { onchange: (e) => { scelto[k] = e.target.value; disegna(); } }, new Option('Tutto', ''), ...o.map(([a, b]) => new Option(a, b))));
  const uniq = (f) => [...new Set(D.sessioni.map(f))].sort().map((x) => [x, x]);
  $('#filtri').append(sel('Momento', 'fascia', uniq((s) => s.fascia)), sel('Meteo', 'regime', uniq((s) => s.contesto.regime)), sel('Stagione', 'stagione', Object.keys(STAG).map((x) => [x, x])), sel('Verso di marcia', 'verso', [['Come in OSM', '1'], ['Opposto', '-1']]),
    el('label', { class: 'largo' }, (() => { const c = el('input', { type: 'checkbox', onchange: (e) => { scelto.dubbi = e.target.checked; disegna(); } }); c.checked = true; return c; })(), 'Escludi avvio, GPS scarso e tratti parziali'));
  $('#filtri').prepend(el('p', { id: 'nofiltri', class: 'largo nota', hidden: '' }, 'Sessione e filtri non si applicano alla grandezza scelta: è calcolata su tutti i dati disponibili.'));
  $('#bfiltri').onclick = () => { const f = $('#filtri'); f.hidden = !f.hidden; $('#bfiltri').setAttribute('aria-expanded', !f.hidden); };
  paginaViaggi(); paginaConfronto(); paginaAnalisi($('#analisi'), D.analisi, apriLivello); paginaQualita(); paginaRegistra(); creaMappa();
}
avvio();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
