import { analyzeMatch, parseOdds, compactFixture, gridFromLineups, FINISHED, TEAM_METRICS, sigKey, PLAYER_MARKETS, slimFixture, PRIO_LABEL, MODEL_VERSION, rhoFb } from './analysis.js';
import { limit, resetExpanded, getSettings, saveSettings, terminal, countUp, num, bars, openModal, closeModal, gamesTable, fxLayer, motion, applyLevel, pill, pillClass, factorList, oddsBox, levelSeg, bindMore, icon, probGauge, methodChips, longPill, meters } from './ui.js';
import { initShell, readyEvent } from './shell.js';
import { bet365Football } from './book365.js';
import { store, callApi, register, inSlip, toggle, initSlip, labelOf, userOdds, setUserOdds } from './slip.js';
import { bestDouble, levelW, rankW } from './value.js';
import { logPreds } from './predlog.js';
import { openLab } from './lab.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? esc(u) : '');
const fmt = v => (v == null || Number.isNaN(v) ? '–' : String(Math.round(v * 10) / 10).replace('.', ','));
const api = (path, params) => callApi('football', path, params);
const rome = (d, o) => new Date(d).toLocaleString('it-IT', { timeZone: 'Europe/Rome', ...o });
const pct = p => (p == null ? '–' : Math.round(p * 100) + '%');
const f2 = v => (v == null ? '–' : Number(v).toFixed(2).replace('.', ','));
const romeDay = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

// ---------- Campionati preferiti ----------
const favs = () => new Set(store.get('fa-favs') || []);
function toggleFav(id) {
  const f = favs();
  f.has(id) ? f.delete(id) : f.add(id);
  store.set('fa-favs', [...f]);
  renderDay();
}

// ---------- Scelta partita ----------
let dayFixtures = [];
async function loadDay() {
  const date = $('#date').value;
  const box = $('#fixtures');
  box.innerHTML = '<div class="loader">&gt; carico le partite…</div>';
  try {
    const key = 'fa-day3-' + date;
    dayFixtures = store.get(key);
    if (!dayFixtures) {
      dayFixtures = (await api('fixtures', { date, timezone: 'Europe/Rome' })).map(slimFixture);
      store.set(key, dayFixtures, 30 * 60e3);
    }
    renderDay();
    readyEvent({ count: dayFixtures.length });
  } catch (e) { box.innerHTML = `<div class="err">${icon('alert')}<span>${esc(e.message)}</span></div>`; readyEvent({ error: true }); }
}
function leagueGroups(list) {
  const F = favs(), groups = new Map();
  for (const f of list) {
    if (!groups.has(f.league.id)) groups.set(f.league.id, { league: f.league, fav: F.has(f.league.id), list: [] });
    groups.get(f.league.id).list.push(f);
  }
  return [...groups.values()].sort((a, b) => b.fav - a.fav);
}
function renderDay() {
  const q = $('#search').value.trim().toLowerCase();
  const onlyFav = $('#only-favs').checked, F = favs();
  const list = dayFixtures.filter(f => (!onlyFav || F.has(f.league.id)) && (!q ||
    [f.teams.home.name, f.teams.away.name, f.league.name, f.league.country].some(s => (s || '').toLowerCase().includes(q))));
  const box = $('#fixtures');
  const lh = $('#list-head');
  if (lh) lh.innerHTML = `<b>${esc(rome($('#date').value + 'T12:00:00', { weekday: 'long', day: 'numeric', month: 'long' }))}</b><span>${list.length === dayFixtures.length ? `${dayFixtures.length} partite` : `${list.length} di ${dayFixtures.length} partite`}</span>`;
  if (!list.length) { box.innerHTML = `<p class="muted">${onlyFav && !F.size ? 'Non hai ancora campionati preferiti: tocca la stella accanto a un campionato.' : dayFixtures.length ? 'Nessuna partita trovata.' : 'Nessuna partita in questa data.'}</p>`; return; }
  box.innerHTML = leagueGroups(list.slice(0, 400)).map(g => `
    <div class="league-h"><button class="star ${g.fav ? 'on' : ''}" data-fav="${g.league.id}" title="Preferito" aria-label="Campionato preferito">${icon(g.fav ? 'star-fill' : 'star')}</button>${esc(g.league.country)} · ${esc(g.league.name)}</div>
    ${g.list.map(f => `
      <div class="fx" data-id="${f.fixture.id}">
        <span class="time">${rome(f.fixture.date, { hour: '2-digit', minute: '2-digit' })}</span>
        <span class="teams"><span class="tm"><img src="${safeUrl(f.teams.home.logo)}" alt="">${esc(f.teams.home.name)}</span><span class="muted">–</span><span class="tm"><img src="${safeUrl(f.teams.away.logo)}" alt="">${esc(f.teams.away.name)}</span></span>
      </div>`).join('')}`).join('');
  box.querySelectorAll('[data-fav]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFav(Number(b.dataset.fav)); }));
  box.querySelectorAll('.fx').forEach(el => el.addEventListener('click', () => {
    const f = dayFixtures.find(x => String(x.fixture.id) === el.dataset.id);
    if (f) study(f);
  }));
}

// ---------- Raccolta dati ----------
async function seasonFixtures(teamId, season) {
  const key = `fa-season2-${teamId}-${season}`;
  let list = store.get(key);
  if (!list) {
    list = (await api('fixtures', { team: teamId, season, timezone: 'Europe/Rome' })).map(slimFixture);
    store.set(key, list, 3 * 3600e3);
  }
  return list;
}
// Partite giocate prima di questa (stagione in corso + precedente se servono) e lista stagionale completa per i ritardi
async function lastFinished(teamId, fx, sameComp) {
  const before = new Date(fx.fixture.date).getTime();
  const pick = l => l.filter(f => FINISHED.has(f.fixture.status.short) && new Date(f.fixture.date).getTime() < before && (!sameComp || f.league.id === fx.league.id));
  const cur = await seasonFixtures(teamId, fx.league.season);
  let season = cur, list = pick(cur);
  if (list.length < 20) {
    const prev = await seasonFixtures(teamId, fx.league.season - 1).catch(() => []);
    list = list.concat(pick(prev)); season = cur.concat(prev);
  }
  return { list: list.sort((a, b) => new Date(b.fixture.date) - new Date(a.fixture.date)).slice(0, 20), season };
}
async function fixtureDetails(metas, progress = () => {}) {
  const out = new Map(), missing = [];
  for (const m of metas) {
    const c = store.get('fa-fx4-' + m.fixture.id);
    if (c) out.set(m.fixture.id, c); else missing.push(m);
  }
  const save = full => { const c = compactFixture(full); out.set(c.id, c); store.set('fa-fx4-' + c.id, c, 30 * 86400e3); };
  for (let i = 0; i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20);
    progress(`scarico statistiche di ${missing.length} partite…`);
    try { (await api('fixtures', { ids: chunk.map(m => m.fixture.id).join('-') })).forEach(save); }
    catch (e) {
      if (!confirm(`Il tuo piano non consente il download in blocco (${e.message}).\nProcedo con ${chunk.length * 2} richieste separate?`)) throw e;
      for (const m of chunk) {
        const [statistics, players] = await Promise.all([api('fixtures/statistics', { fixture: m.fixture.id }), api('fixtures/players', { fixture: m.fixture.id })]);
        save({ ...m, goals: m.goals ? { home: m.goals.h, away: m.goals.a } : {}, score: { halftime: m.ht ? { home: m.ht.h, away: m.ht.a } : {} }, statistics, players });
      }
    }
  }
  return metas.map(m => out.get(m.fixture.id)).filter(Boolean);
}
// Precedenti: ultimi 3 scontri diretti già giocati
async function headToHead(fx, progress) {
  const h = fx.teams.home.id, a = fx.teams.away.id;
  const k = `fa-h2h2-${Math.min(h, a)}-${Math.max(h, a)}`;
  let metas = store.get(k);
  if (!metas) {
    const before = new Date(fx.fixture.date).getTime();
    metas = (await api('fixtures/headtohead', { h2h: `${h}-${a}`, last: 10, timezone: 'Europe/Rome' })).map(slimFixture)
      .filter(m => FINISHED.has(m.fixture.status.short) && new Date(m.fixture.date).getTime() < before)
      .sort((x, y) => new Date(y.fixture.date) - new Date(x.fixture.date)).slice(0, 3);
    store.set(k, metas, 7 * 86400e3);
  }
  if (!metas.length) return [];
  progress('scarico i precedenti…');
  return fixtureDetails(metas, progress);
}
async function loadMatchData(fx, progress, sameComp) {
  const [hm, am] = await Promise.all([lastFinished(fx.teams.home.id, fx, sameComp), lastFinished(fx.teams.away.id, fx, sameComp)]);
  const uniq = [...new Map([...hm.list, ...am.list].map(m => [m.fixture.id, m])).values()];
  const byId = new Map((await fixtureDetails(uniq, progress)).map(d => [d.id, d]));
  return {
    fixture: fx,
    homeFixtures: hm.list.map(m => byId.get(m.fixture.id)).filter(Boolean),
    awayFixtures: am.list.map(m => byId.get(m.fixture.id)).filter(Boolean),
    homeSeason: hm.season, awaySeason: am.season,
  };
}
// Quote Bet365 (id 8): 1X2, gol, Goal/No Goal, corner, cartellini, ammoniti se disponibili
async function fetchOdds(fx) {
  const k = 'fa-odds2-' + fx.fixture.id;
  const c = store.get(k);
  if (c) return c.o;
  let o = null;
  try { o = parseOdds(await api('odds', { fixture: fx.fixture.id, bookmaker: 8 })); } catch { o = null; }
  // quote Bet365 complete (tiri, falli, corner, giocatori) dal servizio dedicato, se configurato
  try {
    const b = await bet365Football(fx);
    if (b) {
      o ||= { book: 'Bet365', x12: null, ou: {}, btts: null, booking: {} };
      for (const [m, sc] of Object.entries(b.ou)) o.ou[m] = { ...(o.ou[m] || {}), ...sc };
      o.players = b.players; o.live365 = true;
    }
  } catch (e) { if (o) o.b365err = e.message; }
  store.set(k, { o }, 30 * 60e3);
  return o;
}
// ClubElo: forza di tutti i club europei (gratuito). Una richiesta al giorno, non consuma API-Football.
async function fetchElo(date) {
  const k = 'fa-elo-' + date;
  const c = store.get(k);
  if (c) return c;
  try { const rows = await callApi('elo', 'elo', { date }); if (rows?.length) { store.set(k, rows, 12 * 3600e3); return rows; } } catch { /* ClubElo non raggiungibile */ }
  return null;
}
// Cambio di allenatore negli ultimi 4 mesi (API-Football /coachs)
async function fetchCoach(teamId) {
  const k = 'fa-coach-' + teamId;
  const c = store.get(k);
  if (c) return c.d;
  let d = null;
  try {
    const l = await api('coachs', { team: teamId });
    const cur = l.flatMap(x => (x.career || []).filter(cr => cr.team?.id === teamId && !cr.end).map(cr => cr.start)).filter(Boolean).sort().pop();
    if (cur && Date.now() - Date.parse(cur) < 120 * 86400e3) d = cur;
  } catch { d = null; }
  store.set(k, { d }, 7 * 86400e3);
  return d;
}

