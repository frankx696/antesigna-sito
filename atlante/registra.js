// Registrazione dal telefono. Ogni blocco va prima nella memoria del telefono; si cancella solo quando il Mac conferma di averlo scritto su disco.
const BLOCCO_S = 10;
const TESTE = { movimento: 't_up,ax,ay,az,gx,gy,gz,rx,ry,rz', posizione: 't_utc,lat,lon,acc_o,quota,acc_v,vel,acc_vel,rotta,t_consegna' };
const G = 9.80665, f = (x, d = 5) => (x == null || !Number.isFinite(x) ? '' : +x.toFixed(d));

/* ---------- memoria del telefono ---------- */
let base;
const apri = () => base ??= new Promise((ok, no) => {
  const r = indexedDB.open('atlante-telefono', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('blocchi'); r.result.createObjectStore('sessioni'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => { base = null; no(r.error); };
});
async function tx(modo, fn) {
  const db = await apri();
  return new Promise((ok, no) => {
    const t = db.transaction(['blocchi', 'sessioni'], modo, { durability: 'strict' });
    let q; try { q = fn(t.objectStore('blocchi'), t.objectStore('sessioni')); } catch (e) { return no(e); }
    t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error || new Error('scrittura non riuscita'));
  });
}

/* ---------- registrazione ---------- */
export const stato = { attiva: false, inizio: 0, posizioni: 0, movimenti: 0, precisione: null, attesa: 0, errore: '', invio: '', ultimoInvio: 0 };
let S = null, coda = Promise.resolve(), blocco, orologio, veglia, ricevitore = null, avvisa = () => {};
const ios = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
const adesso = () => [performance.now() / 1000, Date.now() / 1000];
const nuovoId = () => { const c = crypto.getRandomValues(new Uint8Array(4)); return new Date().toISOString().slice(0, 19).replace(/[-:]/g, '') + '-' + [...c].map((x) => x.toString(16).padStart(2, '0')).join(''); };

function movimento(e) {
  const a = e.acceleration, t = e.accelerationIncludingGravity, r = e.rotationRate;
  if (!S || a?.x == null || t?.x == null || r?.alpha == null) return;
  // valori nelle unità del formato comune: g e gradi/s così come li dà il browser; assi e segni li decide e li convalida il Mac
  // ora dell'evento, non di quando la pagina riesce a trattarlo
  S.mov.push([f(e.timeStamp / 1000, 4), f(a.x / G), f(a.y / G), f(a.z / G), f((t.x - a.x) / G), f((t.y - a.y) / G), f((t.z - a.z) / G), f(r.alpha, 3), f(r.beta, 3), f(r.gamma, 3)].join());
  stato.movimenti++;
}
function posizione(p) {
  if (!S) return;
  const c = p.coords;      // p.timestamp è l'ora del punto GPS; t_consegna serve solo a misurare il ritardo
  S.pos.push([f(p.timestamp / 1000, 3), f(c.latitude, 7), f(c.longitude, 7), f(c.accuracy, 1), f(c.altitude, 1), f(c.altitudeAccuracy, 1), f(c.speed ?? -1, 2), -1, f(c.heading ?? -1, 1), f(Date.now() / 1000, 3)].join());
  stato.posizioni++; stato.precisione = c.accuracy; stato.errore = '';
}
function salva(fine) {
  const s = S; if (!s) return coda;
  const nuovi = [];
  for (const [tipo, buf] of [['movimento', s.mov], ['posizione', s.pos]]) {
    if (!buf.length) continue;
    const n = ++s.meta.blocchi[tipo];
    nuovi.push([`${s.meta.sessione}/${tipo}_${String(n).padStart(4, '0')}.csv`, TESTE[tipo] + '\n' + buf.splice(0).join('\n') + '\n']);
  }
  s.meta.orologi.push(adesso());
  if (fine) { s.meta.fine = Date.now() / 1000; s.meta.motivo_fine = fine; }
  const meta = structuredClone(s.meta);
  s.arretrati.push(...nuovi);
  coda = coda.then(async () => {
    const lotto = s.arretrati.slice();            // se la memoria rifiuta la scrittura i dati restano qui e si riprova al giro dopo
    try {
      await tx('readwrite', (b, m) => { for (const [k, v] of lotto) b.put(v, k); return m.put(meta, meta.sessione); });
      s.arretrati.splice(0, lotto.length);
      if (stato.errore.startsWith('Memoria')) stato.errore = '';
    } catch (e) { stato.errore = `Memoria del telefono: ${e?.message || e}`; }
    await conta(); invia();
  });
  return coda;
}
async function conta() { stato.attesa = await tx('readonly', (b) => b.count()).catch(() => stato.attesa); avvisa(); }
async function tieniSveglio() { try { veglia = await navigator.wakeLock?.request('screen'); } catch { veglia = null; } stato.sveglio = !!veglia; avvisa(); }

function avviaSessione(segue) {
  S = { mov: [], pos: [], arretrati: [], meta: { sessione: nuovoId(), origine: 'web', piattaforma: ios ? 'ios' : 'altro', modello: navigator.userAgent.slice(0, 200), inizio: Date.now() / 1000, segue: segue || null, orologi: [adesso()], blocchi: { movimento: 0, posizione: 0 }, blocco_s: BLOCCO_S } };
  S.gps = navigator.geolocation.watchPosition(posizione, (e) => { stato.errore = e.code === 1 ? 'Posizione non consentita: controlla Impostazioni, Privacy, Localizzazione.' : 'Posizione momentaneamente assente.'; avvisa(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  addEventListener('devicemotion', movimento);
  blocco = setInterval(() => salva(), BLOCCO_S * 1000);
}
function chiudiSessione(motivo) {
  if (!S) return coda;
  navigator.geolocation.clearWatch(S.gps); removeEventListener('devicemotion', movimento); clearInterval(blocco);
  const c = salva(motivo); S = null; return c;
}
export async function avvia() {
  stato.errore = '';
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) {
    const r = await DeviceMotionEvent.requestPermission().catch(() => 'denied');
    if (r !== 'granted') stato.errore = 'Movimento non consentito: registro solo la posizione.';
  }
  await navigator.storage?.persist?.().catch(() => {});
  Object.assign(stato, { attiva: true, inizio: Date.now(), posizioni: 0, movimenti: 0 });
  avviaSessione(); tieniSveglio(); orologio = setInterval(avvisa, 1000); avvisa();
}
export async function ferma() {
  stato.attiva = false; clearInterval(orologio); veglia?.release?.().catch(() => {}); veglia = null;
  await chiudiSessione('fermata a mano'); avvisa();
}
let interrotta = null;
document.addEventListener('visibilitychange', () => {
  if (!stato.attiva) return;
  if (document.hidden) { interrotta = S?.meta.sessione; chiudiSessione('pagina non visibile'); }   // il telefono sospende i sensori: si dichiara il buco
  else if (!S) { avviaSessione(interrotta); tieniSveglio(); }
});
addEventListener('pagehide', () => { if (S) { interrotta = S.meta.sessione; chiudiSessione('pagina chiusa'); } });
addEventListener('pageshow', (e) => { if (e.persisted && stato.attiva && !S && !document.hidden) { avviaSessione(interrotta); tieniSveglio(); } });

/* ---------- invio ---------- */
let inviando = false;
const impronta = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
async function metti(percorso, testo) {
  const corpo = new TextEncoder().encode(testo), ferma = new AbortController(), t = setTimeout(() => ferma.abort(), 20000);
  try {
    const sha = await impronta(corpo);
    const prima = Date.now();
    const r = await fetch(`${ricevitore.url}/${percorso}`, { method: 'PUT', body: corpo, signal: ferma.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'X-Atlante': ricevitore.codice, 'X-Sha256': sha } });
    if (!r.ok) throw Object.assign(new Error(`il Mac risponde ${r.status}`), { codice: r.status });
    const d = await r.json(), andata = Date.now() - prima;
    if (S && d.ora && andata < (S.meta.orologio_mac?.incertezza_s ?? Infinity) * 2000) S.meta.orologio_mac = { scarto_s: +(d.ora - (prima + andata / 2) / 1000).toFixed(3), incertezza_s: andata / 2000 };
    if (d.sha256 !== sha) throw new Error('conferma non valida');      // un 200 di un intermediario non basta per cancellare
  } finally { clearTimeout(t); }
}
export async function invia() {
  if (inviando || !ricevitore?.url) return;
  inviando = true;
  try {
    for (const k of await tx('readonly', (b) => b.getAllKeys())) {
      const v = await tx('readonly', (b) => b.get(k));
      if (v == null) continue;
      await metti(k, v); await tx('readwrite', (b) => b.delete(k));
      stato.ultimoInvio = Date.now(); await conta();
    }
    for (const k of await tx('readonly', (_, m) => m.getAllKeys())) {
      const m = await tx('readonly', (_, x) => x.get(k)), testo = JSON.stringify(m);
      await metti(`${k}/meta.json`, testo);
      // la scheda della sessione si toglie solo se è finita e nessun suo blocco è ancora qui
      const restano = await tx('readonly', (b) => b.count(IDBKeyRange.bound(k + '/', k + '/\uffff')));
      if (m.fine && !restano && !(S?.meta.sessione === k)) await tx('readwrite', (_, x) => x.delete(k));
    }
    stato.invio = '';
  } catch (e) { stato.invio = e.codice === 401 ? 'Il Mac non riconosce il codice: riapri la pagina.' : 'Mac non raggiungibile: i dati restano sul telefono e riprovo da solo.'; }
  finally { inviando = false; await conta(); }
}
/* una sessione rimasta aperta per un blocco improvviso si chiude al riavvio, con il suo motivo */
async function recupera() {
  const tutte = await tx('readonly', (_, m) => m.getAll()).catch(() => []);
  for (const m of tutte) if (!m.fine && S?.meta.sessione !== m.sessione) { m.fine = m.orologi.at(-1)[1]; m.motivo_fine = 'interruzione improvvisa'; await tx('readwrite', (_, x) => x.put(m, m.sessione)); }
}
export async function prepara(ric, quando) {
  ricevitore = ric; avvisa = quando;
  await recupera(); await conta(); invia();
  setInterval(invia, 30000); addEventListener('online', invia);
}
