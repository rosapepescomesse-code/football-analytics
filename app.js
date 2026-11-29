import { analyzeMatch, compactFixture, gridFromLineups, FINISHED, TEAM_METRICS, sigKey, PLAYER_MARKETS } from './analysis.js';
import { factorChips } from './score.js';
import { limit, resetExpanded, getSettings, controlsHtml, bindControls, applyFilters, terminal, countUp, num, bars, openModal, closeModal, gamesTable, fxLayer, motion } from './ui.js';
import { store, callApi, register, inSlip, toggle, initSlip, labelOf } from './slip.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? esc(u) : '');
const fmt = v => String(v).replace('.', ',');
const api = (path, params) => callApi('football', path, params);
const rome = (d, o) => new Date(d).toLocaleString('it-IT', { timeZone: 'Europe/Rome', ...o });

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

const slimFixture = f => ({
  fixture: { id: f.fixture.id, date: f.fixture.date, referee: f.fixture.referee || null, status: { short: f.fixture.status.short } },
  league: { id: f.league.id, name: f.league.name, country: f.league.country, season: f.league.season, logo: f.league.logo, round: f.league.round },
  teams: { home: { id: f.teams.home.id, name: f.teams.home.name, logo: f.teams.home.logo }, away: { id: f.teams.away.id, name: f.teams.away.name, logo: f.teams.away.logo } },
});