// ---------- Arbitro ----------
const refKey = n => { const t = (n || '').split(',')[0].trim().toLowerCase().replace(/\./g, '').split(/\s+/).filter(Boolean); return t.length ? `${t[0][0]} ${t[t.length - 1]}` : ''; };
const refName = n => (n || '').split(',')[0].trim();
async function refereeInfo(fx, data) {
  const name = fx.fixture.referee;
  if (!name) return { status: 'none' };
  const key = `fa-league2-${fx.league.id}-${fx.league.season}`;
  let list = store.get(key);
  if (!list) {
    list = (await api('fixtures', { league: fx.league.id, season: fx.league.season, timezone: 'Europe/Rome' })).map(slimFixture);
    store.set(key, list, 6 * 3600e3);
  }
  const before = new Date(fx.fixture.date).getTime();
  const prev = list.filter(f => FINISHED.has(f.fixture.status.short) && new Date(f.fixture.date).getTime() < before && refKey(f.fixture.referee) === refKey(name))
    .sort((a, b) => new Date(b.fixture.date) - new Date(a.fixture.date)).slice(0, 10);
  if (prev.length < 3) return { status: 'few', name: refName(name), n: prev.length };
  const det = await fixtureDetails(prev);
  const totals = det.map(c => Object.values(c.teams).reduce((s, t) => s + (t.fouls || 0), 0)).filter(v => v > 0);
  if (totals.length < 3) return { status: 'few', name: refName(name), n: totals.length };
  const avg = totals.reduce((s, v) => s + v, 0) / totals.length;
  // riferimento: falli e cartellini abituali delle due squadre (fatti + concessi, ultime 10)
  const both = (list, id, k) => list.slice(0, 10).map(f => { const o = f.teams?.[id], op = f.teams?.[f.home.id === id ? f.away.id : f.home.id]; return o && op && o[k] != null && op[k] != null ? o[k] + op[k] : null; }).filter(v => v != null);
  const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const base = mean([...both(data.homeFixtures, fx.teams.home.id, 'fouls'), ...both(data.awayFixtures, fx.teams.away.id, 'fouls')]);
  const q = base ? avg / base : 1;
  const ct = det.map(c => Object.values(c.teams)).filter(ts => ts.length === 2 && ts.every(t => t.cards != null)).map(ts => ts[0].cards + ts[1].cards);
  const cBase = mean([...both(data.homeFixtures, fx.teams.home.id, 'cards'), ...both(data.awayFixtures, fx.teams.away.id, 'cards')]);
  let cards = {};
  if (ct.length >= 3 && cBase > 0) {
    const ca = ct.reduce((s, v) => s + v, 0) / ct.length, cq = ca / cBase;
    cards = { cardsAvg: Math.round(ca * 10) / 10, cardsBase: Math.round(cBase * 10) / 10, cardsGrade: cq >= 1.12 ? 'alto' : cq <= 0.88 ? 'basso' : 'medio' };
  }
  return { status: 'ok', name: refName(name), n: totals.length, avg: Math.round(avg * 10) / 10, base: Math.round((base || avg) * 10) / 10, grade: q >= 1.08 ? 'alto' : q <= 0.92 ? 'basso' : 'medio', pct: Math.round((q - 1) * 100), ...cards };
}
function refereeCard(ref) {
  if (!ref || ref.status === 'none') return `<div class="refbox muted">${icon('ycard')}<span>Arbitro non ancora designato o non disponibile.</span></div>`;
  if (ref.status === 'error') return `<div class="refbox muted">${icon('ycard')}<span>Dati arbitro non disponibili.</span></div>`;
  if (ref.status === 'few') return `<div class="refbox">${icon('ycard')}<span>Arbitro <b>${esc(ref.name)}</b> · troppe poche partite in questa competizione (${ref.n}) per giudicarlo.</span></div>`;
  const txt = ref.grade === 'alto' ? `fischia più della media di queste squadre (+${ref.pct}%)` : ref.grade === 'basso' ? `fischia meno della media di queste squadre (${ref.pct}%)` : 'nella media sui falli';
  const cards = ref.cardsAvg != null ? ` · <b>${fmt(ref.cardsAvg)}</b> gialli (squadre: ${fmt(ref.cardsBase)}${ref.cardsGrade !== 'medio' ? `, ${ref.cardsGrade === 'alto' ? 'severo' : 'permissivo'}` : ''})` : '';
  return `<div class="refbox ${ref.grade}">${icon('ycard')}<span>Arbitro <b>${esc(ref.name)}</b> · <b>${fmt(ref.avg)}</b> falli a partita nelle ultime ${ref.n} (squadre: ${fmt(ref.base)}) → ${txt}${cards}.</span></div>`;
}

// ---------- Studio ----------
let current = null;
const LINEUPS = new Map(); // formazioni ufficiali già applicate, per partita
const REFS = new Map();    // arbitro già analizzato, per partita
let tab = 'studio';

