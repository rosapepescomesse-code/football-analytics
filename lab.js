// Verifica del modello e backtest (calcio e NBA).
// 1. Registro: tutte le previsioni generate prima delle partite, verificate a partita finita.
// 2. Simulazione su partite passate: validazione cronologica progressiva, solo dati precedenti a ogni partita
//    (forza ClubElo del giorno prima, nessuna statistica della partita stessa).
// Metriche: Brier, log loss, curva di calibrazione, percentuale di successo, ROI/yield/drawdown con quote reali,
// CLV quando c'è la quota di chiusura, risultati per classe, mercato e fascia di quota.
import { allPreds, updatePreds, clearPreds } from './predlog.js';
import { scoreSet, calibrationBins, groupBy, bucketOf, ODDS_BUCKETS, fitPlatt, levelW, wilson, roiCI, MIN_N } from './value.js';
import { resolveFootball, resolveNba } from './resolve.js';
import { store, callApi } from './slip.js';
import { compactFixture, slimFixture, FINISHED } from './fb-data.js';
import { analyzeMatch, teamModelsOnly, parseOdds } from './analysis.js';
import { compactStats, isFinished, analyzeNba } from './nba-analysis.js';
const ic = (n, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
import { nbPmf } from './prob.js';
import { DEFAULT_PARAMS } from './fb-models.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = p => (p == null || Number.isNaN(p) ? '–' : Math.round(p * 100) + '%');
const f3 = v => (v == null ? '–' : v.toFixed(3).replace('.', ','));
const f2 = v => (v == null ? '–' : Number(v).toFixed(2).replace('.', ','));
const sgn = v => (v >= 0 ? '+' : '') + Math.round(v * 100) + '%';
const day = ms => new Date(ms).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let S = null;
export function openLab({ sport, root, onBack, leagues = [] }) {
  S = { sport, root, onBack, leagues, live: null, replay: null, tune: null, busy: false };
  render();
  refreshLive();
}
async function refreshLive() {
  const all = (await allPreds()).filter(x => x.sport === S.sport);
  S.live = all;
  const resolved = all.filter(x => x.y === 0 || x.y === 1);
  store.set(S.sport === 'nba' ? 'nba-lab' : 'fa-lab', { resolved: resolved.length, at: Date.now() });
  render();
}

function render() {
  const { sport, root } = S;
  const all = S.live || [];
  const resolved = all.filter(x => x.y === 0 || x.y === 1), pending = all.filter(x => x.y == null && !x.void);
  const calibKey = sport === 'nba' ? 'nba-calib' : 'fa-calib';
  const calib = store.get(calibKey);
  root.innerHTML = `
    <button class="ghost" id="lab-back">${ic('back')}Partite</button>
    <div class="card" style="margin-top:12px">
      <h2 class="section-title" style="margin-top:0">${ic('flask')}Verifica del modello · ${sport === 'nba' ? 'NBA' : 'Calcio'}</h2>
      <p class="small muted">Ogni previsione generata dall'app (anche quelle non giocate) viene registrata prima della partita e verificata dopo. Così si capisce se le probabilità sono giuste (calibrazione) e se le giocate scelte hanno valore. Non conta solo la percentuale di successo.</p>
    </div>
    <h3 class="section-title">${ic('db')}1 · Previsioni registrate</h3>
    <div class="card small">Registrate: <b>${all.length}</b> · verificate: <b>${resolved.length}</b> · in attesa: <b>${pending.length}</b>
      <div class="drawer-actions"><button id="lab-verify" ${S.busy ? 'disabled' : ''}>${ic('refresh')}Verifica esiti</button><button class="ghost" id="lab-clear">Azzera registro</button></div>
      <div id="lab-log" class="muted"></div></div>
    ${resolved.length ? report(resolved.map(toRow), 'Registro (partite reali)') : '<p class="muted small">Il rapporto compare dopo le prime partite verificate.</p>'}
    <h3 class="section-title">${ic('calib')}2 · Calibrazione</h3>
    <div class="card small">${calib ? `Calibrazione appresa attiva (${Object.entries(calib).map(([k, v]) => `${esc(k)}: a ${f2(v.a)}, b ${f2(v.b)}, ${v.n} esiti`).join(' · ')}).` : 'Calibrazione prudente di base (le probabilità vengono leggermente avvicinate al 50%).'}
      <div class="drawer-actions"><button id="lab-fit" ${resolved.length + (S.replay?.rows.length || 0) < 150 ? 'disabled' : ''}>${ic('calib')}Applica calibrazione appresa</button><button class="ghost" id="lab-unfit">Torna a quella prudente</button></div>
      <div class="muted">Servono almeno 150 esiti (registro + simulazione). Per ogni mercato con abbastanza dati l'app stima quanto correggere le probabilità.</div></div>
    <h3 class="section-title">${ic('play')}3 · Simulazione su partite passate</h3>
    ${sport === 'nba' ? `<div class="card small"><div class="row"><select id="bt-days"><option value="7">ultimi 7 giorni</option><option value="14" selected>ultimi 14 giorni</option><option value="21">ultimi 21 giorni</option></select><button id="bt-go" ${S.busy ? 'disabled' : ''}>${ic('play')}Avvia</button></div>
      <div class="muted">Circa 30 richieste API-NBA la prima volta (statistiche stagionali delle squadre), poi restano in memoria. Gli assenti di ogni partita sono ricavati da chi ha giocato davvero (come un injury report perfetto): l'affidabilità reale sarà un po' più bassa.</div></div>`
    : `<div class="card small"><div class="row"><select id="bt-league">${(S.leagues.length ? S.leagues : [{ id: 135, name: 'Serie A', country: 'Italy' }, { id: 39, name: 'Premier League', country: 'England' }, { id: 78, name: 'Bundesliga', country: 'Germany' }, { id: 140, name: 'La Liga', country: 'Spain' }, { id: 61, name: 'Ligue 1', country: 'France' }])
      .map(l => `<option value="${l.id}">${esc(l.country)} · ${esc(l.name)}</option>`).join('')}</select>
      <input type="number" id="bt-season" value="${new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1}" style="max-width:6.5em">
      <select id="bt-rounds"><option value="3">ultime 3 giornate</option><option value="5" selected>ultime 5 giornate</option><option value="8">ultime 8 giornate</option></select>
      <button id="bt-go" ${S.busy ? 'disabled' : ''}>${ic('play')}Avvia</button></div>
      <div class="muted">Usa solo le partite di quel campionato. Richieste: 1 + una ogni 20 partite giocate (poi restano in memoria). Formazioni: quelle ufficiali di ogni partita (disponibili un'ora prima). Quote storiche non disponibili gratuitamente per corner e giocatori: il rendimento reale si misura con il registro.</div></div>`}
    <div id="bt-out">${S.replay ? report(S.replay.rows, `Simulazione: ${esc(S.replay.label)}`) + tuneHtml() : ''}</div>`;
  root.querySelector('#lab-back').onclick = S.onBack;
  root.querySelector('#lab-verify').onclick = () => verifyLive();
  root.querySelector('#lab-clear').onclick = async () => { if (confirm('Cancellare tutte le previsioni registrate?')) { await clearPreds(); refreshLive(); } };
  root.querySelector('#lab-fit').onclick = () => fitCalib(resolved.map(toRow));
  root.querySelector('#lab-unfit').onclick = () => { localStorage.removeItem(calibKey); render(); };
  root.querySelector('#bt-go').onclick = () => (sport === 'nba' ? runNbaReplay() : runFbReplay());
  root.querySelector('#tune-apply')?.addEventListener('click', () => { store.set('fa-params', S.tune.best.params); S.tune.applied = true; render(); });
  root.querySelector('#tune-reset')?.addEventListener('click', () => { localStorage.removeItem('fa-params'); S.tune && (S.tune.applied = false); render(); });
}
const toRow = x => ({ p: x.p, pModel: x.pModel ?? x.p, y: x.y, family: x.family, level: x.level, odds: x.odds > 1 ? x.odds : null, closing: x.closing || null, ts: Date.parse(x.kickoff), fair: x.fair, shown: x.shown });
const log = m => { const el = S.root.querySelector('#lab-log') || S.root.querySelector('#bt-out'); if (el) el.innerHTML = `<div class="tl">${esc(m)}</div>`; };

// ---------- Rapporto ----------
function report(rows, title) {
  const shown = rows.filter(r => r.shown !== false);
  const all = scoreSet(rows), sh = scoreSet(shown);
  const base = scoreSet(rows.map(r => ({ ...r, p: all.hit }))); // riferimento: stessa probabilità per tutti
  const tbl = (head, list) => `<div class="table-wrap"><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${list.join('')}</table></div>`;
  // IC 95% (Wilson) sull'esito reale; righe con meno di MIN_N esiti in grigio: non dicono ancora nulla
  const line = (k, l) => { const s = scoreSet(l); if (!s.n) return ''; const ci = wilson(Math.round(s.hit * s.n), s.n), rc = roiCI(l), small = s.n < MIN_N;
    const off = ci && (s.meanP < ci.lo || s.meanP > ci.hi); // stima fuori dall'intervallo dell'esito reale: scarto significativo
    return `<tr class="${small ? 'small-n' : ''}"><td>${esc(k)}${small ? ' <span class="faint small">· campione piccolo</span>' : ''}</td><td>${s.n}</td><td>${pct(s.meanP)}</td><td><b>${pct(s.hit)}</b> <span class="faint small">${ci ? `${pct(ci.lo)}–${pct(ci.hi)}` : ''}</span></td><td class="${off ? (s.hit < s.meanP ? 'badc' : 'okc') : ''}">${sgn(s.hit - s.meanP)}${off ? ' *' : ''}</td><td>${f3(s.brier)}</td><td>${s.withOdds ? `${sgn(s.roi)} (${s.withOdds})${rc && rc.n >= 30 ? ` <span class="faint small">${sgn(rc.lo)} / ${sgn(rc.hi)}</span>` : ''}` : '–'}</td></tr>`; };
  const head = ['', 'N', 'Stima media', 'Esito reale · IC 95%', 'Scarto', 'Brier', 'ROI · IC 95% (quote reali)'];
  const byLeague = [...groupBy(rows, r => r.league)].sort((a, b) => b[1].length - a[1].length).slice(0, 12).map(([k, l]) => line(k, l));
  const lvKey = r => (r.level === 'Candidato' && r.stat ? `Candidato ${r.stat}` : r.level);
  const byLevel = [...groupBy(shown, lvKey)].sort((a, b) => levelW(b[0].split(' ')[0]) - levelW(a[0].split(' ')[0]) || a[0].localeCompare(b[0])).map(([k, l]) => line(k, l));
  const byFam = [...groupBy(rows, r => r.family)].sort((a, b) => b[1].length - a[1].length).slice(0, 16).map(([k, l]) => line(k, l));
  const byFair = ODDS_BUCKETS.map(([, , lb]) => [lb, rows.filter(r => r.p > 0 && bucketOf(1 / r.p) === lb)]).filter(([, l]) => l.length).map(([k, l]) => line(k, l));
  const byReal = ODDS_BUCKETS.map(([, , lb]) => [lb, rows.filter(r => r.odds && bucketOf(r.odds) === lb)]).filter(([, l]) => l.length).map(([k, l]) => line(k, l));
  const bins = calibrationBins(rows);
  const calibHtml = bins.map(b => `<div class="cal-row"><span>${Math.round(b.lo * 100)}–${Math.min(100, Math.round(b.hi * 100))}%</span>
    <span class="cal-bar"><i class="pred" style="width:${b.meanP * 100}%"></i><i class="real" style="width:${b.rate * 100}%"></i></span><span class="small">${pct(b.meanP)} → <b>${pct(b.rate)}</b> (${b.n})</span></div>`).join('');
  // diagnosi delle quote basse
  const low = rows.filter(r => r.p >= 0.67);
  const ls = scoreSet(low), lowReal = scoreSet(low.filter(r => r.odds));
  let diag = '';
  if (ls.n >= 30) {
    const d = ls.hit - ls.meanP;
    diag = d < -0.04 ? `Le selezioni "sicure" (stima ≥ 67%, quota giusta ≤ 1,50) sono riuscite il ${pct(ls.hit)} contro una stima media del ${pct(ls.meanP)}: <b>probabilità sovrastimate di ${Math.round(-d * 100)} punti</b>. Applica la calibrazione appresa.`
      : `Sulle selezioni con stima ≥ 67% la calibrazione regge (${pct(ls.meanP)} stimato, ${pct(ls.hit)} reale).${lowReal.withOdds >= 20 ? (lowReal.roi < 0 ? ` Con le quote reali però il rendimento è ${sgn(lowReal.roi)}: <b>il problema è la selezione</b> (quote troppo basse rispetto alla probabilità, margine del bookmaker), non la stima.` : ` Con le quote reali il rendimento è ${sgn(lowReal.roi)}.`) : ' Inserisci le quote Bet365 giocate per capire se il problema è la selezione.'}`;
  } else diag = 'Servono almeno 30 selezioni con stima ≥ 67% per giudicare le quote basse.';
  return `<h3 class="section-title">${ic('chart')}${title}</h3>
  <div class="card small">
    <div class="kpis">
      <div class="kpi"><div class="v">${all.n}</div><div class="l">esiti</div></div>
      <div class="kpi"><div class="v">${pct(all.hit)}</div><div class="l">riuscite</div><div class="s">stima media ${pct(all.meanP)}</div></div>
      <div class="kpi"><div class="v">${f3(all.brier)}</div><div class="l">Brier</div><div class="s">riferimento ${f3(base.brier)}</div></div>
      <div class="kpi"><div class="v">${f3(all.logloss)}</div><div class="l">Log loss</div><div class="s">riferimento ${f3(base.logloss)}</div></div>
      ${all.withOdds ? `<div class="kpi"><div class="v">${sgn(all.roi)}</div><div class="l">ROI / yield</div><div class="s">${all.withOdds} con quota · drawdown ${f2(all.drawdown)}</div></div>` : ''}
      ${all.clv != null ? `<div class="kpi"><div class="v">${sgn(all.clv)}</div><div class="l">CLV</div><div class="s">${all.clvN} con quota di chiusura</div></div>` : ''}
    </div>
    <p>${diag}</p>
    <p class="muted">Brier e log loss più bassi del riferimento = il modello distingue davvero tra eventi probabili e improbabili. Selezioni mostrate: ${sh.n} (${pct(sh.hit)} riuscite).</p>
  </div>
  <h3 class="section-title">Curva di calibrazione</h3><div class="card small"><p class="muted">Barra chiara = probabilità stimata, barra piena = frequenza reale. Se la piena è più corta, l'app sovrastima.</p>${calibHtml}</div>
  <h3 class="section-title">Per classe</h3>${tbl(head, byLevel)}
  <h3 class="section-title">Per fascia di quota giusta (1 / probabilità)</h3>${tbl(head, byFair)}
  ${byReal.length ? `<h3 class="section-title">Per fascia di quota Bet365 reale</h3>${tbl(head, byReal)}` : ''}
  <h3 class="section-title">Per mercato</h3>${tbl(head, byFam)}
  ${byLeague.length ? `<h3 class="section-title">Per competizione</h3>${tbl(head, byLeague)}` : ''}
  <p class="small muted">* = la stima media cade fuori dall'intervallo al 95% dell'esito reale: lo scarto non è spiegabile con il caso. Righe con meno di ${MIN_N} esiti: indicative.</p>`;
}

function fitCalib(liveRows) {
  const rows = [...liveRows, ...(S.replay?.rows || [])].map(r => ({ p: r.pModel ?? r.p, y: r.y, family: r.family }));
  const out = {};
  const g = groupBy(rows, r => r.family);
  for (const [fam, l] of g) if (l.length >= 150) { const f = fitPlatt(l); if (f) out[fam] = f; }
  for (const [pre, l] of groupBy(rows, r => String(r.family).split(':')[0])) if (l.length >= 150 && !out[pre]) { const f = fitPlatt(l); if (f) out[pre] = f; }
  if (rows.length >= 150) { const f = fitPlatt(rows); if (f) out._all = f; }
  if (!Object.keys(out).length) { alert('Dati insufficienti: servono almeno 150 esiti.'); return; }
  store.set(S.sport === 'nba' ? 'nba-calib' : 'fa-calib', out);
  render();
}

// ---------- Verifica del registro ----------
async function verifyLive() {
  S.busy = true; render();
  try {
    const all = await allPreds();
    const due = all.filter(x => x.sport === S.sport && x.y == null && !x.void && Date.now() > Date.parse(x.kickoff) + (S.sport === 'nba' ? 3.5 : 2.5) * 3600e3);
    if (!due.length) { S.busy = false; await refreshLive(); log('Niente da verificare: nessuna partita registrata è ancora finita.'); return; }
    const byMatch = groupBy(due, x => x.matchId);
    const ids = [...byMatch.keys()];
    const upd = [];
    if (S.sport === 'nba') {
      let i = 0;
      for (const gid of ids) {
        log(`Verifico ${++i}/${ids.length}…`);
        const [g] = await callApi('nba', 'games', { id: gid });
        if (!g || !isFinished({ status: { short: g.status?.short, long: g.status?.long } })) continue;
        const rows = compactStats(await callApi('nba', 'players/statistics', { game: gid }));
        for (const x of byMatch.get(gid)) { const o = resolveNba(x.spec, g, rows); if (o.status === 'attesa') continue; upd.push({ ...x, y: o.status === 'vinta' ? 1 : o.status === 'persa' ? 0 : null, void: o.status === 'annullata', actual: o.actual, verifiedAt: Date.now() }); }
      }
    } else {
      for (let i = 0; i < ids.length; i += 20) {
        log(`Verifico le partite ${i + 1}–${Math.min(ids.length, i + 20)} di ${ids.length}…`);
        const list = await callApi('football', 'fixtures', { ids: ids.slice(i, i + 20).join('-') });
        for (const f of list) {
          if (!FINISHED.has(f.fixture.status.short)) continue;
          const c = compactFixture(f);
          const items = byMatch.get(f.fixture.id) || [];
          // quota di chiusura (CLV) solo dove la quota veniva dall'API
          let closing = null;
          if (items.some(x => String(x.oddsSrc || '').includes('API'))) { try { closing = parseOdds(await callApi('football', 'odds', { fixture: f.fixture.id, bookmaker: 8 })); } catch { closing = null; } }
          for (const x of items) {
            const o = resolveFootball(x.spec, c, x.homeId, x.awayId);
            if (o.status === 'attesa') continue;
            upd.push({ ...x, y: o.status === 'vinta' ? 1 : o.status === 'persa' ? 0 : null, void: o.status === 'annullata', actual: o.actual, verifiedAt: Date.now(), closing: closing ? closingOf(x.spec, closing) : null });
          }
        }
      }
    }
    await updatePreds(upd);
    log(`Verificate ${upd.length} previsioni.`);
  } catch (e) { log('Errore: ' + e.message); }
  S.busy = false;
  await refreshLive();
}
function closingOf(spec, o) {
  if (!spec || !o) return null;
  if (spec.type === 'team') { const pr = o.ou?.[spec.metric]?.[spec.scope]; const L = spec.dir === 'over' ? spec.k - 0.5 : spec.k + 0.5; const x = pr?.find(p => Math.abs(p.line - L) < 1e-6); return x ? (spec.dir === 'over' ? x.over : x.under) : null; }
  if (spec.type === 'goals') {
    if (spec.mkt === 'btts') return o.btts?.yes || null;
    if (spec.mkt === 'nobtts') return o.btts?.no || null;
    if (spec.mkt === 'ou') { const x = o.ou?.goals?.T?.find(p => p.line === spec.line); return x ? (spec.dir === 'over' ? x.over : x.under) : null; }
  }
  return null;
}

// ---------- Simulazione calcio ----------
async function details(metas) {
  const out = new Map(), missing = [];
  for (const m of metas) { const c = store.get('fa-fx4-' + m.fixture.id); if (c) out.set(m.fixture.id, c); else missing.push(m); }
  for (let i = 0; i < missing.length; i += 20) {
    log(`scarico le statistiche: ${i + 1}–${Math.min(missing.length, i + 20)} di ${missing.length}…`);
    const l = await callApi('football', 'fixtures', { ids: missing.slice(i, i + 20).map(m => m.fixture.id).join('-') });
    for (const f of l) { const c = compactFixture(f); out.set(c.id, c); store.set('fa-fx4-' + c.id, c, 30 * 86400e3); }
  }
  return out;
}
async function eloAt(date) {
  const k = 'fa-elo-' + date;
  const c = store.get(k);
  if (c) return c;
  try { const rows = await callApi('elo', 'elo', { date }); if (rows?.length) { store.set(k, rows, 30 * 86400e3); return rows; } } catch { /* non disponibile */ }
  return null;
}
async function runFbReplay() {
  const leagueId = Number(S.root.querySelector('#bt-league').value), season = Number(S.root.querySelector('#bt-season').value), rounds = Number(S.root.querySelector('#bt-rounds').value);
  S.busy = true; render();
  try {
    const key = `fa-league2-${leagueId}-${season}`;
    let list = store.get(key);
    if (!list) { log('scarico il calendario del campionato…'); list = (await callApi('football', 'fixtures', { league: leagueId, season, timezone: 'Europe/Rome' })).map(slimFixture); store.set(key, list, 6 * 3600e3); }
    const done = list.filter(f => FINISHED.has(f.fixture.status.short) && f.goals).sort((a, b) => Date.parse(a.fixture.date) - Date.parse(b.fixture.date));
    if (done.length < 40) throw new Error('Troppe poche partite giocate in questa stagione per una simulazione affidabile.');
    const rList = [...new Set(done.map(f => f.league.round))];
    const testR = new Set(rList.slice(-rounds));
    const test = done.filter(f => testR.has(f.league.round));
    const det = await details(done);
    const rows = [], tuneData = [];
    let i = 0;
    for (const fx of test) {
      i++;
      if (i % 3 === 1) { log(`simulo ${i}/${test.length}: ${fx.teams.home.name} – ${fx.teams.away.name}…`); await sleep(0); }
      const t = Date.parse(fx.fixture.date);
      const prior = done.filter(f => Date.parse(f.fixture.date) < t);
      const pick = id => prior.filter(f => f.teams.home.id === id || f.teams.away.id === id).sort((a, b) => Date.parse(b.fixture.date) - Date.parse(a.fixture.date)).slice(0, 20).map(f => det.get(f.fixture.id)).filter(Boolean);
      const homeFixtures = pick(fx.teams.home.id), awayFixtures = pick(fx.teams.away.id);
      if (homeFixtures.length < 5 || awayFixtures.length < 5) continue;
      const c = det.get(fx.fixture.id);
      if (!c) continue;
      const eloRows = await eloAt(day(t - 86400e3));
      // formazione ufficiale (nota un'ora prima): i titolari di quella partita
      const starters = new Set(Object.values(c.players || {}).flat().filter(p => !p.sub).map(p => p.id));
      const lineup = starters.size >= 18 ? { ids: starters, grid: new Map(Object.values(c.grid || {}).flatMap(g => Object.entries(g)).map(([id, p]) => [Number(id), p])), teams: new Set([fx.teams.home.id, fx.teams.away.id]), source: 'api' } : null;
      const input = { fixture: fx, homeFixtures, awayFixtures, h2h: [], odds: null, eloRows, lineup, ref: null, injuries: null, skipStreaks: true, now: t, minFair: 1.25 };
      let res;
      try { res = analyzeMatch(input); } catch { continue; }
      const sels = [...res.selections, ...res.goals.sels, ...res.cards.slice(0, 8)].filter((s, j, a) => a.findIndex(x => x.key === s.key) === j);
      for (const s of sels) {
        const o = resolveFootball(s.spec, c, fx.teams.home.id, fx.teams.away.id);
        if (o.status !== 'vinta' && o.status !== 'persa') continue;
        rows.push({ p: s.p, pModel: s.pModel ?? s.p, y: o.status === 'vinta' ? 1 : 0, family: s.family, level: s.level, stat: s.stat || null, league: fx.league?.name || null, fair: s.fair, shown: !s.hidden && s.level !== 'Da evitare', ts: t });
      }
      tuneData.push({ input, c, home: fx.teams.home.id, away: fx.teams.away.id });
    }
    S.replay = { rows, label: `${S.root.querySelector('#bt-league').selectedOptions[0].textContent}, ${season}, ultime ${rounds} giornate (${tuneData.length} partite)` };
    log('taratura dei parametri (peso casa/trasferta, effetto della forza)…');
    await sleep(0);
    S.tune = tune(tuneData);
  } catch (e) { log('Errore: ' + e.message); }
  S.busy = false;
  render();
}
// Taratura: verosimiglianza (binomiale negativa) dei valori reali di tiri, corner, falli… per diverse impostazioni
function tune(data) {
  if (data.length < 10) return null;
  const metrics = ['shots', 'sot', 'corners', 'fouls', 'offsides', 'cards'];
  const cur = store.get('fa-params') || {};
  const grid = [];
  for (const vw of [0, 0.15, 0.25, 0.4]) for (const ds of [0.75, 1, 1.35]) grid.push({ vw, ds });
  const evalP = (vw, ds) => {
    const params = { venueW: Object.fromEntries(metrics.map(m => [m, vw])), D: Object.fromEntries(Object.entries(DEFAULT_PARAMS.D).map(([m, d]) => [m, d * ds])) };
    let ll = 0, n = 0;
    for (const d of data) {
      const { team } = teamModelsOnly({ ...d.input, params });
      for (const m of metrics) {
        const tm = team[m];
        if (!tm) continue;
        for (const [sc, id] of [['A', d.home], ['B', d.away]]) {
          const x = d.c.teams?.[id]?.[m];
          if (x == null) continue;
          const pm = nbPmf(tm[sc].mu, tm[sc].phiPred, x)[x];
          ll += Math.log(Math.max(pm, 1e-9)); n++;
        }
      }
    }
    return { ll, n, params };
  };
  const res = grid.map(g => ({ ...g, ...evalP(g.vw, g.ds) }));
  const def = res.find(r => r.vw === 0.25 && r.ds === 1);
  const best = res.sort((a, b) => b.ll - a.ll)[0];
  return { best, def, n: best.n, matches: data.length, applied: JSON.stringify(cur) === JSON.stringify(best.params) };
}
function tuneHtml() {
  const t = S.tune;
  if (!t) return '';
  const gain = (t.best.ll - t.def.ll) / t.n;
  return `<h3 class="section-title">${ic('sliders')}Taratura dei parametri</h3><div class="card small">
    Su ${t.matches} partite (${t.n} valori di tiri, corner, falli…) l'impostazione che spiega meglio i dati reali è: <b>peso casa/trasferta ${Math.round(t.best.vw * 100)}%</b> (manuale: 25%) e <b>effetto della forza ×${f2(1 / t.best.ds)}</b> rispetto al valore di partenza.
    ${gain < 0.002 ? '<div class="muted">La differenza con le impostazioni del manuale (75/25) è trascurabile: restano valide.</div>' : `<div>Miglioramento medio della verosimiglianza: ${f3(gain)} per valore.</div>`}
    <div class="drawer-actions"><button id="tune-apply" ${t.applied ? 'disabled' : ''}>${t.applied ? ic('check') + 'Applicata' : 'Applica questa taratura'}</button><button class="ghost" id="tune-reset">Torna al manuale</button></div>
    <div class="muted">Una sola stagione e poche giornate possono ingannare: applica la taratura solo se si ripete su più campionati.</div></div>`;
}

// ---------- Simulazione NBA ----------
const slimGame = g => ({ id: g.id, season: g.season, league: g.league, date: g.date?.start ?? g.date, status: { short: g.status?.short, long: g.status?.long }, teams: { home: { id: g.teams.home.id, name: g.teams.home.name }, visitors: { id: g.teams.visitors.id, name: g.teams.visitors.name } }, scores: { home: { points: g.scores?.home?.points }, visitors: { points: g.scores?.visitors?.points } } });
async function runNbaReplay() {
  const days = Number(S.root.querySelector('#bt-days').value);
  S.busy = true; render();
  try {
    const now = new Date();
    const season = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    const kg = 'nba-season-games-' + season;
    let games = store.get(kg);
    if (!games) { log('scarico il calendario della stagione…'); games = (await callApi('nba', 'games', { season })).map(slimGame).filter(g => g.league === 'standard'); store.set(kg, games, 6 * 3600e3); }
    const fin = games.filter(g => isFinished(g)).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const from = Date.now() - days * 86400e3;
    const test = fin.filter(g => Date.parse(g.date) >= from);
    if (test.length < 10) throw new Error('Troppe poche partite nel periodo.');
    const teams = [...new Set(test.flatMap(g => [g.teams.home.id, g.teams.visitors.id]))];
    const rowsBy = new Map();
    let i = 0;
    for (const t of teams) {
      log(`statistiche stagionali ${++i}/${teams.length}…`);
      const k = `nba-stats3-${t}-${season}`;
      let st = store.get(k);
      if (!st) { st = compactStats(await callApi('nba', 'players/statistics', { team: t, season })); store.set(k, st, 3 * 3600e3); }
      rowsBy.set(t, st);
    }
    const allRows = [...rowsBy.values()].flat();
    const rows = [];
    i = 0;
    for (const g of test) {
      if (++i % 4 === 1) { log(`simulo ${i}/${test.length}…`); await sleep(0); }
      const t = Date.parse(g.date);
      const prior = fin.filter(x => Date.parse(x.date) < t);
      const tg = id => prior.filter(x => x.teams.home.id === id || x.teams.visitors.id === id).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      const hg = tg(g.teams.home.id), ag = tg(g.teams.visitors.id);
      if (hg.length < 6 || ag.length < 6) continue;
      const priorIds = new Set(prior.map(x => x.id));
      const statsOf = id => (rowsBy.get(id) || []).filter(r => priorIds.has(r.gid));
      const box = gs => { const s = new Set(gs.slice(0, 10).map(x => x.id)); return allRows.filter(r => s.has(r.gid)); };
      // assenti: chi giocava nelle ultime 5 ma non ha giocato questa partita (come un injury report "perfetto")
      const played = new Set(allRows.filter(r => r.gid === g.id && r.min > 0).map(r => r.pid));
      const injuries = [];
      for (const [id, nm] of [[g.teams.home.id, g.teams.home.name], [g.teams.visitors.id, g.teams.visitors.name]]) {
        const recent = new Set(tg(id).slice(0, 5).map(x => x.id));
        const names = new Map(statsOf(id).filter(r => recent.has(r.gid) && r.min > 10).map(r => [r.pid, r.name]));
        for (const [pid, name] of names) if (!played.has(pid)) injuries.push({ team: nm, name, status: 'Out', fantasy: 'OUT' });
      }
      let res;
      try { res = analyzeNba({ game: g, homeGames: hg.slice(0, 15), awayGames: ag.slice(0, 15), homeSeasonGames: games, awaySeasonGames: games, homeStats: statsOf(g.teams.home.id), awayStats: statsOf(g.teams.visitors.id), homeOppRows: box(hg), awayOppRows: box(ag), injuries, now: t }); } catch { continue; }
      const gRows = allRows.filter(r => r.gid === g.id);
      for (const s of [...res.visible, ...res.avoid, ...res.teamVis.slice(0, 4)]) {
        const o = resolveNba(s.spec, g, gRows);
        if (o.status !== 'vinta' && o.status !== 'persa') continue;
        rows.push({ p: s.p, pModel: s.pModel ?? s.p, y: o.status === 'vinta' ? 1 : 0, family: s.family, level: s.level, stat: s.stat || null, fair: s.fair, shown: !s.hidden && s.level !== 'Da evitare', ts: t });
      }
    }
    S.replay = { rows, label: `NBA, ultimi ${days} giorni (${test.length} partite)` };
    store.set('nba-lab', { resolved: ((S.live || []).filter(x => x.y === 0 || x.y === 1).length) + rows.length, at: Date.now() });
  } catch (e) { log('Errore: ' + e.message); }
  S.busy = false;
  render();
}
