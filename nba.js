import { analyzeNba, compactStats, isFinished, sigKey, NBA_MARKETS, MODEL_VERSION, rhoNba } from './nba-analysis.js';
import { limit, resetExpanded, getSettings, saveSettings, terminal, countUp, bars, openModal, gamesTable, fxLayer, motion, applyLevel, pill, pillClass, factorList, oddsBox, levelSeg, bindMore } from './ui.js';
import { store, callApi, register, inSlip, toggle, initSlip, labelOf, userOdds, setUserOdds } from './slip.js';
import { bestDouble, levelW } from './value.js';
import { logPreds } from './predlog.js';
import { openLab } from './lab.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? esc(u) : '');
const fmt = v => (v == null || Number.isNaN(v) ? '–' : String(Math.round(v * 10) / 10).replace('.', ','));
const pct = p => (p == null ? '–' : Math.round(p * 100) + '%');
const f2 = v => (v == null ? '–' : Number(v).toFixed(2).replace('.', ','));
const api = (path, params) => callApi('nba', path, params);
const rome = (d, o) => new Date(d).toLocaleString('it-IT', { timeZone: 'Europe/Rome', ...o });

const slimGame = g => ({
  id: g.id, season: g.season, league: g.league, date: g.date?.start ?? g.date, status: { short: g.status?.short, long: g.status?.long },
  teams: { home: { id: g.teams.home.id, name: g.teams.home.name, logo: g.teams.home.logo }, visitors: { id: g.teams.visitors.id, name: g.teams.visitors.name, logo: g.teams.visitors.logo } },
  scores: { home: { points: g.scores?.home?.points }, visitors: { points: g.scores?.visitors?.points } },
});

