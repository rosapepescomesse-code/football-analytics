import { analyzeMatch, compactFixture, gridFromLineups, FINISHED, TEAM_METRICS, sigKey, PLAYER_MARKETS } from './analysis.js';
import { factorChips } from './score.js';
import { limit, resetExpanded, getSettings, controlsHtml, bindControls, applyFilters, terminal, countUp, num, bars, oddsChip, openModal, gamesTable } from './ui.js';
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
  if (list.length < 10) list = list.concat(pick(await seasonFixtures(teamId, fx.league.season - 1)));
  return list.sort((a, b) => new Date(b.fixture.date) - new Date(a.fixture.date)).slice(0, 10);
}

async function fixtureDetails(metas, progress = () => {}) {
  const out = new Map(), missing = [];
  for (const m of metas) {
    const c = store.get('fa-fx2-' + m.fixture.id);
    if (c) out.set(m.fixture.id, c); else missing.push(m);
  }
  const save = full => { const c = compactFixture(full); out.set(c.id, c); store.set('fa-fx2-' + c.id, c, 30 * 86400e3); };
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
  const totals = (await fixtureDetails(prev)).map(c => Object.values(c.teams).reduce((s, t) => s + (t.fouls || 0), 0)).filter(v => v > 0);
  if (totals.length < 3) return { status: 'few', name: refName(name), n: totals.length };
  const avg = totals.reduce((s, v) => s + v, 0) / totals.length;
  const base = (res.A.l10.made.fouls + res.A.l10.conc.fouls + res.B.l10.made.fouls + res.B.l10.conc.fouls) / 2;
  const q = base ? avg / base : 1;
  return { status: 'ok', name: refName(name), n: totals.length, avg: Math.round(avg * 10) / 10, base: Math.round(base * 10) / 10, grade: q >= 1.08 ? 'alto' : q <= 0.92 ? 'basso' : 'medio', pct: Math.round((q - 1) * 100) };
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
    term.log('calcolo indici incrociati, frequenze e quote stimate…');
    current = { fx, data, sameComp, lineup: LINEUPS.get(fx.fixture.id) || null };
    recompute();
    if (fx.fixture.referee) {
      term.log(`analizzo l'arbitro ${fx.fixture.referee.split(',')[0]}…`);
      try { current.ref = await refereeInfo(fx, current.res); } catch { current.ref = { status: 'error' }; }
      REFS.set(fx.fixture.id, current.ref);
      recompute();
    } else current.ref = { status: 'none' };
    await new Promise(r => setTimeout(r, 300));
    renderAnalysis();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">← Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}

function recompute() { current.res = analyzeMatch({ ...current.data, minOdds: getSettings().minOdds, lineup: current.lineup, ref: current.ref }); }

// Formazioni ufficiali di una partita -> { ids, grid } oppure null se non ancora uscite
async function fetchLineup(fixtureId) {
  const l = await api('fixtures/lineups', { fixture: fixtureId });
  const ids = l.flatMap(t => (t.startXI || []).map(x => x.player?.id)).filter(Boolean);
  if (ids.length < 20) return null;
  const g = gridFromLineups(l);
  return { ids: new Set(ids), grid: new Map(Object.values(g).flatMap(t => Object.entries(t)).map(([id, p]) => [Number(id), p])) };
}

async function applyLineups() {
  const btn = $('#lineup-btn');
  btn.disabled = true; btn.textContent = '⏳ Cerco le formazioni…';
  try {
    const lu = await fetchLineup(current.fx.fixture.id);
    if (!lu) {
      current.lineupMsg = 'Formazioni ufficiali non ancora disponibili: di solito escono circa 1 ora prima del calcio d\'inizio. Riprova più tardi.';
    } else {
      current.lineup = lu;
      current.lineupMsg = null;
      LINEUPS.set(current.fx.fixture.id, current.lineup);
      resetExpanded();
      recompute();
    }
  } catch (e) { current.lineupMsg = 'Errore: ' + e.message; }
  renderAnalysis();
}

const pillClass = l => ({ Top: 'top', 'Molto forte': 'top', Forte: 'f', Buona: 'b' }[l] || 'int');
const pill = (l, sc) => `<span class="pill ${pillClass(l)}">${l === 'Top' ? '💎 ' : ''}${esc(l)}${sc != null ? ` · ${sc}` : ''}</span>`;
const roleName = p => ({ D: 'Difensore', M: 'Centrocampista', F: 'Attaccante', G: 'Portiere' }[p] || 'Ruolo n.d.');
const ctxOf = fx => ({ sport: 'calcio', matchId: fx.fixture.id, match: `${fx.teams.home.name} – ${fx.teams.away.name}`, date: fx.fixture.date, homeId: fx.teams.home.id, awayId: fx.teams.away.id });
const keyOf = (fx, s) => `${fx.fixture.id}|${sigKey(s)}`;

function addBtn(key) {
  const on = inSlip(key);
  return `<button class="small ${on ? 'ghost' : ''}" data-add="${esc(key)}">${on ? '✓ Aggiunta' : '+ Selezione'}</button>`;
}

function sigCard(s, i = 0, fx = current.fx, tag = '') {
  const key = keyOf(fx, s);
  register(key, s, ctxOf(fx));
  const head = tag ? `<div class="mtag">${esc(tag)}</div>` : '';
  if (s.type === 'team') return `
    <div class="sig" style="--i:${i}">${head}
      <div class="sig-head"><div class="who"><b>${esc(s.label)}</b><span class="muted small">Mercato di squadra</span></div>${pill(s.level, s.score)}</div>
      <div class="line">${esc(s.line)} ${oddsChip(s.odds)}</div>
      <div class="fchips">${factorChips(s)}</div>
      ${bars(s.series)}
      <div class="boxes">
        <div class="box"><div class="v">${s.hits}/${s.n}</div><div class="l">Campioni</div></div>
        <div class="box"><div class="v">${num(s.expected)}</div><div class="l">Indice</div></div>
        <div class="box"><div class="v opp-${s.opp}">${esc(s.opp)}</div><div class="l">Incrocio</div></div>
        <div class="box"><div class="v">${Math.round(s.r * 100)}%</div><div class="l">Frequenza</div></div>
      </div>
      <div class="sig-foot"><span class="small muted">${esc(s.text)}</span>${addBtn(key)}</div>
    </div>`;
  return `
    <div class="sig" style="--i:${i}">${head}
      <div class="sig-head clickable" data-detail="${esc(key)}" title="Tocca per le ultime 10 partite">
        <img class="ph" src="${safeUrl(s.player.photo)}" alt="" loading="lazy">
        <div class="who"><b>${esc(s.player.name)} <span class="info">ⓘ</span></b><span class="muted small">${esc(s.team)} · ${esc(roleName(s.player.pos))}</span></div>
        ${pill(s.level, s.score)}
      </div>
      <div class="line">${esc(s.market)} ${s.k}+ ${oddsChip(s.odds)}</div>
      <div class="fchips">${factorChips(s)}</div>
      ${bars(s.series, s.k)}
      <div class="boxes">
        <div class="box"><div class="v">${s.hits}/${s.n}</div><div class="l">Ultime ${s.n}</div></div>
        <div class="box"><div class="v">${s.venue.n ? `${s.venue.hits}/${s.venue.n}` : '–'}</div><div class="l">${esc(s.venue.label)}</div></div>
        <div class="box"><div class="v">${num(s.avg)}</div><div class="l">Media · ${s.avgMin}'</div></div>
        <div class="box"><div class="v opp-${s.opp}">${num(s.oppValue)}</div><div class="l">Avversario</div></div>
      </div>
      <div class="small">${esc(s.text)}</div>
      <div class="sig-foot"><span class="small muted">Titolarità: <b>${esc(s.tit.label)}</b>${s.tit.official ? '' : ` (${s.tit.s5}/${s.tit.last5} ultime)`}</span>${addBtn(key)}</div>
    </div>`;
}

const DETAIL_COLS = [['shots', 'Tiri'], ['sot', 'In porta'], ['foulsC', 'Falli c.'], ['foulsD', 'Falli s.'], ['offsides', 'Fuorig.']];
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
}