async function loadDay() {
  const date = $('#date').value;
  const box = $('#fixtures');
  box.innerHTML = '<div class="loader">&gt; carico le partite…</div>';
  try {
    const key = 'fa-day2-' + date;
    dayFixtures = store.get(key);
    if (!dayFixtures) {
      dayFixtures = (await api('fixtures', { date, timezone: 'Europe/Rome' })).map(slimFixture);
      store.set(key, dayFixtures, 30 * 60e3);
    }
    renderDay();
  } catch (e) {
    box.innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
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
  if (!list.length) { box.innerHTML = `<p class="muted">${onlyFav && !F.size ? 'Non hai ancora campionati preferiti: tocca la ☆ accanto a un campionato.' : dayFixtures.length ? 'Nessuna partita trovata.' : 'Nessuna partita in questa data.'}</p>`; return; }
  box.innerHTML = leagueGroups(list.slice(0, 400)).map(g => `
    <div class="league-h"><button class="star ${g.fav ? 'on' : ''}" data-fav="${g.league.id}" title="Preferito">${g.fav ? '★' : '☆'}</button>${esc(g.league.country)} · ${esc(g.league.name)}</div>
    ${g.list.map(f => `
      <div class="fx" data-id="${f.fixture.id}">
        <span class="time">${rome(f.fixture.date, { hour: '2-digit', minute: '2-digit' })}</span>
        <span class="teams"><img src="${safeUrl(f.teams.home.logo)}" alt="">${esc(f.teams.home.name)} <span class="muted">–</span>
        <img src="${safeUrl(f.teams.away.logo)}" alt="">${esc(f.teams.away.name)}</span>
      </div>`).join('')}`).join('');
  box.querySelectorAll('[data-fav]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFav(Number(b.dataset.fav)); }));
  box.querySelectorAll('.fx').forEach(el => el.addEventListener('click', () => {
    const f = dayFixtures.find(x => String(x.fixture.id) === el.dataset.id);
    if (f) study(f);
  }));
}

// ---------- Raccolta dati ----------
async function seasonFixtures(teamId, season) {
  const key = `fa-season-${teamId}-${season}`;
  let list = store.get(key);
  if (!list) {
    list = (await api('fixtures', { team: teamId, season, timezone: 'Europe/Rome' })).map(slimFixture);
    store.set(key, list, 3 * 3600e3);
  }
  return list;
}

async function lastFinished(teamId, fx, sameComp) {
  const before = new Date(fx.fixture.date).getTime();
  const pick = l => l.filter(f => FINISHED.has(f.fixture.status.short) && new Date(f.fixture.date).getTime() < before &&
    (!sameComp || f.league.id === fx.league.id));
  let list = pick(await seasonFixtures(teamId, fx.league.season));
  if (list.length < 15) list = list.concat(pick(await seasonFixtures(teamId, fx.league.season - 1)));
  return list.sort((a, b) => new Date(b.fixture.date) - new Date(a.fixture.date)).slice(0, 15);
}

async function fixtureDetails(metas, progress = () => {}) {
  const out = new Map(), missing = [];
  for (const m of metas) {
    const c = store.get('fa-fx3-' + m.fixture.id);
    if (c) out.set(m.fixture.id, c); else missing.push(m);
  }
  const save = full => { const c = compactFixture(full); out.set(c.id, c); store.set('fa-fx3-' + c.id, c, 30 * 86400e3); };
  for (let i = 0; i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20);
    progress(`scarico statistiche di ${missing.length} partite…`);
    try {
      (await api('fixtures', { ids: chunk.map(m => m.fixture.id).join('-') })).forEach(save);
    } catch (e) {
      if (!confirm(`Il tuo piano non consente il download in blocco (${e.message}).\nProcedo con ${chunk.length * 2} richieste separate?`)) throw e;
      for (const m of chunk) {
        const [statistics, players] = await Promise.all([
          api('fixtures/statistics', { fixture: m.fixture.id }),
          api('fixtures/players', { fixture: m.fixture.id }),
        ]);
        save({ ...m, statistics, players });
      }
    }
  }
  return metas.map(m => out.get(m.fixture.id)).filter(Boolean);
}

// Precedenti: ultimi 3 scontri diretti già giocati (2 richieste, poi restano in memoria)
async function headToHead(fx, progress) {
  const h = fx.teams.home.id, a = fx.teams.away.id;
  const k = `fa-h2h-${Math.min(h, a)}-${Math.max(h, a)}`;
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
  const uniq = [...new Map([...hm, ...am].map(m => [m.fixture.id, m])).values()];
  const byId = new Map((await fixtureDetails(uniq, progress)).map(d => [d.id, d]));
  return {
    fixture: fx,
    homeFixtures: hm.map(m => byId.get(m.fixture.id)).filter(Boolean),
    awayFixtures: am.map(m => byId.get(m.fixture.id)).filter(Boolean),
  };
}

// ---------- Arbitro ----------
// "Daniele Doveri, Italy" e "D. Doveri, Italy" → "d doveri"
const refKey = n => { const t = (n || '').split(',')[0].trim().toLowerCase().replace(/\./g, '').split(/\s+/).filter(Boolean); return t.length ? `${t[0][0]} ${t[t.length - 1]}` : ''; };
const refName = n => (n || '').split(',')[0].trim();
async function refereeInfo(fx, res) {
  const name = fx.fixture.referee;
  if (!name) return { status: 'none' };
  const key = `fa-league-${fx.league.id}-${fx.league.season}`;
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
  const base = (res.A.l10.made.fouls + res.A.l10.conc.fouls + res.B.l10.made.fouls + res.B.l10.conc.fouls) / 2;
  const q = base ? avg / base : 1;
  // Cartellini: media gialli dell'arbitro rispetto a quelli abituali delle due squadre
  const ct = det.map(c => Object.values(c.teams)).filter(ts => ts.length === 2 && ts.every(t => t.cards != null)).map(ts => ts[0].cards + ts[1].cards);
  const cBase = (res.A.l10.made.cards + res.A.l10.conc.cards + res.B.l10.made.cards + res.B.l10.conc.cards) / 2;
  let cards = {};
  if (ct.length >= 3 && cBase > 0) {
    const ca = ct.reduce((s, v) => s + v, 0) / ct.length, cq = ca / cBase;
    cards = { cardsAvg: Math.round(ca * 10) / 10, cardsBase: Math.round(cBase * 10) / 10, cardsGrade: cq >= 1.12 ? 'alto' : cq <= 0.88 ? 'basso' : 'medio' };
  }
  return { status: 'ok', name: refName(name), n: totals.length, avg: Math.round(avg * 10) / 10, base: Math.round(base * 10) / 10, grade: q >= 1.08 ? 'alto' : q <= 0.92 ? 'basso' : 'medio', pct: Math.round((q - 1) * 100), ...cards };
}

function refChip(s) {
  const ref = current?.ref;
  if (!ref || ref.status !== 'ok' || ref.grade === 'medio') return '';
  const isFouls = s.type === 'player' ? (s.mkey === 'foulsC' || s.mkey === 'foulsD') : s.metric === 'fouls';
  if (!isFouls) return '';
  const wantsMore = s.type === 'player' || s.dir === 'over';
  const good = (ref.grade === 'alto') === wantsMore;
  return `<span class="refchip ${good ? 'good' : 'bad'}" title="Arbitro ${esc(ref.name)}: ${fmt(ref.avg)} falli a partita">🟨 Arbitro ${good ? '▲ favorevole' : '▼ sfavorevole'}</span>`;
}

// ---------- Studio ----------
let current = null;
const LINEUPS = new Map(); // formazioni ufficiali già applicate, per partita (usate anche dallo scanner)
const REFS = new Map();    // arbitro già analizzato, per partita

async function study(fx) {
  resetExpanded();
  showView('analysis');
  const view = $('#analysis');
  const term = terminal(view, `analisi · ${fx.teams.home.name} vs ${fx.teams.away.name}`);
  try {
    term.log('collegamento ad API-Football…');
    term.log(`cerco le ultime partite di ${fx.teams.home.name} e ${fx.teams.away.name}…`);
    const sameComp = $('#same-comp').checked;
    const data = await loadMatchData(fx, m => term.log(m), sameComp);
    try { data.h2h = await headToHead(fx, m => term.log(m)); } catch { data.h2h = []; }
    term.log('calcolo indici incrociati, frequenze e quote stimate…');
    term.log('controllo infortunati e squalificati…');
    const injuries = await fetchInjuries(fx.fixture.id);
    current = { fx, data, sameComp, lineup: LINEUPS.get(fx.fixture.id) || null, injuries };
    recompute();
    if (fx.fixture.referee) {
      term.log(`analizzo l'arbitro ${fx.fixture.referee.split(',')[0]}…`);
      try { current.ref = await refereeInfo(fx, current.res); } catch { current.ref = { status: 'error' }; }
      REFS.set(fx.fixture.id, current.ref);
      recompute();
    } else current.ref = { status: 'none' };
    await new Promise(r => setTimeout(r, 300));
    clearTimeout(luTimer); luTimer = null;
    renderAnalysis();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">← Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}

function recompute() { current.res = analyzeMatch({ ...current.data, minFair: getSettings().minFair, lineup: current.lineup, ref: current.ref, injuries: current.injuries }); }

// Infortunati/squalificati della partita (API-Football /injuries): Map id -> { name, reason, out }
const INJ = new Map();
async function fetchInjuries(fixtureId) {
  if (INJ.has(fixtureId)) return INJ.get(fixtureId);
  let m = null;
  try {
    const l = await api('injuries', { fixture: fixtureId });
    m = new Map();
    for (const x of l) {
      const id = x.player?.id;
      if (!id) continue;
      m.set(id, { name: x.player.name, reason: x.player.reason || x.player.type || '', out: x.player.type !== 'Questionable' });
    }
  } catch { m = null; }
  INJ.set(fixtureId, m);
  return m;
}

// ---------- Formazioni ufficiali ----------
// API-Football a volte pubblica una squadra prima dell'altra: accetto ogni undici completo appena esce.
// Ritorna { ids, grid, teams, source } oppure null se non è uscita nessuna delle due.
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
// Unisce due formazioni (es. una squadra da API-Football e l'altra incollata da Sky)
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
  return `<div class="okbox">✓ Formazione ufficiale applicata: <b>${esc(done.join(' e '))}</b>${src}.${miss.length ? ` ${esc(miss.join(', '))}: ancora stimata.` : ' Segnali ricalcolati solo sui titolari confermati.'}</div>`;
}

async function applyLineups() {
  const btn = $('#lineup-btn');
  btn.disabled = true; btn.textContent = '⏳ Cerco le formazioni…';
  try {
    const lu = await fetchLineup(current.fx.fixture.id);
    if (!lu) current.lineupMsg = 'API-Football non ha ancora pubblicato le formazioni (a volte arrivano 10-20 minuti dopo Sky). Puoi incollarle da Sky Sport con "✍️ Incolla formazioni".';
    else setLineup(lu);
  } catch (e) { current.lineupMsg = 'Errore: ' + e.message; }
  renderAnalysis();
}

// Controllo automatico: da 75' prima del calcio d'inizio, ogni 3 minuti (solo con l'app aperta su questa partita)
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
    if (!current || current.fx.fixture.id !== id || $('#analysis').classList.contains('hidden') || lineupFull(current.lineup) || !inWindow() || ++tries > 30) {
      if (current) current.watching = false;
      return;
    }
    if (document.visibilityState === 'visible') {
      try {
        const lu = await fetchLineup(id);
        const before = current.lineup?.teams?.size || 0;
        if (lu && current.fx.fixture.id === id) {
          setLineup(lu);
          if ((current.lineup.teams?.size || 2) > before) {
            renderAnalysis();
            toast('✓ Formazioni ufficiali trovate e applicate');
            try { navigator.vibrate?.(150); } catch { /* niente */ }
          }
        }
      } catch { /* riprovo al prossimo giro */ }
    }
    if (current && current.fx.fixture.id === id && !lineupFull(current.lineup)) luTimer = setTimeout(tick, 3 * 60e3);
  };
  // primo controllo subito se le formazioni potrebbero già essere uscite (da 65' prima)
  luTimer = setTimeout(tick, Date.now() > ko - 65 * 60e3 ? 1500 : 3 * 60e3);
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 5000);
}