// Tutti i dati di una partita: identici per lo studio singolo e per lo scanner
async function loadFull(fx, log, sameComp) {
  const data = await loadMatchData(fx, log, sameComp);
  try { data.h2h = await headToHead(fx, log); } catch { data.h2h = []; }
  log('leggo le quote Bet365 e la forza delle squadre (ClubElo)…');
  [data.odds, data.eloRows] = await Promise.all([fetchOdds(fx), fetchElo(romeDay(fx.fixture.date) < romeDay(Date.now()) ? romeDay(fx.fixture.date) : romeDay(Date.now()))]);
  log('controllo infortunati, squalificati e cambi di allenatore…');
  const [injuries, cA, cB] = await Promise.all([fetchInjuries(fx.fixture.id), fetchCoach(fx.teams.home.id), fetchCoach(fx.teams.away.id)]);
  data.coach = { A: cA, B: cB };
  let ref = REFS.get(fx.fixture.id);
  if (!ref) {
    if (fx.fixture.referee) { log(`analizzo l'arbitro ${fx.fixture.referee.split(',')[0]}…`); try { ref = await refereeInfo(fx, data); } catch { ref = { status: 'error' }; } } else ref = { status: 'none' };
    REFS.set(fx.fixture.id, ref);
  }
  return { data, injuries, ref };
}
async function study(fx) {
  resetExpanded();
  showView('analysis');
  tab = 'studio';
  const view = $('#analysis');
  const term = terminal(view, `analisi · ${fx.teams.home.name} vs ${fx.teams.away.name}`);
  try {
    term.log('collegamento ad API-Football…');
    term.log(`cerco le ultime 20 partite di ${fx.teams.home.name} e ${fx.teams.away.name}…`);
    const sameComp = $('#same-comp').checked;
    const { data, injuries, ref } = await loadFull(fx, m => term.log(m), sameComp);
    current = { fx, data, sameComp, lineup: LINEUPS.get(fx.fixture.id) || null, injuries, ref };
    term.log('modelli per mercato, contraddizioni, valore delle quote…');
    recompute();
    await new Promise(r => setTimeout(r, 250));
    clearTimeout(luTimer); luTimer = null;
    renderAnalysis();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${icon('alert')}<span>${esc(e.message)}</span></div><button class="ghost" id="back">${icon('back')}Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}

const engineOpts = () => ({ calib: store.get('fa-calib') || null, params: store.get('fa-params') || null });
function uoMap(fxId) { const all = userOdds(), m = new Map(), pre = fxId + '|'; for (const [k, v] of Object.entries(all)) if (k.startsWith(pre)) m.set(k.slice(pre.length), v.o); return m; }
function recompute() {
  current.res = analyzeMatch({ ...current.data, minFair: getSettings().minFair, lineup: current.lineup, ref: current.ref, injuries: current.injuries, userOdds: uoMap(current.fx.fixture.id), ...engineOpts() });
  logMatch(current.fx, current.res);
}
// Registro delle previsioni (per la verifica del modello)
function logMatch(fx, res) {
  const items = [...res.visible, ...res.avoid, ...res.goals.sels, ...res.cards.slice(0, 10)].filter((s, i, a) => a.findIndex(x => x.key === s.key) === i).map(s => ({
    id: `calcio|${fx.fixture.id}|${s.key}`, sport: 'calcio', matchId: fx.fixture.id, match: `${fx.teams.home.name} – ${fx.teams.away.name}`, kickoff: fx.fixture.date,
    homeId: fx.teams.home.id, awayId: fx.teams.away.id, league: fx.league?.name || null, family: s.family, level: s.level, stat: s.stat || null, edge: s.edge ?? null, p: s.p, pModel: s.pModel, pQ: s.pQ, pLow: s.pLow, pHigh: s.pHigh, fair: s.fair,
    odds: s.odds, oddsSrc: s.oddsSrc, ev: s.ev, rel: s.rel, label: labelOf(s), spec: s.spec, shown: !s.hidden && s.level !== 'Da evitare', version: MODEL_VERSION,
  }));
  logPreds(items);
}

// Infortunati/squalificati della partita (API-Football /injuries): Map id -> { name, reason, out }
const INJ = new Map();
async function fetchInjuries(fixtureId) {
  if (INJ.has(fixtureId)) return INJ.get(fixtureId);
  let m = null;
  try {
    const l = await api('injuries', { fixture: fixtureId });
    m = new Map();
    for (const x of l) { const id = x.player?.id; if (!id) continue; m.set(id, { name: x.player.name, reason: x.player.reason || x.player.type || '', out: x.player.type !== 'Questionable' }); }
  } catch { m = null; }
  INJ.set(fixtureId, m);
  return m;
}

// ---------- Formazioni ufficiali ----------
async function fetchLineup(fixtureId) {
  const l = await api('fixtures/lineups', { fixture: fixtureId });
  const ok = (l || []).filter(t => t.team?.id && (t.startXI || []).filter(x => x.player?.id).length >= 10);
  if (!ok.length) return null;
  const g = gridFromLineups(ok);
  return {
    ids: new Set(ok.flatMap(t => t.startXI.map(x => x.player?.id)).filter(Boolean)),
    grid: new Map(Object.values(g).flatMap(t => Object.entries(t)).map(([id, p]) => [Number(id), p])),
    teams: new Set(ok.map(t => t.team.id)), source: 'api',
  };
}
const lineupFull = lu => !!lu && (!lu.teams || lu.teams.size >= 2);
function mergeLineups(a, b) {
  if (!a) return b;
  if (!b) return a;
  const teams = new Set([...(b.teams || []), ...(a.teams || [])]);
  const ids = new Set([...b.ids]);
  for (const id of a.ids) ids.add(id);
  return { ids, grid: new Map([...(a.grid || []), ...(b.grid || [])]), teams, source: a.source === b.source ? a.source : 'misto' };
}
function setLineup(lu) {
  current.lineup = mergeLineups(current.lineup, lu);
  LINEUPS.set(current.fx.fixture.id, current.lineup);
  current.lineupMsg = null;
  resetExpanded();
  recompute();
}
const teamNameOf = id => (id === current.fx.teams.home.id ? current.fx.teams.home.name : current.fx.teams.away.name);
function lineupStatus() {
  const lu = current.lineup;
  if (!lu) return '';
  const done = [...(lu.teams || [current.fx.teams.home.id, current.fx.teams.away.id])].map(teamNameOf);
  const miss = [current.fx.teams.home, current.fx.teams.away].filter(t => lu.teams && !lu.teams.has(t.id)).map(t => t.name);
  const src = lu.source === 'manuale' ? ' (incollate da te)' : lu.source === 'misto' ? ' (API + incollate da te)' : '';
  return `<div class="okbox">${icon('check')}<span>Formazione ufficiale applicata: <b>${esc(done.join(' e '))}</b>${src}.${miss.length ? ` ${esc(miss.join(', '))}: ancora stimata.` : ' Previsioni ricalcolate sui titolari confermati.'}</span></div>`;
}
async function applyLineups() {
  const btn = $('#lineup-btn');
  btn.disabled = true; btn.textContent = 'Cerco le formazioni…';
  try {
    const lu = await fetchLineup(current.fx.fixture.id);
    if (!lu) current.lineupMsg = 'API-Football non ha ancora pubblicato le formazioni (a volte arrivano 10-20 minuti dopo Sky). Puoi incollarle da Sky Sport con "Incolla formazioni".';
    else setLineup(lu);
  } catch (e) { current.lineupMsg = 'Errore: ' + e.message; }
  renderAnalysis();
}
let luTimer = null;
function watchLineups() {
  clearTimeout(luTimer); luTimer = null;
  if (!current) return;
  const id = current.fx.fixture.id, ko = new Date(current.fx.fixture.date).getTime();
  const inWindow = () => Date.now() > ko - 75 * 60e3 && Date.now() < ko + 15 * 60e3;
  current.watching = !lineupFull(current.lineup) && inWindow();
  if (!current.watching) return;
  let tries = 0;
  const tick = async () => {
    if (!current || current.fx.fixture.id !== id || $('#analysis').classList.contains('hidden') || lineupFull(current.lineup) || !inWindow() || ++tries > 30) { if (current) current.watching = false; return; }
    if (document.visibilityState === 'visible') {
      try {
        const lu = await fetchLineup(id);
        const before = current.lineup?.teams?.size || 0;
        if (lu && current.fx.fixture.id === id) {
          setLineup(lu);
          if ((current.lineup.teams?.size || 2) > before) { renderAnalysis(); toast('Formazioni ufficiali trovate e applicate'); try { navigator.vibrate?.(150); } catch { /* niente */ } }
        }
      } catch { /* riprovo */ }
    }
    if (current && current.fx.fixture.id === id && !lineupFull(current.lineup)) luTimer = setTimeout(tick, 3 * 60e3);
  };
  luTimer = setTimeout(tick, Date.now() > ko - 65 * 60e3 ? 1500 : 3 * 60e3);
}
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 5000); }