// ---------- Scelta partita (notte italiana: dalle 12 del giorno scelto alle 12 del giorno dopo) ----------
let night = [];
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
async function gamesOn(date) {
  const k = 'nba-day-' + date;
  let l = store.get(k);
  if (!l) { l = (await api('games', { date })).map(slimGame); store.set(k, l, 30 * 60e3); }
  return l;
}
async function loadNight() {
  const d = $('#date').value;
  $('#fixtures').innerHTML = '<div class="loader">&gt; carico le partite…</div>';
  try {
    const all = [...await gamesOn(d), ...await gamesOn(addDays(d, 1))];
    const from = new Date(d + 'T12:00:00+01:00').getTime(), to = from + 24 * 3600e3;
    night = [...new Map(all.map(g => [g.id, g])).values()].filter(g => g.league === 'standard' && new Date(g.date).getTime() >= from && new Date(g.date).getTime() < to).sort((a, b) => new Date(a.date) - new Date(b.date));
    renderNight();
  } catch (e) { $('#fixtures').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
function renderNight() {
  const q = $('#search').value.trim().toLowerCase();
  const list = night.filter(g => !q || [g.teams.home.name, g.teams.visitors.name].some(s => (s || '').toLowerCase().includes(q)));
  const box = $('#fixtures');
  if (!list.length) { box.innerHTML = `<p class="muted">${night.length ? 'Nessuna partita trovata.' : 'Nessuna partita NBA in questa notte.'}</p>`; return; }
  box.innerHTML = '<div class="league-h">NBA · orari italiani</div>' + list.map(g => `
    <div class="fx" data-id="${g.id}"><span class="time">${rome(g.date, { hour: '2-digit', minute: '2-digit' })}</span>
      <span class="teams"><img src="${safeUrl(g.teams.visitors.logo)}" alt="">${esc(g.teams.visitors.name)} <span class="muted">@</span>
      <img src="${safeUrl(g.teams.home.logo)}" alt="">${esc(g.teams.home.name)}</span></div>`).join('');
  box.querySelectorAll('.fx').forEach(el => el.addEventListener('click', () => { const g = night.find(x => String(x.id) === el.dataset.id); if (g) study(g); }));
}

// ---------- Dati ----------
async function teamSeason(teamId, season, past = false) {
  const kg = `nba-games2-${teamId}-${season}`, ks = `nba-stats3-${teamId}-${season}`;
  const ttl = past ? 20 * 86400e3 : 3 * 3600e3;
  let games = store.get(kg), stats = store.get(ks);
  if (!games) { games = (await api('games', { team: teamId, season })).map(slimGame); store.set(kg, games, ttl); }
  if (!stats) { stats = compactStats(await api('players/statistics', { team: teamId, season })); store.set(ks, stats, ttl); }
  return { games, stats };
}
async function lastGames(teamId, game) {
  const before = new Date(game.date).getTime();
  const pick = l => l.filter(g => g.league === 'standard' && isFinished(g) && new Date(g.date).getTime() < before);
  const cur = await teamSeason(teamId, game.season);
  let prev = { games: [], stats: [] };
  try { prev = await teamSeason(teamId, game.season - 1, true); } catch { /* stagione precedente non disponibile */ }
  let list = pick(cur.games);
  if (list.length < 15) list = list.concat(pick(prev.games));
  list.sort((a, b) => new Date(b.date) - new Date(a.date));
  return { games: list.slice(0, 15), seasonGames: [...cur.games, ...prev.games], stats: [...cur.stats, ...prev.stats] };
}
// Box score completo (entrambe le squadre): opportunità degli avversari (rimbalzi, stoppate, recuperi) e difesa per ruolo
async function gameRows(gid) {
  const k = 'nba-g3-' + gid;
  let rows = store.get(k);
  if (!rows) { rows = compactStats(await api('players/statistics', { game: gid })); store.set(k, rows, 30 * 86400e3); }
  return rows;
}
async function boxScores(games, log) {
  const out = [];
  const todo = games.filter(g => !store.get('nba-g3-' + g.id)).length;
  if (todo) log(`scarico ${todo} box score (opportunità degli avversari)…`);
  for (let i = 0; i < games.length; i += 4) {
    const chunk = await Promise.all(games.slice(i, i + 4).map(g => gameRows(g.id).catch(() => [])));
    chunk.forEach(r => out.push(...r));
  }
  return out;
}
async function fetchInjuries() {
  const k = 'nba-inj';
  const c = store.get(k);
  if (c) return c;
  try { const l = await callApi('nbainjuries', 'injuries'); store.set(k, l, 10 * 60e3); return l; } catch { return null; }
}
async function loadData(g, log = () => {}) {
  log(`scarico partite e statistiche di ${g.teams.home.name}…`);
  const h = await lastGames(g.teams.home.id, g);
  log(`scarico partite e statistiche di ${g.teams.visitors.name}…`);
  const a = await lastGames(g.teams.visitors.id, g);
  const homeOppRows = await boxScores(h.games.slice(0, 10), log);
  const awayOppRows = await boxScores(a.games.slice(0, 10), log);
  log('injury report (ESPN)…');
  const injuries = await fetchInjuries();
  return { game: g, homeGames: h.games, awayGames: a.games, homeSeasonGames: h.seasonGames, awaySeasonGames: a.seasonGames, homeStats: h.stats, awayStats: a.stats, homeOppRows, awayOppRows, injuries };
}

// ---------- Studio ----------
let current = null, tab = 'studio';
const lineChoice = new Map();
async function study(g) {
  resetExpanded();
  showView('analysis');
  tab = 'studio';
  const view = $('#analysis');
  const term = terminal(view, `analisi · ${g.teams.visitors.name} @ ${g.teams.home.name}`);
  try {
    term.log('collegamento ad API-NBA…');
    const data = await loadData(g, m => term.log(m));
    term.log('minuti, opportunità, simulazione Monte Carlo…');
    current = { g, data };
    recompute();
    await new Promise(r => setTimeout(r, 250));
    render();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">← Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}
function uoMap(gid) { const all = userOdds(), m = new Map(), pre = gid + '|'; for (const [k, v] of Object.entries(all)) if (k.startsWith(pre)) m.set(k.slice(pre.length), v.o); return m; }
function recompute() {
  current.res = analyzeNba({ ...current.data, minOdds: getSettings().minOdds, userOdds: uoMap(current.g.id), calib: store.get('nba-calib') || null });
  logGame(current.g, current.res);
}
function logGame(g, res) {
  const items = [...res.visible, ...res.avoid, ...res.teamVis.slice(0, 6)].filter((s, i, a) => a.findIndex(x => x.key === s.key) === i).map(s => ({
    id: `nba|${g.id}|${s.key}`, sport: 'nba', matchId: g.id, match: `${g.teams.visitors.name} @ ${g.teams.home.name}`, kickoff: g.date, homeId: g.teams.home.id, awayId: g.teams.visitors.id,
    family: s.family, level: s.level, p: s.p, pModel: s.pModel, pQ: s.pQ, pLow: s.pLow, pHigh: s.pHigh, fair: s.fair, odds: s.odds, oddsSrc: s.oddsSrc, ev: s.ev, rel: s.rel,
    label: labelOf(s), spec: s.spec, shown: !s.hidden && s.level !== 'Da evitare', version: MODEL_VERSION,
  }));
  logPreds(items);
}

const ctxOf = g => ({ sport: 'nba', matchId: g.id, match: `${g.teams.visitors.name} @ ${g.teams.home.name}`, date: g.date, homeId: g.teams.home.id, awayId: g.teams.visitors.id });
const keyOf = (g, s) => `${g.id}|${s.key || sigKey(s)}`;
const SIG_MAP = new Map();
const ROLE = { G: 'Guardia', F: 'Ala', C: 'Centro' };
function addBtn(key) { const on = inSlip(key); return `<button class="small ${on ? 'ghost' : ''}" data-add="${esc(key)}">${on ? '✓ Aggiunta' : '+ Selezione'}</button>`; }
function chosen(s, res) {
  if (s.type !== 'player') return s;
  const k = lineChoice.get(`${s.player.id}|${s.mkey}`);
  if (k == null) return s;
  return (res.linesByPM[`${s.player.id}|${s.mkey}`] || []).find(l => l.k === k) || s;
}
function card(s0, i = 0, g = current.g, tag = '', res = current.res) {
  const s = chosen(s0, res);
  const key = keyOf(g, s);
  register(key, s, ctxOf(g));
  SIG_MAP.set(key, s);
  const head = tag ? `<div class="mtag">${esc(tag)}</div>` : '';
  const kindTag = s0.kind === 'valore' ? '<div class="kind-tag">💰 Linea a quota più alta</div>' : '';
  if (s.type === 'nbateam') return `
    <div class="sig lvl-${pillClass(s.level)}" style="--i:${i}">${fxLayer(null, s.level)}${head}
      <div class="sig-head"><div class="who"><b>${esc(s.label)}</b><span class="muted small">Mercato di squadra</span></div>${pill(s.level, s.pending)}</div>
      <div class="line">${esc(s.line)} <span class="fair">${f2(s.fair)}</span></div>
      <div class="probrow"><span><b>${pct(s.p)}</b> probabilità</span><span class="muted">intervallo ${pct(s.pLow)}–${pct(s.pHigh)}</span><span class="rel rel-${s.relLabel}">affidabilità ${s.relLabel}</span></div>
      ${oddsBox(s, key)}${factorList(s)}
      <div class="sig-foot"><span class="small muted">${esc(s.text)}</span>${addBtn(key)}</div></div>`;
  const ladder = (s.ladder || []).length > 1 ? `<div class="ladder">${s.ladder.map(l => `<button class="rung lv-${pillClass(l.level)} ${l.k === s.k ? 'on' : ''}" data-line="${s.player.id}|${s.mkey}|${l.k}"><b>${l.k}+</b> ${pct(l.p)} · ${f2(l.fair)}</button>`).join('')}</div>` : '';
  return `
    <div class="sig lvl-${pillClass(s.level)}" style="--i:${i}">${fxLayer(null, s.level)}${head}${kindTag}
      <div class="sig-head clickable" data-detail="${esc(key)}"><div class="who"><b>${esc(s.player.name)} <span class="info">ⓘ</span></b><span class="muted small">${esc(s.team)} · ${ROLE[s.role] || 'ruolo n.d.'}${s.status ? ` · ⚠ ${esc(s.status.status)}` : ''}</span></div>${pill(s.level, s.pending)}</div>
      <div class="line">${esc(s.market)} ${esc(s.line)} <span class="fair">${f2(s.fair)}</span></div>
      <div class="probrow"><span><b>${pct(s.p)}</b> probabilità</span><span class="muted">intervallo ${pct(s.pLow)}–${pct(s.pHigh)}</span><span class="rel rel-${s.relLabel}">affidabilità ${s.relLabel}</span></div>
      ${ladder}
      ${oddsBox(s, key)}
      ${factorList(s)}
      ${bars(s.series, s.k)}
      <div class="boxes">
        <div class="box"><div class="v">${fmt(s.proj)}</div><div class="l">Proiezione</div></div>
        <div class="box"><div class="v">${fmt(s.avg5)} · ${fmt(s.avg10)}</div><div class="l">Media 5 · 10</div></div>
        <div class="box"><div class="v">${Math.round(s.mins.mean)}'</div><div class="l">Minuti attesi</div></div>
        <div class="box"><div class="v">${s.win.h10}/${s.win.n10}</div><div class="l">Ultime 10</div></div>
      </div>
      <details class="calc"><summary>Dettagli del calcolo</summary><div class="small">${esc(s.text)}</div>
        <div class="small muted">Opportunità: ${fmt(s.opp.fga36)} tiri/36 (${fmt(s.opp.tpa36)} da 3), ${fmt(s.opp.fta36)} liberi/36, TS stimato ${pct(s.opp.ts)} · palloni da rimbalzo in campo ≈${fmt(s.opp.rebCh)} · canestri dei compagni in campo ≈${fmt(s.opp.astCh)}.</div>
        ${s.why ? `<div class="small muted">Classe: ${esc(s.why)}</div>` : ''}</details>
      <div class="sig-foot"><span class="small muted">Mediana ${fmt(s.median)} · 80% tra ${fmt(s.p10)} e ${fmt(s.p90)}</span>${addBtn(key)}</div>
    </div>`;
}

// ---------- Doppie ----------
const daySelKey = d => 'nba-daysel-' + d;
function saveDaySels(date, list) {
  const old = store.get(daySelKey(date)) || [];
  const m = new Map(old.map(x => [x.gkey, x]));
  for (const x of list) m.set(x.gkey, x);
  store.set(daySelKey(date), [...m.values()].slice(-120), 3 * 86400e3);
}
function dayDouble(date) {
  const uo = userOdds();
  const list = (store.get(daySelKey(date)) || []).filter(x => Date.parse(x.date) > Date.now() - 3 * 3600e3).map(x => { const o = uo[x.gkey]?.o || null; return { ...x, key: x.gkey, odds: o, ev: o ? x.p * o - 1 : null, level: o && x.p * o - 1 < 0 ? 'Da evitare' : x.level }; });
  if (list.length < 2) return { d: null, n: list.length };
  return { d: bestDouble(list, () => 0, { sameMatch: false }), n: list.length };
}
function doubleCard(d, title, sub) {
  if (!d) return '';
  const leg = s => `<div class="leg"><span>${esc(s.type === 'player' ? `${s.player.name} — ${s.market} ${s.line}` : `${s.label} — ${s.line}`)}</span><span class="muted small">${s.match ? esc(s.match) + ' · ' : ''}${pct(s.p)} · giusta ${f2(s.fair)}${s.odds ? ` · Bet365 ${f2(s.odds)}` : ''}</span></div>`;
  return `<div class="sig combo dbl"><div class="dbl-h"><b>${title}</b><span class="cfair">${d.odds ? `quota ${f2(d.odds)} · EV ${d.ev >= 0 ? '+' : ''}${Math.round(d.ev * 100)}%` : `quota giusta ${f2(d.fair)}`} · ${pct(d.pj)}</span></div>
    <div class="small muted">${sub}</div>${leg(d.a)}${leg(d.b)}${d.notes.map(n => `<div class="small note">⚠ ${esc(n)}</div>`).join('')}</div>`;
}
const nightOf = g => { const d = new Date(new Date(g.date).getTime() - 12 * 3600e3); return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }); };
function doublesBlock(res, g) {
  const dd = dayDouble(nightOf(g));
  return `<h3 class="section-title">🔗 Doppie</h3><div class="grid g2">
    ${res.double ? doubleCard(res.double, 'Doppia della partita', 'Le due migliori selezioni combinabili di questo match (correlazione già considerata).') : '<div class="sig combo dbl"><b>Doppia della partita</b><p class="muted small">Non ci sono due selezioni abbastanza solide e combinabili.</p></div>'}
    ${dd.d ? doubleCard(dd.d, 'Doppia del giorno', `Dallo scanner della notte (${dd.n} selezioni di partite diverse).`) : `<div class="sig combo dbl"><b>Doppia del giorno</b><p class="muted small">${dd.n ? 'Non ci sono due selezioni valide di partite diverse.' : 'Avvia lo scanner della notte: la doppia del giorno nasce dalle selezioni dello scanner.'}</p><button class="small" id="go-scan">⚡ Scanner della notte</button></div>`}
  </div>`;
}

// ---------- Rendering ----------
function filtered(items, res) {
  const s = getSettings();
  let l = items.filter(x => applyLevel(chosen(x, res).level, s.nbaLevel));
  if (s.market !== 'all' && NBA_MARKETS[s.market]) l = l.filter(x => x.mkey === s.market);
  const ss = s.sort === 'p' ? (a, b) => chosen(b, res).p - chosen(a, res).p : (a, b) => (levelW(chosen(b, res).level) - levelW(chosen(a, res).level)) || ((chosen(b, res).ev ?? -9) - (chosen(a, res).ev ?? -9)) || chosen(b, res).score - chosen(a, res).score;
  return [...l].sort(ss);
}
const section = (title, items, empty, note = '', max = 6, res = current.res) => {
  const l = filtered(items, res);
  return `<h3 class="section-title">${title}</h3>${note}${l.length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => card(x, i)).join('')}</div>${more}`)(limit(title, l, max)) : `<p class="muted small">${empty}</p>`}`;
};
function controls() {
  const s = getSettings();
  return `<div class="controls">
    <label class="ctl"><span>QUOTA GIUSTA MIN.</span><input type="number" id="min-odds" step="0.05" min="1.01" max="3" value="${s.minOdds.toFixed(2)}"></label>
    <div class="ctl"><span>CLASSE</span>${levelSeg(s.nbaLevel, 'nba')}</div>
    <label class="ctl"><span>MERCATO</span><select id="mkt-filter"><option value="all">Tutti</option>${Object.entries(NBA_MARKETS).map(([k, m]) => `<option value="${k}" ${s.market === k ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
    <div class="ctl"><span>ORDINA</span><div class="seg"><button data-sort="ev" class="${s.sort !== 'p' ? 'on' : ''}">Valore</button><button data-sort="p" class="${s.sort === 'p' ? 'on' : ''}">Probabilità</button></div></div>
  </div>`;
}
function labCount() { const l = store.get('nba-lab'); return l?.resolved || 0; }

function studioTab(res) {
  const out = [];
  out.push(res.best.length ? section('💎 Migliori selezioni', res.best, '', '<p class="small muted">Valore atteso positivo alla quota inserita, dati solidi, nessuna contraddizione importante.</p>', 8)
    : `<h3 class="section-title">💎 Migliori selezioni</h3><div class="warn">Nessuna giocata con valore dimostrabile finché non inserisci le quote Bet365. Le candidate qui sotto diventano Forte o Fortissimo solo se la quota supera quella indicata.</div>
      ${section('🔎 Candidate da verificare con la quota', res.visible.filter(s => s.pending && s.rel >= 0.6 && s.p >= 0.58 && s.kind !== 'valore'), 'Nessuna candidata solida.', '', 6)}`);
  for (const [k, m] of Object.entries(NBA_MARKETS)) out.push(section(m.label, (res.byMarket[k] || []).filter(s => s.kind !== 'valore'), 'Nessuna linea solida.', '', 4));
  out.push(section('💰 Linee a quota più alta', res.visible.filter(s => s.kind === 'valore'), 'Nessuna linea ambiziosa sostenuta dai dati.', '', 4));
  if (res.avoid.length) out.push(`<h3 class="section-title">🚫 Da evitare</h3><p class="small muted">Sembrano sicure per la serie recente, ma la proiezione, il minutaggio o le assenze non le giustificano.</p><div class="grid">${res.avoid.slice(0, 6).map((s, i) => card(s, i)).join('')}</div>`);
  return out.join('');
}
function teamTab(res) {
  const { PA, PB, names, env } = res;
  const row = (l, a, b) => `<tr><td>${l}</td><td>${a}</td><td>${b}</td></tr>`;
  return `<div class="card table-wrap"><table><tr><th></th><th>${esc(names.A)}</th><th>${esc(names.B)}</th></tr>
    ${row('Ritmo (possessi)', fmt(PA.pace), fmt(PB.pace))}${row('Offensive rating', fmt(PA.ortg), fmt(PB.ortg))}${row('Defensive rating', fmt(PA.drtg), fmt(PB.drtg))}
    ${row('Tiri tentati / concessi', `${fmt(PA.own.fga)} / ${fmt(PA.opp.fga)}`, `${fmt(PB.own.fga)} / ${fmt(PB.opp.fga)}`)}
    ${row('Triple tentate / concesse', `${fmt(PA.own.tpa)} / ${fmt(PA.opp.tpa)}`, `${fmt(PB.own.tpa)} / ${fmt(PB.opp.tpa)}`)}
    ${row('Rimbalzi / concessi', `${fmt(PA.own.reb)} / ${fmt(PA.opp.reb)}`, `${fmt(PB.own.reb)} / ${fmt(PB.opp.reb)}`)}
    ${row('Assist / concessi', `${fmt(PA.own.ast)} / ${fmt(PA.opp.ast)}`, `${fmt(PB.own.ast)} / ${fmt(PB.opp.ast)}`)}
    ${row('Palle perse / forzate', `${fmt(PA.own.tov)} / ${fmt(PA.opp.tov)}`, `${fmt(PB.own.tov)} / ${fmt(PB.opp.tov)}`)}
    ${row('Stoppate / recuperi', `${fmt(PA.own.blk)} / ${fmt(PA.own.stl)}`, `${fmt(PB.own.blk)} / ${fmt(PB.own.stl)}`)}
    ${row('Punti attesi oggi', `<b>${fmt(res.ptsA)}</b>`, `<b>${fmt(res.ptsB)}</b>`)}
  </table><p class="small muted">Ritmo atteso ${fmt(env.pace)} possessi. Ultime ${PA.n} e ${PB.n} partite (box score avversari: ${PA.nOpp} e ${PB.nOpp}). Rischio partita a senso unico ${pct(res.pBlow)}.</p></div>
  ${section('Totali, punti squadra e handicap', res.teamVis, 'Nessuna linea con probabilità sufficiente.', '<p class="small muted">Linee vicine alla proiezione: inserisci la linea e la quota Bet365 della stessa soglia per il valore atteso.</p>', 10)}`;
}
function oppTab(res) {
  const pl = [...res.players].sort((a, b) => b.mins.mean - a.mins.mean);
  return `<p class="small muted">Le opportunità contano più dei risultati: tiri tentati, liberi, palloni da rimbalzo e canestri dei compagni mentre il giocatore è in campo. "Fortuna" = punti delle ultime 5 sopra o sotto quanto giustificato dai tiri tentati (con percentuali normali).</p>
  <div class="card table-wrap"><table><tr><th>Giocatore</th><th>Min</th><th>Tiri/36</th><th>3PA/36</th><th>Liberi/36</th><th>TS</th><th>Rimb. in campo</th><th>% rimb. off/dif</th><th>Assist: canestri compagni</th><th>% assist</th><th>Fortuna</th></tr>
    ${pl.map(p => `<tr><td><b>${esc(p.name)}</b><div class="small muted">${esc(p.team)} · ${ROLE[p.role] || ''}${p.status ? ` · ⚠ ${esc(p.status.status)}` : ''}</div></td><td>${Math.round(p.mins.mean)}'</td><td>${fmt(p.opp.fga36)}</td><td>${fmt(p.opp.tpa36)}</td><td>${fmt(p.opp.fta36)}</td><td>${pct(p.opp.ts)}</td>
      <td>${fmt(p.opp.rebCh)}</td><td>${pct(p.opp.orebR)} / ${pct(p.opp.drebR)}</td><td>${fmt(p.opp.astCh)}</td><td>${pct(p.opp.astR)}</td><td class="${p.luck >= 3 ? 'badc' : p.luck <= -3 ? 'okc' : ''}">${p.luck == null ? '–' : (p.luck >= 0 ? '+' : '') + fmt(p.luck)}</td></tr>`).join('')}
  </table></div>`;
}

function render(recalc) {
  if (recalc) recompute();
  const { g, res } = current;
  const { names } = res;
  const when = rome(g.date, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const tabs = [['studio', '📋 Studio'], ['team', '🏟 Squadre e totali'], ['opp', '🎯 Opportunità']];
  const n = labCount();
  $('#analysis').innerHTML = `
    <button class="ghost" id="back">← Partite</button>
    <div class="card" style="margin-top:12px"><div class="match-head">
      <div><img src="${safeUrl(g.teams.home.logo)}" alt=""><div>${esc(names.A)}</div></div>
      <div><h2>VS</h2><div class="muted small">NBA · ${esc(when)}</div><div class="muted small">Campione: ultime ${res.dataInfo.nA} + ${res.dataInfo.nB} partite · ${esc(res.dataInfo.sources.join(' · '))}</div></div>
      <div><img src="${safeUrl(g.teams.visitors.logo)}" alt=""><div>${esc(names.B)}</div></div>
    </div></div>
    ${doublesBlock(res, g)}
    ${n < 300 ? `<div class="infobox">🧪 Classi provvisorie: il backtest NBA ha ${n} esiti verificati (ne servono almeno 300 per considerarle dimostrate). Apri "Verifica modello" dalla pagina iniziale.</div>` : ''}
    ${res.info.map(w => `<div class="infobox">ℹ️ ${esc(w)}</div>`).join('')}
    ${res.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}
    ${controls()}
    <div class="tabsbar">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div>${tab === 'team' ? teamTab(res) : tab === 'opp' ? oppTab(res) : studioTab(res)}</div>
    <div class="disclaimer">Dati: API-NBA${res.dataInfo.sources.length > 1 ? ', ESPN (infortuni)' : ''}. Proiezioni da minuti × opportunità con simulazione Monte Carlo; non sono certezze. ${esc(res.dataInfo.missing[0])}. Classe in base al valore atteso alla quota Bet365 inserita.</div>`;
  $('#back').onclick = goHome;
  $('#go-scan')?.addEventListener('click', runScanner);
  $('#analysis').querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; resetExpanded(); render(); }));
  bindCards($('#analysis'), r => render(r));
}