// ---------- Formazioni incollate (Sky Sport o qualsiasi sito) ----------
// Riconosce i giocatori per cognome confrontando il testo con le rose delle due squadre (dalle ultime partite).
const normName = t => String(t || '').toLowerCase().replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/æ/g, 'ae')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function rosterOf(teamId) {
  const m = new Map();
  for (const fx of [...current.data.homeFixtures, ...current.data.awayFixtures, ...(current.data.h2h || [])]) {
    for (const p of fx.players?.[teamId] || []) if (!m.has(p.id)) m.set(p.id, p.name);
  }
  return [...m].map(([id, name]) => {
    const tok = normName(name).split(' ').filter(Boolean);
    const core = tok.filter(t => t.length > 1);
    return { id, name, phrase: core.join(' '), last: core[core.length - 1] || '', first: core.length > 1 ? core[0] : '' };
  }).filter(p => p.last);
}
// Toglie panchina e allenatore ("A disposizione: …", "All. …") fino alla squadra successiva o a capo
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
      if (at < 0 && p.first.length >= 5 && count(p.first) === 1) at = T.indexOf(' ' + p.first + ' '); // es. "Lautaro"
      if (at >= 0) found.push({ ...p, at });
    }
    // i titolari vengono scritti prima della panchina: tengo i primi 11 per posizione nel testo
    found.sort((a, b) => a.at - b.at);
    const xi = found.slice(0, 11);
    out.push({ team: t, xi, ok: xi.length >= 9 });
  }
  return out;
}
function openPasteLineups() {
  const { home, away } = current.fx.teams;
  const q = encodeURIComponent(`formazioni ufficiali ${home.name} ${away.name}`);
  openModal(`<h3 class="section-title">✍️ Incolla le formazioni</h3>
    <p class="small">API-Football a volte pubblica le ufficiali in ritardo. Apri Sky Sport, copia l'undici delle due squadre (anche una sola) e incollalo qui: riconosco i giocatori da solo.</p>
    <div class="linkrow">
      <a class="btnlink" href="https://www.google.com/search?q=${q}+site%3Asport.sky.it&tbs=qdr:d" target="_blank" rel="noopener">📺 Cerca su Sky Sport</a>
      <a class="btnlink ghost" href="https://www.google.com/search?q=${q}&tbs=qdr:d" target="_blank" rel="noopener">🔎 Cerca su altri siti</a>
    </div>
    <textarea id="lu-text" rows="7" placeholder="${esc(home.name)} (3-5-2): Sommer; Bisseck, Acerbi, Bastoni; Dumfries, Barella, Calhanoglu, Mkhitaryan, Dimarco; Thuram, Lautaro.&#10;${esc(away.name)} (4-3-3): …"></textarea>
    <div id="lu-preview" class="small muted">Incolla il testo per vedere chi riconosco.</div>
    <div class="drawer-actions"><button id="lu-apply" disabled>Applica formazioni</button></div>
    <p class="small muted">Valgono solo le squadre con almeno 9 titolari riconosciuti. Usa le formazioni <b>ufficiali</b>, non le probabili.</p>`);
  const ta = $('#lu-text'), pv = $('#lu-preview'), ap = $('#lu-apply');
  let parsed = [];
  const upd = () => {
    parsed = parseLineupText(ta.value);
    pv.innerHTML = ta.value.trim() ? parsed.map(r => `<div class="${r.ok ? 'win' : 'loss'}">${r.ok ? '✅' : '❌'} <b>${esc(r.team.name)}</b> ${r.xi.length}/11 — ${esc(r.xi.map(p => p.name).join(', ') || 'nessuno')}</div>`).join('') : 'Incolla il testo per vedere chi riconosco.';
    ap.disabled = !parsed.some(r => r.ok);
  };
  ta.addEventListener('input', upd);
  ap.onclick = () => {
    const good = parsed.filter(r => r.ok);
    if (!good.length) return;
    setLineup({ ids: new Set(good.flatMap(r => r.xi.map(p => p.id))), grid: new Map(), teams: new Set(good.map(r => r.team.id)), source: 'manuale' });
    closeModal();
    renderAnalysis();
    toast('✓ Formazioni applicate');
  };
}

