// Cornice di BetLab Intelligence: schermata iniziale, stato della connessione, pannello Sistema.
// Ogni indicatore mostra un dato reale (versione, richieste API, servizi verificati con la loro latenza,
// rete, service worker, archivio locale). Nessuna attività simulata. Il motore statistico non è toccato.
import { icon, markSvg, openModal, APP_VERSION, APP_DATE, update, checkUpdate } from './ui.js';
import { store, net } from './slip.js';
import { allPreds } from './predlog.js';
import { scoreSet, wilson, MIN_N } from './value.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Number(n).toLocaleString('it-IT');
const hhmm = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const online = () => (typeof navigator !== 'undefined' && 'onLine' in navigator ? navigator.onLine : true);

let CFG = { sport: 'calcio', modelVersion: '' };
const SPORT_API = { calcio: 'football', nba: 'nba' };

// Novità reali delle ultime versioni
const CHANGELOG = [
  ['13.1', 'Torna l\'interfaccia della 12: restano il nuovo motore (classi di valore solo con quota reale, Candidato A/B/C, tre indicatori), lo scanner con filtri e la verifica con intervalli di confidenza.'],
  ['13.0', 'Valore separato dalla probabilità: classi Fortissimo · Molto forte · Forte · Interessante solo con una quota reale verificata; senza quota la selezione è un Candidato statistico (grado A/B/C). Tre indicatori in ogni scheda (probabilità, affidabilità, valore). Scanner senza numero fisso, con vista selettiva e filtri su valore atteso, vantaggio, affidabilità e formazioni ufficiali. Verifica con intervalli di confidenza e tabella per competizione. Interfaccia ridisegnata come terminale di analisi, cruscotto con rendimento reale del modello.'],
  ['12.1', 'La quota giusta minima vale sempre (prima una quota API più alta la scavalcava). Quote API senza margine o lontanissime dalla stima vengono scartate e segnalate: di solito appartengono a un\'altra linea.'],
  ['12.0', 'Nuova identità BetLab Intelligence (logo, palette, icone, banda di probabilità, pannello Sistema). Studio più diretto: massimo 10 segnali per partita, classe dai dati e dal metodo (es. duello sui falli), ammonito a parte senza classe, quote oltre 2,50 in fondo, tolta la doppia del giorno.'],
  ['11.0', 'Motore riscritto: modelli per mercato, forza delle squadre (ClubElo), GOAL/NO GOAL, ammoniti, ritardi, valore atteso sulla quota Bet365, verifica e backtest, doppie in alto.'],
  ['10.0', 'Livello dell\'avversario e precedenti nel calcolo, confronto con il mercato, ritmo NBA.'],
];

// ---------- Stato della connessione nella barra in alto ----------
function renderChip() {
  const chip = $('#net-chip'), q = $('#quota');
  if (!chip || !q) return;
  const off = !online();
  const api = SPORT_API[CFG.sport];
  const quota = net.quota?.[api];
  const recentErr = net.lastErr && (!net.lastOk || net.lastErr.at > net.lastOk.at);
  const low = quota != null && Number(quota) < 30;
  chip.classList.toggle('off', off);
  chip.classList.toggle('warn', !off && (recentErr || low));
  chip.classList.toggle('busy', (net.inflight || 0) > 0);
  q.textContent = off ? 'Offline' : quota != null ? nf(quota) : 'Online';
  chip.title = off ? 'Nessuna connessione: restano disponibili i dati già salvati'
    : `${(net.inflight || 0) > 0 ? `Richieste in corso: ${net.inflight}. ` : ''}${quota != null ? `Richieste ${api === 'nba' ? 'API-NBA' : 'API-Football'} rimaste oggi: ${nf(quota)}` : 'Connesso'}${recentErr ? ` · ultimo errore: ${net.lastErr.msg}` : ''}`;
}