const DETAIL_COLS = [['points', 'Punti'], ['reb', 'Rimb.'], ['ast', 'Assist'], ['tpm', 'Triple'], ['blk', 'Stopp.'], ['stl', 'Recup.'], ['fga', 'Tiri'], ['fta', 'Liberi']];
function bindCards(root, rerender) {
  root.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => toggle(b.dataset.add)));
  root.querySelectorAll('[data-detail]').forEach(el => el.addEventListener('click', () => {
    const s = SIG_MAP.get(el.dataset.detail);
    if (!s || !s.games) return;
    openModal(`<div class="sig-head"><div class="who"><b>${esc(s.player.name)}</b><span class="muted small">${esc(s.team)} · minuti attesi ${Math.round(s.mins.mean)}'</span></div>${pill(s.level, s.pending)}</div>
      <h3 class="section-title">Ultime ${s.games.length} partite</h3>${gamesTable(s.games, DETAIL_COLS, s.mkey, s.k)}`);
  }));
  root.querySelectorAll('[data-line]').forEach(b => b.addEventListener('click', () => { const [pid, mk, k] = b.dataset.line.split('|'); lineChoice.set(`${pid}|${mk}`, Number(k)); rerender(false); }));
  root.querySelectorAll('[data-okey]').forEach(inp => inp.addEventListener('change', () => { const v = parseFloat(String(inp.value).replace(',', '.')); setUserOdds(inp.dataset.okey, v > 1.001 ? v : null); rerender(true); }));
  bindMore(root, () => rerender(false));
  const inp = root.querySelector('#min-odds');
  if (inp) inp.addEventListener('change', () => { saveSettings({ minOdds: Math.min(3, Math.max(1.01, parseFloat(String(inp.value).replace(',', '.')) || 1.25)) }); rerender(true); });
  root.querySelectorAll('[data-lvl]').forEach(b => b.addEventListener('click', () => { saveSettings({ nbaLevel: b.dataset.lvl }); rerender(false); }));
  root.querySelectorAll('[data-sort]').forEach(b => b.addEventListener('click', () => { saveSettings({ sort: b.dataset.sort }); rerender(false); }));
  const sel = root.querySelector('#mkt-filter');
  if (sel) sel.addEventListener('change', () => { saveSettings({ market: sel.value }); rerender(false); });
  countUp(root);
  motion(root);
}

