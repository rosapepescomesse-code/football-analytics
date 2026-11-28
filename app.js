import { analyzeMatch, compactFixture, FINISHED, TEAM_METRICS, sigKey, PLAYER_MARKETS } from './analysis.js';
import { limit, resetExpanded, getSettings, controlsHtml, bindControls, applyFilters, terminal, countUp, num, bars, oddsChip } from './ui.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => (typeof u === 'string' && u.startsWith('https://') ? esc(u) : '');
const fmt = v => String(v).replace('.', ',');

// ---------- Archivio locale (cache e selezioni) ----------
const store = {
  get(k) { try { const o = JSON.parse(localStorage.getItem(k)); if (!o) return null; if (o.exp && o.exp < Date.now()) return null; return o.v; } catch { return null; } },
  set(k, v, ttlMs) { try { localStorage.setItem(k, JSON.stringify({ v, exp: ttlMs ? Date.now() + ttlMs : 0 })); } catch { /* spazio pieno */ } },
};

// ---------- Chiamate al server ----------
async function api(path, params = {}) {
  const qs = new URLSearchParams({ path, ...params });
  const pass = store.get('fa-pass');
  const r = await fetch('/api/football?' + qs, { headers: pass ? { 'x-app-pass': pass } : {} });
  const q = r.headers.get('x-quota-remaining');
  if (q) $('#quota').textContent = `Richieste rimaste oggi: ${q}`;
  let body;
  try { body = await r.json(); } catch { throw new Error('Risposta non valida dal server.'); }
  if (r.status === 401) { $('#pass-box').classList.remove('hidden'); throw new Error('Inserisci la password del sito.'); }
  if (!r.ok) throw new Error(body.error || body.message || `Errore ${r.status}`);
  const e = body.errors;
  if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) throw new Error(Object.values(e).join(' '));
  return body.response || [];
}

// ---------- Scelta partita ----------
let dayFixtures = [];