// ---------- Cruscotto della pagina iniziale ----------
// Tre riquadri con dati reali: rendimento del modello (registro verificato), ultimi esiti, stato di dati e motore.
// Nessun numero dimostrativo: senza esiti verificati il riquadro lo dice.
const pctS = p => (p == null ? '–' : Math.round(p * 100) + '%');
const f3 = v => (v == null ? '–' : v.toFixed(3).replace('.', ','));
const sgn = v => (v >= 0 ? '+' : '') + Math.round(v * 100) + '%';
async function engineReadout() {
  const el = $('#engine-readout');
  if (!el) return;
  const calib = store.get(CFG.sport === 'nba' ? 'nba-calib' : 'fa-calib');
  const preds = (await allPreds()).filter(x => x.sport === CFG.sport);
  const done = preds.filter(x => x.y === 0 || x.y === 1);
  const api = SPORT_API[CFG.sport], quota = net.quota?.[api];
  el.innerHTML = `<dt>Motore</dt><dd><b>${esc(CFG.modelVersion)}</b></dd>
    <dt>Calibrazione</dt><dd>${calib ? `appresa · ${Object.keys(calib).length} gruppi` : 'prudente di base'}</dd>
    <dt>Richieste API rimaste</dt><dd>${quota != null ? `<b>${nf(quota)}</b>` : 'non ancora lette'}</dd>
    <dt>Ultimo dato ricevuto</dt><dd>${net.lastOk ? hhmm(net.lastOk.at) : '–'}</dd>
    <dt>Ultimo errore</dt><dd class="${net.lastErr ? 'badc' : ''}">${net.lastErr ? `${hhmm(net.lastErr.at)} · ${esc(String(net.lastErr.msg).slice(0, 60))}` : 'nessuno'}</dd>`;
  const m = $('#dash-model');
  if (m) {
    const sc = scoreSet(done), shownS = scoreSet(done.filter(x => x.shown !== false));
    const base = sc.n ? scoreSet(done.map(x => ({ ...x, p: sc.hit }))) : null;
    const ci = sc.n ? wilson(Math.round(sc.hit * sc.n), sc.n) : null;
    m.innerHTML = `<h4>Rendimento del modello</h4>${!sc.n ? `<p class="small muted">${nf(preds.length)} previsioni registrate, nessuna ancora verificata. Dopo le partite apri <b>Verifica</b> e premi "Verifica esiti": qui compariranno calibrazione e rendimento reali.</p>` : `
      <div class="mini-kpis">
        <div><span>Esiti</span><b>${nf(sc.n)}</b></div>
        <div><span>Stima media</span><b>${pctS(sc.meanP)}</b></div>
        <div><span>Riuscite</span><b>${pctS(sc.hit)}</b><small>${ci ? `${pctS(ci.lo)}–${pctS(ci.hi)}` : ''}</small></div>
        <div><span>Brier</span><b class="${sc.brier < base.brier ? 'okc' : 'badc'}">${f3(sc.brier)}</b><small>rif. ${f3(base.brier)}</small></div>
        ${sc.withOdds ? `<div><span>ROI (quote reali)</span><b class="${sc.roi >= 0 ? 'okc' : 'badc'}">${sgn(sc.roi)}</b><small>${sc.withOdds} giocate</small></div>` : ''}
        <div><span>Mostrate</span><b>${pctS(shownS.hit)}</b><small>${nf(shownS.n)} esiti</small></div>
      </div>${sc.n < MIN_N ? `<p class="small muted">Meno di ${MIN_N} esiti: numeri ancora indicativi.</p>` : ''}`}`;
  }
  const r = $('#dash-recent');
  if (r) {
    const last = [...done].sort((a, b) => Date.parse(b.kickoff) - Date.parse(a.kickoff)).slice(0, 6);
    r.innerHTML = `<h4>Ultimi esiti verificati</h4>${last.length ? `<ul class="recent">${last.map(x => `<li><span class="rc-l"><b>${esc(x.label || '')}</b><small>${esc(x.match || '')}</small></span><span class="rc-p">${pctS(x.p)}</span><span class="rc-y ${x.y ? 'okc' : 'badc'}">${icon(x.y ? 'ok' : 'ko', 'sm')}</span></li>`).join('')}</ul>` : '<p class="small muted">Nessun esito verificato.</p>'}`;
  }
}