function teamTable(res) {
  const { A, B, names, cross } = res;
  const rows = Object.entries(TEAM_METRICS).map(([m, label]) => `
    <tr><td>${esc(label)}</td>
      <td>${fmt(A.l10.made[m])} / ${fmt(A.l10.conc[m])}</td><td>${fmt(A.l5.made[m])} / ${fmt(A.l5.conc[m])}</td><td>${fmt(A.home.made[m])} / ${fmt(A.home.conc[m])}</td>
      <td><b>${fmt(cross[m].A)}</b></td>
      <td>${fmt(B.l10.made[m])} / ${fmt(B.l10.conc[m])}</td><td>${fmt(B.l5.made[m])} / ${fmt(B.l5.conc[m])}</td><td>${fmt(B.away.made[m])} / ${fmt(B.away.conc[m])}</td>
      <td><b>${fmt(cross[m].B)}</b></td></tr>`).join('');
  return `<div class="card table-wrap"><table>
    <tr><th></th><th colspan="4">${esc(names.A)}</th><th colspan="4">${esc(names.B)}</th></tr>
    <tr><th>Fatti / concessi</th><th>Ult. ${A.l10.n}</th><th>Ult. 5</th><th>Casa (${A.home.n})</th><th>Indice</th><th>Ult. ${B.l10.n}</th><th>Ult. 5</th><th>Trasf. (${B.away.n})</th><th>Indice</th></tr>
    ${rows}</table>
    <p class="small muted">Indice incrociato = (fatti dalla squadra + concessi dall'avversaria) / 2. Per i falli "concessi" = falli subiti; per i fuorigioco = fuorigioco provocati. Evidenzia incroci, non è una probabilità.</p></div>`;
}

