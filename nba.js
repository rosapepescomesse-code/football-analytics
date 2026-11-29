import { analyzeNba, compactStats, isFinished, sigKey, NBA_MARKETS } from './nba-analysis.js';
import { factorChips } from './score.js';
import { limit, resetExpanded, getSettings, controlsHtml, bindControls, applyFilters, terminal, countUp, num, bars, oddsChip, openModal, gamesTable, fxLayer, motion } from './ui.js';
import { store, callApi, register, inSlip, toggle, initSlip, labelOf } from './slip.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? esc(u) : '');
const fmt = v => String(v).replace('.', ',');
const api = (path, params) => callApi('nba', path, params);
const rome = (d, o) => new Date(d).toLocaleString('it-IT', { timeZone: 'Europe/Rome', ...o });

const slimGame = g => ({
  id: g.id, season: g.season, league: g.league, date: g.date?.start, status: { short: g.status?.short, long: g.status?.long },
  teams: {
    home: { id: g.teams.home.id, name: g.teams.home.name, logo: g.teams.home.logo },
    visitors: { id: g.teams.visitors.id, name: g.teams.visitors.name, logo: g.teams.visitors.logo },
  },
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
    night = [...new Map(all.map(g => [g.id, g])).values()]
      .filter(g => g.league === 'standard' && new Date(g.date).getTime() >= from && new Date(g.date).getTime() < to)
      .sort((a, b) => new Date(a.date) - new Date(b.date));
    renderNight();
  } catch (e) { $('#fixtures').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}

function renderNight() {
  const q = $('#search').value.trim().toLowerCase();
  const list = night.filter(g => !q || [g.teams.home.name, g.teams.visitors.name].some(s => (s || '').toLowerCase().includes(q)));
  const box = $('#fixtures');
  if (!list.length) { box.innerHTML = `<p class="muted">${night.length ? 'Nessuna partita trovata.' : 'Nessuna partita NBA in questa notte.'}</p>`; return; }
  box.innerHTML = '<div class="league-h">NBA · orari italiani</div>' + list.map(g => `
    <div class="fx" data-id="${g.id}">
      <span class="time">${rome(g.date, { hour: '2-digit', minute: '2-digit' })}</span>
      <span class="teams"><img src="${safeUrl(g.teams.visitors.logo)}" alt="">${esc(g.teams.visitors.name)} <span class="muted">@</span>
      <img src="${safeUrl(g.teams.home.logo)}" alt="">${esc(g.teams.home.name)}</span>
    </div>`).join('');
  box.querySelectorAll('.fx').forEach(el => el.addEventListener('click', () => {
    const g = night.find(x => String(x.id) === el.dataset.id);
    if (g) study(g);
  }));
}

// ---------- Dati ----------
async function teamSeason(teamId, season) {
  const kg = `nba-games-${teamId}-${season}`, ks = `nba-stats-${teamId}-${season}`;
  let games = store.get(kg), stats = store.get(ks);
  if (!games) { games = (await api('games', { team: teamId, season })).map(slimGame); store.set(kg, games, 3 * 3600e3); }
  if (!stats) { stats = compactStats(await api('players/statistics', { team: teamId, season })); store.set(ks, stats, 3 * 3600e3); }
  return { games, stats };
}

async function lastGames(teamId, game) {
  const before = new Date(game.date).getTime();
  const pick = l => l.filter(g => g.league === 'standard' && isFinished(g) && new Date(g.date).getTime() < before);
  let { games, stats } = await teamSeason(teamId, game.season);
  let list = pick(games);
  if (list.length < 10) {
    const prev = await teamSeason(teamId, game.season - 1);
    list = list.concat(pick(prev.games));
    stats = stats.concat(prev.stats);
  }
  list.sort((a, b) => new Date(b.date) - new Date(a.date));
  return { games: list.slice(0, 10), stats };
}

// Box score completo di una partita (entrambe le squadre): serve a sapere cosa concede una difesa per ruolo
async function gameRows(gid) {
  const k = 'nba-g-' + gid;
  let rows = store.get(k);
  if (!rows) { rows = compactStats(await api('players/statistics', { game: gid })); store.set(k, rows, 30 * 86400e3); }
  return rows;
}
async function boxScores(games, log) {
  const out = [];
  const todo = games.filter(g => !store.get('nba-g-' + g.id)).length;
  if (todo) log(`scarico ${todo} box score per la difesa per ruolo…`);
  for (let i = 0; i < games.length; i += 4) {
    const chunk = await Promise.all(games.slice(i, i + 4).map(g => gameRows(g.id).catch(() => [])));
    chunk.forEach(r => out.push(...r));
  }
  return out;
}

async function loadData(g, log = () => {}) {
  log(`scarico partite e statistiche di ${g.teams.home.name}…`);
  const h = await lastGames(g.teams.home.id, g);
  log(`scarico partite e statistiche di ${g.teams.visitors.name}…`);
  const a = await lastGames(g.teams.visitors.id, g);
  const homeOppRows = await boxScores(h.games, log);
  const awayOppRows = await boxScores(a.games, log);
  return { game: g, homeGames: h.games, awayGames: a.games, homeStats: h.stats, awayStats: a.stats, homeOppRows, awayOppRows };
}

// ---------- Studio ----------
let current = null;

async function study(g) {
  resetExpanded();
  showView('analysis');
  const view = $('#analysis');
  const term = terminal(view, `analisi · ${g.teams.visitors.name} @ ${g.teams.home.name}`);
  try {
    term.log('collegamento ad API-NBA…');
    const data = await loadData(g, m => term.log(m));
    term.log('calcolo frequenze, incroci e quote stimate…');
    current = { g, data };
    recompute();
    await new Promise(r => setTimeout(r, 300));
    render();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">← Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}

function recompute() { current.res = analyzeNba({ ...current.data, minOdds: getSettings().minOdds }); }

const pillClass = l => ({ Top: 'top', 'Molto forte': 'top', Forte: 'f', Buona: 'b' }[l] || 'int');
const pill = (l, sc) => `<span class="pill ${pillClass(l)}">${l === 'Top' ? '💎 ' : ''}${esc(l)}${sc != null ? ` · ${sc}` : ''}</span>`;
const ctxOf = g => ({ sport: 'nba', matchId: g.id, match: `${g.teams.visitors.name} @ ${g.teams.home.name}`, date: g.date, homeId: g.teams.home.id, awayId: g.teams.visitors.id });
const keyOf = (g, s) => `${g.id}|${sigKey(s)}`;
const SIG_MAP = new Map();

function addBtn(key) {
  const on = inSlip(key);
  return `<button class="small ${on ? 'ghost' : ''}" data-add="${esc(key)}">${on ? '✓ Aggiunta' : '+ Selezione'}</button>`;
}

function card(s, i = 0, g = current.g, tag = '') {
  const key = keyOf(g, s);
  register(key, s, ctxOf(g));
  const head = tag ? `<div class="mtag">${esc(tag)}</div>` : '';
  if (s.type === 'team') return `
    <div class="sig ${s.level === 'Top' ? 'lvl-top' : ''}" style="--i:${i}">${fxLayer(null, s.level)}${head}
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
  const logo = s.team === g.teams.home.name ? g.teams.home.logo : g.teams.visitors.logo;
  return `
    <div class="sig ${s.level === 'Top' ? 'lvl-top' : ''}" style="--i:${i}">${fxLayer(null, s.level)}${head}
      <div class="sig-head clickable" data-detail="${esc(key)}" title="Tocca per le ultime 10 partite">
        <img class="ph" src="${safeUrl(logo)}" alt="" style="object-fit:contain;padding:4px">
        <div class="who"><b>${esc(s.player.name)} <span class="info">ⓘ</span></b><span class="muted small">${esc(s.team)} · ${({ G: 'Guardia', F: 'Ala', C: 'Centro' })[s.role] || 'ruolo n.d.'}</span></div>
        ${pill(s.level, s.score)}
      </div>
      <div class="line">${esc(s.market)} ${s.k}+ ${oddsChip(s.odds)}</div>
      <div class="fchips">${factorChips(s)}</div>
      ${bars(s.series, s.k)}
      <div class="boxes">
        <div class="box"><div class="v">${s.hits}/${s.n}</div><div class="l">Ultime ${s.n}</div></div>
        <div class="box"><div class="v">${s.venue.n ? `${s.venue.hits}/${s.venue.n}` : '–'}</div><div class="l">${esc(s.venue.label)}</div></div>
        <div class="box"><div class="v">${num(s.avg)}</div><div class="l">Media · ${s.avgMin}'</div></div>
        <div class="box"><div class="v min-${s.minProj.level}">${s.minProj.proj}'</div><div class="l">Minuti previsti · ${s.minProj.level}</div></div>
        <div class="box"><div class="v opp-${s.opp}">${s.oppValue != null ? num(s.oppValue) : 'n.d.'}</div><div class="l">Concede ruolo</div></div>
      </div>
      <div class="small">${esc(s.text)}</div>
      <div class="sig-foot"><span class="small muted">Minutaggio: <b>${esc(s.tit.label)}</b> (${s.tit.s5}/${s.tit.last5} gare da 24'+)</span>${addBtn(key)}</div>
    </div>`;
}

const DETAIL_COLS = [['points', 'Punti'], ['reb', 'Rimb.'], ['ast', 'Assist'], ['tpm', 'Triple'], ['pra', 'PRA']];

function bindCards(root, rerender) {
  root.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => toggle(b.dataset.add)));
  root.querySelectorAll('[data-detail]').forEach(el => el.addEventListener('click', () => {
    const s = SIG_MAP.get(el.dataset.detail);
    if (!s) return;
    openModal(`<div class="sig-head"><div class="who"><b>${esc(s.player.name)}</b><span class="muted small">${esc(s.team)} · media ${s.avgMin}'</span></div>${pill(s.level, s.score)}</div>
      <h3 class="section-title">Ultime ${s.games.length} partite</h3>${gamesTable(s.games, DETAIL_COLS, s.mkey, s.k)}`);
  }));
  bindControls(root, { onOdds: () => rerender(true), onFilter: () => rerender(false) });
  countUp(root);
  motion(root);
}

function render(recalc) {
  if (recalc) recompute();
  const { g, res } = current;
  const { A, B, names } = res;
  for (const s of [...res.main, ...res.aggressive, ...res.uncertain]) SIG_MAP.set(keyOf(g, s), s);
  const when = rome(g.date, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const section = (t, items, empty, note = '') => `<h3 class="section-title">${t}</h3>${note}
    ${(items = applyFilters(items)).length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => card(x, i)).join('')}</div>${more}`)(limit(t, items)) : `<p class="muted">${empty}</p>`}`;
  const row = (lbl, k) => `<tr><td>${lbl}</td>
    <td>${fmt(A.l10[k])}</td><td>${fmt(A.l5[k])}</td><td>${fmt(A.home[k])}</td>
    <td>${fmt(B.l10[k])}</td><td>${fmt(B.l5[k])}</td><td>${fmt(B.away[k])}</td></tr>`;

  $('#analysis').innerHTML = `
    <button class="ghost" id="back">← Partite</button>
    <div class="card" style="margin-top:12px"><div class="match-head">
      <div><img src="${safeUrl(g.teams.home.logo)}" alt=""><div>${esc(names.A)}</div></div>
      <div><h2>VS</h2><div class="muted small">NBA · ${esc(when)}</div>
        <div class="muted small">Campione: ultime ${A.recs.length} + ${B.recs.length} partite</div></div>
      <div><img src="${safeUrl(g.teams.visitors.logo)}" alt=""><div>${esc(names.B)}</div></div>
    </div></div>
    ${controlsHtml([...Object.values(NBA_MARKETS).map(m => m.label), 'Squadra'])}
    <p class="small muted">Quota stimata dai dati (≈): le giocate sotto la quota minima sono nascoste e la soglia sale da sola. Non è la quota reale del bookmaker. Tocca il nome di un giocatore per vedere le sue ultime 10.</p>
    ${res.warnings.map(w => `<div class="warn">⚠ ${esc(w)} Livelli da prendere con più cautela.</div>`).join('')}
    <div class="warn">Il minutaggio è stimato dalle ultime 5 gare: il sito non conosce infortuni, riposi o rientri. Controlla l'injury report prima di giocare.</div>

    <h3 class="section-title">📊 Squadre e indici incrociati</h3>
    <div class="card table-wrap"><table>
      <tr><th></th><th colspan="3">${esc(names.A)}</th><th colspan="3">${esc(names.B)}</th></tr>
      <tr><th>Media</th><th>Ult. ${A.l10.n}</th><th>Ult. 5</th><th>Casa (${A.home.n})</th><th>Ult. ${B.l10.n}</th><th>Ult. 5</th><th>Trasf. (${B.away.n})</th></tr>
      ${row('Punti segnati', 'scored')}${row('Punti concessi', 'allowed')}${row('Totale partita', 'total')}
    </table>
    <p class="small muted">Indice punti ${esc(names.A)}: <b>${fmt(res.cross.A)}</b> · ${esc(names.B)}: <b>${fmt(res.cross.B)}</b> — (segnati + concessi dall'avversaria) / 2. Evidenzia incroci, non è una probabilità.</p></div>

    ${section('✅ A · Segnali più affidabili (soglie prudenti)', res.main, 'Nessun segnale individuale abbastanza solido: meglio non forzare.')}
    ${section('🎯 B · Opportunità con soglie più aggressive', res.aggressive, 'Nessuna linea aggressiva supportata dai dati.')}
    ${section('🏟 Punti di squadra e totali (over/under)', res.team, 'Nessun mercato di squadra convincente.')}
    ${res.uncertain.length ? section('⚠ Segnali forti ma con minutaggio incerto', res.uncertain, '', '<p class="small muted">Esclusi dalle scelte principali.</p>') : ''}

    <h3 class="section-title">🔗 C · Abbinamenti possibili</h3>
    ${res.combos.length ? `<div class="grid">${res.combos.map((c, i) => `
      <div class="sig combo"><b>Doppia ${i + 1}</b>
        <div>• ${esc(labelOf(c.a))} ${oddsChip(c.a.odds)} ${pill(c.a.level, c.a.score)}</div><div>• ${esc(labelOf(c.b))} ${oddsChip(c.b.odds)} ${pill(c.b.level, c.b.score)}</div>
        ${c.notes.map(n => `<div class="small" style="color:var(--int)">⚠ ${esc(n)}</div>`).join('')}
      </div>`).join('')}</div>` : '<p class="muted">Servono almeno due segnali solidi per proporre abbinamenti.</p>'}

    <div class="disclaimer">Dati: API-NBA. Avversario = quanto concede la difesa ai giocatori dello stesso ruolo (guardie, ali, centri) nelle sue ultime 10 partite. Indice = se l'avversaria concede più punti di quanti la squadra ne segna di solito. Frequenze storiche ≠ probabilità reali.</div>`;
  $('#back').onclick = goHome;
  bindCards($('#analysis'), r => render(r));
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
  term.log('creo la classifica dei segnali…');
  scan = { items };
  await new Promise(r => setTimeout(r, 300));
  renderScan();
}

function renderScan() {
  if (!scan) return;
  const minOdds = getSettings().minOdds;
  const all = [];
  for (const it of scan.items) {
    const res = analyzeNba({ ...it.data, minOdds });
    const tag = `${it.g.teams.visitors.name} @ ${it.g.teams.home.name} · ${rome(it.g.date, { hour: '2-digit', minute: '2-digit' })}`;
    for (const s of [...res.main, ...res.team]) { all.push({ s, g: it.g, tag }); SIG_MAP.set(keyOf(it.g, s), s); }
    for (const s of res.aggressive) { all.push({ s, g: it.g, tag: tag + ' · aggressiva' }); SIG_MAP.set(keyOf(it.g, s), s); }
  }
  all.sort((a, b) => b.s.score - a.s.score || b.s.r - a.s.r);
  const filtered = all.filter(x => applyFilters([x.s]).length);
  const { shown, more } = limit('scan', filtered, 24);
  const out = $('#scan-out');
  out.innerHTML = `
    ${controlsHtml([...Object.values(NBA_MARKETS).map(m => m.label), 'Squadra'])}
    <h3 class="section-title">🏆 Classifica segnali · ${scan.items.length} partite</h3>
    ${shown.length ? `<div class="grid">${shown.map((x, i) => card(x.s, i, x.g, x.tag)).join('')}</div>${more}` : '<p class="muted">Nessun segnale solido stanotte con i filtri attuali.</p>'}`;
  bindCards(out, () => renderScan());
}

// ---------- Navigazione ----------
function showView(v) {
  for (const id of ['picker', 'scanner', 'analysis']) $('#' + id).classList.toggle('hidden', id !== v);
  scrollTo(0, 0);
}
function goHome() { showView('picker'); }

$('#date').value = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
$('#date').addEventListener('change', loadNight);
$('#search').addEventListener('input', renderNight);
$('#scan-btn').onclick = runScanner;
$('#home-link').onclick = goHome;
$('#pass-save').onclick = () => { store.set('fa-pass', $('#pass').value); $('#pass-box').classList.add('hidden'); loadNight(); };
window.addEventListener('popstate', goHome);
initSlip({
  onChange: () => {
    if (!$('#analysis').classList.contains('hidden') && current) render();
    if (!$('#scanner').classList.contains('hidden') && scan) renderScan();
  },
});
loadNight();