// ---------- Scanner della notte ----------
let scan = null;
async function runScanner() {
  showView('scanner');
  resetExpanded();
  const view = $('#scanner');
  view.innerHTML = '<button class="ghost" id="back2">← Partite</button><div id="scan-out"></div>';
  $('#back2').onclick = goHome;
  const games = night.filter(g => !isFinished(g)).slice(0, 15);
  const out = $('#scan-out');
  if (!games.length) { out.innerHTML = '<p class="muted">Nessuna partita ancora da giocare in questa notte.</p>'; return; }
  const term = terminal(out, 'scanner · NBA');
  const items = [];
  for (const [i, g] of games.entries()) {
    term.log(`[${i + 1}/${games.length}] ${g.teams.visitors.name} @ ${g.teams.home.name}…`);
    try { items.push({ g, data: await loadData(g) }); } catch (e) { term.log(`  saltata: ${e.message}`); }
  }
  term.log('creo la classifica e la doppia del giorno…');
  scan = { items };
  await new Promise(r => setTimeout(r, 250));
  renderScan(true);
}
function renderScan(recalc = false) {
  if (!scan) return;
  const all = [];
  for (const it of scan.items) {
    if (recalc || !it.res) {
      it.res = analyzeNba({ ...it.data, minOdds: getSettings().minOdds, userOdds: uoMap(it.g.id), calib: store.get('nba-calib') || null });
      logGame(it.g, it.res);
    }
    const res = it.res;
    const tag = `${it.g.teams.visitors.name} @ ${it.g.teams.home.name} · ${rome(it.g.date, { hour: '2-digit', minute: '2-digit' })}`;
    for (const s of [...res.visible, ...res.teamVis.slice(0, 2)]) all.push({ s, g: it.g, tag, res });
  }
  const date = $('#date').value;
  saveDaySels(date, all.filter(x => x.s.level !== 'Da evitare' && x.s.p >= 0.5 && x.s.kind !== 'valore').sort((a, b) => (levelW(b.s.level) - levelW(a.s.level)) || ((b.s.ev ?? -9) - (a.s.ev ?? -9)) || b.s.score - a.s.score).slice(0, 60).map(x => ({
    gkey: keyOf(x.g, x.s), key: x.s.key, matchId: x.g.id, match: `${x.g.teams.visitors.name} @ ${x.g.teams.home.name}`, date: x.g.date, type: x.s.type, label: x.s.label, line: x.s.line, market: x.s.market, player: x.s.player || null, mkey: x.s.mkey, mkt: x.s.mkt, side: x.s.side,
    p: x.s.p, pQ: x.s.pQ, pLow: x.s.pLow, fair: x.s.fair, level: x.s.level, rel: x.s.rel, spec: x.s.spec, conflictKey: x.s.conflictKey, family: x.s.family,
  })));
  const dd = dayDouble(date);
  const s = getSettings();
  const rank = all.filter(x => applyLevel(x.s.level, s.nbaLevel) && (s.market === 'all' || !NBA_MARKETS[s.market] || x.s.mkey === s.market))
    .sort(s.sort === 'p' ? (a, b) => b.s.p - a.s.p : (a, b) => (levelW(b.s.level) - levelW(a.s.level)) || ((b.s.ev ?? -9) - (a.s.ev ?? -9)) || b.s.score - a.s.score);
  const { shown, more } = limit('scan', rank, 24);
  const out = $('#scan-out');
  out.innerHTML = `
    <h3 class="section-title">📅 Doppia del giorno</h3>
    ${dd.d ? doubleCard(dd.d, 'Doppia del giorno', `Le due selezioni migliori di partite diverse tra ${dd.n} selezioni della notte.`) : '<p class="muted small">Servono almeno due selezioni valide di partite diverse.</p>'}
    ${controls()}
    <h3 class="section-title">🏆 Classifica · ${scan.items.length} partite</h3>
    ${shown.length ? `<div class="grid">${shown.map((x, i) => card(x.s, i, x.g, x.tag, x.res)).join('')}</div>${more}` : '<p class="muted">Nessun segnale con i filtri attuali.</p>'}`;
  bindCards(out, r => renderScan(r));
}

// ---------- Navigazione ----------
function showView(v) { for (const id of ['picker', 'scanner', 'analysis', 'lab']) $('#' + id)?.classList.toggle('hidden', id !== v); scrollTo(0, 0); }
function goHome() { showView('picker'); }

$('#date').value = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
$('#date').addEventListener('change', loadNight);
$('#search').addEventListener('input', renderNight);
$('#scan-btn').onclick = runScanner;
$('#lab-btn')?.addEventListener('click', () => { showView('lab'); openLab({ sport: 'nba', root: $('#lab'), onBack: goHome }); });
$('#home-link').onclick = goHome;
$('#pass-save').onclick = () => { store.set('fa-pass', $('#pass').value); $('#pass-box').classList.add('hidden'); loadNight(); };
window.addEventListener('popstate', goHome);
initSlip({
  onChange: () => {
    if (!$('#analysis').classList.contains('hidden') && current) render(false);
    if (!$('#scanner').classList.contains('hidden') && scan) renderScan(false);
  },
});
loadNight();
if (typeof window !== 'undefined') window.__nba = { study, runScanner, render: () => render(), setTab: t => { tab = t; }, getCurrent: () => current, setNight: l => { night = l; } };
export { rhoNba };