async function loadDay() {
  const date = $('#date').value;
  const box = $('#fixtures');
  box.innerHTML = '<div class="loader">Carico le partite…</div>';
  try {
    const key = 'fa-day-' + date;
    dayFixtures = store.get(key);
    if (!dayFixtures) {
      dayFixtures = await api('fixtures', { date, timezone: 'Europe/Rome' });
      store.set(key, dayFixtures.map(slimFixture), 30 * 60e3);
      dayFixtures = dayFixtures.map(slimFixture);
    }
    renderDay();
  } catch (e) {
    box.innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

const slimFixture = f => ({
  fixture: { id: f.fixture.id, date: f.fixture.date, status: { short: f.fixture.status.short } },
  league: { id: f.league.id, name: f.league.name, country: f.league.country, season: f.league.season, logo: f.league.logo, round: f.league.round },
  teams: { home: { id: f.teams.home.id, name: f.teams.home.name, logo: f.teams.home.logo }, away: { id: f.teams.away.id, name: f.teams.away.name, logo: f.teams.away.logo } },
});

function renderDay() {
  const q = $('#search').value.trim().toLowerCase();
  const list = dayFixtures.filter(f => !q ||
    [f.teams.home.name, f.teams.away.name, f.league.name, f.league.country].some(s => (s || '').toLowerCase().includes(q)));
  const box = $('#fixtures');
  if (!list.length) { box.innerHTML = `<p class="muted">${dayFixtures.length ? 'Nessuna partita trovata.' : 'Nessuna partita in questa data.'}</p>`; return; }
  const groups = new Map();
  for (const f of list.slice(0, 300)) {
    const k = `${f.league.country} · ${f.league.name}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  box.innerHTML = [...groups].map(([g, fs]) => `
    <div class="league-h">${esc(g)}</div>
    ${fs.map(f => `
      <div class="fx" data-id="${f.fixture.id}">
        <span class="time">${new Date(f.fixture.date).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })}</span>
        <span class="teams"><img src="${safeUrl(f.teams.home.logo)}" alt="">${esc(f.teams.home.name)} <span class="muted">–</span>
        <img src="${safeUrl(f.teams.away.logo)}" alt="">${esc(f.teams.away.name)}</span>
      </div>`).join('')}`).join('');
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

async function fixtureDetails(metas, progress) {
  const out = new Map(), missing = [];
  for (const m of metas) {
    const c = store.get('fa-fx-' + m.fixture.id);
    if (c) out.set(m.fixture.id, c); else missing.push(m);
  }
  const save = full => { const c = compactFixture(full); out.set(c.id, c); store.set('fa-fx-' + c.id, c, 30 * 86400e3); };
  for (let i = 0; i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20);
    progress(`Scarico statistiche di ${missing.length} partite…`);
    try {
      const full = await api('fixtures', { ids: chunk.map(m => m.fixture.id).join('-') });
      full.forEach(save);
    } catch (e) {
      // Piano senza "ids": una richiesta per statistiche e una per giocatori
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

// ---------- Studio ----------
let current = null;

async function study(fx) {
  resetExpanded();
  $('#picker').classList.add('hidden');
  const view = $('#analysis');
  view.classList.remove('hidden');
  const term = terminal(view, `analisi · ${fx.teams.home.name} vs ${fx.teams.away.name}`);
  const progress = msg => term.log(msg);
  progress(`collegamento ad API-Football…`);
  progress(`cerco le ultime partite di ${fx.teams.home.name} e ${fx.teams.away.name}…`);
  try {
    const sameComp = $('#same-comp').checked;
    const [hm, am] = await Promise.all([
      lastFinished(fx.teams.home.id, fx, sameComp),
      lastFinished(fx.teams.away.id, fx, sameComp),
    ]);
    const uniq = [...new Map([...hm, ...am].map(m => [m.fixture.id, m])).values()];
    const details = await fixtureDetails(uniq, progress);
    const byId = new Map(details.map(d => [d.id, d]));
    const homeFixtures = hm.map(m => byId.get(m.fixture.id)).filter(Boolean);
    const awayFixtures = am.map(m => byId.get(m.fixture.id)).filter(Boolean);
    progress(`calcolo indici incrociati, frequenze e quote stimate…`);
    current = { fx, data: { fixture: fx, homeFixtures, awayFixtures }, sameComp };
    recompute();
    await new Promise(r => setTimeout(r, 350));
    renderAnalysis();
    history.pushState({ a: 1 }, '');
  } catch (e) {
    view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">← Torna alle partite</button>`;
    $('#back').onclick = goHome;
  }
}

function recompute() { current.res = analyzeMatch({ ...current.data, minOdds: getSettings().minOdds }); }

const pillClass = l => (l === 'Molto forte' ? 'mf' : l === 'Forte' ? 'f' : 'int');
const pill = l => `<span class="pill ${pillClass(l)}">${esc(l)}</span>`;

function sigCard(s, i = 0) {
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
  return `
    <div class="sig" style="--i:${i}">
      <div class="sig-head">
        <img class="ph" src="${safeUrl(s.player.photo)}" alt="" loading="lazy">
        <div class="who"><b>${esc(s.player.name)}</b><span class="muted small">${esc(s.team)} · ${esc(roleName(s.player.pos))}</span></div>
        ${pill(s.level)}
      </div>
      <div class="line">${esc(s.market)} ${s.k}+ ${oddsChip(s.odds)}</div>
      ${bars(s.series, s.k)}
      <div class="boxes">
        <div class="box"><div class="v">${s.hits}/${s.n}</div><div class="l">Ultime ${s.n}</div></div>
        <div class="box"><div class="v">${s.venue.n ? `${s.venue.hits}/${s.venue.n}` : '–'}</div><div class="l">${esc(s.venue.label)}</div></div>
        <div class="box"><div class="v">${num(s.avg)}</div><div class="l">Media · ${s.avgMin}'</div></div>
        <div class="box"><div class="v opp-${s.opp}">${num(s.oppValue)}</div><div class="l">Avversario</div></div>
      </div>
      <div class="small">${esc(s.text)}</div>
      <div class="sig-foot"><span class="small muted">Titolarità: <b>${esc(s.tit.label)}</b> (${s.tit.s5}/${s.tit.last5} ultime)</span>${addBtn(s)}</div>
    </div>`;
}
const roleName = p => ({ D: 'Difensore', M: 'Centrocampista', F: 'Attaccante', G: 'Portiere' }[p] || 'Ruolo n.d.');

function addBtn(s) {
  const k = sigKey(s);
  const inB = basket().some(b => b.key === k);
  return `<button class="small ${inB ? 'ghost' : ''}" data-add="${esc(k)}">${inB ? '✓ Aggiunta' : '+ Selezione'}</button>`;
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

function renderAnalysis() {
  const { fx, res, sameComp } = current;
  const view = $('#analysis');
  const when = new Date(fx.fixture.date).toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  const section = (title, items, empty, note = '') => `
    <h3 class="section-title">${title}</h3>${note}
    ${(items = applyFilters(items)).length ? (({ shown, more }) => `<div class="grid">${shown.map((x, i) => sigCard(x, i)).join('')}</div>${more}`)(limit(title, items)) : `<p class="muted">${empty}</p>`}`;

  view.innerHTML = `
    <button class="ghost" id="back">← Partite</button>
    <div class="card" style="margin-top:12px">
      <div class="match-head">
        <div><img src="${safeUrl(fx.teams.home.logo)}" alt=""><div>${esc(fx.teams.home.name)}</div></div>
        <div><h2>vs</h2><div class="muted small">${esc(fx.league.name)} · ${esc(when)}</div>
          <div class="muted small">Campione: ultime ${res.A.recs.length} + ${res.B.recs.length} partite ${sameComp ? '(stessa competizione)' : '(tutte le competizioni)'}</div></div>
        <div><img src="${safeUrl(fx.teams.away.logo)}" alt=""><div>${esc(fx.teams.away.name)}</div></div>
      </div>
    </div>
    ${controlsHtml([...Object.values(PLAYER_MARKETS).map(m => m.label), 'Squadra'])}
    <p class="small muted">Quota stimata dai dati (≈): le giocate sotto la quota minima sono nascoste e la soglia sale da sola. Non è la quota reale del bookmaker.</p>
    ${res.warnings.map(w => `<div class="warn">⚠ ${esc(w)} Livelli da prendere con più cautela.</div>`).join('')}
    <div class="warn">Titolarità stimata dalla continuità nelle ultime 5 gare: non tiene conto di infortuni, squalifiche o turnover annunciati. Controlla le probabili formazioni e poi le ufficiali.</div>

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
        <span class="vs">vs</span>
        <div><b>${esc(d.d.name)}</b><div class="small muted">${esc(d.dTeam)} · commette ${fmt(d.d.avg.foulsC)} falli</div></div>
      </div><div class="small muted">Incrocio potenziale: verifica che giochino davvero nella stessa zona di campo.</div></div>`).join('')}</div>`
      : '<p class="muted">Nessun incrocio di falli rilevante.</p>'}

    <h3 class="section-title">🔗 C · Abbinamenti possibili</h3>
    ${res.combos.length ? `<div class="grid">${res.combos.map((c, i) => `
      <div class="sig combo"><b>Doppia ${i + 1}</b>
        <div>• ${esc(label(c.a))} ${oddsChip(c.a.odds)} ${pill(c.a.level)}</div>
        <div>• ${esc(label(c.b))} ${oddsChip(c.b.odds)} ${pill(c.b.level)}</div>
        ${c.notes.map(n => `<div class="small" style="color:var(--int)">⚠ ${esc(n)}</div>`).join('')}
      </div>`).join('')}</div>
      <p class="small muted">Due selezioni affidabili non rendono automaticamente la doppia più sicura di una singola. Per combinare partite diverse usa il pulsante "+ Selezione".</p>`
      : '<p class="muted">Servono almeno due segnali solidi per proporre abbinamenti.</p>'}

    <div class="disclaimer">Dati: API-Football. Frequenze storiche (es. 8/10) non sono probabilità reali dell'80%. Le etichette indicano fiducia statistica, non convenienza economica. Le quote le controlli tu.</div>`;

  $('#back').onclick = goHome;
  view.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => toggleBasket(b.dataset.add)));
  bindControls(view, { onOdds: () => { recompute(); renderAnalysis(); }, onFilter: renderAnalysis });
  countUp(view);
}

