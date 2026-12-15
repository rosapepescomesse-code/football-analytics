// Selezioni + Storico con verifica automatica degli esiti (calcio e NBA).
// Tutto resta salvato su questo dispositivo (localStorage).
import { compactFixture, FINISHED } from './fb-data.js';
import { compactStats, isFinished as nbaFinished } from './nba-analysis.js';
import { resolveFootball, resolveNba } from './resolve.js';
import { groupBy } from './value.js';

const ic = (n, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt2 = v => Number(v).toFixed(2).replace('.', ',');

// Memoria del telefono: selezioni, storico, impostazioni, quote inserite e calibrazione non vengono mai cancellate;
// i dati di cache (statistiche già scaricate) sì, partendo dai più vecchi, quando lo spazio finisce.
export const KEEP = new Set(['fa-sync', 'fa-basket', 'fa-history', 'fa-settings', 'fa-favs', 'fa-pass', 'fa-uodds', 'fa-calib', 'fa-params', 'fa-lab', 'nba-calib', 'nba-lab']);
const isCache = k => !KEEP.has(k) && /^(fa-|nba-)/.test(k);

function evict(fraction = 0.3) {
  const items = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!isCache(k)) continue;
    let exp = 0;
    try { exp = JSON.parse(localStorage.getItem(k))?.exp || 0; } catch { /* rotto */ }
    items.push([k, exp]);
  }
  items.sort((a, b) => a[1] - b[1]);
  const n = Math.max(1, Math.ceil(items.length * fraction));
  items.slice(0, n).forEach(([k]) => localStorage.removeItem(k));
  return items.length > 0;
}