// Navigazione principale: Partite · Scanner · Verifica (usa i pulsanti esistenti, evidenzia la vista attiva)
function bindViewNav() {
  const nav = $('.view-nav');
  if (!nav) return;
  const go = { picker: () => $('#home-link')?.click(), scanner: () => $('#scan-btn')?.click(), lab: () => $('#lab-btn')?.click() };
  nav.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => go[b.dataset.goto]?.()));
  const sync = () => {
    const vis = ['picker', 'scanner', 'analysis', 'lab'].find(id => { const e = document.getElementById(id); return e && !e.classList.contains('hidden'); }) || 'picker';
    const cur = vis === 'analysis' ? 'picker' : vis;
    nav.querySelectorAll('[data-goto]').forEach(b => b.classList.toggle('on', b.dataset.goto === cur));
    document.body.dataset.view = vis;
  };
  const mo = new MutationObserver(sync);
  for (const id of ['picker', 'scanner', 'analysis', 'lab']) { const e = document.getElementById(id); if (e) mo.observe(e, { attributes: true, attributeFilter: ['class'] }); }
  sync();
}

// ---------- Schermata iniziale: passi di avvio reali ----------
function bootSplash() {
  const sp = $('#splash');
  if (!sp || document.documentElement?.classList?.contains?.('no-splash')) return;
  try { sessionStorage.setItem('bl-splash', '1'); } catch { /* privato */ }
  const list = $('#boot');
  const t0 = performance.now();
  const lines = [];
  let shown = 0, closed = false, ready = false;
  const add = (label, value, cls = '') => { lines.push([label, value, cls]); };
  const flush = () => {
    if (!list || closed) return;
    while (shown < lines.length) {
      const [l, v, c] = lines[shown++];
      const li = document.createElement('li');
      li.style.animationDelay = `${(shown - 1) * 110}ms`;
      li.innerHTML = `<span>${esc(l)}</span><b class="${c}">${esc(v)}</b>`;
      list.appendChild(li);
    }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    sp.classList.add('out');
    setTimeout(() => sp.remove?.(), 750);
  };
  add('Interfaccia', `versione ${APP_VERSION}`, 'ok');
  add('Motore', CFG.modelVersion, 'ok');
  const calib = store.get(CFG.sport === 'nba' ? 'nba-calib' : 'fa-calib');
  add('Calibrazione', calib ? 'appresa dal backtest' : 'prudente di base');
  add('Rete', online() ? 'online' : 'offline: dati salvati', online() ? 'ok' : 'warn');
  flush();
  allPreds().then(l => { const n = l.filter(x => x.sport === CFG.sport).length; add('Registro previsioni', `${nf(n)} voci`); flush(); });
  addEventListener('betlab:ready', e => {
    const d = e.detail || {};
    add(CFG.sport === 'nba' ? 'Calendario della notte' : 'Calendario del giorno', d.error ? 'non disponibile' : `${nf(d.count || 0)} partite`, d.error ? 'warn' : 'ok');
    flush(); ready = true;
    const wait = Math.max(450, 1900 - (performance.now() - t0));
    setTimeout(close, wait);
  }, { once: true });
  setTimeout(() => { if (!ready) close(); }, 3400);
  sp.addEventListener('click', close);
  addEventListener('keydown', close, { once: true });
}