const LVL_CLS = { Top: 'top', 'Molto forte': 'mf', Forte: 'f', Buona: 'b', Interessante: 'int' };
const pillClass = l => LVL_CLS[l] || 'int';
const pill = (l, sc) => `<span class="pill ${pillClass(l)}">${l === 'Top' ? '💎 ' : l === 'Molto forte' ? '★ ' : ''}${esc(l)}${sc != null ? ` · ${sc}` : ''}</span>`;
const roleName = p => ({ D: 'Difensore', M: 'Centrocampista', F: 'Attaccante', G: 'Portiere' }[p] || 'Ruolo n.d.');
const ctxOf = fx => ({ sport: 'calcio', matchId: fx.fixture.id, match: `${fx.teams.home.name} – ${fx.teams.away.name}`, date: fx.fixture.date, homeId: fx.teams.home.id, awayId: fx.teams.away.id });
const keyOf = (fx, s) => `${fx.fixture.id}|${sigKey(s)}`;
const pct = p => Math.round(p * 100) + '%';
const f2 = v => Number(v).toFixed(2).replace('.', ',');

function addBtn(key) {
  const on = inSlip(key);
  return `<button class="small ${on ? 'ghost' : ''}" data-add="${esc(key)}">${on ? '✓ Aggiunta' : '+ Selezione'}</button>`;
}

// Quota giusta (= 1/probabilità) e quota da cui conviene giocare (+5% di valore atteso)
const priceRow = s => `
  <div class="valuebar">💰 Conviene se Bet365 paga almeno <b>${f2(s.target)}</b><span class="muted small">quota giusta ${f2(s.fair)} · probabilità ${pct(s.p)}</span></div>`;
const rungs = s => {
  const l = (s.ladder || []).filter(x => x.k === s.k || x.fair >= 1.12);
  const i = Math.max(0, l.findIndex(x => x.k === s.k));
  return l.slice(Math.max(0, i - 2), Math.max(0, i - 2) + 5);
};
const ladderRow = s => rungs(s).length > 1 ? `<div class="ladder" title="Linee studiate: probabilità e quota giusta">${rungs(s).map(l =>
  `<span class="rung lv-${pillClass(l.level)} ${l.k === s.k ? 'on' : ''}"><b>${esc(l.line)}</b> ${pct(l.p)} · ${f2(l.fair)}</span>`).join('')}</div>` : '';
const mClass = v => (v >= 1.15 ? 'good' : v <= 0.88 ? 'bad' : '');

