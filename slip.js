// Selezioni + Storico con verifica automatica degli esiti (calcio e NBA).
// Tutto resta salvato su questo dispositivo (localStorage).
import { compactFixture, FINISHED } from './analysis.js';
import { compactStats, isFinished as nbaFinished } from './nba-analysis.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt2 = v => Number(v).toFixed(2).replace('.', ',');

// Memoria del telefono: le selezioni, lo storico e le impostazioni non vengono mai cancellati;
// i dati di cache (statistiche già scaricate) sì, partendo dai più vecchi, quando lo spazio finisce.
const KEEP = new Set(['fa-basket', 'fa-history', 'fa-settings', 'fa-favs', 'fa-pass']);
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

export const store = {
  get(k) { try { const o = JSON.parse(localStorage.getItem(k)); if (!o) return null; if (o.exp && o.exp < Date.now()) return null; return o.v; } catch { return null; } },
  set(k, v, ttl) {
    const val = JSON.stringify({ v, exp: ttl ? Date.now() + ttl : 0 });
    for (let attempt = 0; attempt < 6; attempt++) {
      try { localStorage.setItem(k, val); return true; } catch {
        if (!evict(attempt < 3 ? 0.3 : 0.6)) break;
      }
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
      if (/^fa-fx-|^fa-fx2-|^fa-day-/.test(k)) { drop.push(k); continue; }
      try { const o = JSON.parse(localStorage.getItem(k)); if (o && o.exp && o.exp < now) drop.push(k); } catch { drop.push(k); }
    }
    drop.forEach(k => localStorage.removeItem(k));
  } catch { /* niente */ }
})();

// ---------- Chiamate al server (comuni) ----------
export async function callApi(endpoint, path, params = {}) {
  const qs = new URLSearchParams({ path, ...params });
  const pass = store.get('fa-pass');
  const fresh = path === 'fixtures/lineups' || path === 'injuries';
  const r = await fetch(`/api/${endpoint}?` + qs, { headers: pass ? { 'x-app-pass': pass } : {}, cache: fresh ? 'no-store' : 'default' });
  const q = r.headers.get('x-quota-remaining');
  const qEl = $('#quota');
  if (q && qEl) qEl.textContent = `Richieste ${endpoint === 'nba' ? 'NBA ' : ''}rimaste oggi: ${q}`;
  let body;
  try { body = await r.json(); } catch { throw new Error('Risposta non valida dal server.'); }
  if (r.status === 401) { $('#pass-box')?.classList.remove('hidden'); throw new Error('Inserisci la password del sito.'); }
  if (!r.ok) throw new Error(body.error || body.message || `Errore ${r.status}`);
  const e = body.errors;
  if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) throw new Error(Object.values(e).join(' '));
  return body.response || [];
}

// ---------- Registro dei segnali mostrati ----------
const REG = new Map();
let onChange = () => {};
export function register(key, sig, ctx) { REG.set(key, { sig, ctx }); }
export const labelOf = s => s.type === 'player' ? `${s.player.name} — ${s.market} ${s.k}+` : `${s.label} — ${s.line}`;

const SLIP = 'fa-basket', HIST = 'fa-history';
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
      text: labelOf(s), level: s.level, score: s.score, odds: s.odds, p: s.p,
      spec: s.type === 'player' ? { type: 'player', pid: s.player.id, mkey: s.mkey, k: s.k }
        : { type: 'team', metric: s.metric, scope: s.scope, dir: s.dir, k: s.k },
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
}

const pillCls = l => ({ Top: 'top', 'Molto forte': 'mf', Forte: 'f', Buona: 'b' }[l] || 'int');
const STATUS = { attesa: ['⏳', 'In attesa', 'muted'], vinta: ['✅', 'Vinta', 'win'], persa: ['❌', 'Persa', 'loss'], annullata: ['➖', 'Annullata', 'muted'] };