// ---------- Pannello Sistema ----------
const svc = {};
async function ping(id, url) {
  const t = performance.now();
  svc[id] = { state: 'run' };
  paintServices();
  try {
    const pass = store.get('fa-pass');
    const r = await fetch(url, { headers: pass ? { 'x-app-pass': pass } : {}, cache: 'no-store' });
    const ms = Math.round(performance.now() - t);
    let body = null;
    try { body = await r.json(); } catch { body = null; }
    if (r.status === 503 && id === 'b365') svc[id] = { state: 'warn', ms, msg: 'non collegato: aggiungi APIFY_TOKEN su Vercel' };
    else if (r.status === 401) svc[id] = { state: 'warn', ms, msg: 'password del sito richiesta' };
    else if (!r.ok) svc[id] = { state: 'bad', ms, msg: body?.error || `errore ${r.status}` };
    else {
      const e = body?.errors;
      const hasErr = e && (Array.isArray(e) ? e.length : Object.keys(e).length);
      svc[id] = hasErr ? { state: 'bad', ms, msg: Object.values(e).join(' ') } : { state: 'ok', ms, body: body?.response };
    }
    const q = r.headers.get('x-quota-remaining');
    if (q && (id === 'football' || id === 'nba')) { net.quota[id] = q; renderChip(); }
  } catch (e) {
    svc[id] = { state: 'bad', ms: null, msg: online() ? 'non raggiungibile' : 'sei offline' };
  }
  paintServices();
}
const SERVICES = [
  ['football', 'API-Football', 'statistiche, quote e formazioni del calcio', '/api/football?path=status'],
  ['nba', 'API-NBA', 'partite e statistiche NBA', '/api/nba?path=status'],
  ['elo', 'ClubElo', 'forza dei club europei', '/api/elo?path=elo'],
  ['espn', 'ESPN', 'injury report NBA', '/api/nbainjuries?path=injuries'],
  ['b365', 'Bet365 (Apify)', 'linee e quote reali di tiri, falli, corner e giocatori', '/api/bet365?path=status'],
];
function detailOf(id, s) {
  if (!s) return ['', 'da verificare'];
  if (s.state === 'run') return ['', 'verifica…'];
  if (s.state !== 'ok') return [s.msg || 'errore', s.ms != null ? `${s.ms} ms` : '—'];
  const b = s.body;
  let d = 'attivo';
  if ((id === 'football' || id === 'nba') && b && !Array.isArray(b)) {
    const sub = b.subscription || {}, rq = b.requests || {};
    d = `piano ${sub.plan || '—'}${sub.active === false ? ' (non attivo)' : ''} · ${nf(rq.current ?? 0)}/${nf(rq.limit_day ?? 0)} richieste oggi`;
  } else if (id === 'elo' && Array.isArray(b)) d = `${nf(b.length)} club aggiornati`;
  else if (id === 'espn' && Array.isArray(b)) d = `${nf(b.length)} giocatori nel report`;
  return [d, `${s.ms} ms`];
}
function paintServices() {
  const box = document.getElementById?.('sys-services');
  if (!box) return;
  box.innerHTML = SERVICES.map(([id, name, what]) => {
    const s = svc[id];
    const [d, right] = detailOf(id, s);
    const st = !s ? 'idle' : s.state;
    return `<div class="srow"><i class="dot ${st === 'ok' ? '' : st}"></i><span>${esc(name)}<small>${esc(d || what)}</small></span><b class="${st === 'ok' ? '' : 'muted'}">${esc(right)}</b></div>`;
  }).join('');
  const done = SERVICES.filter(([id]) => svc[id] && svc[id].state !== 'run');
  const ok = done.filter(([id]) => svc[id].state === 'ok').length;
  const ring = document.getElementById?.('sys-ring');
  if (ring && done.length === SERVICES.length) {
    ring.style.setProperty('--p', Math.round(ok / SERVICES.length * 100));
    ring.classList.toggle('warn', ok < SERVICES.length);
    ring.querySelector('b').textContent = `${ok}/${SERVICES.length}`;
    const cap = document.getElementById('sys-ring-cap');
    if (cap) cap.textContent = ok === SERVICES.length ? 'servizi operativi' : 'servizi con problemi';
  }
}
function runChecks() { for (const [id, , , url] of SERVICES) ping(id, url); }

function bytesOf(prefixes) {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (prefixes.some(p => k.startsWith(p))) n += (k.length + (localStorage.getItem(k) || '').length) * 2; } } catch { /* niente */ }
  return n;
}
const mb = b => (b / 1048576).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' MB';