function sigCard(s, i = 0, fx = current.fx, tag = '') {
  const key = keyOf(fx, s);
  register(key, s, ctxOf(fx));
  SIG_MAP.set(key, s);
  const head = tag ? `<div class="mtag">${esc(tag)}</div>` : '';
  const kindTag = s.kind === 'valore' ? '<div class="kind-tag">💰 Linea a quota più alta</div>' : '';
  const cls = `sig lvl-${pillClass(s.level)}`;
  if (s.type === 'team') return `
    <div class="${cls}" style="--i:${i}">${fxLayer('team', s.level)}${head}${kindTag}
      <div class="sig-head"><div class="who"><b>${esc(s.label)}</b><span class="muted small">Mercato di squadra</span></div>${pill(s.level, s.score)}</div>
      <div class="line">${esc(s.line)} <span class="fair">${f2(s.fair)}</span></div>
      ${priceRow(s)}
      <div class="fchips">${factorChips(s)}</div>
      ${bars(s.series)}
      <div class="boxes">
        <div class="box"><div class="v">${num(s.expected)}</div><div class="l">Indice</div></div>
        <div class="box"><div class="v opp-${s.dev >= 1.1 === (s.dir === 'over') && Math.abs(s.dev - 1) >= 0.1 ? 'favorevole' : 'neutro'}">${s.dev >= 1 ? '+' : ''}${Math.round((s.dev - 1) * 100)}%</div><div class="l">vs norma ${fmt(s.norm)}</div></div>
        <div class="box"><div class="v">${s.fo.h}/${s.fo.n}</div><div class="l">${esc(s.scope === 'T' ? 'Casa' : 'Squadra')}</div></div>
        <div class="box"><div class="v">${s.fp.h}/${s.fp.n}</div><div class="l">${esc(s.scope === 'T' ? 'Ospite' : 'Avversaria')}</div></div>
      </div>
      ${ladderRow(s)}
      <div class="sig-foot"><span class="small muted">${esc(s.text)}</span>${addBtn(key)}</div>
    </div>`;
  const w = s.win;
  return `
    <div class="${cls}" style="--i:${i}">${fxLayer(s.mkey, s.level)}${head}${kindTag}
      <div class="sig-head clickable" data-detail="${esc(key)}" title="Tocca per le ultime partite">
        <img class="ph" src="${safeUrl(s.player.photo)}" alt="" loading="lazy">
        <div class="who"><b>${esc(s.player.name)} <span class="info">ⓘ</span></b><span class="muted small">${esc(s.team)} · ${esc(roleName(s.player.pos))}</span></div>
        ${pill(s.level, s.score)}
      </div>
      <div class="line">${esc(s.market)} ${s.k}+ <span class="fair">${f2(s.fair)}</span></div>
      ${priceRow(s)}
      <div class="matchup ${mClass(s.prim)}">⚔ ${esc(s.primText)}</div>
      <div class="fchips">${factorChips(s)}</div>
      ${bars(s.series, s.k)}
      <div class="boxes">
        <div class="box" style="--i:0"><div class="v">${w.h5}/${w.n5}</div><div class="l">Ultime 5</div></div>
        <div class="box" style="--i:1"><div class="v">${w.h10}/${w.n10}</div><div class="l">Ultime 10</div></div>
        <div class="box" style="--i:2"><div class="v">${w.h15}/${w.n15}</div><div class="l">Ultime ${w.n15}</div></div>
        <div class="box" style="--i:3"><div class="v opp-${s.prim >= 1.15 ? 'favorevole' : s.prim <= 0.88 ? 'sfavorevole' : 'neutro'}">×${f2(s.prim)}</div><div class="l">Incrocio</div></div>
      </div>
      ${ladderRow(s)}
      <div class="small">${esc(s.text)}</div>
      <div class="sig-foot"><span class="small muted">Titolarità: <b>${esc(s.tit.label)}</b>${s.tit.official ? '' : ` (${s.tit.s5}/${s.tit.last5} ultime)`}</span>${addBtn(key)}</div>
    </div>`;
}

const DETAIL_COLS = [['shots', 'Tiri'], ['sot', 'In porta'], ['foulsC', 'Falli c.'], ['foulsD', 'Falli s.'], ['offsides', 'Fuorig.'], ['ycard', 'Giallo']];
const SIG_MAP = new Map();

function bindCards(root, rerender) {
  root.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => toggle(b.dataset.add)));
  root.querySelectorAll('[data-detail]').forEach(el => el.addEventListener('click', () => {
    const s = SIG_MAP.get(el.dataset.detail);
    if (!s) return;
    openModal(`<div class="sig-head"><img class="ph" src="${safeUrl(s.player.photo)}" alt=""><div class="who"><b>${esc(s.player.name)}</b>
      <span class="muted small">${esc(s.team)} · ${esc(roleName(s.player.pos))} · media ${s.avgMin}'</span></div>${pill(s.level, s.score)}</div>
      <h3 class="section-title">Ultime ${s.games.length} da titolare</h3>${gamesTable(s.games, DETAIL_COLS, s.mkey, s.k)}`);
  }));
  bindControls(root, { onOdds: () => rerender(true), onFilter: () => rerender(false) });
  countUp(root);
  motion(root);
}

function teamTable(res) {
  const { A, B, names, cross, leagueBase } = res;
  const rows = Object.entries(TEAM_METRICS).map(([m, label]) => `
    <tr><td>${esc(label)}</td>
      <td>${fmt(A.l5.made[m])} / ${fmt(A.l5.conc[m])}</td><td>${fmt(A.l10.made[m])} / ${fmt(A.l10.conc[m])}</td><td>${fmt(A.l15.made[m])} / ${fmt(A.l15.conc[m])}</td><td>${fmt(A.home.made[m])} / ${fmt(A.home.conc[m])}</td>
      <td><b>${fmt(cross[m].A)}</b></td>
      <td>${fmt(B.l5.made[m])} / ${fmt(B.l5.conc[m])}</td><td>${fmt(B.l10.made[m])} / ${fmt(B.l10.conc[m])}</td><td>${fmt(B.l15.made[m])} / ${fmt(B.l15.conc[m])}</td><td>${fmt(B.away.made[m])} / ${fmt(B.away.conc[m])}</td>
      <td><b>${fmt(cross[m].B)}</b></td><td class="muted">${leagueBase?.[m] != null ? fmt(Math.round(leagueBase[m] * 10) / 10) : '–'}</td></tr>`).join('');
  return `<div class="card table-wrap"><table>
    <tr><th></th><th colspan="5">${esc(names.A)}</th><th colspan="5">${esc(names.B)}</th><th></th></tr>
    <tr><th>Fatti / concessi</th><th>Ult. 5</th><th>Ult. 10</th><th>Ult. ${A.l15.n}</th><th>Casa (${A.home.n})</th><th>Indice</th><th>Ult. 5</th><th>Ult. 10</th><th>Ult. ${B.l15.n}</th><th>Trasf. (${B.away.n})</th><th>Indice</th><th>Norma</th></tr>
    ${rows}</table>
    <p class="small muted">Indice = (prodotto dalla squadra + concesso dall'avversaria) / 2, con il 75% sull'andamento generale (pesato sulle gare recenti) e il 25% su casa/trasferta (15% per falli, fuorigioco e cartellini). "Norma" = media per squadra di tutte le partite nei dati: serve a capire se l'incrocio di oggi è davvero fuori dal comune.</p></div>`;
}