function render() {
  const b = slip(), h = hist();
  $('#basket-count').textContent = b.length;
  const box = $('#basket');
  box.innerHTML = `
    <div class="drawer-head">
      <div class="tabs"><button data-tab="slip" class="${tab === 'slip' ? 'on' : ''}">Selezioni (${b.length})</button><button data-tab="hist" class="${tab === 'hist' ? 'on' : ''}">Storico (${h.length})</button></div>
      <button class="ghost small" id="basket-close">✕</button>
    </div>
    <div id="drawer-body">${tab === 'slip' ? slipHtml(b) : histHtml(h)}</div>`;
  box.querySelector('#basket-close').onclick = () => box.classList.add('hidden');
  box.querySelectorAll('[data-tab]').forEach(t => t.onclick = () => { tab = t.dataset.tab; render(); });
  box.querySelectorAll('[data-del]').forEach(x => x.onclick = () => { store.set(SLIP, slip().filter(i => i.key !== x.dataset.del)); render(); onChange(); });
  box.querySelectorAll('[data-hdel]').forEach(x => x.onclick = () => { store.set(HIST, hist().filter(i => i.id !== x.dataset.hdel)); render(); });
  box.querySelectorAll('[data-real]').forEach(inp => inp.addEventListener('change', () => {
    const v = parseFloat(inp.value.replace(',', '.'));
    store.set(SLIP, slip().map(i => i.key === inp.dataset.real ? { ...i, real: v > 1 ? v : null } : i));
    render();
  }));
  box.querySelector('#slip-save')?.addEventListener('click', saveToHistory);
  box.querySelector('#slip-clear')?.addEventListener('click', () => { store.set(SLIP, []); render(); onChange(); });
  box.querySelector('#hist-verify')?.addEventListener('click', verify);
  box.querySelector('#hist-clear')?.addEventListener('click', () => { if (confirm('Cancellare tutto lo storico?')) { store.set(HIST, []); render(); } });
}

function itemHtml(x, extra) {
  return `<div class="bitem"><div><div>${x.sport === 'nba' ? '🏀' : '⚽'} ${esc(x.text)} ${x.odds ? `<span class="odds">≈ ${fmt2(x.odds)}</span>` : ''}</div>
    <div class="small muted">${esc(x.match)} · ${new Date(x.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}</div></div>
    <div class="bside"><span class="pill ${pillCls(x.level)}">${x.level === 'Top' ? '💎 ' : ''}${esc(x.level)}${x.score != null ? ` · ${x.score}` : ''}</span>${extra}</div></div>`;
}

// Quota reale del bookmaker: confronto con la probabilità stimata (valore atteso)
function evHtml(x) {
  const ev = x.p && x.real ? x.p * x.real - 1 : null;
  const msg = ev == null ? '<span class="muted">Inserisci la quota Bet365 per vedere se conviene</span>'
    : ev >= 0.03 ? `<span class="win">✅ Valore +${Math.round(ev * 100)}%: la stima dell'app (${Math.round(x.p * 100)}%) supera quella del bookmaker (${Math.round(100 / x.real)}%)</span>`
    : ev >= -0.03 ? `<span class="muted">➖ Nessun vantaggio (${Math.round(ev * 100)}%)</span>`
    : `<span class="loss">❌ Sconsigliata (${Math.round(ev * 100)}%): il bookmaker la stima meno probabile dell'app, di solito ha ragione lui</span>`;
  return `<div class="small evrow">Quota Bet365 <input class="real-odds" data-real="${esc(x.key)}" inputmode="decimal" placeholder="1,30" value="${x.real ? fmt2(x.real) : ''}" style="width:4.5em"> ${msg}</div>`;
}