function refereeCard(ref) {
  if (!ref || ref.status === 'none') return '<div class="refbox muted">🟨 Arbitro non ancora designato o non disponibile.</div>';
  if (ref.status === 'error') return '<div class="refbox muted">🟨 Dati arbitro non disponibili.</div>';
  if (ref.status === 'few') return `<div class="refbox">🟨 Arbitro <b>${esc(ref.name)}</b> · troppe poche partite in questa competizione (${ref.n}) per giudicarlo.</div>`;
  const txt = ref.grade === 'alto' ? `fischia più della media di queste squadre (+${ref.pct}%): favorevole agli over falli`
    : ref.grade === 'basso' ? `fischia meno della media di queste squadre (${ref.pct}%): sfavorevole agli over falli`
      : 'nella media: nessun effetto rilevante sui falli';
  return `<div class="refbox ${ref.grade}">🟨 Arbitro <b>${esc(ref.name)}</b> · <b>${fmt(ref.avg)}</b> falli a partita nelle ultime ${ref.n} (squadre: ${fmt(ref.base)}) → ${txt}.</div>`;
}

function renderAnalysis(recalc) {
  if (recalc) recompute();
  const { fx, res, sameComp } = current;
  const view = $('#analysis');
  const when = rome(fx.fixture.date, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  for (const s of [...res.main, ...res.aggressive, ...res.uncertain]) SIG_MAP.set(keyOf(fx, s), s);
  const section = (title, items, empty, note = '') => `
    <h3 class="section-title">${title}</h3>${note}
    ${(items = applyFilters(items)).length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => sigCard(x, i)).join('')}</div>${more}`)(limit(title, items)) : `<p class="muted">${empty}</p>`}`;

  view.innerHTML = `
    <div class="topactions"><button class="ghost" id="back">← Partite</button>
      <button id="lineup-btn" class="${current.lineup ? 'ghost' : ''}">${current.lineup ? '✓ Formazioni ufficiali applicate · aggiorna' : '📋 Aggiorna con le ufficiali'}</button></div>
    <div class="card" style="margin-top:12px">
      <div class="match-head">
        <div><img src="${safeUrl(fx.teams.home.logo)}" alt=""><div>${esc(fx.teams.home.name)}</div></div>
        <div><h2>VS</h2><div class="muted small">${esc(fx.league.name)} · ${esc(when)}</div>
          <div class="muted small">Campione: ultime ${res.A.recs.length} + ${res.B.recs.length} partite ${sameComp ? '(stessa competizione)' : '(tutte le competizioni)'}</div></div>
        <div><img src="${safeUrl(fx.teams.away.logo)}" alt=""><div>${esc(fx.teams.away.name)}</div></div>
      </div>
    </div>
    ${current.lineupMsg ? `<div class="warn">${esc(current.lineupMsg)}</div>` : ''}
    ${current.lineup ? '<div class="okbox">✓ Formazioni ufficiali applicate: i segnali sono ricalcolati solo sui titolari confermati.</div>' : ''}
    ${controlsHtml([...Object.values(PLAYER_MARKETS).map(m => m.label), 'Squadra'])}
    <p class="small muted">Quota stimata dai dati (≈): le giocate sotto la quota minima sono nascoste e la soglia sale da sola. Non è la quota reale del bookmaker. Tocca il nome di un giocatore per vedere le sue ultime 10.</p>
    ${res.warnings.map(w => `<div class="warn">⚠ ${esc(w)} Livelli da prendere con più cautela.</div>`).join('')}
    ${current.lineup ? '' : '<div class="warn">Titolarità stimata dalla continuità nelle ultime 5 gare. Circa 1 ora prima della partita premi "Aggiorna con le ufficiali".</div>'}
    ${refereeCard(current.ref)}

    <h3 class="section-title">📊 Squadre e indici incrociati</h3>
    ${teamTable(res)}

    ${section('✅ A · Segnali più affidabili (soglie prudenti)', res.main, 'Nessun segnale individuale abbastanza solido: meglio non forzare.')}
    ${section('🎯 B · Opportunità con soglie più aggressive', res.aggressive, 'Nessuna linea aggressiva supportata dai dati.',
      '<p class="small muted">Separate dalle selezioni prudenti: linee meno frequenti ma credibili.</p>')}
    ${section('🏟 Mercati di squadra (over e under)', res.team, 'Nessun mercato di squadra convincente.')}
    ${res.uncertain.length ? section('⚠ Segnali forti ma con titolarità incerta', res.uncertain, '',
      '<p class="small muted">Esclusi dalle scelte principali: usali solo se confermati titolari.</p>') : ''}

    <h3 class="section-title">⚔ Duelli potenziali (falli)</h3>
    ${res.duels.length ? `<div class="grid">${res.duels.map(d => `
      <div class="sig"><div class="duel">
        <div><b>${esc(d.a.name)}</b><div class="small muted">${esc(d.aTeam)} · subisce ${fmt(d.a.avg.foulsD)} falli</div></div>
        <span class="vs">VS</span>
        <div><b>${esc(d.d.name)}</b><div class="small muted">${esc(d.dTeam)} · commette ${fmt(d.d.avg.foulsC)} falli</div></div>
      </div><div class="small muted">${d.real ? 'Stessa zona di campo secondo le formazioni recenti' + (current.lineup ? ' e ufficiali' : '') + '.' : 'Incrocio potenziale: verifica che giochino davvero nella stessa zona di campo.'}</div></div>`).join('')}</div>`
      : '<p class="muted">Nessun incrocio di falli rilevante.</p>'}

    <h3 class="section-title">🔗 C · Abbinamenti possibili</h3>
    ${res.combos.length ? `<div class="grid">${res.combos.map((c, i) => `
      <div class="sig combo"><b>Doppia ${i + 1}</b>
        <div>• ${esc(labelOf(c.a))} ${oddsChip(c.a.odds)} ${pill(c.a.level, c.a.score)}</div>
        <div>• ${esc(labelOf(c.b))} ${oddsChip(c.b.odds)} ${pill(c.b.level, c.b.score)}</div>
        ${c.notes.map(n => `<div class="small" style="color:var(--int)">⚠ ${esc(n)}</div>`).join('')}
      </div>`).join('')}</div>
      <p class="small muted">Due selezioni affidabili non rendono automaticamente la doppia più sicura di una singola. Per combinare partite diverse usa il pulsante "+ Selezione".</p>`
      : '<p class="muted">Servono almeno due segnali solidi per proporre abbinamenti.</p>'}

    <div class="disclaimer">Dati: API-Football. Frequenze storiche (es. 8/10) non sono probabilità reali dell'80%. Le etichette indicano fiducia statistica, non convenienza economica. Le quote le controlli tu.</div>`;

  $('#back').onclick = goHome;
  $('#lineup-btn').onclick = applyLineups;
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
  const minOdds = getSettings().minOdds;
  const all = [];
  for (const it of scan.items) {
    const res = analyzeMatch({ ...it.data, minOdds, ref: it.ref, lineup: LINEUPS.get(it.fx.fixture.id) || null });
    const tag = `${it.fx.teams.home.name} – ${it.fx.teams.away.name} · ${rome(it.fx.fixture.date, { hour: '2-digit', minute: '2-digit' })}`;
    for (const s of [...res.main, ...res.team]) { all.push({ s, fx: it.fx, tag }); SIG_MAP.set(keyOf(it.fx, s), s); }
    for (const s of res.aggressive) { all.push({ s, fx: it.fx, tag: tag + ' · aggressiva' }); SIG_MAP.set(keyOf(it.fx, s), s); }
  }
  all.sort((a, b) => b.s.score - a.s.score || b.s.r - a.s.r);
  const filtered = all.filter(x => applyFilters([x.s]).length);
  const { shown, more } = limit('scan', filtered, 24);
  const out = $('#scan-out');
  const applied = scan.items.filter(it => LINEUPS.has(it.fx.fixture.id)).length;
  out.innerHTML = `
    <div class="topactions" style="margin-top:14px"><span class="muted small">${applied ? `✓ Formazioni ufficiali applicate: ${applied}/${scan.items.length} partite` : 'Titolarità stimata: circa 1 ora prima delle partite aggiorna con le ufficiali.'}</span>
      <button id="scan-lineups" class="${applied === scan.items.length ? 'ghost' : ''}">📋 Aggiorna con le ufficiali${applied ? ` (${applied}/${scan.items.length})` : ''}</button></div>
    ${scan.lineupMsg ? `<div class="warn">${esc(scan.lineupMsg)}</div>` : ''}
    ${controlsHtml([...Object.values(PLAYER_MARKETS).map(m => m.label), 'Squadra'])}
    <h3 class="section-title">🏆 Classifica segnali · ${scan.items.length} partite</h3>
    ${shown.length ? `<div class="grid">${shown.map((x, i) => sigCard(x.s, i, x.fx, x.tag)).join('')}</div>${more}` : '<p class="muted">Nessun segnale solido in questa giornata con i filtri attuali.</p>'}
    <p class="small muted">Stessi calcoli dell'analisi singola: arbitro incluso e formazioni ufficiali se le hai già applicate nella partita. Per una partita precisa aprila dall'elenco e usa "Aggiorna con le ufficiali".</p>`;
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
      if (lu) { LINEUPS.set(it.fx.fixture.id, lu); found++; } else missing++;
    } catch { missing++; }
  }
  scan.lineupMsg = missing ? `Formazioni non ancora uscite per ${missing} partit${missing === 1 ? 'a' : 'e'}: per quelle resta la titolarità stimata. Riprova più vicino al calcio d'inizio.` : null;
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