function refereeCard(ref) {
  if (!ref || ref.status === 'none') return '<div class="refbox muted">🟨 Arbitro non ancora designato o non disponibile.</div>';
  if (ref.status === 'error') return '<div class="refbox muted">🟨 Dati arbitro non disponibili.</div>';
  if (ref.status === 'few') return `<div class="refbox">🟨 Arbitro <b>${esc(ref.name)}</b> · troppe poche partite in questa competizione (${ref.n}) per giudicarlo.</div>`;
  const txt = ref.grade === 'alto' ? `fischia più della media di queste squadre (+${ref.pct}%): favorevole agli over falli`
    : ref.grade === 'basso' ? `fischia meno della media di queste squadre (${ref.pct}%): sfavorevole agli over falli`
      : 'nella media sui falli';
  const cards = ref.cardsAvg != null ? ` · <b>${fmt(ref.cardsAvg)}</b> gialli (squadre: ${fmt(ref.cardsBase)}${ref.cardsGrade !== 'medio' ? `, ${ref.cardsGrade === 'alto' ? 'severo' : 'permissivo'}` : ''})` : '';
  return `<div class="refbox ${ref.grade}">🟨 Arbitro <b>${esc(ref.name)}</b> · <b>${fmt(ref.avg)}</b> falli a partita nelle ultime ${ref.n} (squadre: ${fmt(ref.base)}) → ${txt}${cards}.</div>`;
}