async function openSystem() {
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const swOn = !!navigator.serviceWorker?.controller;
  const conn = navigator.connection;
  const calib = store.get(CFG.sport === 'nba' ? 'nba-calib' : 'fa-calib');
  const params = store.get('fa-params');
  const slip = (store.get('fa-basket') || []).length, hist = (store.get('fa-history') || []).length;
  const uodds = Object.keys(store.get('fa-uodds') || {}).length;
  const upd = update.latest == null ? '<span class="muted">controllo in corso…</span>'
    : update.latest === APP_VERSION ? `${icon('ok', 'sm')} Ultima versione installata` : `Disponibile la ${esc(update.latest)}`;
  openModal(`<div class="sys">
    <div class="sys-id">${markSvg()}<div><h2>BETLAB INTELLIGENCE</h2><p>Versione ${APP_VERSION} · ${new Date(APP_DATE).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })} · motore ${esc(CFG.modelVersion)}</p></div>
      <div class="sys-health"><div class="ring" id="sys-ring"><b>…</b></div><div class="small muted" id="sys-ring-cap" style="margin-top:4px">verifica servizi</div></div></div>
    <div class="sys-sec"><h4><span>${icon('server')}Servizi</span><button class="ghost small" id="sys-recheck">${icon('refresh')}Ricontrolla</button></h4><div id="sys-services"></div></div>
    <div class="sys-sec"><h4><span>${icon('wifi')}Connessioni</span></h4><div class="kv">
      <span>Rete</span><b>${online() ? `Online${conn?.effectiveType ? ` · ${esc(conn.effectiveType)}` : ''}` : 'Offline'}</b>
      <span>Funzionamento offline</span><b>${swOn ? 'attivo (service worker)' : 'non attivo in questa apertura'}</b>
      <span>Installazione</span><b>${standalone ? 'app sulla schermata Home' : 'nel browser'}</b>
      <span>Richieste in questa sessione</span><b>${nf(net.total || 0)}${net.errors ? ` · ${nf(net.errors)} con errore` : ''}</b>
      <span>Ultima risposta API</span><b>${net.lastOk ? hhmm(net.lastOk.at) : '—'}</b>
    </div></div>
    <div class="sys-sec"><h4><span>${icon('db')}Dati su questo dispositivo</span></h4><div class="kv" id="sys-data">
      <span>Previsioni nel registro</span><b id="sys-preds">…</b>
      <span>Calibrazione</span><b>${calib ? `appresa · ${Object.keys(calib).length} gruppi` : 'prudente di base'}</b>
      ${CFG.sport === 'calcio' ? `<span>Parametri del modello</span><b>${params ? 'tarati dal backtest' : 'manuale (75/25)'}</b>` : ''}
      <span>Quote Bet365 inserite</span><b>${nf(uodds)}</b>
      <span>Selezioni · storico</span><b>${nf(slip)} · ${nf(hist)}</b>
      <span>Statistiche salvate</span><b>${mb(bytesOf(['fa-fx', 'fa-season', 'fa-day', 'fa-h2h', 'fa-odds', 'fa-elo', 'fa-league', 'fa-coach', 'nba-']))}</b>
      <span>Spazio usato dal sito</span><b id="sys-quota">—</b>
    </div></div>
    <div class="sys-sec"><h4><span>${icon('download')}Aggiornamenti</span><button class="ghost small" id="sys-upd">${icon('refresh')}Controlla ora</button></h4>
      <div class="kv"><span>Stato</span><b id="sys-upd-state">${upd}</b><span>Ultimo controllo</span><b id="sys-upd-at">${update.checkedAt ? hhmm(update.checkedAt) : '—'}</b></div>
      <ul class="changelog">${CHANGELOG.map(([v, t]) => `<li><b>${v}</b><span>${esc(t)}</span></li>`).join('')}</ul></div>
  </div>`, 'sysmodal');
  paintServices();
  if (!SERVICES.some(([id]) => svc[id])) runChecks();
  else paintServices();
  $('#sys-recheck').onclick = runChecks;
  $('#sys-upd').onclick = async () => {
    $('#sys-upd-state').textContent = 'controllo…';
    await checkUpdate();
    const st = $('#sys-upd-state');
    if (st) st.innerHTML = update.error ? `non riuscito (${esc(update.error)})` : update.latest === APP_VERSION ? `${icon('ok', 'sm')} Ultima versione installata` : `Disponibile la ${esc(update.latest)}`;
    const at = $('#sys-upd-at'); if (at && update.checkedAt) at.textContent = hhmm(update.checkedAt);
  };
  allPreds().then(l => { const mine = l.filter(x => x.sport === CFG.sport); const el = $('#sys-preds'); if (el) el.textContent = `${nf(mine.length)} · ${nf(mine.filter(x => x.y === 0 || x.y === 1).length)} verificate`; });
  navigator.storage?.estimate?.().then(e => { const el = $('#sys-quota'); if (el && e?.usage != null) el.textContent = `${mb(e.usage)}${e.quota ? ` su ${mb(e.quota)}` : ''}`; }).catch(() => {});
}