// Copia di sicurezza in IndexedDB dei dati personali: Safari può cancellare il localStorage dei siti
// non aperti da qualche giorno. All'avvio, se un dato manca, viene ripristinato dalla copia.
const BACKUP = new Set(['fa-basket', 'fa-history', 'fa-uodds', 'fa-favs', 'fa-calib', 'nba-calib', 'fa-params', 'fa-settings']);
let bdb = null;
function backupDb() {
  if (bdb) return bdb;
  bdb = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('no idb')); return; }
    const r = indexedDB.open('betlab-backup', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return bdb;
}
function backupPut(k, raw) { backupDb().then(d => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(raw, k); }).catch(() => {}); }
export async function restoreBackup() {
  try {
    const d = await backupDb();
    const keys = [...BACKUP].filter(k => localStorage.getItem(k) == null);
    let n = 0;
    for (const k of keys) {
      const raw = await new Promise(res => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
      if (raw) { try { localStorage.setItem(k, raw); n++; } catch { /* pieno */ } }
    }
    return n;
  } catch { return 0; }
}
try { navigator.storage?.persist?.(); } catch { /* non supportato */ }

// ---------- Salvataggio online (selezioni, storico, quote inserite, preferiti) ----------
// Ogni modifica viene inviata al server dopo un attimo; all'apertura si scarica e si unisce.
// Così i dati sono gli stessi su Safari, sull'app della schermata Home e sul PC, e non si perdono.
const SYNC_KEYS = new Set(['fa-basket', 'fa-history', 'fa-uodds', 'fa-favs']);
let syncing = false, pushT = null;
const meta = () => { try { return JSON.parse(localStorage.getItem('fa-sync')) || {}; } catch { return {}; } };
const setMeta = m => { try { localStorage.setItem('fa-sync', JSON.stringify(m)); } catch { /* pieno */ } };
export const syncState = { status: 'idle', at: null, error: null };
const emitSync = () => { try { dispatchEvent(new CustomEvent('betlab:sync', { detail: syncState })); } catch { /* niente */ } };
function markDirty(k) {
  if (syncing) return;
  const m = meta(); m[k] = Date.now(); setMeta(m);
  clearTimeout(pushT); pushT = setTimeout(pushSync, 1500);
}
const readKey = k => { try { return JSON.parse(localStorage.getItem(k))?.v ?? null; } catch { return null; } };
const writeKey = (k, v) => { const val = JSON.stringify({ v, exp: 0 }); try { localStorage.setItem(k, val); backupPut(k, val); } catch { /* pieno */ } };
async function pushSync() {
  if (typeof fetch === 'undefined') return;
  const m = meta();
  const body = { v: 1, at: Date.now(), times: { 'fa-basket': m['fa-basket'] || 0, 'fa-favs': m['fa-favs'] || 0 }, hdel: m.hdel || [],
    data: Object.fromEntries([...SYNC_KEYS].map(k => [k, readKey(k)])) };
  try {
    syncState.status = 'run'; emitSync();
    const pass = (() => { try { return JSON.parse(localStorage.getItem('fa-pass'))?.v; } catch { return null; } })();
    const r = await fetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json', ...(pass ? { 'x-app-pass': pass } : {}) }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `errore ${r.status}`);
    Object.assign(syncState, { status: 'ok', at: Date.now(), error: null });
  } catch (e) { Object.assign(syncState, { status: 'err', error: e.message }); }
  emitSync();
}
export async function pullSync() {
  if (typeof fetch === 'undefined') return false;
  try {
    syncState.status = 'run'; emitSync();
    const pass = (() => { try { return JSON.parse(localStorage.getItem('fa-pass'))?.v; } catch { return null; } })();
    const r = await fetch('/api/sync', { cache: 'no-store', headers: pass ? { 'x-app-pass': pass } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `errore ${r.status}`);
    const rem = j.response;
    const m = meta();
    let changed = false;
    if (rem?.data) {
      syncing = true;
      // selezioni e preferiti: vince la modifica più recente
      for (const k of ['fa-basket', 'fa-favs']) {
        if ((rem.times?.[k] || 0) > (m[k] || 0) && rem.data[k] != null) { writeKey(k, rem.data[k]); m[k] = rem.times[k]; changed = true; }
      }
      // storico: unione per id (le voci verificate vincono), senza resuscitare quelle cancellate
      const del = new Set([...(m.hdel || []), ...(rem.hdel || [])]);
      const rank = x => (x.status && x.status !== 'attesa' ? 1 : 0);
      const map = new Map((readKey('fa-history') || []).map(x => [x.id, x]));
      const before = map.size;
      for (const x of rem.data['fa-history'] || []) { const o = map.get(x.id); if (!o || rank(x) > rank(o)) { map.set(x.id, x); if (!o) changed = true; } }
      for (const id of del) map.delete(id);
      const merged = [...map.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      if (merged.length !== before || changed) writeKey('fa-history', merged);
      m.hdel = [...del].slice(-2000);
      // quote inserite: per ogni chiave la più recente
      const uo = readKey('fa-uodds') || {};
      for (const [k, v] of Object.entries(rem.data['fa-uodds'] || {})) if (!uo[k] || (v.t || 0) > (uo[k].t || 0)) { uo[k] = v; changed = true; }
      writeKey('fa-uodds', uo);
      setMeta(m);
      syncing = false;
    }
    Object.assign(syncState, { status: 'ok', at: Date.now(), error: null });
    emitSync();
    pushSync();
    return changed;
  } catch (e) { syncing = false; Object.assign(syncState, { status: 'err', error: e.message }); emitSync(); return false; }
}
export function forgetHistory(ids) { const m = meta(); m.hdel = [...new Set([...(m.hdel || []), ...ids])].slice(-2000); setMeta(m); }

export const store = {
  get(k) { try { const o = JSON.parse(localStorage.getItem(k)); if (!o) return null; if (o.exp && o.exp < Date.now()) return null; return o.v; } catch { return null; } },
  set(k, v, ttl) {
    const val = JSON.stringify({ v, exp: ttl ? Date.now() + ttl : 0 });
    for (let attempt = 0; attempt < 6; attempt++) {
      try { localStorage.setItem(k, val); if (BACKUP.has(k)) backupPut(k, val); if (SYNC_KEYS.has(k)) markDirty(k); return true; } catch { if (!evict(attempt < 3 ? 0.3 : 0.6)) break; }
    }
    return false;
  },
};

// Pulizia all'avvio: dati delle versioni vecchie e dati scaduti
(function cleanup() {
  try {
    const now = Date.now(), drop = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!isCache(k)) continue;
      if (/^fa-fx-|^fa-fx2-|^fa-fx3-|^fa-day-|^fa-day2-|^fa-season-|^fa-odds-|^fa-h2h-|^fa-league-|^nba-g-|^nba-g2-|^nba-stats-|^nba-stats2-/.test(k)) { drop.push(k); continue; }
      try { const o = JSON.parse(localStorage.getItem(k)); if (o && o.exp && o.exp < now) drop.push(k); } catch { drop.push(k); }
    }
    drop.forEach(k => localStorage.removeItem(k));
  } catch { /* niente */ }
})();

// ---------- Quote Bet365 inserite dall'utente (usate esattamente come inserite) ----------
const UO = 'fa-uodds';
export const userOdds = () => store.get(UO) || {};
export function setUserOdds(key, odds) {
  const m = userOdds();
  if (odds > 1) m[key] = { o: Math.round(odds * 100) / 100, t: Date.now() }; else delete m[key];
  // tengo al massimo 3000 quote (le più vecchie escono)
  const e = Object.entries(m);
  if (e.length > 3000) e.sort((a, b) => a[1].t - b[1].t).slice(0, e.length - 3000).forEach(([k]) => delete m[k]);
  store.set(UO, m);
}

// ---------- Chiamate al server (comuni) ----------
// Stato reale della rete per gli indicatori dell'interfaccia: richieste in corso, totali, errori, quota rimasta.
export const net = { inflight: 0, total: 0, errors: 0, quota: {}, lastOk: null, lastErr: null };
const emitNet = () => { try { dispatchEvent(new CustomEvent('betlab:net', { detail: net })); } catch { /* fuori dal browser */ } };
// v13.2: richieste uguali già in corso condivise (niente doppio consumo di quota), tempo massimo di attesa,
// un solo nuovo tentativo per errori temporanei (rete, 429, 5xx). Gli errori "veri" (401, 4xx) non si ripetono.
const INFLIGHT = new Map();
export const NET_CFG = { timeoutMs: 25000, retryDelayMs: 1200 };
class ApiError extends Error { constructor(msg, retry) { super(msg); this.retry = retry; } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
export function callApi(endpoint, path, params = {}) {
  const id = endpoint + '?' + new URLSearchParams({ path, ...params });
  // ogni chiamante riceve la sua lista (chi la riordina non cambia quella degli altri)
  const own = pr => pr.then(a => (Array.isArray(a) ? a.slice() : a));
  if (INFLIGHT.has(id)) return own(INFLIGHT.get(id));
  const run = (async () => {
    net.inflight++; net.total++; emitNet();
    try {
      let out;
      try { out = await rawCall(endpoint, path, params); }
      catch (e) {
        if (!e.retry) throw e;
        await sleep(e.wait || NET_CFG.retryDelayMs);
        out = await rawCall(endpoint, path, params);
      }
      net.lastOk = { at: Date.now(), endpoint };
      return out;
    } catch (e) {
      net.errors++; net.lastErr = { at: Date.now(), endpoint, msg: e.message };
      throw e;
    } finally { net.inflight--; INFLIGHT.delete(id); emitNet(); }
  })();
  INFLIGHT.set(id, run);
  return own(run);
}
async function rawCall(endpoint, path, params) {
  const qs = new URLSearchParams({ path, ...params });
  const pass = store.get('fa-pass');
  const fresh = path === 'fixtures/lineups' || path === 'injuries' || endpoint === 'nbainjuries';
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl && setTimeout(() => ctl.abort(), NET_CFG.timeoutMs);
  let r;
  try { r = await fetch(`/api/${endpoint}?` + qs, { headers: pass ? { 'x-app-pass': pass } : {}, cache: fresh ? 'no-store' : 'default', signal: ctl?.signal }); }
  catch (e) {
    throw new ApiError(e?.name === 'AbortError' ? 'Il server non ha risposto in tempo. Riprova.' : 'Connessione assente o instabile. Riprova.', true);
  } finally { if (timer) clearTimeout(timer); }
  const q = r.headers.get('x-quota-remaining');
  if (q) net.quota[endpoint] = q;
  let body;
  try { body = await r.json(); } catch { throw new ApiError('Risposta non valida dal server.', r.status >= 500); }
  if (r.status === 401) { $('#pass-box')?.classList.remove('hidden'); throw new Error('Inserisci la password del sito.'); }
  if (!r.ok) {
    const err = new ApiError(body.error || body.message || `Errore ${r.status}`, r.status === 429 || r.status >= 502);
    const ra = Number(r.headers.get('retry-after'));
    if (r.status === 429 && ra > 0) err.wait = Math.min(ra, 5) * 1000;
    throw err;
  }
  const e = body.errors;
  if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) {
    const msg = Object.values(e).join(' ');
    throw new ApiError(msg, /rate ?limit|too many/i.test(msg));
  }
  return body.response || [];
}

// ---------- Registro dei segnali mostrati ----------
const REG = new Map();
let onChange = () => {};
export function register(key, sig, ctx) { REG.set(key, { sig, ctx }); }
export const labelOf = s => s.type === 'player' ? `${s.player.name} — ${s.market} ${s.line ?? s.k + '+'}` : `${s.label} — ${s.line}`;

const SLIP = 'fa-basket', HIST = 'fa-history';
const syncLabel = () => syncState.status === 'ok' ? `Salvate online · ${new Date(syncState.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}` : syncState.status === 'run' ? 'Salvataggio online…' : syncState.status === 'err' ? `Solo su questo dispositivo (${syncState.error})` : 'Salvataggio online…';
const slip = () => (store.get(SLIP) || []).filter(x => x.spec);
const hist = () => store.get(HIST) || [];
export const inSlip = key => slip().some(x => x.key === key);

export function toggle(key) {
  let b = slip();
  if (b.some(x => x.key === key)) b = b.filter(x => x.key !== key);
  else {
    const r = REG.get(key);
    if (!r) return;
    const { sig: s, ctx } = r;
    b.push({
      key, sport: ctx.sport, matchId: ctx.matchId, match: ctx.match, date: ctx.date, homeId: ctx.homeId, awayId: ctx.awayId,
      text: labelOf(s), level: s.level, p: s.p, fair: s.fair, real: s.odds > 1 ? s.odds : null, family: s.family,
      spec: s.spec || (s.type === 'player' ? { type: 'player', pid: s.player.id, mkey: s.mkey, k: s.k } : { type: 'team', metric: s.metric, scope: s.scope, dir: s.dir, k: s.k }),
    });
  }
  if (!store.set(SLIP, b)) alert('Memoria del telefono piena: impossibile salvare la selezione.');
  render(); onChange();
}

// ---------- Cassetto laterale ----------
let tab = 'slip';
export function initSlip(opts = {}) {
  onChange = opts.onChange || onChange;
  $('#basket-btn').onclick = () => { $('#basket').classList.toggle('hidden'); render(); };
  render();
  restoreBackup().then(n => { if (n) { render(); onChange(); } }).then(() => pullSync()).then(ch => { if (ch) { render(); onChange(); } });
  addEventListener('betlab:sync', () => { const el = document.getElementById?.('sync-state'); if (el) el.textContent = syncLabel(); });
}

// ---------- Trasferimento tra dispositivi (telefono ↔ PC) ----------
const TRANSFER = ['fa-history', 'fa-basket', 'fa-uodds', 'fa-favs'];
function exportCode() {
  const data = { v: 1, at: Date.now(), d: Object.fromEntries(TRANSFER.map(k => [k, store.get(k)]).filter(([, v]) => v != null)) };
  return 'BETLAB1:' + btoa(unescape(encodeURIComponent(JSON.stringify(data))));
}
function importCode(code) {
  const txt = String(code || '').trim().replace(/^BETLAB1:/, '');
  const data = JSON.parse(decodeURIComponent(escape(atob(txt))));
  const d = data.d || {};
  // storico: unione per id, a parità tiene la voce già verificata
  const rank = x => (x.status && x.status !== 'attesa' ? 1 : 0);
  const m = new Map(hist().map(x => [x.id, x]));
  for (const x of d['fa-history'] || []) { const o = m.get(x.id); if (!o || rank(x) > rank(o)) m.set(x.id, x); }
  const merged = [...m.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  store.set(HIST, merged);
  const bk = new Map(slip().map(x => [x.key, x])); for (const x of d['fa-basket'] || []) if (!bk.has(x.key)) bk.set(x.key, x);
  store.set(SLIP, [...bk.values()]);
  store.set('fa-uodds', { ...(d['fa-uodds'] || {}), ...(store.get('fa-uodds') || {}) });
  store.set('fa-favs', [...new Set([...(store.get('fa-favs') || []), ...(d['fa-favs'] || [])])]);
  return merged.length;
}
function openTransfer() {
  const code = exportCode();
  const box = $('#drawer-body');
  box.innerHTML = `<div class="hstats"><div class="hrow big"><span>Trasferisci lo storico</span></div>
    <p class="small muted">1. Su questo dispositivo copia il codice (contiene storico, selezioni, quote inserite e preferiti).<br>2. Mandalo a te stesso (WhatsApp, mail, note).<br>3. Sull'altro dispositivo apri Storico → Trasferisci, incollalo in "Importa" e premi Unisci. Le voci si sommano, nessuna viene persa.</p>
    <textarea id="tr-out" readonly rows="3" style="width:100%;font-size:12px">${esc(code)}</textarea>
    <div class="drawer-actions"><button id="tr-copy">${ic('clip')}Copia codice</button><button class="ghost" id="tr-file">${ic('download')}Scarica file</button></div>
    <div class="hsep">Importa da un altro dispositivo</div>
    <textarea id="tr-in" rows="3" style="width:100%;font-size:12px" placeholder="Incolla qui il codice BETLAB1:…"></textarea>
    <div class="drawer-actions"><button id="tr-merge">${ic('refresh')}Unisci</button><button class="ghost" id="tr-back">Indietro</button></div>
    <div id="tr-msg" class="small"></div></div>`;
  $('#tr-copy').onclick = async () => { try { await navigator.clipboard.writeText(code); $('#tr-msg').textContent = 'Codice copiato.'; } catch { $('#tr-out').select(); document.execCommand?.('copy'); $('#tr-msg').textContent = 'Codice selezionato: copialo.'; } };
  $('#tr-file').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' })); a.download = `betlab-storico-${new Date().toISOString().slice(0, 10)}.txt`; a.click(); };
  $('#tr-merge').onclick = () => { try { const n = importCode($('#tr-in').value); $('#tr-msg').innerHTML = `<span class="win">Fatto: lo storico ora ha ${n} voci.</span>`; setTimeout(() => { render(); onChange(); }, 900); } catch { $('#tr-msg').innerHTML = '<span class="loss">Codice non valido: copialo di nuovo per intero.</span>'; } };
  $('#tr-back').onclick = render;
}

const pillCls = l => ({ Top: 'top', Fortissimo: 'top', 'Molto forte': 'mf', Forte: 'f', Medio: 'b', Buona: 'b', 'Da evitare': 'no' }[l] || 'int');
const STATUS = { attesa: [ic('clock'), 'In attesa', 'muted'], vinta: [ic('ok'), 'Vinta', 'win'], persa: [ic('ko'), 'Persa', 'loss'], annullata: [ic('void'), 'Annullata', 'muted'] };

function render() {
  const b = slip(), h = hist();
  const cnt = $('#basket-count'), prev = Number(cnt.textContent) || 0;
  cnt.textContent = b.length;
  const bb = $('#basket-btn');
  bb.classList.toggle('has', b.length > 0);
  if (b.length > prev) { bb.classList.remove('bump'); void bb.offsetWidth; bb.classList.add('bump'); }
  const box = $('#basket');
  box.innerHTML = `
    <div class="drawer-head">
      <div class="tabs"><button data-tab="slip" class="${tab === 'slip' ? 'on' : ''}">Selezioni (${b.length})</button><button data-tab="hist" class="${tab === 'hist' ? 'on' : ''}">Storico (${h.length})</button></div>
      <button class="ghost small icon-btn" id="basket-close" aria-label="Chiudi">${ic('x')}</button>
    </div>
    <div class="small muted" id="sync-state" style="display:flex;gap:6px;align-items:center">${syncLabel()}</div>
    <div id="drawer-body">${tab === 'slip' ? slipHtml(b) : histHtml(h)}</div>`;
  box.querySelector('#basket-close').onclick = () => box.classList.add('hidden');
  box.querySelectorAll('[data-tab]').forEach(t => t.onclick = () => { tab = t.dataset.tab; render(); });
  box.querySelectorAll('[data-del]').forEach(x => x.onclick = () => { store.set(SLIP, slip().filter(i => i.key !== x.dataset.del)); render(); onChange(); });
  box.querySelectorAll('[data-hdel]').forEach(x => x.onclick = () => { forgetHistory([x.dataset.hdel]); store.set(HIST, hist().filter(i => i.id !== x.dataset.hdel)); render(); });
  box.querySelectorAll('[data-real]').forEach(inp => inp.addEventListener('change', () => {
    const v = parseFloat(inp.value.replace(',', '.'));
    store.set(SLIP, slip().map(i => i.key === inp.dataset.real ? { ...i, real: v > 1 ? v : null } : i));
    setUserOdds(inp.dataset.real, v > 1 ? v : null);
    render(); onChange();
  }));
  box.querySelector('#slip-save')?.addEventListener('click', saveToHistory);
  box.querySelector('#slip-clear')?.addEventListener('click', () => { store.set(SLIP, []); render(); onChange(); });
  box.querySelector('#hist-verify')?.addEventListener('click', verify);
  box.querySelector('#hist-transfer')?.addEventListener('click', openTransfer);
  box.querySelector('#hist-clear')?.addEventListener('click', () => { const sp = histSport || 'calcio'; if (confirm(`Cancellare tutto lo storico ${sp === 'nba' ? 'NBA' : 'calcio'}?`)) { const gone = hist().filter(i => sportOf(i) === sp); forgetHistory(gone.map(i => i.id)); store.set(HIST, hist().filter(i => sportOf(i) !== sp)); render(); } });
  box.querySelectorAll('[data-hsport]').forEach(t => t.onclick = () => { histSport = t.dataset.hsport; render(); });
}

function itemHtml(x, extra) {
  return `<div class="bitem"><div><div>${ic(x.sport === 'nba' ? 'hoop' : 'ball', 'sport')}${esc(x.text)} ${x.fair ? `<span class="odds" title="quota giusta">${fmt2(x.fair)}</span>` : x.odds ? `<span class="odds">≈ ${fmt2(x.odds)}</span>` : ''}</div>
    <div class="small muted">${esc(x.match)} · ${new Date(x.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}${x.p ? ` · stima ${Math.round(x.p * 100)}%` : ''}</div></div>
    <div class="bside"><span class="pill ${pillCls(x.level)}">${x.level === 'Top' || x.level === 'Fortissimo' ? ic('gem') : ''}${esc(x.level)}</span>${extra}</div></div>`;
}

// Quota reale del bookmaker: confronto con la probabilità stimata (valore atteso)
function evHtml(x) {
  const ev = x.p && x.real ? x.p * x.real - 1 : null;
  const msg = ev == null ? '<span class="muted">Inserisci la quota Bet365 per vedere se conviene</span>'
    : ev >= 0.03 ? `<span class="win">${ic('ok')} Valore +${Math.round(ev * 100)}%: la stima (${Math.round(x.p * 100)}%) supera quella del bookmaker (${Math.round(100 / x.real)}%)</span>`
      : ev >= -0.03 ? `<span class="muted">${ic('void')} Nessun vantaggio (${Math.round(ev * 100)}%)</span>`
        : `<span class="loss">${ic('ko')} Sconsigliata (${Math.round(ev * 100)}%): il bookmaker la stima meno probabile, di solito ha ragione lui</span>`;
  return `<div class="small evrow">Quota Bet365 <input class="real-odds" data-real="${esc(x.key)}" inputmode="decimal" placeholder="1,30" value="${x.real ? fmt2(x.real) : ''}" style="width:4.5em"> ${msg}</div>`;
}

function slipHtml(b) {
  if (!b.length) return '<p class="muted">Nessuna selezione. Aggiungile dalle schede con "+ Selezione".</p>';
  let combo = '';
  if (b.length === 2 && b.every(x => x.real > 1 && x.p)) {
    const odds = b[0].real * b[1].real, same = b[0].matchId === b[1].matchId;
    combo = `<div class="small infobox">Doppia: quota ${fmt2(odds)} · ${same ? 'stessa partita: probabilità congiunta da verificare con «Crea scommessa»' : `stima ${Math.round(b[0].p * b[1].p * 100)}% · EV ${Math.round((b[0].p * b[1].p * odds - 1) * 100)}%`}</div>`;
  }
  return b.map(x => itemHtml(x, `<button class="ghost small" data-del="${esc(x.key)}">Rimuovi</button>`) + evHtml(x)).join('') + combo + `
    <div class="drawer-actions"><button id="slip-save">${ic('archive')}Giocata: salva nello storico</button><button class="ghost" id="slip-clear">Svuota</button></div>
    <p class="muted small">Quando giochi premi "Salva nello storico": dopo le partite il sito verificherà da solo l'esito. Inserisci la quota Bet365 giocata: serve per misurare il rendimento reale per fascia di quota.</p>`;
}

function saveToHistory() {
  const b = slip();
  if (!b.length) return;
  const now = Date.now();
  store.set(HIST, [...b.map((x, i) => ({ ...x, id: `${now}-${i}`, savedAt: now, status: 'attesa' })), ...hist()]);
  store.set(SLIP, []);
  tab = 'hist'; histSport = sportOf(b[0]); render(); onChange();
}

// Riepilogo semplice: vinte/perse in totale e per classe. Niente calcoli di rendimento.
function statsHtml(h) {
  const done = h.filter(x => x.status === 'vinta' || x.status === 'persa');
  if (!done.length) return '<p class="muted small">Il riepilogo comparirà dopo le prime giocate verificate.</p>';
  const rows = done.map(x => ({ y: x.status === 'vinta' ? 1 : 0, level: x.level, family: x.family || (x.spec?.type === 'team' ? 'Mercati di squadra' : x.text.split(' — ')[1]?.replace(/ \d+\+$/, '') || 'altro') }));
  const rate = l => { const w = l.filter(x => x.y).length; const lo = l.length - w; return `<span class="win">${w} ${w === 1 ? 'vinta' : 'vinte'}</span> · <span class="loss">${lo} ${lo === 1 ? 'persa' : 'perse'}</span> · <b>${Math.round(w / l.length * 100)}%</b>`; };
  const W = { Top: 6, Fortissimo: 6, 'Molto forte': 5, Forte: 4, Medio: 3, Buona: 2, Interessante: 1 };
  return `<div class="hstats">
    <div class="hrow big"><span>Totale</span><span>${rate(rows)}</span></div>
    <div class="hsep">Per classe</div>
    ${[...groupBy(rows, x => x.level)].sort((a, b) => (W[b[0]] || 0) - (W[a[0]] || 0)).map(([k, l]) => `<div class="hrow"><span class="pill ${pillCls(k)}">${esc(k)}</span><span>${rate(l)}</span></div>`).join('')}
  </div>`;
}

// storico separato: Calcio e NBA (parte dallo sport della pagina aperta)
let histSport = null;
const sportOf = x => (x.sport === 'nba' ? 'nba' : 'calcio');
function histHtml(hAll) {
  if (!hAll.length) return `<p class="muted">Lo storico è vuoto. Dalla scheda "Selezioni" premi "Salva nello storico" quando giochi.</p><div class="drawer-actions"><button class="ghost" id="hist-transfer">${ic('external')}Importa da un altro dispositivo</button></div>`;
  histSport ||= document.body?.classList?.contains('nba') ? 'nba' : 'calcio';
  const h = hAll.filter(x => sportOf(x) === histSport);
  const n = sp => hAll.filter(x => sportOf(x) === sp).length;
  const pend = h.filter(x => x.status === 'attesa').length;
  return `<div class="tabs" style="margin-bottom:10px"><button data-hsport="calcio" class="${histSport === 'calcio' ? 'on' : ''}">${ic('ball')}Calcio (${n('calcio')})</button><button data-hsport="nba" class="${histSport === 'nba' ? 'on' : ''}">${ic('hoop')}NBA (${n('nba')})</button></div>`
    + (h.length ? statsHtml(h) : `<p class="muted small">Nessuna giocata ${histSport === 'nba' ? 'NBA' : 'di calcio'} nello storico.</p>`) + `
    <div class="drawer-actions"><button id="hist-verify">${ic('refresh')}Verifica esiti${pend ? ` (${pend})` : ''}</button><button class="ghost" id="hist-transfer">${ic('external')}Trasferisci</button>${h.length ? `<button class="ghost" id="hist-clear">Svuota storico ${histSport === 'nba' ? 'NBA' : 'calcio'}</button>` : ''}</div>
    <div id="verify-log" class="small muted"></div>
    ${h.map(x => { const [sic, lb, cl] = STATUS[x.status] || STATUS.attesa; return itemHtml(x, `<span class="st ${cl}">${sic}${lb}${x.actual != null ? ` · ${esc(x.actual)}` : ''}</span><button class="ghost small" data-hdel="${esc(x.id)}" aria-label="Elimina">${ic('x')}</button>`); }).join('')}`;
}

// ---------- Verifica automatica ----------
async function verify() {
  const log = $('#verify-log');
  const all = hist();
  const due = all.filter(x => x.status === 'attesa' && Date.now() > new Date(x.date).getTime() + (x.sport === 'nba' ? 3.5 : 2.3) * 3600e3);
  if (!due.length) { log.textContent = 'Nessuna selezione da verificare: le partite in attesa non sono ancora finite.'; return; }
  const groups = new Map();
  for (const x of due) { const k = x.sport + ':' + x.matchId; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  let n = 0;
  for (const [, items] of groups) {
    log.textContent = `Verifico ${++n}/${groups.size}: ${items[0].match}…`;
    try { if (items[0].sport === 'nba') await verifyNba(items); else await verifyFootball(items); }
    catch (e) { log.textContent = `Errore su ${items[0].match}: ${e.message}`; }
  }
  const byId = new Map(due.map(x => [x.id, x]));
  store.set(HIST, all.map(x => byId.get(x.id) || x));
  render();
  const l2 = $('#verify-log'); if (l2) l2.textContent = 'Verifica completata.';
}

async function verifyFootball(items) {
  const [f] = await callApi('football', 'fixtures', { id: items[0].matchId });
  if (!f || !FINISHED.has(f.fixture.status.short)) return;
  const c = compactFixture(f);
  // Dati grezzi: API-Football a volte pubblica tiri/falli dei giocatori in ritardo (null). Un null NON è uno 0.
  const RAW = { shots: st => st.shots?.total, sot: st => st.shots?.on, foulsC: st => st.fouls?.committed, foulsD: st => st.fouls?.drawn, offsides: st => st.offsides, ycard: st => st.cards?.yellow };
  const raw = new Map();
  for (const t of f.players || []) for (const p of t.players || []) raw.set(p.player.id, { st: (p.statistics || [])[0] || {}, team: t.team.id });
  const teamHasData = (tid, mkey) => [...raw.values()].some(r => r.team === tid && RAW[mkey](r.st) != null);
  for (const x of items) {
    const s = x.spec;
    if (s.type === 'player' && RAW[s.mkey]) {
      const r = raw.get(s.pid);
      if (r && RAW[s.mkey](r.st) == null && s.mkey !== 'ycard') { x.actual = teamHasData(r.team, s.mkey) ? 'dato mancante: controlla su Bet365' : 'dati non ancora pubblicati'; continue; }
    }
    const out = resolveFootball(s, c, x.homeId, x.awayId);
    if (out.status === 'attesa') { x.actual = out.actual || null; continue; }
    x.status = out.status; x.actual = out.actual;
  }
}

async function verifyNba(items) {
  const [g] = await callApi('nba', 'games', { id: items[0].matchId });
  if (!g || !nbaFinished(g)) return;
  const needPlayers = items.some(x => x.spec.type === 'player');
  const rows = needPlayers ? compactStats(await callApi('nba', 'players/statistics', { game: items[0].matchId })) : [];
  for (const x of items) {
    const out = resolveNba(x.spec, g, rows);
    if (out.status === 'attesa') continue;
    x.status = out.status; x.actual = out.actual;
  }
}
