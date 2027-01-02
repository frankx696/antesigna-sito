// Atlante microclimatico. L'unico dato che lascia il dispositivo è la registrazione avviata a mano, verso il Mac di casa.
import * as maplibregl from './vendor/maplibre-gl.mjs';
import * as registra from './registra.js?v=9429492ffd';
import { el, ns, num, segno, fascia, paginaAnalisi } from './analisi.js?v=100438eb8b';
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
const POCHE = 5;      // giornate sotto cui un risultato è solo indicativo; ipotesi da confermare
const BLU = ['#0f4a96', '#1b64be', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'];
const ARANCIO = ['#7a2f08', '#b04a12', '#e76624', '#f08d57', '#f6b48f', '#fbdccb'];
const DIV = ['#1f6fe0', '#5f9fee', '#aecbf2', '#dcdee1', '#f4bfb2', '#ee8571', '#dd3b34'];      // centro chiaro: sul fondo scuro si vede anche dove la differenza è zero
const SCARTO = ['#1f5fe0', '#3fa3ec', '#9cdcd2', '#efe9b4', '#f8bd5c', '#ef7a3c', '#d6262b'];      // mappe di calore: blu più freddo, crema nella media, rosso più caldo
const PASSI = ['#35509f', '#7a4fc4', '#d24f8c', '#f4943c', '#fbe67c'];
const CALDO = ['#3b6fe0', '#45b3e0', '#8fdcae', '#f5e27a', '#f59b3c', '#dc3a2f'];      // temperatura: dal blu freddo al rosso caldo
const GRIGIO = '#8b929c', MAIUSC = (s) => s[0].toUpperCase() + s.slice(1), QUANTE = (n, a, b) => `${n} ${n === 1 ? a : b}`;
// tipo: calore = superficie stimata, punti = singole misure, strade = colore sulla strada fatta, tratti = risultati per tratto della rete mappata
const LIV = {
  calore: { tipo: 'calore', nome: 'Zone più calde e più fredde', u: '°C', scala: SCARTO, div: true, capi: ['più freddo', 'più caldo'] },
  temp: { tipo: 'punti', nome: 'Temperatura misurata', u: '°C', scala: CALDO, capi: ['più freddo', 'più caldo'] },
  vel: { tipo: 'strade', nome: 'Velocità media', u: 'km/h', scala: ARANCIO, col: 5, capi: ['lento', 'veloce'] },
  freq: { tipo: 'strade', nome: 'Strade più percorse', u: 'passaggi', scala: PASSI, col: 4, capi: ['poco', 'molto'] },
  acc: { nome: 'Accelerazione', u: 'm/s²', din: 3, scala: ARANCIO }, dec: { nome: 'Decelerazione', u: 'm/s²', din: 4, scala: ARANCIO },
  sin: { nome: 'Curva a sinistra', u: 'm/s²', din: 5, scala: ARANCIO }, des: { nome: 'Curva a destra', u: 'm/s²', din: 6, scala: ARANCIO },
};
const MOTIVI = { avvio: 'Primi 10 minuti dopo una sosta: il termometro si sta ancora adeguando.', attesa: 'In attesa dei dati ARPA di quell’ora, che arrivano dopo qualche ora.', lontano: 'Troppo lontano dalle stazioni usate per la media della zona.', gps: 'Posizione poco precisa.', lenta: 'Auto quasi ferma con il sole: il calore della carrozzeria può falsare la misura.', rilievo: 'Quota del terreno non ancora disponibile qui.', 'senza temperatura': 'Senza temperatura.' };
let D, mappa, scelto = { liv: 'calore', cond: 0, viaggio: '' }, valori = new Map(), cursore, P = [], scalaCalore = 1;
const raggruppa = (a, f) => { const m = new Map(); for (const x of a) { const k = f(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return m; };
const etichetta = (m) => `${MAIUSC(m.fascia)}, ${m.cielo ?? 'ogni cielo'}`;
const diCondizione = (p, m) => p.fascia === m.fascia && (m.cielo == null || p.cielo === m.cielo);

function preparaMappa() {
  const auto = D.calore?.auto?.scostamento ?? 0;
  D.viaggi.forEach((v, k) => { const p = v.profilo; (p.lat ?? []).forEach((lat, i) => lat != null && P.push({ k, i, c: [p.lon[i], lat], t: p.t[i], temp: p.temp[i], v: p.v[i], quota: p.quota?.[i], grezzo: p.scarto?.[i] ?? null, scarto: p.scarto?.[i] == null ? null : p.scarto[i] - auto, motivo: p.motivo?.[i] ?? 'attesa', fascia: p.fascia?.[i], cielo: p.cielo?.[i] })); });
  const M = D.calore?.mappe ?? [];
  scelto.cond = Math.max(0, M.reduce((b, m, i) => b < 0 || m.giornate > M[b].giornate ? i : b, -1));
  const a = M.flatMap((m) => m.v.map((x) => Math.abs(x) / 10)).sort((x, y) => x - y);      // la scala è quella della fascia: con quella dei punti, più ampia, sembrava tutto grigio
  scalaCalore = Math.max(0.5, Math.ceil((a[Math.ceil(a.length * 0.98) - 1] ?? 0.5) * 2) / 2);      // la stessa per tutte le condizioni, così si confrontano a occhio
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function colore(scala, q) { const x = Math.min(1, Math.max(0, q)) * (scala.length - 1), i = Math.min(scala.length - 2, Math.floor(x)), a = rgb(scala[i]), b = rgb(scala[i + 1]); return a.map((v, k) => Math.round(v + (b[k] - v) * (x - i))); }

const KY = 111132, KX = 111320 * Math.cos(45.13 * Math.PI / 180), LL = (x, y) => [x / KX + 7.8, y / KY + 45.13];      // come in base.py
/* La fascia si ridisegna a ogni spostamento, mai più stretta di `LARGA` per l'occhio: se fosse larga solo quanto nel vero, con viaggi lunghi diventerebbe un filo. Più è incerta, più è trasparente. */
const VICINO = 14, LARGA = 10;      // ingrandimento da cui si vedono le singole misure; pixel dal centro al bordo
const mx = (lon) => lon / 360 + 0.5, my = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / 2 / Math.PI, latDa = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
let alone = null;      // { q: [[x, y, valore, opacità]] in Mercatore 0-1, e: estremi, scala }
function disegnaAlone() {
  const s = mappa?.getSource('alone'); if (!s) return;
  const visibile = !!alone?.q.length; mappa.setLayoutProperty('alone', 'visibility', visibile ? 'visible' : 'none');
  if (!visibile) return;
  const B = mappa.getBounds(), px = 1 / (512 * 2 ** mappa.getZoom());      // un pixel in unità di Mercatore
  let x0 = mx(B.getWest()), x1 = mx(B.getEast()), y0 = my(B.getNorth()), y1 = my(B.getSouth()); const gx = (x1 - x0) * 0.35, gy = (y1 - y0) * 0.35;
  x0 -= gx; x1 += gx; y0 -= gy; y1 += gy;
  const metro = 1 / (40075017 * Math.cos(mappa.getCenter().lat * Math.PI / 180)), cella = (D.calore?.lato ?? 50) * metro, passo = Math.max(2 * px, cella / 6, (x1 - x0) / 1100, (y1 - y0) / 1100), L = Math.ceil((x1 - x0) / passo), H = Math.ceil((y1 - y0) / passo); x1 = x0 + L * passo; y1 = y0 + H * passo;
  const f = fascia(alone.q.map(([x, y, v, a]) => [(x - x0) / passo, (y - y0) / passo, v, a]), L, H, Math.max(2, LARGA * px / passo, 1.2 * cella / passo)), [a, b] = alone.e;
  const t = document.createElement('canvas'); t.width = L; t.height = H; const g = t.getContext('2d'), im = g.createImageData(L, H);
  for (let k = 0; k < L * H; k++) if (f.opacita[k] > 0) { const r = colore(alone.scala, (f.valore[k] - a) / (b - a)); im.data.set([...r, Math.round(255 * f.opacita[k])], 4 * k); }
  g.putImageData(im, 0, 0);
  const W = (x0 - 0.5) * 360, E = (x1 - 0.5) * 360, N = latDa(y0), S = latDa(y1);
  s.updateImage({ url: t.toDataURL(), coordinates: [[W, N], [E, N], [E, S], [W, S]] });
}
/* Le letture di un viaggio distribuite lungo la strada fatta: fra due letture la temperatura cambia in proporzione alla strada. */
function lungoStrada(viaggio) {
  const q = [], V = D.calore?.vie ?? [];
  for (const [k, pp] of raggruppa(P.filter((p) => p.temp != null && (viaggio === '' || p.k === +viaggio)), (p) => p.k)) {
    const di = new Map(pp.map((p) => [p.i, p])), via = new Map((V[k] ?? []).map((r) => [r[0], r]));
    for (const p of pp) {
      const d = di.get(p.i + 1), r = via.get(p.i); q.push([mx(p.c[0]), my(p.c[1]), p.temp, 0.95]);
      if (!d || !r && (V[k]?.length || Math.hypot((d.c[0] - p.c[0]) * KX, (d.c[1] - p.c[1]) * KY) > 3000)) continue;
      const punti = r ? Array.from({ length: (r.length - 1) / 2 }, (_, j) => [r[2 * j + 1], r[2 * j + 2]]) : Array.from({ length: 12 }, (_, j) => [p.c[0] + (d.c[0] - p.c[0]) * j / 11, p.c[1] + (d.c[1] - p.c[1]) * j / 11]);
      punti.forEach(([lo, la], j) => q.push([mx(lo), my(la), p.temp + (d.temp - p.temp) * j / (punti.length - 1), 0.95]));
    }
  }
  return q;
}
const margini = () => innerWidth < 700 ? { top: 130, bottom: $('#legenda').offsetHeight + 60, left: 24, right: 24 } : { top: 80, bottom: 60, left: 260, right: 60 };      // la legenda non deve coprire la fascia
const riquadro = (c) => c.length && mappa?.fitBounds(c.reduce(([a, b], [x, y]) => [[Math.min(a[0], x), Math.min(a[1], y)], [Math.max(b[0], x), Math.max(b[1], y)]], [[180, 90], [-180, -90]]), { padding: margini(), maxZoom: 14 });
function inquadraScelta() {
  const L = LIV[scelto.liv];
  if (L.tipo === 'calore') inquadra(D.calore?.mappe?.[scelto.cond]); else if (L.tipo === 'punti') riquadro(P.filter((p) => scelto.viaggio === '' || p.k === +scelto.viaggio).map((p) => p.c)); else if (L.tipo === 'strade') riquadro(P.map((p) => p.c));
}
function inquadra(m) {
  if (!m?.i.length) return;
  const C = D.calore, x = m.i.map((c) => C.celle[0][c] * C.lato), y = m.i.map((c) => C.celle[1][c] * C.lato), e = (a) => a.reduce(([p, q], v) => [Math.min(p, v), Math.max(q, v)], [Infinity, -Infinity]), [x0, x1] = e(x), [y0, y1] = e(y);
  mappa?.fitBounds([LL(x0, y0), LL(x1, y1)], { padding: margini(), maxZoom: 14 });
}
const fc = (features) => ({ type: 'FeatureCollection', features });
const colora = (a, b, scala) => ['interpolate', ['linear'], ['to-number', ['get', 'v']], ...scala.flatMap((c, i) => [a + (b - a) * i / (scala.length - 1), c])];

function calcolaTratti(L) {
  valori = new Map();
  if (L.an) for (const [i, v] of Object.entries(L.an.valori)) { if (v != null && D.tratti[i]) { const g = L.an.supporto?.[i]; valori.set(+i, { v, g, poco: g != null && g < POCHE }); } }
  else for (const [i, r] of raggruppa(D.dinamica, (r) => r[0])) valori.set(i, { v: media(r.map((x) => x[L.din])), n: r.length });
}
function legenda(L, a, b, d, ...note) {
  const f = L.div ? segno : num, c = (a + b) / 2;
  $('#legenda').replaceChildren(el('b', {}, `${L.nome} (${L.u})`), ...(a == null ? [] : [el('div', { class: 'barra', style: `background:linear-gradient(90deg,${L.scala.join(',')})` }),
    el('div', { class: 'tacche' }, el('span', {}, f(a, d)), el('span', {}, L.tipo === 'calore' ? 'nella media' : Number.isInteger(c) || d ? f(c, d) : ''), el('span', {}, f(b, d))),
    L.capi ? el('div', { class: 'tacche capi' }, ...L.capi.map((x) => el('span', {}, x))) : '']), ...note.filter(Boolean));
}
const nota = (t) => el('p', {}, t), segnino = (cl, t) => el('p', { class: 'segno' }, el('i', { class: cl }), t);
function estremi(v, minimo) { v.sort((x, y) => x - y); let a = v[Math.floor(v.length * 0.02)], b = v[Math.ceil(v.length * 0.98) - 1]; if (b - a < minimo) { const m = (a + b) / 2; a = m - minimo / 2; b = m + minimo / 2; } return [a, b]; }

function disegna() {
  const L = LIV[scelto.liv], C = D.calore, M = C?.mappe ?? [], m = L.tipo === 'calore' ? M[scelto.cond] : null;
  comando(L); $('#scheda').hidden = true;
  if (!mappa?.getSource('punti')) return;
  alone = m ? { q: m.i.map((c, j) => { const [lo, la] = LL((C.celle[0][c] + 0.5) * C.lato, (C.celle[1][c] + 0.5) * C.lato); return [mx(lo), my(la), m.v[j] / 10, Math.min(0.95, Math.max(0.6, 1.3 - 0.6 * m.sd[j] / 10))]; }), e: [-scalaCalore, scalaCalore], scala: SCARTO } : null;
  let punti = [], linee = [], tratti = [], e = null;
  if (L.tipo === 'calore') {
    punti = P.map((p, n) => ({ p, n, v: m && !p.motivo && diCondizione(p, m) ? p.scarto : null, dentro: m && diCondizione(p, m) }));
    e = [-scalaCalore, scalaCalore];
    if (!m) legenda(L, null, null, 1, nota(C?.metodo === 'zona' ? 'Per ora le misure non bastano a distinguere un luogo dall’altro: stimare darebbe più errore che dire «tutto uguale».' : P.length ? 'Nessuna misura utilizzabile ancora: servono i dati ARPA dell’ora del viaggio, che arrivano dopo qualche ora.' : 'Nessun viaggio ancora.'));
    else legenda(L, ...e, 1, nota('Rispetto alla media della zona nello stesso momento.'), nota(`${QUANTE(m.viaggi, 'viaggio', 'viaggi')} in ${QUANTE(m.giornate, 'giornata', 'giornate')}.${m.giornate < POCHE ? ' Ancora poche: solo indicativo.' : ''}`),
      comeFatta(m));
  } else if (L.tipo === 'punti') {
    punti = P.map((p, n) => ({ p, n, v: scelto.viaggio === '' || p.k === +scelto.viaggio ? p.temp : null }));
    const v = punti.map((x) => x.v).filter((x) => x != null); e = v.length ? estremi(v, 2) : null;
    alone = e && { q: lungoStrada(scelto.viaggio), e, scala: L.scala };
    e ? legenda(L, ...e, 1, nota(scelto.viaggio === '' ? 'Tutti i viaggi, ognuno con il tempo di quel giorno: per confrontare i luoghi usa «Zone più calde e più fredde».' : 'Valore letto dall’auto, nel punto in cui era.')) : legenda(L, null, null, 1, nota('Nessuna misura.'));
  } else if (L.tipo === 'strade') {
    linee = (C?.strade ?? []).filter((r) => r[L.col] != null); const v = linee.map((r) => r[L.col]);
    e = v.length ? (L.col === 4 ? [1, Math.max(2, ...v)] : estremi(v, 10)) : null;
    const uno = L.col === 4 && Math.max(...v) === 1, incerti = linee.some((r) => !r[6]);
    e ? legenda(L, ...e, 0, nota(L.col === 4 ? `${uno ? 'Per ora un solo passaggio ovunque. ' : ''}Conta i passaggi, non le letture né le soste.` : 'Strada fatta diviso tempo fra due letture, semafori compresi. Media dei passaggi.'), incerti ? nota('Tratteggio: percorso incerto, disegnato dritto.') : '') : legenda(L, null, null, 0, nota('Nessun viaggio.'));
  } else {
    calcolaTratti(L);
    const v = [...valori.values()].map((x) => x.v).sort((x, y) => x - y), g = [...valori.values()].map((x) => x.g).filter((x) => x != null);
    if (v.length) { let [a, b] = [v[Math.floor(v.length * 0.02)], v[Math.ceil(v.length * 0.98) - 1]]; if (L.div) { b = Math.max(Math.abs(a), Math.abs(b), L.u !== '°C' ? 1e-6 : 0.5); a = -b; } else if (b - a < 1e-6) { a -= 0.5; b += 0.5; } e = [a, b]; }
    tratti = D.tratti.map((t, i) => ({ type: 'Feature', id: i, geometry: { type: 'LineString', coordinates: t.g }, properties: { v: valori.get(i)?.v ?? null, poco: valori.get(i)?.poco ? 1 : valori.has(i) ? 0 : 2 } })).filter((t) => t.properties.v != null);
    const p = [...valori.values()].filter((x) => x.poco).length;
    e ? legenda(L, ...e, v.every(Number.isInteger) || e[1] >= 100 ? 0 : e[1] < 1 ? 2 : 1, nota(L.an ? `${L.stato === 'utilizzabile' ? '' : `Risultato ${L.stato}. `}${valori.size} tratti${g.length ? `, ${Math.min(...g) === Math.max(...g) ? '' : `da ${Math.min(...g)} a `}${Math.max(...g)} giornate ciascuno` : ''}.` : '95° percentile per tratto, banda 0-1 Hz, media dei passaggi.'),
      p ? nota(`Linea sottile: meno di ${POCHE} giornate (${p} tratti).`) : '', L.nota ? el('details', { class: 'altro' }, el('summary', {}, 'Che cosa mostra'), nota(L.nota)) : '') : legenda(L, null, null, 0, nota('Nessun dato.'));
  }
  mappa.getSource('punti').setData(fc(punti.map(({ p, n, v, dentro }) => ({ type: 'Feature', id: n, geometry: { type: 'Point', coordinates: p.c }, properties: { v, r: v != null ? 2 : dentro ? 1 : 0 } }))));
  mappa.getSource('strade').setData(fc(linee.map((r, i) => ({ type: 'Feature', id: i, geometry: { type: 'LineString', coordinates: [[r[0], r[1]], [r[2], r[3]]] }, properties: { v: r[L.col], n: r[4], vel: r[5], ok: r[6] } }))));
  mappa.getSource('tratti').setData(fc(tratti));
  const col = e ? ['case', ['==', ['get', 'v'], null], 'rgba(0,0,0,0)', colora(...e, L.scala)] : 'rgba(0,0,0,0)';
  for (const k of ['strade', 'incerte', 'valori']) mappa.setPaintProperty(k, 'line-color', col);
  mappa.setPaintProperty('traccia', 'line-opacity', L.tipo === 'strade' ? 0 : ['interpolate', ['linear'], ['zoom'], 11, 0.18, 14, 0.45]);
  disegnaAlone();
}
function comeFatta(m) {
  const C = D.calore, Q = C.prova?.metodi ?? {}, fasce = ['giorno', 'alba o tramonto', 'notte'].filter((f) => !C.mappe.some((x) => x.fascia === f)), cieli = ['sereno calmo', 'sereno ventilato', 'coperto calmo', 'coperto ventilato', 'nebbia'].filter((c) => !C.mappe.some((x) => x.cielo === c));
  const d = el('details', { class: 'altro' }, el('summary', {}, 'Come si legge'), segnino('pieno', 'misura dell’auto: compare ingrandendo molto, toccala per il valore'), segnino('sfuma', 'stima: più è sbiadita, più è incerta'), segnino('vuoto', 'misura non usata qui: toccala per sapere perché'),
    nota(`Ogni valore è la temperatura dell’auto meno la media di ${C.stazioni} stazioni ARPA dei dintorni nello stesso istante, riferita a ${C.quota_zona} m di quota. Così viaggi di giorni diversi si possono confrontare.`),
    nota('I confronti solidi sono fra luoghi dello stesso viaggio. Fra viaggi diversi resta circa 1 °C di incertezza.'),
    nota('Con poche giornate la stima è prudente: le differenze fra strade percorse in viaggi diversi appaiono più piccole del vero e crescono con le giornate. I punti mostrano invece la differenza misurata per intero.'),
    nota(`Lo scarto è quello totale: comprende l’effetto della quota e dell’inversione termica, che non viene mai tolto. È tolto invece lo scarto medio auto-stazioni, ${segno(C.auto.scostamento)} °C: può dipendere dal termometro, ma anche dalle strade e dalle ore. ${C.scarto_medio?.ic95 ? `Media delle ${C.scarto_medio.giornate} giornate ${segno(C.scarto_medio.media)} °C, intervallo al 95% da ${segno(C.scarto_medio.ic95[0])} a ${segno(Math.round(C.scarto_medio.ic95[1] * 10) / 10 || 0)}; con poche giornate il valore tolto resta più vicino a zero.` : ''}`),
    nota(`Il colore segue la strada fra due misure e vale al massimo per ${C.banda} m per lato, meno dove il terreno sale o scende. Da lontano la fascia è disegnata più larga del vero, per renderla leggibile.`));
  if (Q.piano?.tratti != null) d.append(nota(`Prove su ${QUANTE(C.prova.giornate, 'giornata', 'giornate')}, errore in °C: tratti di strada tenuti nascosti${Q.piano.giornate != null ? ' e giornate intere tenute nascoste' : ''}.`), el('table', {}, ...(Q.piano.giornate != null ? [el('tr', {}, ...['', 'Tratti', 'Giornate'].map((x) => el('th', {}, x)))] : []), ...Object.entries(C.metodi).filter(([k]) => Q[k]?.tratti != null).map(([k, t]) => el('tr', {}, el('td', {}, k === C.metodo ? el('b', {}, `${MAIUSC(t)} (in uso)`) : MAIUSC(t)), el('td', { class: 'n' }, num(Q[k].tratti, 2)), Q.piano.giornate != null ? el('td', { class: 'n' }, num(Q[k].giornate, 2)) : ''))),
    nota(C.prova.giornate < C.scelta ? `Quota e forma del terreno entrano da sole nella stima quando, con almeno ${C.scelta} giornate, sbagliano meno del metodo semplice.` : 'Si usa il metodo più semplice, salvo che uno più complesso sbagli nettamente meno.'));
  if (Q.piano?.disegno != null) d.append(nota(`Viaggi interi tenuti nascosti: la mappa sbaglia il livello di ${num(Q[C.metodo].livello, 2)} °C e il disegno di ${num(Q[C.metodo].disegno, 2)}; una mappa tutta piatta sbaglierebbe il disegno di ${num(Q.zona.disegno, 2)}. ${Q[C.metodo].disegno < 0.95 * Q.zona.disegno ? 'Riconosce quindi in parte i punti più caldi e più freddi anche in un viaggio nuovo.' : 'Per ora quindi descrive i viaggi fatti, ma non prevede ancora i punti più caldi e più freddi di un viaggio nuovo.'}`));
  if (fasce.length || cieli.length) d.append(nota(`Ancora senza misure utili: ${[...fasce, ...cieli].join(', ')}.`));
  return d;
}
// il secondo comando cambia con la grandezza: condizione per le mappe di calore, viaggio per le misure
function comando(L) {
  const s = $('#sessione'), M = D.calore?.mappe ?? [];
  s.hidden = !(L.tipo === 'calore' && M.length || L.tipo === 'punti');
  if (s.hidden) return;
  s.setAttribute('aria-label', L.tipo === 'calore' ? 'Condizione' : 'Viaggio');
  s.replaceChildren(...(L.tipo === 'calore' ? M.map((m, i) => new Option(`${etichetta(m)} (${QUANTE(m.giornate, 'giornata', 'giornate')})`, i)) : [new Option('Tutti i viaggi', ''), ...D.viaggi.map((v, i) => new Option(v.etichetta, i)).reverse()]));
  s.value = String(L.tipo === 'calore' ? scelto.cond : scelto.viaggio);
}
function apriLivello(id) { scelto.liv = `analisi:${id}`; $('#livello').value = scelto.liv; disegna(); vista('mappa'); }

function foglio(titolo, sotto, ...resto) {
  $('#scheda').replaceChildren(el('button', { class: 'chiudi', type: 'button', onclick: () => $('#scheda').hidden = true }, 'Chiudi'), el('h2', {}, titolo), sotto ? el('p', { class: 'nota' }, sotto) : '', ...resto);
  $('#scheda').hidden = false; $('#scheda').scrollTop = 0;
}
const elenco = (...r) => { const dl = el('dl'); for (const [a, b] of r.filter(Boolean)) dl.append(el('dt', {}, a), el('dd', {}, b)); return dl; };
function schedaPunto(p) {
  foglio(`${num(p.temp)} °C`, `Misura dell’auto, ${ora(p.t)}`, elenco(p.scarto != null && ['Rispetto alla media della zona', `${segno(p.scarto)} °C`], ['Quota del terreno', `${num(p.quota, 0)} m`], ['Velocità', `${num(p.v, 0)} km/h`], p.cielo && ['Condizione', `${p.fascia}, ${p.cielo}`]),
    p.motivo ? el('p', { class: 'nota' }, `Non usata per la mappa di calore. ${MOTIVI[p.motivo] ?? ''}`) : '', el('p', {}, el('button', { type: 'button', onclick: () => { unViaggio(D.viaggi[p.k]); vista('viaggi'); } }, 'Apri il viaggio')));
}
function schedaCella(lng, lat) {
  const C = D.calore, m = C?.mappe[scelto.cond]; if (!m) return false;
  const x = Math.floor((lng - 7.8) * KX / C.lato), y = Math.floor((lat - 45.13) * KY / C.lato), r = Math.max(0.5, LARGA * 78271 * Math.cos(lat * Math.PI / 180) / 2 ** mappa.getZoom() / C.lato);      // la cella più vicina, entro la larghezza disegnata
  let j = -1, meglio = r * r; m.i.forEach((c, n) => { const d = (C.celle[0][c] - x) ** 2 + (C.celle[1][c] - y) ** 2; if (d <= meglio && (d < meglio || j < 0)) { meglio = d; j = n; } });
  if (j < 0) return false;
  const v = m.v[j] / 10, sd = m.sd[j] / 10;
  foglio(`${segno(v)} °C`, 'Stima, non misura: quanto è più caldo o più freddo qui rispetto alla media della zona.', elenco(['Condizione', etichetta(m)], ['Incertezza (1 sigma)', `±${num(sd)} °C`], ['Giornate in cui sei passato qui', String(m.g[j])], ['Quota del terreno', `${C.celle[2][m.i[j]]} m`]),
    Math.abs(v) < sd ? el('p', { class: 'nota' }, 'La differenza è più piccola dell’incertezza: qui non si può ancora dire se è più caldo o più freddo.') : '');
  return true;
}
const LUCE = ['sole (senza nuvole)', 'notte', 'ombra del rilievo'];
function scheda(i) {
  const t = D.tratti[i], r = D.passaggi.filter((x) => x[0] === i).sort((a, b) => b[3] - a[3]), q = valori.get(i), L = LIV[scelto.liv];
  const tab = el('table', {}, el('tr', {}, ...['Quando', '°C', 'Ora comune', 'km/h', 'Luce', 'Note'].map((x) => el('th', {}, x))));
  for (const x of r.slice(0, 30)) tab.append(el('tr', {}, el('td', {}, ora(x[3])), el('td', {}, num(x[4])), el('td', {}, x[5] == null ? 'n.d.' : `${num(x[5])} ± ${num(x[7])}`), el('td', {}, num(x[8], 0)),
    el('td', {}, LUCE[x[9]]), el('td', {}, D.nomiQ.filter((_, k) => x[12] >> k & 1).join(', '))));
  foglio(t.nome || 'Strada senza nome', [t.zona ? `Zona: ${D.zone[t.zona].nome}.` : 'Fuori dalle zone di confronto.', t.ponte ? 'Ponte.' : '', t.galleria ? 'Galleria.' : ''].join(' '),
    elenco(q && [L.nome, `${(L.div ? segno : num)(q.v, L.an ? 2 : 1)} ${L.u}`], L.an && q?.g != null && ['Giornate dietro questo valore', q.g < POCHE ? `${q.g}, poche` : String(q.g)], ['Quota del terreno', `${num(t.quota, 0)} m`], t.pend != null && ['Pendenza', `${segno(t.pend)} %`],
      ['Lunghezza', `${num(t.lung, 0)} m`], ['Passaggi / giornate', `${r.length} / ${new Set(r.map((x) => D.sessioni[x[1]].giorno)).size}`]), el('div', { class: 'tab' }, tab), el('p', { class: 'nota' }, '± riguarda solo la correzione temporale (1 sigma), non il sensore.'));
}

async function creaMappa() {
  let stile = { version: 8, sources: {}, layers: [{ id: 'fondo', type: 'background', paint: { 'background-color': '#0b0d10' } }] };
  try { const r = await fetch('https://tiles.openfreemap.org/styles/dark', { signal: AbortSignal.timeout(8000) }); if (r.ok) stile = await r.json(); } catch { /* senza sfondo i dati restano leggibili */ }
  const cc = P.length ? P.map((p) => p.c) : Object.values(D.zone).flatMap((z) => z.confine.flat());
  const lim = cc.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [180, 90, -180, -90]);
  mappa = new maplibregl.Map({ container: 'mappa', style: stile, bounds: lim, fitBoundsOptions: { padding: { top: 120, bottom: 190, left: 24, right: 24 } }, maxPitch: 75, attributionControl: { compact: true, customAttribution: 'Rilievo: Terrain Tiles (Mapzen, AWS). Temperature della zona: Arpa Piemonte' } });
  mappa.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  await new Promise((ok) => mappa.once('style.load', ok));
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  const dem = { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13 };
  mappa.addSource('dem', dem); mappa.addSource('dem2', dem);
  for (const l of mappa.getStyle().layers) {                       // lo sfondo scuro è pensato per scomparire: qui strade e paesi servono a orientarsi
    if (l.type === 'symbol' && l.layout?.['text-field']) { mappa.setPaintProperty(l.id, 'text-color', '#d3d8df'); mappa.setPaintProperty(l.id, 'text-halo-color', '#0b0d10'); mappa.setPaintProperty(l.id, 'text-halo-width', 1.4); }
    else if (l.type === 'line' && /highway|road|motorway|street/.test(l.id) && !/casing/.test(l.id)) mappa.setPaintProperty(l.id, 'line-color', '#4a515c');
  }
  const primaEtichetta = mappa.getStyle().layers.find((l) => l.type === 'symbol')?.id, scritte = mappa.getStyle().layers.find((l) => l.type === 'symbol' && /^(highway_name|place)/.test(l.id))?.id ?? primaEtichetta, vuoto = { type: 'geojson', data: fc([]) }, tondo = { 'line-cap': 'round', 'line-join': 'round' };
  mappa.addLayer({ id: 'ombre', type: 'hillshade', source: 'dem2', paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#000', 'hillshade-highlight-color': '#7d8896', 'hillshade-accent-color': '#000' } }, primaEtichetta);
  mappa.addSource('percorsi', { type: 'geojson', data: fc([{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: (D.calore?.strade ?? []).map((r) => [[r[0], r[1]], [r[2], r[3]]]) } }]) });
  for (const k of ['strade', 'tratti', 'punti']) mappa.addSource(k, k === 'strade' ? { ...vuoto, tolerance: 0 } : vuoto);      // tolleranza zero: altrimenti da lontano i pezzi corti spariscono e la strada diventa un tratteggio
  mappa.addSource('alone', { type: 'image', url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', coordinates: [[7, 46], [8, 46], [8, 45], [7, 45]] });
  mappa.addLayer({ id: 'alone', type: 'raster', source: 'alone', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } }, scritte);
  mappa.on('moveend', disegnaAlone);
  const z = (...v) => ['interpolate', ['linear'], ['zoom'], ...v], spesso = (w) => ['match', ['get', 'poco'], 1, w * 0.4, w];
  mappa.addLayer({ id: 'traccia', type: 'line', source: 'percorsi', layout: tondo, paint: { 'line-color': '#c3c9d2', 'line-width': z(9, 0.8, 14, 1.6) } }, scritte);
  mappa.addLayer({ id: 'strade', type: 'line', source: 'strade', filter: ['==', ['get', 'ok'], 1], layout: tondo, paint: { 'line-width': z(9, 5, 12, 6, 15, 10), 'line-color': GRIGIO } }, scritte);
  mappa.addLayer({ id: 'incerte', type: 'line', source: 'strade', filter: ['==', ['get', 'ok'], 0], paint: { 'line-width': z(9, 3.5, 12, 4, 15, 6), 'line-color': GRIGIO, 'line-dasharray': [2, 2] } }, scritte);
  mappa.addLayer({ id: 'valori', type: 'line', source: 'tratti', layout: tondo, paint: { 'line-width': z(10, spesso(3), 14, spesso(7), 17, spesso(16)), 'line-color': GRIGIO } });
  const pieno = ['==', ['get', 'r'], 2];
  mappa.addLayer({ id: 'punti', type: 'circle', source: 'punti', minzoom: VICINO, layout: { 'circle-sort-key': ['get', 'r'] }, paint: { 'circle-radius': z(9, ['case', pieno, 1.8, 1], 12, ['case', pieno, 3.4, 1.8], 15, ['case', pieno, 4, 3]), 'circle-color': ['case', pieno, '#fff', 'rgba(0,0,0,0)'],
    'circle-stroke-width': ['case', pieno, 1.2, 1], 'circle-stroke-color': ['case', pieno, '#0b0d10', '#aab1bb'], 'circle-stroke-opacity': ['match', ['get', 'r'], 2, 0.95, 1, 0.9, 0.45] } });
  mappa.on('click', (e) => {
    const r = 14, box = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], sotto = (l) => mappa.queryRenderedFeatures(box, { layers: l });
    const d = (f) => { const q = mappa.project(f.geometry.coordinates); return Math.hypot(q.x - e.point.x, q.y - e.point.y); }, L = LIV[scelto.liv];
    if (L.tipo === 'strade') { const f = sotto(['strade', 'incerte'])[0]; return f ? foglio(QUANTE(f.properties.n, 'passaggio', 'passaggi'), f.properties.ok ? '' : 'Percorso incerto: qui la linea è disegnata dritta.', elenco(['Velocità media', f.properties.vel == null ? 'non disponibile' : `${f.properties.vel} km/h`])) : $('#scheda').hidden = true; }
    if (!L.tipo) { const f = sotto(['valori'])[0]; return f ? scheda(f.id) : $('#scheda').hidden = true; }
    const f = sotto(['punti']).sort((a, b) => b.properties.r - a.properties.r || d(a) - d(b))[0];      // prima le misure usate nella mappa
    if (f) schedaPunto(P[f.id]); else if (!(L.tipo === 'calore' && schedaCella(e.lngLat.lng, e.lngLat.lat))) $('#scheda').hidden = true;
  });
  $('#b3d').onclick = () => {
    const su = $('#b3d').getAttribute('aria-pressed') !== 'true'; $('#b3d').setAttribute('aria-pressed', su);
    mappa.setTerrain(su ? { source: 'dem', exaggeration: 1 } : null); mappa.easeTo({ pitch: su ? 62 : 0, bearing: su ? -25 : 0, duration: 800 });
  };
  disegna(); inquadraScelta();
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
  P.append(el('div', { style: 'display:flex;gap:12px;align-items:center' }, b, slider), !p.lat?.length ? '' : el('p', {}, el('button', { type: 'button', onclick: () => {
    scelto.liv = 'temp'; $('#livello').value = 'temp'; scelto.viaggio = String(D.viaggi.indexOf(v)); disegna(); vista('mappa');
    mappa?.fitBounds([[Math.min(...p.lon), Math.min(...p.lat)], [Math.max(...p.lon), Math.max(...p.lat)]], { padding: margini() }); } }, 'Vedi sulla mappa')),
    v.sessioni.length ? '' : el('p', { class: 'nota' }, 'Viaggio fuori dalle strade fra San Raffaele e Gassino: è sulla mappa, ma non entra nei confronti della pagina Analisi.'));
  const dl = el('dl'), r = (a, b_) => dl.append(el('dt', {}, a), el('dd', {}, b_));
  r('Eventi ricevuti', String(v.eventi)); r('Intervallo mediano', `${num(v.intervallo_mediano_s)} s`); r('Variazioni di temperatura', String(v.variazioni_temp)); r('Interruzioni', String(v.buchi));
  r('Distanza GPS / velocità', num(v.rapporto_gps_velocita, 2)); r('Percorso sulle strade di confronto', `${num(v.agganciati * 100, 0)} %`);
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
  if (s.catena) P.append(el('h3', {}, 'Lavoro automatico del Mac'), el('div', { class: 'tab' }, el('table', {}, el('tr', {}, ...['Passaggio', 'Ultima volta', ''].map((x) => el('th', {}, x))), ...s.catena.map(([n, t, p]) => el('tr', {}, el('td', { style: 'white-space:normal' }, n), el('td', {}, t ? ora(t / 1000) : 'mai'), el('td', {}, p ? 'da controllare' : 'in ordine'))))));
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
  const vic = D.calore?.vicine ?? [];
  if (vic.length) P.append(el('h3', {}, 'Auto e stazioni ARPA vicine'), el('div', { class: 'tab' }, el('table', {}, el('tr', {}, ...['Giorno', 'Ora', 'Stazione', 'Δ °C', 'Misure'].map((x) => el('th', {}, x))), ...vic.slice().reverse().slice(0, 40).map(([g, o, n, k, m]) => el('tr', {}, el('td', {}, g.split('-').reverse().slice(0, 2).join('/')), el('td', {}, `${o}-${o + 1}`), el('td', { style: 'white-space:normal' }, n.split('_').map(MAIUSC).join(' ')), el('td', { class: 'n' }, segno(m)), el('td', { class: 'n' }, String(k)))))),
    el('p', { class: 'nota' }, 'Δ: temperatura dell’auto meno quella della stazione, media di quell’ora. Solo dove l’auto è passata entro 3 km da una stazione e a meno di 50 m di differenza di quota. Serve a capire quanto l’auto si scosta dalle stazioni: non corregge nulla. La differenza può essere anche vera, perché i luoghi non sono gli stessi.'));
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
  D = d; D.nomiQ = Object.keys(D.qualita);
  preparaMappa();
  $('#app').hidden = false; $('#demo').hidden = !D.sintetico && D.sessioni.length > 0;
  if (!D.sintetico) $('#demo').textContent = 'Nessun viaggio ancora: i dati veri compariranno qui da soli.';
  const ferma = (Date.now() - D.generato) / 3.6e6;                  // anche senza novità il Mac pubblica una volta al giorno
  if (!D.sintetico && ferma > 30) { $('#demo').hidden = false; $('#demo').textContent = `Dati fermi da ${Math.round(ferma)} ore. Controlla che il Mac sia acceso, in rete e con il tuo accesso fatto.`; }
  document.querySelectorAll('nav button').forEach((b) => b.onclick = () => vista(b.dataset.v));
  for (const [k, L] of Object.entries(LIV)) if (!L.din || D.dinamica.length) $('#livello').append(new Option(L.nome, k));
  const an = (D.analisi ?? []).filter((a) => a.mappa && Object.keys(a.mappa.valori ?? {}).length), gruppo = el('optgroup', { label: 'Dalle analisi' });
  for (const { id, stato, mappa: m } of an) { const k = `analisi:${id}`; LIV[k] = { nome: m.nome, u: m.unita, an: m, scala: m.divergente ? DIV : BLU, div: m.divergente, stato, nota: m.nota }; gruppo.append(new Option(m.nome, k)); }
  if (an.length) $('#livello').append(gruppo);
  $('#livello').value = scelto.liv;
  $('#livello').onchange = (e) => { scelto.liv = e.target.value; if (scelto.liv === 'temp' && scelto.viaggio === '' && D.viaggi.length) scelto.viaggio = String(D.viaggi.length - 1); disegna(); inquadraScelta(); };
  $('#sessione').onchange = (e) => { if (LIV[scelto.liv].tipo === 'calore') scelto.cond = +e.target.value; else scelto.viaggio = e.target.value; disegna(); inquadraScelta(); };
  paginaViaggi(); paginaConfronto(); paginaAnalisi($('#analisi'), D.analisi, apriLivello); paginaQualita(); paginaRegistra(); creaMappa();
}
avvio();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