// ---------- Guida rapida ----------
function openHelp() {
  const nba = CFG.sport === 'nba';
  openModal(`<div class="sys">
    <div class="sys-id">${markSvg()}<div><h2>COME FUNZIONA</h2><p>Guida rapida a BetLab Intelligence</p></div></div>
    <div class="sys-sec"><h4><span>${icon('search')}1 · Scegli la partita</span></h4><p class="small muted">Scegli ${nba ? 'la notte' : 'il giorno'}, cerca la squadra e tocca la partita. In alto passi da Calcio a NBA. ${nba ? '' : 'La stella accanto a un campionato lo mette tra i preferiti.'}</p></div>
    <div class="sys-sec"><h4><span>${icon('podium')}2 · Leggi lo studio</span></h4><p class="small muted">Vedi al massimo 10 segnali, in ordine di classifica. Su ogni scheda trovi la linea, la probabilità, la quota giusta e il contesto della partita. ${nba ? '' : 'Trovi anche i criteri del metodo: ✓ rispettato, ✗ no.'} La banda mostra la stima (punto), l'incertezza (fascia) e la quota Bet365 (linea arancio): se il punto supera la linea c'è valore.</p></div>
    <div class="sys-sec"><h4><span>${icon('gem')}3 · Le classi</span></h4><p class="small muted">Tre misure separate in ogni scheda: <b>probabilità</b> (quanto è probabile l'evento), <b>affidabilità</b> (qualità dei dati) e <b>valore</b> (probabilità × quota − 1, solo con una quota reale). Le classi di valore — <b>Fortissimo</b>, <b>Molto forte</b>, <b>Forte</b>, <b>Interessante</b> — richiedono una quota verificata (API o inserita da te). Senza quota la selezione è un <b>Candidato</b> con grado statistico A/B/C: forza dei dati, non una giocata di valore. <b>Da evitare</b>: contraddizioni importanti o quota che paga meno del giusto. Titolarità non confermata: al massimo Forte.</p></div>
    <div class="sys-sec"><h4><span>${icon('trend')}4 · La quota Bet365</span></h4><p class="small muted">Se il collegamento Bet365 è attivo, l'app usa le linee e le quote vere e scarta quelle troppo basse o senza vantaggio. Se non è attivo, inserisci tu la quota nella scheda: conviene giocare solo sopra la quota indicata ("conviene sopra…").</p></div>
    <div class="sys-sec"><h4><span>${icon('link')}5 · Doppia, scanner e selezioni</span></h4><p class="small muted"><b>Doppia della partita</b>: le prime due della classifica combinate. <b>Scanner</b>: studia tutte le partite ${nba ? 'della notte' : 'di un campionato'} e crea la classifica generale. <b>+ Selezione</b> aggiunge una giocata al tasto Selezioni; da lì la salvi nello storico quando giochi.</p></div>
    <div class="sys-sec"><h4><span>${icon('refresh')}6 · Storico e verifica</span></h4><p class="small muted">Nello <b>Storico</b> premi "Verifica esiti" per vedere quali giocate sono entrate. Con "Trasferisci" porti lo storico dal telefono al PC e viceversa. "Verifica modello" (pagina iniziale) mostra quanto escono davvero le giocate per classe e per fascia di quota.</p></div>
    <div class="sys-sec"><h4><span>${icon('chip')}7 · Sistema</span></h4><p class="small muted">Il pallino in alto è verde se sei online, giallo se c'è un errore o restano poche richieste API, rosso se sei offline. Il tasto chip apre lo stato dei servizi, la versione e gli aggiornamenti.</p></div>
    <p class="small faint" style="margin-top:12px">Le probabilità sono stime: nessuna giocata è sicura. Gioca responsabilmente.</p>
  </div>`, 'sysmodal');
}

// ---------- Avvio ----------
export function initShell(cfg) {
  CFG = { ...CFG, ...cfg };
  if (typeof document === 'undefined') return;
  bootSplash();
  renderChip();
  engineReadout();
  bindViewNav();
  addEventListener('betlab:net', () => { clearTimeout(engineReadout.t); engineReadout.t = setTimeout(engineReadout, 400); });
  addEventListener('betlab:net', renderChip);
  addEventListener('online', renderChip); addEventListener('offline', renderChip);
  const sys = $('#sys-btn'); if (sys) sys.onclick = openSystem;
  const help = $('#help-btn'); if (help) help.onclick = openHelp;
  const chip = $('#net-chip'); if (chip) chip.onclick = openSystem;
  const brand = $('#home-link');
  brand?.addEventListener?.('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); brand.click?.(); } });
  addEventListener('betlab:preds', engineReadout);
}
export const readyEvent = detail => { try { dispatchEvent(new CustomEvent('betlab:ready', { detail })); } catch { /* niente */ } };
