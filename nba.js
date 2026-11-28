import { analyzeNba, compactStats, isFinished, sigKey, NBA_MARKETS } from './nba-analysis.js';
import { limit, resetExpanded, getSettings, controlsHtml, bindControls, applyFilters, terminal, countUp, num, bars, oddsChip } from './ui.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? esc(u) : '');
const fmt = v => String(v).replace('.', ',');

const store = {
  get(k) { try { const o = JSON.parse(localStorage.getItem(k)); if (!o) return null; if (o.exp && o.exp < Date.now()) return null; return o.v; } catch { return null; } },
  set(k, v, ttl) { try { localStorage.setItem(k, JSON.stringify({ v, exp: ttl ? Date.now() + ttl : 0 })); } catch { /* pieno */ } },
};

async function api(path, params = {}) {
  const qs = new URLSearchParams({ path, ...params });
  const pass = store.get('fa-pass');
  const r = await fetch('/api/nba?' + qs, { headers: pass ? { 'x-app-pass': pass } : {} });
  const q = r.headers.get('x-quota-remaining');
  if (q) $('#quota').textContent = `Richieste NBA rimaste oggi: ${q}`;
  let body;
  try { body = await r.json(); } catch { throw new Error('Risposta non valida dal server.'); }
  if (r.status === 401) { $('#pass-box').classList.remove('hidden'); throw new Error('Inserisci la password del sito.'); }
  if (!r.ok) throw new Error(body.error || body.message || `Errore ${r.status}`);
  const e = body.errors;
  if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) throw new Error(Object.values(e).join(' '));
  return body.response || [];
}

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
  $('#fixtures').innerHTML = '<div class="loader">Carico le partite…</div>';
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
      <span class="time">${new Date(g.date).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })}</span>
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

// ---------- Studio ----------
let current = null;

async function study(g) {
  resetExpanded();
  $('#picker').classList.add('hidden');
  const view = $('#analysis');
  view.classList.remove('hidden');
  const term = terminal(view, `analisi · ${g.teams.visitors.name} @ ${g.teams.home.name}`);
  try {
    term.log('collegamento ad API-NBA…');
    term.log(`scarico partite e box score di ${g.teams.home.name}…`);
    const h = await lastGames(g.teams.home.id, g);
    term.log(`scarico partite e box score di ${g.teams.visitors.name}…`);
    const a = await lastGames(g.teams.visitors.id, g);
    term.log('calcolo frequenze, incroci e quote stimate…');
    current = { g, data: { game: g, homeGames: h.games, awayGames: a.games, homeStats: h.stats, awayStats: a.stats } };
    recompute();
    await new Promise(r => setTimeout(r, 350));
    render();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">← Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}

function recompute() { current.res = analyzeNba({ ...current.data, minOdds: getSettings().minOdds }); }

const pillClass = l => (l === 'Molto forte' ? 'mf' : l === 'Forte' ? 'f' : 'int');
const pill = l => `<span class="pill ${pillClass(l)}">${esc(l)}</span>`;
const label = s => s.type === 'player' ? `${s.player.name} — ${s.market} ${s.k}+` : `${s.label} — ${s.line}`;

function addBtn(s) {
  const k = sigKey(s), inB = basket().some(b => b.key === k);
  return `<button class="small ${inB ? 'ghost' : ''}" data-add="${esc(k)}">${inB ? '✓ Aggiunta' : '+ Selezione'}</button>`;
}

function card(s, i = 0) {
  if (s.type === 'team') return `
    <div class="sig" style="--i:${i}">
      <div class="sig-head"><div class="who"><b>${esc(s.label)}</b><span class="muted small">Mercato di squadra</span></div>${pill(s.level)}</div>
      <div class="line">${esc(s.line)} ${oddsChip(s.odds)}</div>
      ${bars(s.series)}
      <div class="boxes">
        <div class="box"><div class="v">${s.hits}/${s.n}</div><div class="l">Campioni</div></div>
        <div class="box"><div class="v">${num(s.expected)}</div><div class="l">Indice</div></div>
        <div class="box"><div class="v opp-${s.opp}">${esc(s.opp)}</div><div class="l">Incrocio</div></div>
        <div class="box"><div class="v">${Math.round(s.r * 100)}%</div><div class="l">Frequenza</div></div>
      </div>
      <div class="sig-foot"><span class="small muted">${esc(s.text)}</span>${addBtn(s)}</div>
    </div>`;
  const logo = s.team === current.g.teams.home.name ? current.g.teams.home.logo : current.g.teams.visitors.logo;
  return `
    <div class="sig" style="--i:${i}">
      <div class="sig-head">
        <img class="ph" src="${safeUrl(logo)}" alt="" style="object-fit:contain;padding:4px">
        <div class="who"><b>${esc(s.player.name)}</b><span class="muted small">${esc(s.team)}${s.player.pos ? ' · ' + esc(s.player.pos) : ''}</span></div>
        ${pill(s.level)}
      </div>
      <div class="line">${esc(s.market)} ${s.k}+ ${oddsChip(s.odds)}</div>
      ${bars(s.series, s.k)}
      <div class="boxes">
        <div class="box"><div class="v">${s.hits}/${s.n}</div><div class="l">Ultime ${s.n}</div></div>
        <div class="box"><div class="v">${s.venue.n ? `${s.venue.hits}/${s.venue.n}` : '–'}</div><div class="l">${esc(s.venue.label)}</div></div>
        <div class="box"><div class="v">${num(s.avg)}</div><div class="l">Media · ${s.avgMin}'</div></div>
        <div class="box"><div class="v opp-${s.opp}">${s.oppValue != null ? fmt(s.oppValue) : 'n.d.'}</div><div class="l">Avversario</div></div>
      </div>
      <div class="small">${esc(s.text)}</div>
      <div class="sig-foot"><span class="small muted">Minutaggio: <b>${esc(s.tit.label)}</b> (${s.tit.s5}/${s.tit.last5} gare da 24'+)</span>${addBtn(s)}</div>
    </div>`;
}

function render() {
  const { g, res } = current;
  const { A, B, names } = res;
  const when = new Date(g.date).toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  const section = (t, items, empty, note = '') => `<h3 class="section-title">${t}</h3>${note}
    ${(items = applyFilters(items)).length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => card(x, i)).join('')}</div>${more}`)(limit(t, items)) : `<p class="muted">${empty}</p>`}`;
  const row = (lbl, k) => `<tr><td>${lbl}</td>
    <td>${fmt(A.l10[k])}</td><td>${fmt(A.l5[k])}</td><td>${fmt(A.home[k])}</td>
    <td>${fmt(B.l10[k])}</td><td>${fmt(B.l5[k])}</td><td>${fmt(B.away[k])}</td></tr>`;

  $('#analysis').innerHTML = `
    <button class="ghost" id="back">← Partite</button>
    <div class="card" style="margin-top:12px"><div class="match-head">
      <div><img src="${safeUrl(g.teams.home.logo)}" alt=""><div>${esc(names.A)}</div></div>
      <div><h2>vs</h2><div class="muted small">NBA · ${esc(when)}</div>
        <div class="muted small">Campione: ultime ${A.recs.length} + ${B.recs.length} partite</div></div>
      <div><img src="${safeUrl(g.teams.visitors.logo)}" alt=""><div>${esc(names.B)}</div></div>
    </div></div>
    ${controlsHtml([...Object.values(NBA_MARKETS).map(m => m.label), 'Squadra'])}
    <p class="small muted">Quota stimata dai dati (≈): le giocate sotto la quota minima sono nascoste e la soglia sale da sola. Non è la quota reale del bookmaker.</p>
    ${res.warnings.map(w => `<div class="warn">⚠ ${esc(w)} Livelli da prendere con più cautela.</div>`).join('')}
    <div class="warn">Il minutaggio è stimato dalle ultime 5 gare: il sito non conosce infortuni, riposi (back-to-back) o rientri. Controlla l'injury report prima di giocare.</div>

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
        <div>• ${esc(label(c.a))} ${oddsChip(c.a.odds)} ${pill(c.a.level)}</div><div>• ${esc(label(c.b))} ${oddsChip(c.b.odds)} ${pill(c.b.level)}</div>
        ${c.notes.map(n => `<div class="small" style="color:var(--int)">⚠ ${esc(n)}</div>`).join('')}
      </div>`).join('')}</div>` : '<p class="muted">Servono almeno due segnali solidi per proporre abbinamenti.</p>'}

    <div class="disclaimer">Dati: API-NBA. Per rimbalzi, assist e triple l'API non fornisce i dati concessi dagli avversari, quindi questi mercati non arrivano a "Molto forte". Frequenze storiche ≠ probabilità reali.</div>`;
  $('#back').onclick = goHome;
  $('#analysis').querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => toggle(b.dataset.add)));
  bindControls($('#analysis'), { onOdds: () => { recompute(); render(); }, onFilter: render });
  countUp($('#analysis'));
}