// ---------- Formazioni incollate ----------
const normName = t => String(t || '').toLowerCase().replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/æ/g, 'ae')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function rosterOf(teamId) {
  const m = new Map();
  for (const fx of [...current.data.homeFixtures, ...current.data.awayFixtures, ...(current.data.h2h || [])]) for (const p of fx.players?.[teamId] || []) if (!m.has(p.id)) m.set(p.id, p.name);
  return [...m].map(([id, name]) => { const tok = normName(name).split(' ').filter(Boolean); const core = tok.filter(t => t.length > 1); return { id, name, phrase: core.join(' '), last: core[core.length - 1] || '', first: core.length > 1 ? core[0] : '' }; }).filter(p => p.last);
}
const stripBench = text => String(text || '').replace(/(\ba\s+disp(osizione)?\b|\bdisp\.|\bin\s+panchina\b|\bpanchina\b|\briserve\b|\ball\.|\ballenatore\b|\bsubs\b|\bbench\b)[^\n]*?(?=[^\s;,.:][^\n;,.:(]{0,30}\(\s*\d|\n|$)/gi, ' ');
function parseLineupText(text) {
  const T = ' ' + normName(stripBench(text)) + ' ';
  const out = [];
  for (const t of [current.fx.teams.home, current.fx.teams.away]) {
    const roster = rosterOf(t.id);
    const count = k => roster.filter(p => p.last === k || p.first === k).length;
    const found = [];
    for (const p of roster) {
      let at = p.phrase.length >= 3 ? T.indexOf(' ' + p.phrase + ' ') : -1;
      if (at < 0 && p.last.length >= 3 && count(p.last) === 1) at = T.indexOf(' ' + p.last + ' ');
      if (at < 0 && p.first.length >= 5 && count(p.first) === 1) at = T.indexOf(' ' + p.first + ' ');
      if (at >= 0) found.push({ ...p, at });
    }
    found.sort((a, b) => a.at - b.at);
    const xi = found.slice(0, 11);
    out.push({ team: t, xi, ok: xi.length >= 9 });
  }
  return out;
}
function openPasteLineups() {
  const { home, away } = current.fx.teams;
  const q = encodeURIComponent(`formazioni ufficiali ${home.name} ${away.name}`);
  openModal(`<h3 class="section-title">${icon('pen')}Incolla le formazioni</h3>
    <p class="small">API-Football a volte pubblica le ufficiali in ritardo. Apri Sky Sport, copia l'undici delle due squadre (anche una sola) e incollalo qui: riconosco i giocatori da solo.</p>
    <div class="linkrow"><a class="btnlink" href="https://www.google.com/search?q=${q}+site%3Asport.sky.it&tbs=qdr:d" target="_blank" rel="noopener">${icon('external')}Cerca su Sky Sport</a>
      <a class="btnlink ghost" href="https://www.google.com/search?q=${q}&tbs=qdr:d" target="_blank" rel="noopener">${icon('search')}Cerca su altri siti</a></div>
    <textarea id="lu-text" rows="7" placeholder="${esc(home.name)} (3-5-2): Sommer; Bisseck, Acerbi, Bastoni; …&#10;${esc(away.name)} (4-3-3): …"></textarea>
    <div id="lu-preview" class="small muted">Incolla il testo per vedere chi riconosco.</div>
    <div class="drawer-actions"><button id="lu-apply" disabled>Applica formazioni</button></div>
    <p class="small muted">Valgono solo le squadre con almeno 9 titolari riconosciuti. Usa le formazioni <b>ufficiali</b>, non le probabili.</p>`);
  const ta = $('#lu-text'), pv = $('#lu-preview'), ap = $('#lu-apply');
  let parsed = [];
  ta.addEventListener('input', () => {
    parsed = parseLineupText(ta.value);
    pv.innerHTML = ta.value.trim() ? parsed.map(r => `<div class="${r.ok ? 'win' : 'loss'}">${icon(r.ok ? 'ok' : 'ko')}<span><b>${esc(r.team.name)}</b> ${r.xi.length}/11 — ${esc(r.xi.map(p => p.name).join(', ') || 'nessuno')}</span></div>`).join('') : 'Incolla il testo per vedere chi riconosco.';
    ap.disabled = !parsed.some(r => r.ok);
  });
  ap.onclick = () => {
    const good = parsed.filter(r => r.ok);
    if (!good.length) return;
    setLineup({ ids: new Set(good.flatMap(r => r.xi.map(p => p.id))), grid: new Map(), teams: new Set(good.map(r => r.team.id)), source: 'manuale' });
    closeModal(); renderAnalysis(); toast('Formazioni applicate');
  };
}

// ---------- Schede ----------
const roleName = p => ({ D: 'Difensore', M: 'Centrocampista', F: 'Attaccante', G: 'Portiere' }[p] || 'Ruolo n.d.');
const ctxOf = fx => ({ sport: 'calcio', matchId: fx.fixture.id, match: `${fx.teams.home.name} – ${fx.teams.away.name}`, date: fx.fixture.date, homeId: fx.teams.home.id, awayId: fx.teams.away.id });
const keyOf = (fx, s) => `${fx.fixture.id}|${s.key || sigKey(s)}`;
const SIG_MAP = new Map();
function addBtn(key) { const on = inSlip(key); return `<button class="small ${on ? 'ghost' : ''}" data-add="${esc(key)}">${on ? icon('check') + 'Aggiunta' : icon('plus') + 'Selezione'}</button>`; }
const titleOf = s => s.type === 'player' ? s.player.name : s.label;
const subOf = s => s.type === 'player' ? `${s.team} · ${roleName(s.player.pos)}` : s.type === 'goals' ? 'Gol' : 'Mercato di squadra';
const lineOf = s => s.type === 'player' ? `${s.market} ${s.line}` : s.type === 'goals' ? s.line : s.line;

function selCard(s, i = 0, fx = current.fx, tag = '', opts = {}) {
  const key = keyOf(fx, s);
  register(key, s, ctxOf(fx));
  SIG_MAP.set(key, s);
  const head = tag ? `<div class="mtag">${esc(tag)}</div>` : '';
  const kindTag = s.kind === 'valore' ? `<div class="kind-tag">${icon('trend')}Linea a quota più alta</div>` : '';
  const photo = s.type === 'player' ? `<img class="ph" src="${safeUrl(s.player.photo)}" alt="" loading="lazy">` : '';
  const ladder = (s.ladder || []).length > 1 ? `<div class="ladder">${s.ladder.filter(l => l.p >= 0.2 && l.p <= 0.97).slice(0, 8).map(l => `<span class="rung lv-${pillClass(l.level)} ${l.k === s.k ? 'on' : ''}"><b>${esc(l.line)}</b> ${pct(l.p)} · ${f2(l.fair)}</span>`).join('')}</div>` : '';
  const boxes = s.type === 'player' && s.win ? `<div class="boxes">
      <div class="box"><div class="v">${s.win.h5}/${s.win.n5}</div><div class="l">Ultime 5</div></div>
      <div class="box"><div class="v">${s.win.h10}/${s.win.n10}</div><div class="l">Ultime 10</div></div>
      <div class="box"><div class="v">${s.projMin ?? s.avgMin ?? '–'}'</div><div class="l">Minuti previsti</div></div>
      <div class="box"><div class="v">${s.tit ? pct(s.tit.pStart) : '–'}</div><div class="l">Titolare</div></div></div>`
    : s.type === 'team' ? `<div class="boxes">
      <div class="box"><div class="v">${num(s.expected)}</div><div class="l">Atteso</div></div>
      <div class="box"><div class="v">${s.muMkt != null ? fmt(s.muMkt) : '–'}</div><div class="l">Bookmaker</div></div>
      <div class="box"><div class="v">${s.fo ? `${s.fo.h}/${s.fo.n}` : '–'}</div><div class="l">${s.scope === 'T' ? 'Casa (oggi)' : 'Squadra (oggi)'}</div></div>
      <div class="box"><div class="v">${s.raw ? `${s.raw.h}/${s.raw.n}` : '–'}</div><div class="l">Grezzi ult. 10</div></div></div>` : '';
  const prim = s.primText ? `<div class="matchup ${s.prim >= 1.15 ? 'good' : s.prim <= 0.88 ? 'bad' : ''}">${icon('duel')}<span>${esc(s.primText)}</span></div>` : '';
  return `
    <div class="sig lvl-${pillClass(s.level)}" style="--i:${i}">${fxLayer(null, s.level)}${head}${kindTag}
      <div class="sig-head ${s.type === 'player' ? 'clickable' : ''}" ${s.type === 'player' ? `data-detail="${esc(key)}"` : ''}>${photo}
        <div class="who"><b>${esc(titleOf(s))}${s.type === 'player' ? ` <span class="info" title="Tocca per le ultime partite">${icon('info')}</span>` : ''}</b><span class="muted small">${esc(subOf(s))}</span></div>${opts.noClass ? '<span class="pill card">Ammonito</span>' : s.longshot ? longPill() : pill(s.level, s.pending, s.stat)}</div>
      <div class="line"><span>${esc(lineOf(s))}</span><span class="px"><span class="fair" title="Quota giusta = 1 / probabilità">${f2(s.fair)}</span>${s.odds ? `<span class="odds" title="Quota ${esc(s.oddsSrc || '')}">${f2(s.odds)}</span>` : ''}</span></div>
      ${meters(s)}
      ${s.context ? `<div class="ctx">${icon('info')}<span>${esc(s.context)}</span></div>` : ''}
      ${factorList(s, 2)}
      ${oddsBox(s, key, opts)}
      <details class="calc"><summary>Dettagli del calcolo</summary>
        ${probGauge(s)}${methodChips(s)}${prim}${bars(s.series, s.thr, s.dir)}
        ${boxes}${ladder}<div class="small">${esc(s.text || '')}</div>
        ${s.why && !opts.noClass ? `<div class="small muted">Classe: ${esc(s.why)}</div>` : ''}
      </details>
      <div class="sig-foot"><span class="small muted">${s.tit ? `Titolarità: <b>${esc(s.tit.label)}</b>` : s.oddsSrc ? `Quota: ${esc(s.oddsSrc)}` : ''}</span>${addBtn(key)}</div>
    </div>`;
}

// ---------- Doppia della partita (in alto) ----------
function doubleCard(d, title, sub, fx) {
  if (!d) return '';
  const leg = (s, n) => `<div class="leg" data-n="${n}"><span>${esc(s.type === 'player' ? `${s.player.name} — ${s.market} ${s.line}` : `${s.label} — ${s.line}`)}</span>
    <span class="muted small">${s.match ? esc(s.match) + ' · ' : ''}${pct(s.p)} · giusta ${f2(s.fair)}${s.odds ? ` · Bet365 ${f2(s.odds)}` : ''}</span></div>`;
  return `<div class="sig combo dbl"><div class="dbl-h"><b>${icon('link')}${title}</b><span class="cfair">${d.odds ? `quota ${f2(d.odds)} · EV ${d.ev >= 0 ? '+' : ''}${Math.round(d.ev * 100)}%` : `quota giusta ${f2(d.fair)}`} · ${pct(d.pj)}</span></div>
    <div class="small muted">${sub}</div>${leg(d.a, 1)}${leg(d.b, 2)}
    ${d.notes.map(n => `<div class="small note">${icon('alert')}<span>${esc(n)}</span></div>`).join('')}</div>`;
}
function doublesBlock(res, fx) {
  const md = res.double;
  return `<h3 class="section-title">${icon('link')}Doppia della partita</h3><div class="grid g2">
    ${md ? doubleCard(md, 'Doppia della partita', 'Le due migliori selezioni combinabili di questo match (correlazione già considerata).', fx) : `<div class="sig combo dbl"><div class="dbl-h"><b>${icon('link')}Doppia della partita</b></div><p class="muted small">Non ci sono due selezioni abbastanza solide e combinabili: meglio non forzare.</p></div>`}
  </div>`;
}

// ---------- Rendering analisi ----------
// filtro mercato del calcio (separato da quello NBA)
const FB_MKTS = [...new Set(Object.values(PRIO_LABEL))];
const mktOf = x => (x.type === 'goals' ? 'Gol' : x.mkey === 'ycard' ? 'Cartellini' : PRIO_LABEL[x.prio]);
function filtered(items) {
  const s = getSettings();
  let l = items.filter(x => applyLevel(x.level, s.level));
  if (FB_MKTS.includes(s.fbMarket)) l = l.filter(x => mktOf(x) === s.fbMarket);
  if (s.sort === 'p') l = [...l].sort((a, b) => b.p - a.p);
  else l = [...l].sort((a, b) => (rankW(b) - rankW(a)) || (Math.round(b.p * 100) - Math.round(a.p * 100)) || ((b.ev ?? -9) - (a.ev ?? -9)) || (b.rel - a.rel));
  return l;
}
const section = (title, items, empty, note = '', max = 6) => {
  const l = filtered(items);
  return `<h3 class="section-title">${title}</h3>${note}${l.length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => selCard(x, i)).join('')}</div>${more}`)(limit(title, l, max)) : `<p class="muted small">${empty}</p>`}`;
};
function controls() {
  const s = getSettings();
  return `<div class="controls">
    <label class="ctl"><span>Quota giusta minima</span><input type="number" id="min-odds" data-key="minFair" step="0.05" min="1.01" max="3" value="${s.minFair.toFixed(2)}"></label>
    <div class="ctl"><span>Classe</span>${levelSeg(s.level, 'calcio')}</div>
    <label class="ctl"><span>Mercato</span><select id="mkt-filter"><option value="all">Tutti</option>${FB_MKTS.map(m => `<option ${s.fbMarket === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
    <div class="ctl"><span>Ordina per</span><div class="seg"><button data-sort="ev" class="${s.sort !== 'p' ? 'on' : ''}">Valore</button><button data-sort="p" class="${s.sort === 'p' ? 'on' : ''}">Probabilità</button></div></div>
  </div>`;
}

function studioTab(res) {
  const out = [];
  const top = filtered(res.top10);
  out.push(`<h3 class="section-title">${icon('podium')}Le migliori ${Math.min(10, res.top10.length) || ''} selezioni</h3>
    <p class="small muted">Fino a 10 selezioni, ordinate per classe di valore e poi per probabilità. Con una quota reale la classe misura il valore (Fortissimo → Interessante); senza quota è un Candidato statistico (A/B/C) e la scheda indica da quale quota conviene. Nessuna selezione viene aggiunta solo per riempire la lista.</p>
    ${top.length ? `<div class="grid">${top.map((x, i) => selCard(x, i)).join('')}</div>` : '<div class="warn">' + icon('info') + '<span>Nessuna selezione solida con i filtri attuali.</span></div>'}`);
  const cardsTop = (res.cards || []).filter(c => c.relLabel !== 'bassa' && !c.cons.some(x => x.sev === 'major') && c.p >= 0.25).slice(0, 3);
  if (cardsTop.length) out.push(`<h3 class="section-title">${icon('ycard')}Ammonito</h3><p class="small muted">Valutato a parte, senza classe: probabilità, duello, arbitro e precedenti.</p>
    <div class="grid">${cardsTop.map((c, i) => selCard(c, i, current.fx, '', { noClass: true })).join('')}</div>`);
  if (res.avoid.length) out.push(`<h3 class="section-title">${icon('ban')}Sembrano sicure, ma da evitare</h3><p class="small muted">Frequenze alte nelle ultime partite, ma il motore ha trovato contraddizioni o valore negativo.</p>
    <div class="grid">${res.avoid.slice(0, 3).map((s, i) => selCard(s, i)).join('')}</div>`);
  if (res.longshots?.length) out.push(`<h3 class="section-title">${icon('trend')}Quote alte (oltre 2,50)</h3><p class="small muted">Meno probabili e pagate di più: non vengono classificate Forte o Top. Da usare solo con la quota Bet365 sopra quella indicata.</p>
    <div class="grid">${res.longshots.map((s, i) => selCard(s, i)).join('')}</div>`);
  out.push(`<h3 class="section-title">${icon('duel')}Duelli sui falli</h3>${res.duels.length ? `<div class="grid">${res.duels.map((d, i) => `
      <div class="sig" style="--i:${i}"><div class="duel">
        <div><b>${esc(d.a.name)}</b><div class="small muted">${esc(d.aTeam)} · subisce ${fmt(d.a.fd)} falli/90${d.a.drib ? ` · ${fmt(d.a.drib)} dribbling/90` : ''}</div></div>
        <span class="vs">VS</span>
        <div><b>${esc(d.d.name)}</b><div class="small muted">${esc(d.dTeam)} · commette ${fmt(d.d.fc)} falli/90</div></div>
      </div><div class="small muted">Stessa zona di campo secondo le formazioni${current.lineup ? ' ufficiali' : ' recenti'}.</div></div>`).join('')}</div>` : '<p class="muted small">Nessun incrocio di falli rilevante.</p>'}`);
  return out.join('');
}

function goalsTab(res) {
  const g = res.goals, n = res.names;
  const kv = (l, v, sub = '') => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  const sel = k => g.sels.find(s => s.mkt === k);
  const form = (l) => (l.length ? `${l.filter(Boolean).length}/${l.length}` : '–');
  return `<div class="card">
    <div class="kpis">
      ${kv('GOAL', pct(g.g.btts), `giusta ${f2(1 / g.g.btts)}`)}${kv('NO GOAL', pct(g.g.noBtts), `giusta ${f2(1 / g.g.noBtts)}`)}
      ${kv(`${esc(n.A)} segna`, pct(g.g.homeScores))}${kv(`${esc(n.B)} segna`, pct(g.g.awayScores))}
      ${g.enough ? kv('GOAL 1° tempo', pct(sel('btts1h').p)) + kv('GOAL 2° tempo', pct(sel('btts2h').p)) : ''}
    </div>
    <p class="small">Gol attesi: <b>${esc(n.A)} ${fmt(g.lA)}</b> · <b>${esc(n.B)} ${fmt(g.lB)}</b> — ${esc(g.src)}. 1X2: ${pct(g.p1x2.H)} · ${pct(g.p1x2.D)} · ${pct(g.p1x2.A)}. Quota dei gol nel 1° tempo stimata: ${pct(g.s1)}.</p>
    <p class="small muted">Ultime 10: GOAL ${esc(n.A)} ${form(g.form.A.btts10)} · ${esc(n.B)} ${form(g.form.B.btts10)} · ${esc(n.A)} a segno ${form(g.form.A.sc10)} · ${esc(n.B)} a segno ${form(g.form.B.sc10)}. Affidabilità del modello: <b>${Math.round(g.rel * 100)}/100</b>.</p>
    ${g.pros.length ? `<div class="small"><b class="okc">Motivazioni:</b> ${g.pros.map(esc).join(' · ')}</div>` : ''}
    ${g.cons.length ? `<div class="small"><b class="badc">Elementi contrari:</b> ${g.cons.map(c => esc(c.text)).join(' · ')}</div>` : ''}
  </div>
  ${section('Mercati gol', g.sels, '', '<p class="small muted">Modello di Poisson con correzione Dixon-Coles sui punteggi bassi. Diventano Fortissimo solo con vantaggio sulla quota di mercato.</p>', 12)}`;
}

function cardsTab(res) {
  const list = res.cards;
  const ref = current.ref;
  return `${refereeCard(ref)}
    <p class="small muted">Probabilità = falli attesi nella partita (tasso ogni 90' × minuti × duello diretto × contesto) × cartellini per fallo del giocatore × severità dell'arbitro. Lo score di rischio (pesi 30% individuale, 30% duello, 15% precedenti, 15% arbitro, 10% contesto) e l'affidabilità sono indicati a parte.</p>
    ${list.length ? `<div class="table-wrap card"><table class="ctab"><tr><th>Giocatore</th><th>Prob.</th><th>Falli/90</th><th>Gialli/90</th><th>Ammonito</th><th>Avversario diretto</th><th>Score</th><th>Affid.</th></tr>
      ${list.slice(0, 16).map(c => `<tr><td><b>${esc(c.player.name)}</b><div class="small muted">${esc(c.team)} · ${esc(c.card.role)}</div></td><td><b>${pct(c.p)}</b><div class="small muted">giusta ${f2(c.fair)}</div></td>
        <td>${fmt(c.card.fc90)}<div class="small muted">${fmt(c.card.fcPg)}/partita</div></td><td>${fmt(c.card.y90)}</td><td>${Math.round(c.card.bookedPct * 100)}%<div class="small muted">ult.5: ${c.card.c5} · ult.10: ${c.card.c10}</div></td>
        <td style="text-align:left">${c.card.opp.length ? c.card.opp.map(o => `${esc(o.name)} <span class="muted small">(${fmt(o.fd90)} falli subiti/90)</span>`).join('<br>') : '<span class="muted small">non identificato</span>'}</td>
        <td>${c.card.score}</td><td>${esc(c.relLabel)}</td></tr>`).join('')}</table></div>
      <h3 class="section-title">${icon('ycard')}Schede ammonito</h3><div class="grid">${list.slice(0, 6).map((c, i) => selCard(c, i, current.fx, '', { noClass: true })).join('')}</div>` : '<p class="muted">Dati insufficienti sui giocatori.</p>'}`;
}

function streakTab(res) {
  const st = res.streaks;
  if (!st.top.length) return `<p class="muted">Nessun ritardo statisticamente insolito tra ${st.scanned} eventi controllati.</p>`;
  return `<p class="small muted">${st.scanned} eventi controllati, mostrati i più insoliti. <b>Un evento non diventa più probabile perché manca da tanto</b>: la probabilità per la prossima partita viene dal modello della partita. "P(ritardo)" = probabilità di vedere un ritardo almeno così lungo se la frequenza fosse rimasta quella storica.</p>
  <div class="sq-grid">${st.top.map(e => streakSquare(e, current.fx)).join('')}</div>`;
}
function streakSquare(e, fx, tag = '') {
  const s = e.selection;
  const key = s ? keyOf(fx, s) : null;
  if (s) { register(key, s, ctxOf(fx)); SIG_MAP.set(key, s); }
  return `<div class="sq an-${e.anomaly}">${tag ? `<div class="mtag">${esc(tag)}</div>` : ''}
    <div class="sq-who">${esc(e.who)}${e.team ? ` <span class="muted small">${esc(e.team)}</span>` : ''}</div>
    <div class="sq-ev">${esc(e.label)}</div>
    <div class="sq-big">${e.cur}<span>partite</span></div>
    <div class="sq-days small muted">${e.spanDays ? `≈ ${e.spanDays} giorni` : ''}${e.daysSince != null ? ` · ultima volta ${e.daysSince} giorni fa` : ''}</div>
    <div class="sq-grid2 small">
      <span>Frequenza</span><b>${pct(e.pHist)}</b>
      <span>Ult. 5/10/20</span><b>${pct(e.f5)} · ${pct(e.f10)} · ${pct(e.f20)}</b>
      <span>Ritardo medio</span><b>${e.meanGap != null ? fmt(e.meanGap) : '–'}</b>
      <span>Massimo storico</span><b>${e.maxGap ?? '–'}</b>
      <span>P(ritardo)</span><b>${e.pDrought < 0.001 ? '<0,1%' : (e.pDrought * 100).toFixed(1).replace('.', ',') + '%'}</b>
      <span>Prossima partita</span><b>${pct(e.pNext)}</b>
    </div>
    <div class="sq-tags"><span class="an">${esc(e.anomaly)}</span><span class="small">campione ${esc(e.rel)} (${e.n})</span>${e.changed ? '<span class="small badc">frequenza calata di recente</span>' : ''}<span class="small ${e.context === 'conferma' ? 'okc' : e.context === 'contrario' ? 'badc' : 'muted'}">contesto ${esc(e.context)}</span></div>
    <div class="small muted">${esc(e.pNextSrc)}</div>
    ${s ? `<div class="sq-foot">${pill(s.level, s.pending, s.stat)} <span class="small">giusta ${f2(s.fair)}</span>${addBtn(key)}</div>` : ''}
  </div>`;
}

function dataTab(res) {
  const { names, table, dataInfo } = res;
  const rows = Object.entries(TEAM_METRICS).map(([m, label]) => { const t = table[m]; return `<tr><td>${esc(label)}</td>
    <td>${fmt(t.A.made.l5)} / ${fmt(t.A.conc.l5)}</td><td>${fmt(t.A.made.l10)} / ${fmt(t.A.conc.l10)}</td><td>${fmt(t.A.made.l20)} / ${fmt(t.A.conc.l20)}</td><td>${fmt(t.A.made.venue)} / ${fmt(t.A.conc.venue)}</td><td><b>${fmt(t.A.mu)}</b>${t.A.muMkt ? `<div class="small muted">bk ${fmt(t.A.muMkt)}</div>` : ''}</td>
    <td>${fmt(t.B.made.l5)} / ${fmt(t.B.conc.l5)}</td><td>${fmt(t.B.made.l10)} / ${fmt(t.B.conc.l10)}</td><td>${fmt(t.B.made.l20)} / ${fmt(t.B.conc.l20)}</td><td>${fmt(t.B.made.venue)} / ${fmt(t.B.conc.venue)}</td><td><b>${fmt(t.B.mu)}</b>${t.B.muMkt ? `<div class="small muted">bk ${fmt(t.B.muMkt)}</div>` : ''}</td>
    <td class="muted">${fmt(t.base)}</td></tr>`; }).join('');
  const r = dataInfo.rating;
  const per = dataInfo.from ? `${dataInfo.from.toLocaleDateString('it-IT')} – ${dataInfo.to.toLocaleDateString('it-IT')}` : '–';
  return `<div class="card table-wrap"><table>
    <tr><th></th><th colspan="5">${esc(names.A)}</th><th colspan="5">${esc(names.B)}</th><th></th></tr>
    <tr><th>Fatti / concessi</th><th>Ult. 5</th><th>Ult. 10</th><th>Ult. 20</th><th>Casa</th><th>Atteso oggi</th><th>Ult. 5</th><th>Ult. 10</th><th>Ult. 20</th><th>Trasf.</th><th>Atteso oggi</th><th>Pari livello</th></tr>
    ${rows}</table>
    <p class="small muted">"Atteso oggi" = modello produzione × concessione con la correzione per la forza di oggi (${esc(r.src || 'non misurata')}) e il 75/25 generale/casa-trasferta; "bk" = media che si ricava dalle quote Bet365. "Pari livello" = media tra squadre di forza uguale.</p></div>
  <div class="card small">
    <div><b>Partite usate:</b> ${dataInfo.nA} + ${dataInfo.nB} · periodo ${per}</div>
    <div><b>Fonti:</b> ${dataInfo.sources.map(esc).join(' · ')}</div>
    <div><b>Forza:</b> ${r.gap != null ? `${esc(names.A)} ${r.A.R ? Math.round(r.A.R) : '–'} (${esc(r.A.src || '–')}) · ${esc(names.B)} ${r.B.R ? Math.round(r.B.R) : '–'} (${esc(r.B.src || '–')}) · differenza usata ${Math.round(r.gap)}${r.gapMkt != null ? ` (quote ${Math.round(r.gapMkt)})` : ''}${r.gapElo != null ? ` (ClubElo ${Math.round(r.gapElo)})` : ''}` : 'non misurata'}</div>
    ${dataInfo.missing.length ? `<div><b>Dati mancanti:</b> ${dataInfo.missing.map(esc).join(' · ')}</div>` : ''}
    <div><b>Modello:</b> ${esc(res.version)}${store.get('fa-calib') ? ' · calibrazione appresa dal backtest' : ' · calibrazione prudente di base (nessun backtest ancora)'}</div>
  </div>
  ${refereeCard(current.ref)}`;
}

function renderAnalysis(recalc) {
  if (recalc) recompute();
  if (!luTimer) watchLineups();
  const { fx, res, sameComp } = current;
  const view = $('#analysis');
  const when = rome(fx.fixture.date, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const tabs = [['studio', icon('clip') + 'Studio'], ['goals', icon('ball') + 'GOAL / NO GOAL'], ['cards', icon('ycard') + 'Ammoniti'], ['streaks', icon('timer') + 'Ritardi'], ['data', icon('chart') + 'Dati']];
  view.innerHTML = `
    <div class="topactions"><button class="ghost" id="back">${icon('back')}Partite</button>
      <span class="lu-actions"><button id="lineup-btn" class="${lineupFull(current.lineup) ? 'ghost' : ''}">${lineupFull(current.lineup) ? icon('check') + 'Ufficiali applicate · aggiorna' : icon('clip') + 'Aggiorna con le ufficiali'}</button>
      <button id="lineup-paste" class="ghost">${icon('pen')}Incolla formazioni</button></span></div>
    <div class="card matchcard" style="margin-top:14px">
      <div class="match-head">
        <div><img src="${safeUrl(fx.teams.home.logo)}" alt=""><div>${esc(fx.teams.home.name)}</div></div>
        <div><h2>${esc(rome(fx.fixture.date, { hour: '2-digit', minute: '2-digit' }))}</h2><div class="kick">${esc(fx.league.name)}</div><div class="muted small">${esc(when)}</div>
          <div class="muted small">Campione: ultime ${res.dataInfo.nA} + ${res.dataInfo.nB} partite ${sameComp ? '(stessa competizione)' : '(tutte le competizioni)'}${current.data.h2h?.length ? ` · ${current.data.h2h.length} precedenti` : ''}</div></div>
        <div><img src="${safeUrl(fx.teams.away.logo)}" alt=""><div>${esc(fx.teams.away.name)}</div></div>
      </div>
    </div>
    ${doublesBlock(res, fx)}
    ${current.lineupMsg ? `<div class="warn">${icon('alert')}<span>${esc(current.lineupMsg)}</span></div>` : ''}
    ${lineupStatus()}
    ${current.watching ? `<div class="refbox small">${icon('refresh')}<span>Controllo automatico attivo: cerco le ufficiali ogni 3 minuti finché la pagina resta aperta.</span></div>` : ''}
    ${res.info.map(w => `<div class="infobox">${icon('info')}<span>${esc(w)}</span></div>`).join('')}
    ${res.warnings.map(w => `<div class="warn">${icon('alert')}<span>${esc(w)}</span></div>`).join('')}
    ${lineupFull(current.lineup) ? '' : `<div class="warn">${icon('clock')}<span>Formazioni non ancora ufficiali: titolarità stimata (percentuale indicata in ogni scheda). Circa 1 ora prima premi "Aggiorna con le ufficiali".</span></div>`}
    ${controls()}
    <div class="tabsbar">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="tabbody">${tab === 'goals' ? goalsTab(res) : tab === 'cards' ? cardsTab(res) : tab === 'streaks' ? streakTab(res) : tab === 'data' ? dataTab(res) : studioTab(res)}</div>
    <div class="disclaimer">Dati: API-Football${res.dataInfo.rating.src ? ', ClubElo' : ''}. Probabilità stimate da modelli specifici per mercato (binomiale negativa, Dixon-Coles), corrette per la forza delle squadre e calibrate; non sono certezze. La classe dipende dal valore atteso alla quota Bet365: gioca solo quando la quota supera quella indicata.</div>`;
  $('#back').onclick = goHome;
  $('#lineup-btn').onclick = applyLineups;
  $('#lineup-paste').onclick = openPasteLineups;
  $('#go-scan')?.addEventListener('click', openScanner);
  view.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; resetExpanded(); renderAnalysis(); }));
  bindCards(view, r => renderAnalysis(r));
}