function renderAnalysis(recalc) {
  if (recalc) recompute();
  if (!luTimer) watchLineups();
  const { fx, res, sameComp } = current;
  const view = $('#analysis');
  const when = rome(fx.fixture.date, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const section = (title, items, empty, note = '') => `
    <h3 class="section-title">${title}</h3>${note}
    ${(items = applyFilters(items)).length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => sigCard(x, i)).join('')}</div>${more}`)(limit(title, items)) : `<p class="muted">${empty}</p>`}`;
  const solid = res.players.filter(s => !res.elite.includes(s));
  const teamRest = res.team.filter(s => !res.elite.includes(s));

  view.innerHTML = `
    <div class="topactions"><button class="ghost" id="back">← Partite</button>
      <span class="lu-actions"><button id="lineup-btn" class="${lineupFull(current.lineup) ? 'ghost' : ''}">${lineupFull(current.lineup) ? '✓ Ufficiali applicate · aggiorna' : '📋 Aggiorna con le ufficiali'}</button>
      <button id="lineup-paste" class="ghost">✍️ Incolla formazioni</button></span></div>
    <div class="card" style="margin-top:12px">
      <div class="match-head">
        <div><img src="${safeUrl(fx.teams.home.logo)}" alt=""><div>${esc(fx.teams.home.name)}</div></div>
        <div><h2>VS</h2><div class="muted small">${esc(fx.league.name)} · ${esc(when)}</div>
          <div class="muted small">Campione: ultime ${res.A.recs.length} + ${res.B.recs.length} partite ${sameComp ? '(stessa competizione)' : '(tutte le competizioni)'}${current.data.h2h?.length ? ` · ${current.data.h2h.length} precedenti` : ''}</div></div>
        <div><img src="${safeUrl(fx.teams.away.logo)}" alt=""><div>${esc(fx.teams.away.name)}</div></div>
      </div>
    </div>
    ${current.lineupMsg ? `<div class="warn">${esc(current.lineupMsg)}</div>` : ''}
    ${lineupStatus()}
    ${current.watching ? '<div class="refbox small">🔄 Controllo automatico attivo: cerco le ufficiali ogni 3 minuti finché la pagina resta aperta (1 richiesta API a controllo).</div>' : ''}
    ${controlsHtml([...Object.values(PLAYER_MARKETS).map(m => m.label), 'Squadra'], 'minFair')}
    <p class="small muted">Ogni scheda mostra la <b>quota giusta</b> (1 / probabilità stimata) e la quota da cui conviene giocare. La forza (Top, Molto forte…) misura quanto convergono i dati, non la quota. Le linee con quota giusta sotto il minimo sono nascoste e la soglia sale da sola.</p>
    ${res.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}
    ${lineupFull(current.lineup) ? '' : '<div class="warn">Titolarità stimata dalla continuità nelle ultime 5 gare (per le squadre senza ufficiale). Circa 1 ora prima della partita premi "Aggiorna con le ufficiali" o incollale da Sky Sport.</div>'}
    ${refereeCard(current.ref)}

    ${section('💎 Top e Molto forte', res.elite, 'Nessun segnale con convergenza eccezionale in questa partita. È normale: i Top devono essere rari.',
      '<p class="small muted">Top = incrocio nettamente favorevole (es. chi commette tanti falli contro chi ne subisce tantissimi), confermato su 5/10/15 partite, minuti sicuri e nessun fattore contrario. Massimo 2 per partita.</p>')}
    ${section('✅ Giocatori · segnali solidi', solid, 'Nessun altro segnale individuale abbastanza solido.')}
    ${section('💰 Linee a quota più alta', res.value, 'Nessuna linea ambiziosa sostenuta dai dati in questa partita.',
      '<p class="small muted">Meno probabili ma con quota più alta: hanno senso solo se Bet365 paga almeno la quota indicata.</p>')}
    ${section('🏟 Mercati di squadra', teamRest, 'Nessun altro mercato di squadra convincente.')}
    ${res.uncertain.length ? section('⚠ Segnali forti ma con titolarità incerta', res.uncertain, '',
      '<p class="small muted">Usali solo se confermati titolari (premi "Aggiorna con le ufficiali").</p>') : ''}

    <h3 class="section-title">📊 Squadre e indici incrociati</h3>
    ${teamTable(res)}

    <h3 class="section-title">⚔ Duelli sui falli</h3>
    ${res.duels.length ? `<div class="grid">${res.duels.map((d, i) => `
      <div class="sig" style="--i:${i}"><div class="duel">
        <div><b>${esc(d.a.name)}</b><div class="small muted">${esc(d.aTeam)} · subisce ${fmt(d.a.fd)} falli/90${d.a.drib ? ` · ${fmt(d.a.drib)} dribbling/90` : ''}</div></div>
        <span class="vs">VS</span>
        <div><b>${esc(d.d.name)}</b><div class="small muted">${esc(d.dTeam)} · commette ${fmt(d.d.fc)} falli/90</div></div>
      </div><div class="small muted">Stessa zona di campo secondo le formazioni${current.lineup ? ' ufficiali' : ' recenti'}.</div></div>`).join('')}</div>`
      : '<p class="muted">Nessun incrocio di falli rilevante.</p>'}

    <h3 class="section-title">🔗 Doppie</h3>
    ${res.combos.length ? `<div class="grid">${res.combos.map(c => `
      <div class="sig combo"><b>${esc(c.kind)}</b> <span class="cfair">quota giusta ≈ ${f2(c.fair)} · ${pct(c.p)}</span>
        <div>• ${esc(labelOf(c.a))} <span class="odds">${f2(c.a.fair)}</span> ${pill(c.a.level)}</div>
        <div>• ${esc(labelOf(c.b))} <span class="odds">${f2(c.b.fair)}</span> ${pill(c.b.level)}</div>
        ${c.notes.map(n => `<div class="small" style="color:var(--int)">⚠ ${esc(n)}</div>`).join('')}
      </div>`).join('')}</div>
      <p class="small muted">Probabilità della doppia già ridotta quando le due giocate dipendono dallo stesso scenario. Verifica che la combinazione sia disponibile su Bet365.</p>`
      : '<p class="muted">Non ci sono due segnali abbastanza solidi: meglio non forzare la doppia.</p>'}

    <div class="disclaimer">Dati: API-Football. Probabilità stimate con un modello prudente (binomiale negativa + frequenze 5/10/15 + incroci), non certezze. Le quote reali le controlli tu: gioca solo quando Bet365 paga almeno la quota indicata.</div>`;

  $('#back').onclick = goHome;
  $('#lineup-btn').onclick = applyLineups;
  $('#lineup-paste').onclick = openPasteLineups;
  bindCards(view, r => renderAnalysis(r));
}

// ---------- Scanner di giornata ----------
let scan = null;

function openScanner() {
  showView('scanner');
  const groups = leagueGroups(dayFixtures);
  const view = $('#scanner');
  if (!groups.length) { view.innerHTML = '<button class="ghost" id="back2">← Partite</button><p class="muted">Nessuna partita in questa data.</p>'; $('#back2').onclick = goHome; return; }
  view.innerHTML = `
    <button class="ghost" id="back2">← Partite</button>
    <div class="card hero" style="margin:12px auto 0">
      <h1>Scanner giornata</h1>
      <p class="muted">Studia tutte le partite di un campionato del ${esc(rome($('#date').value + 'T12:00:00', { day: 'numeric', month: 'long' }))} e crea un'unica classifica dei segnali migliori.</p>
      <div class="row"><select id="scan-league">${groups.map(g => `<option value="${g.league.id}">${g.fav ? '★ ' : ''}${esc(g.league.country)} · ${esc(g.league.name)} (${g.list.length})</option>`).join('')}</select>
      <button id="scan-go">⚡ Avvia</button></div>
      <p class="small muted">Ogni partita usa circa 3-4 richieste (meno se l'hai già studiata). Massimo 15 partite per scansione.</p>
    </div>
    <div id="scan-out"></div>`;
  $('#back2').onclick = goHome;
  $('#scan-go').onclick = () => runScanner(Number($('#scan-league').value));
}

async function runScanner(leagueId) {
  resetExpanded();
  const fxs = dayFixtures.filter(f => f.league.id === leagueId && !FINISHED.has(f.fixture.status.short)).slice(0, 15);
  const out = $('#scan-out');
  const term = terminal(out, `scanner · ${fxs[0]?.league.name || ''}`);
  if (!fxs.length) { out.innerHTML = '<p class="muted">Nessuna partita ancora da giocare in questo campionato.</p>'; return; }
  const items = [];
  const sameComp = $('#same-comp').checked;
  for (const [i, fx] of fxs.entries()) {
    term.log(`[${i + 1}/${fxs.length}] ${fx.teams.home.name} – ${fx.teams.away.name}…`);
    try {
      const data = await loadMatchData(fx, () => {}, sameComp);
      let ref = REFS.get(fx.fixture.id);
      if (!ref) {
        if (fx.fixture.referee) {
          try { ref = await refereeInfo(fx, analyzeMatch({ ...data })); } catch { ref = { status: 'error' }; }
        } else ref = { status: 'none' };
        REFS.set(fx.fixture.id, ref);
      }
      items.push({ fx, data, ref });
    } catch (e) { term.log(`  saltata: ${e.message}`); }
  }
  term.log('creo la classifica dei segnali…');
  scan = { leagueId, items };
  await new Promise(r => setTimeout(r, 300));
  renderScan();
}

function renderScan() {
  if (!scan) return;
  const minFair = getSettings().minFair;
  const all = [];
  for (const it of scan.items) {
    const res = analyzeMatch({ ...it.data, minFair, ref: it.ref, lineup: LINEUPS.get(it.fx.fixture.id) || null });
    const tag = `${it.fx.teams.home.name} – ${it.fx.teams.away.name} · ${rome(it.fx.fixture.date, { hour: '2-digit', minute: '2-digit' })}`;
    for (const s of [...res.players, ...res.team]) all.push({ s, fx: it.fx, tag });
    for (const s of res.value) all.push({ s, fx: it.fx, tag: tag + ' · quota alta' });
  }
  const W = { Top: 5, 'Molto forte': 4, Forte: 3, Buona: 2, Interessante: 1 };
  all.sort((a, b) => W[b.s.level] - W[a.s.level] || b.s.score - a.s.score);
  const filtered = all.filter(x => applyFilters([x.s]).length);
  const { shown, more } = limit('scan', filtered, 24);
  const out = $('#scan-out');
  const applied = scan.items.filter(it => LINEUPS.has(it.fx.fixture.id)).length;
  out.innerHTML = `
    <div class="topactions" style="margin-top:14px"><span class="muted small">${applied ? `✓ Formazioni ufficiali applicate: ${applied}/${scan.items.length} partite` : 'Titolarità stimata: circa 1 ora prima delle partite aggiorna con le ufficiali.'}</span>
      <button id="scan-lineups" class="${applied === scan.items.length ? 'ghost' : ''}">📋 Aggiorna con le ufficiali${applied ? ` (${applied}/${scan.items.length})` : ''}</button></div>
    ${scan.lineupMsg ? `<div class="warn">${esc(scan.lineupMsg)}</div>` : ''}
    ${controlsHtml([...Object.values(PLAYER_MARKETS).map(m => m.label), 'Squadra'], 'minFair')}
    <h3 class="section-title">🏆 Classifica segnali · ${scan.items.length} partite</h3>
    ${shown.length ? `<div class="grid">${shown.map((x, i) => sigCard(x.s, i, x.fx, x.tag)).join('')}</div>${more}` : '<p class="muted">Nessun segnale solido in questa giornata con i filtri attuali.</p>'}
    <p class="small muted">Stessi calcoli dell'analisi singola (arbitro incluso; infortuni e precedenti solo aprendo la partita).</p>`;
  $('#scan-lineups').onclick = scanLineups;
  bindCards(out, () => renderScan());
}