// ---------- Selezioni (condivise con la sezione calcio) ----------
const basket = () => store.get('fa-basket') || [];
function toggle(key) {
  const all = [...current.res.main, ...current.res.aggressive, ...current.res.team, ...current.res.uncertain];
  const s = all.find(x => sigKey(x) === key);
  let b = basket();
  if (b.some(x => x.key === key)) b = b.filter(x => x.key !== key);
  else if (s) b.push({ key, text: '🏀 ' + label(s), level: s.level, match: `${current.g.teams.visitors.name} @ ${current.g.teams.home.name}` });
  store.set('fa-basket', b);
  renderBasket(); render();
}
function renderBasket() {
  const b = basket();
  $('#basket-count').textContent = b.length;
  $('#basket-list').innerHTML = b.length ? b.map(x => `
    <div class="bitem"><div><div>${esc(x.text)}</div><div class="small muted">${esc(x.match)}</div></div>
    <div>${pill(x.level)}<br><button class="ghost small" data-del="${esc(x.key)}">Rimuovi</button></div></div>`).join('')
    : '<p class="muted">Nessuna selezione. Aggiungile dalle schede.</p>';
  $('#basket-list').querySelectorAll('[data-del]').forEach(btn => btn.onclick = () => {
    store.set('fa-basket', basket().filter(x => x.key !== btn.dataset.del));
    renderBasket(); if (current && !$('#analysis').classList.contains('hidden')) render();
  });
}

function goHome() { $('#analysis').classList.add('hidden'); $('#picker').classList.remove('hidden'); }

$('#date').value = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
$('#date').addEventListener('change', loadNight);
$('#search').addEventListener('input', renderNight);
$('#home-link').onclick = goHome;
$('#basket-btn').onclick = () => $('#basket').classList.toggle('hidden');
$('#basket-close').onclick = () => $('#basket').classList.add('hidden');
$('#basket-clear').onclick = () => { store.set('fa-basket', []); renderBasket(); if (current) render(); };
$('#pass-save').onclick = () => { store.set('fa-pass', $('#pass').value); $('#pass-box').classList.add('hidden'); loadNight(); };
window.addEventListener('popstate', goHome);
renderBasket();
loadNight();