const DETAIL_COLS = [['shots', 'Tiri'], ['sot', 'In porta'], ['foulsC', 'Falli c.'], ['foulsD', 'Falli s.'], ['offsides', 'Fuorig.'], ['ycard', 'Giallo']];
function bindCards(root, rerender) {
  root.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => toggle(b.dataset.add)));
  root.querySelectorAll('[data-detail]').forEach(el => el.addEventListener('click', () => {
    const s = SIG_MAP.get(el.dataset.detail);
    if (!s || !s.games) return;
    openModal(`<div class="sig-head"><img class="ph" src="${safeUrl(s.player.photo)}" alt=""><div class="who"><b>${esc(s.player.name)}</b>
      <span class="muted small">${esc(s.team)} · ${esc(roleName(s.player.pos))} · media ${s.avgMin}'</span></div>${pill(s.level, s.pending, s.stat)}</div>
      <h3 class="section-title">Ultime ${s.games.length} da titolare</h3>${gamesTable(s.games, DETAIL_COLS, s.mkey, s.k)}`);
  }));
  root.querySelectorAll('[data-okey]').forEach(inp => inp.addEventListener('change', () => {
    const v = parseFloat(String(inp.value).replace(',', '.'));
    setUserOdds(inp.dataset.okey, v > 1.001 ? v : null);
    rerender(true);
  }));
  bindMore(root, () => rerender(false));
  const inp = root.querySelector('#min-odds');
  if (inp) inp.addEventListener('change', () => { saveSettings({ minFair2: Math.min(2.2, Math.max(1.01, parseFloat(String(inp.value).replace(',', '.')) || 1.5)) }); rerender(true); });
  root.querySelectorAll('[data-lvl]').forEach(b => b.addEventListener('click', () => { saveSettings({ level: b.dataset.lvl }); rerender(false); }));
  root.querySelectorAll('[data-sort]').forEach(b => b.addEventListener('click', () => { saveSettings({ sort: b.dataset.sort }); rerender(false); }));
  const sel = root.querySelector('#mkt-filter');
  if (sel) sel.addEventListener('change', () => { saveSettings({ fbMarket: sel.value }); rerender(false); });
  countUp(root);
  motion(root);
}