function slipHtml(b) {
  if (!b.length) return '<p class="muted">Nessuna selezione. Aggiungile dalle schede con "+ Selezione".</p>';
  return b.map(x => itemHtml(x, `<button class="ghost small" data-del="${esc(x.key)}">Rimuovi</button>`) + evHtml(x)).join('') + `
    <div class="drawer-actions"><button id="slip-save">💾 Giocata: salva nello storico</button><button class="ghost" id="slip-clear">Svuota</button></div>
    <p class="muted small">Quando giochi la schedina premi "Salva nello storico": dopo le partite il sito verificherà da solo se le selezioni sono riuscite.</p>`;
}

function saveToHistory() {
  const b = slip();
  if (!b.length) return;
  const now = Date.now();
  store.set(HIST, [...b.map((x, i) => ({ ...x, id: `${now}-${i}`, savedAt: now, status: 'attesa' })), ...hist()]);
  store.set(SLIP, []);
  tab = 'hist'; render(); onChange();
}

function statsHtml(h) {
  const done = h.filter(x => x.status === 'vinta' || x.status === 'persa');
  if (!done.length) return '<p class="muted small">Le statistiche compariranno dopo le prime selezioni verificate.</p>';
  const rate = l => { const w = l.filter(x => x.status === 'vinta').length; return `${w}/${l.length} · <b>${Math.round(w / l.length * 100)}%</b>`; };
  const by = (keyFn) => { const m = new Map(); for (const x of done) { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return [...m].sort((a, b) => b[1].length - a[1].length); };
  const mk = x => x.spec.type === 'team' ? 'Mercati di squadra' : x.text.split(' — ')[1].replace(/ \d+\+$/, '');
  return `<div class="hstats">
    <div class="hrow big"><span>Totale</span><span>${rate(done)}</span></div>
    ${(() => { const q = done.filter(x => x.real); if (!q.length) return ''; const pl = q.reduce((t, x) => t + (x.status === 'vinta' ? x.real - 1 : -1), 0); return `<div class="hrow"><span>Resa singole (quote Bet365, ${q.length})</span><span class="${pl >= 0 ? 'win' : 'loss'}"><b>${pl >= 0 ? '+' : ''}${fmt2(pl)}</b> unità</span></div>`; })()}
    ${by(x => x.level).sort((a, b) => ({ Top: 5, 'Molto forte': 4, Forte: 3, Buona: 2 }[b[0]] || 1) - ({ Top: 5, 'Molto forte': 4, Forte: 3, Buona: 2 }[a[0]] || 1)).map(([k, l]) => `<div class="hrow"><span class="pill ${pillCls(k)}">${esc(k)}</span><span>${rate(l)}</span></div>`).join('')}
    <div class="hsep">Per mercato</div>
    ${by(mk).map(([k, l]) => `<div class="hrow"><span>${esc(k)}</span><span>${rate(l)}</span></div>`).join('')}
  </div>`;
}

function histHtml(h) {
  if (!h.length) return '<p class="muted">Lo storico è vuoto. Dalla scheda "Selezioni" premi "Salva nello storico" quando giochi.</p>';
  const pend = h.filter(x => x.status === 'attesa').length;
  return statsHtml(h) + `
    <div class="drawer-actions"><button id="hist-verify">🔄 Verifica esiti${pend ? ` (${pend})` : ''}</button><button class="ghost" id="hist-clear">Svuota storico</button></div>
    <div id="verify-log" class="small muted"></div>
    ${h.map(x => { const [ic, lb, cl] = STATUS[x.status] || STATUS.attesa; return itemHtml(x, `<span class="st ${cl}">${ic} ${lb}${x.actual != null ? ` · ${esc(x.actual)}` : ''}</span><button class="ghost small" data-hdel="${esc(x.id)}">✕</button>`); }).join('')}`;
}

// ---------- Verifica automatica ----------
const judge = (v, spec, nba) => {
  if (spec.type === 'player') return v >= spec.k;
  if (spec.dir === 'over') return nba ? v > spec.k : v >= spec.k;
  return nba ? v < spec.k : v <= spec.k;
};

async function verify() {
  const log = $('#verify-log');
  const all = hist();
  const due = all.filter(x => x.status === 'attesa' && Date.now() > new Date(x.date).getTime() + (x.sport === 'nba' ? 3.5 : 2.3) * 3600e3);
  if (!due.length) { log.textContent = 'Nessuna selezione da verificare: le partite in attesa non sono ancora finite.'; return; }
  const groups = new Map();
  for (const x of due) { const k = x.sport + ':' + x.matchId; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  let n = 0;
  for (const [k, items] of groups) {
    log.textContent = `Verifico ${++n}/${groups.size}: ${items[0].match}…`;
    try {
      if (items[0].sport === 'nba') await verifyNba(items); else await verifyFootball(items);
    } catch (e) { log.textContent = `Errore su ${items[0].match}: ${e.message}`; }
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
  const players = Object.values(c.players).flat();
  // Dati grezzi: API-Football a volte pubblica tiri/falli dei giocatori in ritardo (null).
  // Un null NON è uno 0: in quel caso la selezione resta in attesa e si riverifica più tardi.
  const RAW = { shots: st => st.shots?.total, sot: st => st.shots?.on, foulsC: st => st.fouls?.committed, foulsD: st => st.fouls?.drawn, offsides: st => st.offsides, ycard: st => st.cards?.yellow };
  const raw = new Map();
  for (const t of f.players || []) for (const p of t.players || []) raw.set(p.player.id, { st: (p.statistics || [])[0] || {}, team: t.team.id });
  const teamHasData = (tid, mkey) => [...raw.values()].some(r => r.team === tid && RAW[mkey](r.st) != null);
  for (const x of items) {
    const s = x.spec;
    if (s.type === 'player') {
      const p = players.find(p => p.id === s.pid);
      if (!p || !p.min) { x.status = 'annullata'; x.actual = 'non ha giocato'; continue; }
      const r = raw.get(s.pid);
      if (r && RAW[s.mkey] && RAW[s.mkey](r.st) == null) {
        x.actual = teamHasData(r.team, s.mkey) ? 'dato mancante: controlla su Bet365' : 'dati non ancora pubblicati';
        continue; // resta in attesa
      }
      x.actual = p[s.mkey]; x.status = judge(p[s.mkey], s) ? 'vinta' : 'persa';
    } else {
      const h = c.teams[x.homeId], a = c.teams[x.awayId];
      if (!h || !a) { x.status = 'annullata'; x.actual = 'dati mancanti'; continue; }
      const v = s.scope === 'A' ? h[s.metric] : s.scope === 'B' ? a[s.metric] : (h[s.metric] || 0) + (a[s.metric] || 0);
      x.actual = v; x.status = judge(v, s) ? 'vinta' : 'persa';
    }
  }
}

async function verifyNba(items) {
  const [g] = await callApi('nba', 'games', { id: items[0].matchId });
  if (!g || !nbaFinished(g)) return;
  const needPlayers = items.some(x => x.spec.type === 'player');
  const rows = needPlayers ? compactStats(await callApi('nba', 'players/statistics', { game: items[0].matchId })) : [];
  for (const x of items) {
    const s = x.spec;
    if (s.type === 'player') {
      const p = rows.find(r => r.pid === s.pid);
      if (!p || !p.min) { x.status = 'annullata'; x.actual = 'non ha giocato'; continue; }
      const v = s.mkey === 'pra' ? p.points + p.reb + p.ast : p[s.mkey];
      x.actual = v; x.status = judge(v, s, true) ? 'vinta' : 'persa';
    } else {
      const h = Number(g.scores?.home?.points) || 0, a = Number(g.scores?.visitors?.points) || 0;
      const v = s.scope === 'A' ? h : s.scope === 'B' ? a : h + a;
      x.actual = v; x.status = judge(v, s, true) ? 'vinta' : 'persa';
    }
  }
}