async function scanLineups() {
  const btn = $('#scan-lineups');
  btn.disabled = true; btn.textContent = '⏳ Cerco le formazioni…';
  let found = 0, missing = 0;
  for (const it of scan.items) {
    try {
      const lu = await fetchLineup(it.fx.fixture.id);
      if (lu) { LINEUPS.set(it.fx.fixture.id, mergeLineups(LINEUPS.get(it.fx.fixture.id), lu)); found++; if (!lineupFull(lu)) missing++; } else missing++;
    } catch { missing++; }
  }
  scan.lineupMsg = missing ? `Formazioni non ancora complete per ${missing} partit${missing === 1 ? 'a' : 'e'}: per quelle squadre resta la titolarità stimata. Riprova tra qualche minuto, oppure apri la partita e incollale da Sky Sport.` : null;
  resetExpanded();
  renderScan();
}

// ---------- Navigazione ----------
function showView(v) {
  for (const id of ['picker', 'scanner', 'analysis']) $('#' + id).classList.toggle('hidden', id !== v);
  scrollTo(0, 0);
}
function goHome() { showView('picker'); }

// ---------- Avvio ----------
$('#date').value = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
$('#date').addEventListener('change', loadDay);
$('#search').addEventListener('input', renderDay);
$('#only-favs').addEventListener('change', renderDay);
$('#scan-btn').onclick = openScanner;
$('#home-link').onclick = goHome;
$('#pass-save').onclick = () => { store.set('fa-pass', $('#pass').value); $('#pass-box').classList.add('hidden'); loadDay(); };
window.addEventListener('popstate', goHome);
initSlip({
  onChange: () => {
    if (!$('#analysis').classList.contains('hidden') && current) renderAnalysis();
    if (!$('#scanner').classList.contains('hidden') && scan) renderScan();
  },
});
loadDay();