// ---------- Scanner di giornata ----------
let scan = null, scanTab = 'rank', scanMatch = 'all';
function openScanner() {
  showView('scanner');
  const groups = leagueGroups(dayFixtures);
  const view = $('#scanner');
  const favCount = favFixtures().length;
  if (!groups.length) { view.innerHTML = `<button class="ghost" id="back2">${icon('back')}Partite</button><p class="muted">Nessuna partita in questa data.</p>`; $('#back2').onclick = goHome; return; }
  view.innerHTML = `
    <button class="ghost" id="back2">${icon('back')}Partite</button>
    <div class="card scan-hero">
      <h1>Scanner giornata</h1>
      <p class="muted">Studia tutte le partite di un campionato del ${esc(rome($('#date').value + 'T12:00:00', { day: 'numeric', month: 'long' }))}: classifica unica delle selezioni (nessun numero fisso: solo quelle che superano i filtri), GOAL/NO GOAL, ammonito e ritardi.</p>
      <div class="row"><select id="scan-league">${favCount ? `<option value="favs">★ Tutti i campionati preferiti (${favCount} partite)</option>` : ''}${groups.map(g => `<option value="${g.league.id}">${g.fav ? '★ ' : ''}${esc(g.league.country)} · ${esc(g.league.name)} (${g.list.length})</option>`).join('')}</select>
      <button id="scan-go">${icon('radar')}Avvia la scansione</button></div>
      <p class="small muted">Ogni partita usa circa 6-10 richieste API-Football la prima volta e circa 0,05 $ di credito Apify per le quote Bet365 (gratis se già studiata negli ultimi 20 minuti). Massimo 15 partite per un campionato, 30 per "Tutti i preferiti".</p>
    </div>
    <div id="scan-out"></div>`;
  $('#back2').onclick = goHome;
  $('#scan-go').onclick = () => { const v = $('#scan-league').value; runScanner(v === 'favs' ? 'favs' : Number(v)); };
}
// partite ancora da giocare di tutti i campionati preferiti, in ordine di orario
const favFixtures = () => { const f = favs(); return dayFixtures.filter(x => f.has(x.league.id) && !FINISHED.has(x.fixture.status.short)).sort((a, b) => new Date(a.fixture.date) - new Date(b.fixture.date)); };
async function runScanner(leagueId) {
  resetExpanded();
  const fxs = leagueId === 'favs' ? favFixtures().slice(0, 30) : dayFixtures.filter(f => f.league.id === leagueId && !FINISHED.has(f.fixture.status.short)).slice(0, 15);
  const out = $('#scan-out');
  const term = terminal(out, `scanner · ${leagueId === 'favs' ? 'campionati preferiti' : fxs[0]?.league.name || ''}`);
  if (!fxs.length) { out.innerHTML = `<p class="muted">Nessuna partita ancora da giocare ${leagueId === 'favs' ? 'nei campionati preferiti' : 'in questo campionato'}.</p>`; return; }
  const items = [];
  const sameComp = $('#same-comp').checked;
  for (const [i, fx] of fxs.entries()) {
    term.log(`[${i + 1}/${fxs.length}] ${fx.teams.home.name} – ${fx.teams.away.name}…`);
    try {
      const { data, injuries, ref } = await loadFull(fx, () => {}, sameComp);
      items.push({ fx, data, ref, injuries });
    } catch (e) { term.log(`  saltata: ${e.message}`); }
  }
  term.log('creo la classifica e i moduli…');
  scan = { leagueId, items };
  scanMatch = 'all';
  await new Promise(r => setTimeout(r, 250));
  renderScan(true);
}
// recalc = true solo quando cambiano quote, quota minima o formazioni: i filtri riusano i calcoli già fatti
function renderScan(recalc = false) {
  if (!scan) return;
  const minFair = getSettings().minFair;
  const all = [], goalsRows = [], cardRows = [], streakRows = [];
  for (const it of scan.items) {
    if (recalc || !it.res) {
      it.res = analyzeMatch({ ...it.data, minFair, ref: it.ref, lineup: LINEUPS.get(it.fx.fixture.id) || null, injuries: it.injuries, userOdds: uoMap(it.fx.fixture.id), ...engineOpts() });
      logMatch(it.fx, it.res);
    }
    const res = it.res;
    const tag = `${it.fx.teams.home.name} – ${it.fx.teams.away.name} · ${rome(it.fx.fixture.date, { hour: '2-digit', minute: '2-digit' })}`;
    // tutte le selezioni visibili della partita (nessun numero fisso): i filtri decidono cosa resta
    const seen = new Set();
    for (const s of [...res.visible, ...res.value, ...(res.goals?.sels || []).slice(0, 2)]) {
      if (!s || seen.has(s.key) || s.level === 'Da evitare' || s.longshot || s.fair < minFair - 0.005) continue;
      seen.add(s.key); all.push({ s, fx: it.fx, tag });
    }
    goalsRows.push({ fx: it.fx, tag, res });
    for (const c of res.cards.slice(0, 3)) cardRows.push({ s: c, fx: it.fx, tag });
    for (const e of res.streaks.top.slice(0, 4)) streakRows.push({ e, fx: it.fx, tag });
  }
  const s = getSettings();
  const byMatch = l => (scanMatch === 'all' ? l : l.filter(x => String(x.fx.fixture.id) === scanMatch));
  let rank = byMatch(all).filter(x => applyLevel(x.s.level, s.level) && scanPass(x.s, s.scan));
  if (FB_MKTS.includes(s.fbMarket)) rank = rank.filter(x => mktOf(x.s) === s.fbMarket);
  rank.sort(s.sort === 'p' ? (a, b) => b.s.p - a.s.p : (a, b) => (rankW(b.s) - rankW(a.s)) || ((b.s.ev ?? -9) - (a.s.ev ?? -9)) || (Math.round(b.s.p * 100) - Math.round(a.s.p * 100)) || (b.s.rel - a.s.rel));
  const totalAll = byMatch(all).length;
  const { shown, more } = limit('scan', rank, 60);
  const out = $('#scan-out');
  const applied = scan.items.filter(it => LINEUPS.has(it.fx.fixture.id)).length;
  const tabs = [['rank', icon('podium') + 'Classifica'], ['goals', icon('ball') + 'GOAL / NO GOAL'], ['cards', icon('ycard') + 'Ammoniti'], ['streaks', icon('timer') + 'Ritardi']];
  let body = '';
  if (scanTab === 'goals') {
    const rows = byMatch(goalsRows).map(r => ({ ...r, g: r.res.goals })).sort((a, b) => s.sort === 'p' ? Math.max(b.g.g.btts, b.g.g.noBtts) - Math.max(a.g.g.btts, a.g.g.noBtts) : (Math.max(...b.g.sels.slice(0, 2).map(x => x.ev ?? -9)) - Math.max(...a.g.sels.slice(0, 2).map(x => x.ev ?? -9))));
    body = `<div class="card table-wrap"><table><tr><th>Partita</th><th>GOAL</th><th>NO GOAL</th><th>Casa segna</th><th>Ospite segna</th><th>Gol attesi</th><th>Classe GOAL / NO GOAL</th></tr>
      ${rows.map(r => `<tr><td style="text-align:left">${esc(r.tag)}</td><td><b>${pct(r.g.g.btts)}</b><div class="small muted">${f2(1 / r.g.g.btts)}</div></td><td><b>${pct(r.g.g.noBtts)}</b><div class="small muted">${f2(1 / r.g.g.noBtts)}</div></td><td>${pct(r.g.g.homeScores)}</td><td>${pct(r.g.g.awayScores)}</td><td>${fmt(r.g.lA)} – ${fmt(r.g.lB)}</td><td>${pill(r.g.sels[0].level, r.g.sels[0].pending, r.g.sels[0].stat)} ${pill(r.g.sels[1].level, r.g.sels[1].pending, r.g.sels[1].stat)}</td></tr>`).join('')}</table></div>
      <div class="grid">${byMatch(goalsRows).flatMap(r => r.res.goals.sels.slice(0, 2).filter(x => applyLevel(x.level, s.level)).map(x => ({ x, r }))).sort((a, b) => (b.x.ev ?? -9) - (a.x.ev ?? -9) || b.x.p - a.x.p).slice(0, 12).map(({ x, r }, i) => selCard(x, i, r.fx, r.tag)).join('')}</div>`;
  } else if (scanTab === 'cards') {
    const l = byMatch(cardRows).filter(x => x.s.relLabel !== 'bassa' && !x.s.cons.some(c => c.sev === 'major')).sort((a, b) => b.s.p - a.s.p);
    body = l.length ? `<div class="grid">${l.slice(0, 18).map((x, i) => selCard(x.s, i, x.fx, x.tag, { noClass: true })).join('')}</div>` : '<p class="muted">Nessun giocatore con dati sufficienti.</p>';
  } else if (scanTab === 'streaks') {
    const l = byMatch(streakRows).sort((a, b) => a.e.pDrought - b.e.pDrought);
    body = l.length ? `<p class="small muted">Un evento non diventa più probabile perché manca da tanto: la probabilità per la prossima partita viene dal modello.</p><div class="sq-grid">${l.slice(0, 24).map(x => streakSquare(x.e, x.fx, x.tag)).join('')}</div>` : '<p class="muted">Nessun ritardo insolito.</p>';
  } else {
    body = `<p class="small muted">${rank.length} selezioni su ${totalAll} studiate superano i filtri.${s.scan.view === 'sel' ? ' Vista selettiva: solo classi di valore con quota reale (Forte e sopra) e candidati statistici di grado A.' : ''}</p>` +
      (shown.length ? `<div class="grid">${shown.map((x, i) => selCard(x.s, i, x.fx, x.tag)).join('')}</div>${more}` : `<div class="empty">${icon('info')}<div><b>Nessuna selezione supera i filtri.</b><span class="muted small">È un risultato valido: meglio nessuna giocata che una giocata debole. Allenta i filtri o passa alla vista "Tutte".</span></div></div>`);
  }
  out.innerHTML = `
    <div class="topactions" style="margin-top:14px"><span class="muted small">${applied ? `Formazioni ufficiali applicate: ${applied}/${scan.items.length} partite` : 'Titolarità stimata: circa 1 ora prima delle partite aggiorna con le ufficiali.'}</span>
      <button id="scan-lineups" class="${applied === scan.items.length ? 'ghost' : ''}">${icon('clip')}Aggiorna con le ufficiali${applied ? ` (${applied}/${scan.items.length})` : ''}</button></div>
    ${scan.lineupMsg ? `<div class="warn">${icon('alert')}<span>${esc(scan.lineupMsg)}</span></div>` : ''}
    ${controls()}
    ${scanFilters(s.scan)}
    <div class="ctl" style="margin:6px 0"><span>Partita</span><select id="scan-match"><option value="all">Tutte (${scan.items.length})</option>${scan.items.map(it => `<option value="${it.fx.fixture.id}" ${scanMatch === String(it.fx.fixture.id) ? 'selected' : ''}>${esc(it.fx.teams.home.name)} – ${esc(it.fx.teams.away.name)}</option>`).join('')}</select></div>
    <div class="tabsbar">${tabs.map(([k, l]) => `<button data-stab="${k}" class="${scanTab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${body}
    <p class="small muted">Ogni partita è studiata esattamente come aprendola (stessi dati: quote, arbitro, infortuni, precedenti, allenatori).</p>`;
  bindScanFilters(out);
  $('#scan-lineups').onclick = scanLineups;
  $('#scan-match').onchange = e => { scanMatch = e.target.value; resetExpanded(); renderScan(); };
  out.querySelectorAll('[data-stab]').forEach(b => b.addEventListener('click', () => { scanTab = b.dataset.stab; resetExpanded(); renderScan(); }));
  bindCards(out, r => renderScan(r));
}
// ---------- Filtri dello scanner ----------
// view 'sel' = selettiva · 'all' = tutte. minEv / minEdge escludono le selezioni senza quota reale.
function scanPass(x, f) {
  if (f.view === 'sel' && !(levelW(x.level) >= 4 || (x.level === 'Candidato' && x.stat === 'A'))) return false;
  if (f.minEv > 0 && !(x.ev != null && x.ev >= f.minEv)) return false;
  if (f.minEdge > 0 && !(x.edge != null && x.edge >= f.minEdge)) return false;
  if (f.minRel > 0 && !(x.rel >= f.minRel)) return false;
  if (f.onlyLineup && x.type === 'player' && !x.tit?.official) return false;
  return true;
}
function scanFilters(f) {
  const opt = (v, cur, l) => `<option value="${v}" ${Number(cur) === v ? 'selected' : ''}>${l}</option>`;
  return `<div class="controls scanf">
    <div class="ctl"><span>Vista</span><div class="seg"><button data-sview="sel" class="${f.view === 'sel' ? 'on' : ''}">Selettiva</button><button data-sview="all" class="${f.view !== 'sel' ? 'on' : ''}">Tutte</button></div></div>
    <label class="ctl"><span>Valore atteso min.</span><select data-sf="minEv">${opt(0, f.minEv, 'Qualsiasi')}${opt(0.02, f.minEv, '+2%')}${opt(0.04, f.minEv, '+4%')}${opt(0.06, f.minEv, '+6%')}${opt(0.1, f.minEv, '+10%')}</select></label>
    <label class="ctl"><span>Vantaggio min.</span><select data-sf="minEdge">${opt(0, f.minEdge, 'Qualsiasi')}${opt(0.02, f.minEdge, '+2 punti')}${opt(0.04, f.minEdge, '+4 punti')}${opt(0.06, f.minEdge, '+6 punti')}</select></label>
    <label class="ctl"><span>Affidabilità min.</span><select data-sf="minRel">${opt(0, f.minRel, 'Qualsiasi')}${opt(0.45, f.minRel, 'media bassa')}${opt(0.55, f.minRel, 'media')}${opt(0.65, f.minRel, 'medio-alta')}${opt(0.75, f.minRel, 'alta')}</select></label>
    <label class="toggle"><input type="checkbox" data-sf="onlyLineup" ${f.onlyLineup ? 'checked' : ''}><i></i><span>Solo giocatori con formazione ufficiale</span></label>
  </div>`;
}
function bindScanFilters(root) {
  const save = patch => { saveSettings({ scan: { ...getSettings().scan, ...patch } }); resetExpanded(); renderScan(); };
  root.querySelectorAll('[data-sview]').forEach(b => b.addEventListener('click', () => save({ view: b.dataset.sview })));
  root.querySelectorAll('select[data-sf]').forEach(el => el.addEventListener('change', () => save({ [el.dataset.sf]: Number(el.value) })));
  root.querySelectorAll('input[data-sf]').forEach(el => el.addEventListener('change', () => save({ [el.dataset.sf]: el.checked })));
}
async function scanLineups() {
  const btn = $('#scan-lineups');
  btn.disabled = true; btn.textContent = 'Cerco le formazioni…';
  let missing = 0;
  for (const it of scan.items) {
    try { const lu = await fetchLineup(it.fx.fixture.id); if (lu) { LINEUPS.set(it.fx.fixture.id, mergeLineups(LINEUPS.get(it.fx.fixture.id), lu)); if (!lineupFull(lu)) missing++; } else missing++; } catch { missing++; }
  }
  scan.lineupMsg = missing ? `Formazioni non ancora complete per ${missing} partit${missing === 1 ? 'a' : 'e'}: per quelle squadre resta la titolarità stimata.` : null;
  resetExpanded(); renderScan(true);
}

// ---------- Navigazione ----------
function showView(v) { for (const id of ['picker', 'scanner', 'analysis', 'lab']) { const el = $('#' + id); el?.classList.toggle('hidden', id !== v); el?.classList.toggle('view-in', id === v); } scrollTo(0, 0); }
function goHome() { showView('picker'); }

$('#date').value = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
$('#date').addEventListener('change', loadDay);
$('#search').addEventListener('input', renderDay);
$('#only-favs').addEventListener('change', renderDay);
$('#scan-btn').onclick = openScanner;
$('#lab-btn')?.addEventListener('click', () => { showView('lab'); openLab({ sport: 'calcio', root: $('#lab'), onBack: goHome, leagues: leagueGroups(dayFixtures).map(g => g.league) }); });
$('#home-link').onclick = goHome;
$('#pass-save').onclick = () => { store.set('fa-pass', $('#pass').value); $('#pass-box').classList.add('hidden'); loadDay(); };
window.addEventListener('popstate', goHome);
initShell({ sport: 'calcio', modelVersion: MODEL_VERSION });
initSlip({
  onChange: () => {
    if (!$('#analysis').classList.contains('hidden') && current) renderAnalysis(false);
    if (!$('#scanner').classList.contains('hidden') && scan) renderScan(false);
  },
});
loadDay();
// aggancio per i test automatici (non usato dall'app)
if (typeof window !== 'undefined') window.__fa = { study, openScanner, runScanner, renderAnalysis: () => renderAnalysis(), setTab: t => { tab = t; }, getCurrent: () => current, getScan: () => scan, setScanTab: t => { scanTab = t; }, renderScan };
export { rhoFb };