const label = s => s.type === 'player' ? `${s.player.name} — ${s.market} ${s.k}+` : `${s.label} — ${s.line}`;

// ---------- Selezioni (schedina personale) ----------
const basket = () => store.get('fa-basket') || [];
function toggleBasket(key) {
  const all = [...current.res.main, ...current.res.aggressive, ...current.res.team, ...current.res.uncertain];
  const s = all.find(x => sigKey(x) === key);
  let b = basket();
  if (b.some(x => x.key === key)) b = b.filter(x => x.key !== key);
  else if (s) b.push({ key, text: label(s), level: s.level, match: `${current.fx.teams.home.name} – ${current.fx.teams.away.name}` });
  store.set('fa-basket', b);
  renderBasket();
  renderAnalysis();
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
    renderBasket(); if (current && !$('#analysis').classList.contains('hidden')) renderAnalysis();
  });
}

function goHome() {
  $('#analysis').classList.add('hidden');
  $('#picker').classList.remove('hidden');
}

// ---------- Avvio ----------
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
$('#date').value = today;
$('#date').addEventListener('change', loadDay);
$('#search').addEventListener('input', renderDay);
$('#home-link').onclick = goHome;
$('#basket-btn').onclick = () => $('#basket').classList.toggle('hidden');
$('#basket-close').onclick = () => $('#basket').classList.add('hidden');
$('#basket-clear').onclick = () => { store.set('fa-basket', []); renderBasket(); if (current) renderAnalysis(); };
$('#pass-save').onclick = () => { store.set('fa-pass', $('#pass').value); $('#pass-box').classList.add('hidden'); loadDay(); };
window.addEventListener('popstate', goHome);
renderBasket();
loadDay();
