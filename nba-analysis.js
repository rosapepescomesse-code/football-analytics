// Motore di analisi NBA: stesso metodo del calcio (frequenze, incroci, soglie prudenti).
// Tutti i numeri derivano dalle partite scaricate da API-NBA.

import { estimate, normalAtLeast, sdOf } from './prob.js';

import { LV, LEVEL_W, scorePlayer, scoreTeam, nbaMinutes } from './score.js';
const LEVELS = LV;
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export const r1 = v => Math.round(v * 10) / 10;
const n0 = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const fmt = v => String(r1(v)).replace('.', ',');

export const isFinished = g => g.status?.short === 3 || g.status?.long === 'Finished';

export const NBA_MARKETS = {
  points: { label: 'Punti', min: 5, get: s => s.points, opp: true },
  reb:    { label: 'Rimbalzi', min: 2, get: s => s.reb },
  ast:    { label: 'Assist', min: 2, get: s => s.ast },
  tpm:    { label: 'Triple segnate', min: 1, get: s => s.tpm },
  pra:    { label: 'Punti+Rimbalzi+Assist', min: 10, get: s => s.points + s.reb + s.ast, opp: true },
};

const parseMin = m => {
  if (m == null) return 0;
  const [a, b] = String(m).split(':');
  return n0(a) + n0(b) / 60;
};

// Righe di API-NBA /players/statistics -> formato compatto
export function compactStats(rows) {
  return rows.map(s => ({
    pid: s.player?.id, name: `${s.player?.firstname || ''} ${s.player?.lastname || ''}`.trim(),
    gid: s.game?.id, tid: s.team?.id, pos: s.pos || '',
    min: parseMin(s.min), points: n0(s.points), reb: n0(s.totReb), ast: n0(s.assists),
    tpm: n0(s.tpm), stl: n0(s.steals), blk: n0(s.blocks),
  })).filter(s => s.pid && s.gid);
}

function teamRecords(teamId, games) {
  return games.map(g => {
    const isHome = g.teams.home.id === teamId;
    const scored = n0(isHome ? g.scores.home.points : g.scores.visitors.points);
    const allowed = n0(isHome ? g.scores.visitors.points : g.scores.home.points);
    return { g, isHome, scored, allowed, total: scored + allowed };
  }).filter(r => r.scored > 0);
}

function summarize(recs) {
  const b = l => ({ n: l.length, scored: r1(mean(l.map(r => r.scored))), allowed: r1(mean(l.map(r => r.allowed))), total: r1(mean(l.map(r => r.total))) });
  return { recs, l10: b(recs.slice(0, 10)), l5: b(recs.slice(0, 5)), home: b(recs.filter(r => r.isHome)), away: b(recs.filter(r => !r.isHome)) };
}

function gradeOpp(value, base) {
  const q = value / base;
  return q >= 1.02 ? 'favorevole' : q <= 0.97 ? 'sfavorevole' : 'neutro';
}

function playerSignals({ teamId, teamName, games, stats, oppSum, base, isHomeNext, minOdds, crossOwn }) {
  const gIds = games.map(g => g.id);
  const gIdx = new Map(gIds.map((id, i) => [id, i]));
  const homeOf = new Map(games.map(g => [g.id, g.teams.home.id === teamId]));
  const oppOf = new Map(games.map(g => [g.id, g.teams.home.id === teamId ? g.teams.visitors.name : g.teams.home.name]));
  const dateOf = new Map(games.map(g => [g.id, g.date]));
  const byP = new Map();
  for (const s of stats) {
    if (s.tid !== teamId || !gIdx.has(s.gid)) continue;
    if (!byP.has(s.pid)) byP.set(s.pid, { id: s.pid, name: s.name, pos: s.pos, apps: [] });
    byP.get(s.pid).apps.push({ ...s, idx: gIdx.get(s.gid), isHome: homeOf.get(s.gid) });
  }
  const main = [], aggressive = [], uncertain = [];
  const last5 = Math.min(5, gIds.length);

  for (const p of byP.values()) {
    p.apps.sort((a, b) => a.idx - b.idx);
    const apps = p.apps.filter(a => a.min >= 15);
    const n = apps.length;
    if (n < 5) continue;
    const s5 = p.apps.filter(a => a.idx < 5 && a.min >= 24).length;
    const playedLast = p.apps.some(a => a.idx === 0 && a.min >= 15);
    const tit = (s5 >= last5 - 1 && last5 >= 4 && playedLast)
      ? { label: 'stabile', ok: true, s5, last5 } : { label: 'incerto', ok: false, s5, last5 };
    const avgMin = Math.round(mean(apps.map(a => a.min)));
    const games10 = apps.slice(0, 10).map(a => ({ date: dateOf.get(a.gid), opp: oppOf.get(a.gid), home: a.isHome, min: Math.round(a.min), points: a.points, reb: a.reb, ast: a.ast, tpm: a.tpm, pra: a.points + a.reb + a.ast }));

    for (const [m, def] of Object.entries(NBA_MARKETS)) {
      const vals = apps.map(def.get);
      const rawAvg = mean(vals), sd = sdOf(vals);
      const avg = r1(rawAvg);
      const series = vals.slice(0, 10).reverse();
      const max = Math.max(...vals);
      const opp = def.opp ? gradeOpp(oppSum.l10.allowed, base) : 'n.d.';
      const index = def.opp ? gradeOpp(crossOwn, base) : null;
      const venue = apps.filter(a => a.isHome === isHomeNext);
      const ev = k => {
        const hits = vals.filter(v => v >= k).length;
        const f5 = apps.slice(0, 5);
        const h5 = f5.filter(a => def.get(a) >= k).length;
        const vh = venue.filter(a => def.get(a) >= k).length;
        const r = hits / n;
        const est = estimate(hits, n, normalAtLeast(rawAvg, sd, k));
        const sc = scorePlayer({ r, n, h5, n5: f5.length, avgMin: nbaMinutes(avgMin), venueHits: vh, venueN: venue.length, avg: rawAvg, k, opp, index, ref: null });
        return {
          type: 'player', player: { id: p.id, name: p.name, pos: p.pos }, team: teamName,
          market: def.label, mkey: m, k, hits, n, r, h5, n5: f5.length,
          venue: { hits: vh, n: venue.length, label: isHomeNext ? 'in casa' : 'in trasferta' },
          avg, avgMin, opp, oppValue: def.opp ? oppSum.l10.allowed : null, tit, level: sc.level, score: sc.score, factors: sc.factors, odds: est.odds, p: est.p, series, games: games10,
        };
      };
      let prudent = null, aggr = null;
      for (let k = def.min; k <= max; k++) {
        const e = ev(k);
        if (e.r >= 0.7 && e.odds >= minOdds && e.level !== LV.INT && (!prudent || e.score > prudent.score)) prudent = e;
        if (e.r >= 0.6 && n >= 6 && e.odds >= minOdds) aggr = e;
      }
      if (prudent) {
        const sig = { ...prudent, text: explain(prudent) };
        if (tit.ok) main.push(sig); else if (prudent.score >= 65 && n >= 8) uncertain.push(sig);
      }
      if (tit.ok && aggr && (!prudent || aggr.k > prudent.k) && aggr.opp !== 'sfavorevole') {
        aggressive.push({ ...aggr, kind: 'aggressiva', text: explain(aggr) });
      }
    }
  }
  return { main, aggressive, uncertain };
}

function explain(s) {
  const v = s.venue.n >= 3 ? ` ${s.venue.hits}/${s.venue.n} ${s.venue.label}.` : '';
  const o = s.oppValue != null ? ` L'avversario concede ${fmt(s.oppValue)} punti a gara.` : ' Incrocio difensivo non disponibile per questo mercato.';
  return `${s.hits}/${s.n} nelle ultime gare (${s.h5}/${s.n5} nelle ultime 5). Media ${fmt(s.avg)} in ${s.avgMin}'.${v}${o} Minutaggio ${s.tit.label}.`;
}

function teamMarkets(A, B, names, minOdds) {
  const out = [];
  const add = (label, samples, expected, meta) => {
    const n = samples.length;
    if (n < 8) return;
    const sd = sdOf(samples);
    const lo = Math.floor(Math.min(...samples)), hi = Math.ceil(Math.max(...samples));
    for (let L = lo; L <= hi; L++) {
      const line = L + 0.5, hits = samples.filter(v => v > line).length;
      if (hits / n < 0.7) break;
      const est = estimate(hits, n, normalAtLeast(expected, sd, L + 1));
      if (est.odds >= minOdds) {
        out.push(mk(label, `Over ${fmt(line)}`, hits, n, expected, expected >= line + 4 ? 'favorevole' : expected < line ? 'sfavorevole' : 'neutro', est, samples.map(v => v > line), { ...meta, dir: 'over', k: line }));
        break;
      }
    }
    for (let L = hi; L >= lo; L--) {
      const line = L + 0.5, hits = samples.filter(v => v < line).length;
      if (hits / n < 0.7) break;
      const est = estimate(hits, n, 1 - normalAtLeast(expected, sd, L + 1));
      if (est.odds >= minOdds) {
        out.push(mk(label, `Under ${fmt(line)}`, hits, n, expected, expected <= line - 4 ? 'favorevole' : expected > line ? 'sfavorevole' : 'neutro', est, samples.map(v => v < line), { ...meta, dir: 'under', k: line }));
        break;
      }
    }
  };
  const mk = (label, line, hits, n, expected, opp, est, series, meta) => {
    const r = hits / n;
    const half = series.length / 2;
    const recent = [...series.slice(0, 5), ...series.slice(half, half + 5)];
    const rel = meta.dir === 'over' ? (expected - meta.k) / meta.k : (meta.k - expected) / meta.k;
    const sc = scoreTeam({ r, n, recentHits: recent.filter(Boolean).length, recentN: recent.length, opp, rel: rel * 4 });
    return { type: 'team', label, line, hits, n, r, expected: r1(expected), opp, level: sc.level, score: sc.score, factors: sc.factors, odds: est.odds, p: est.p, series, ...meta,
      text: `${hits}/${n} nei campioni incrociati. Indice incrociato ${fmt(expected)}.` };
  };
  const a10 = A.recs.slice(0, 10), b10 = B.recs.slice(0, 10);
  add(`Punti ${names.A}`, [...a10.map(r => r.scored), ...b10.map(r => r.allowed)], (A.l10.scored + B.l10.allowed) / 2, { metric: 'points', scope: 'A', team: names.A });
  add(`Punti ${names.B}`, [...b10.map(r => r.scored), ...a10.map(r => r.allowed)], (B.l10.scored + A.l10.allowed) / 2, { metric: 'points', scope: 'B', team: names.B });
  add('Punti totali partita', [...a10, ...b10].map(r => r.total),
    (A.l10.scored + B.l10.allowed) / 2 + (B.l10.scored + A.l10.allowed) / 2, { metric: 'points', scope: 'T' });
  return out;
}

export const sigKey = s => s.type === 'player' ? `nba-${s.player.id}-${s.mkey}-${s.k}` : `nba-${s.label}-${s.line}`;

function combos(signals) {
  const score = s => s.score;
  const c = signals.filter(s => s.level !== LV.INT).sort((a, b) => score(b) - score(a)).slice(0, 8);
  const pairs = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    const a = c[i], b = c[j];
    if (a.type === 'player' && b.type === 'player' && a.player.id === b.player.id) continue;
    const notes = [];
    let pen = 0;
    if ((a.mkey === 'pra' || b.mkey === 'pra') && a.team && a.team === b.team) { pen = 12; notes.push('PRA e altri mercati della stessa squadra sono correlati'); }
    else if (a.team && a.team === b.team) notes.push('stessa squadra: possibile correlazione');
    if (a.type === 'team' && b.type === 'team') pen += 10;
    pairs.push({ a, b, score: score(a) + score(b) - pen, notes });
  }
  pairs.sort((x, y) => y.score - x.score);
  const used = new Map(), out = [];
  for (const p of pairs) {
    const ka = sigKey(p.a), kb = sigKey(p.b);
    if ((used.get(ka) || 0) >= 1 && (used.get(kb) || 0) >= 1) continue;
    used.set(ka, (used.get(ka) || 0) + 1); used.set(kb, (used.get(kb) || 0) + 1);
    out.push(p);
    if (out.length === 3) break;
  }
  return out;
}

export function analyzeNba({ game, homeGames, awayGames, homeStats, awayStats, minOdds = 1.2 }) {
  const hId = game.teams.home.id, aId = game.teams.visitors.id;
  const names = { A: game.teams.home.name, B: game.teams.visitors.name };
  const A = summarize(teamRecords(hId, homeGames));
  const B = summarize(teamRecords(aId, awayGames));
  const base = mean([A.l10.scored, A.l10.allowed, B.l10.scored, B.l10.allowed]);
  const pA = playerSignals({ teamId: hId, teamName: names.A, games: homeGames, stats: homeStats, oppSum: B, base, isHomeNext: true, minOdds, crossOwn: (A.l10.scored + B.l10.allowed) / 2 });
  const pB = playerSignals({ teamId: aId, teamName: names.B, games: awayGames, stats: awayStats, oppSum: A, base, isHomeNext: false, minOdds, crossOwn: (B.l10.scored + A.l10.allowed) / 2 });
  const sortSig = (x, y) => y.score - x.score || LEVEL_W[y.level] - LEVEL_W[x.level] || y.r - x.r;
  const main = [...pA.main, ...pB.main].sort(sortSig);
  const team = teamMarkets(A, B, names, minOdds).sort(sortSig);
  const warnings = [];
  if (A.recs.length < 8) warnings.push(`${names.A}: solo ${A.recs.length} partite disponibili.`);
  if (B.recs.length < 8) warnings.push(`${names.B}: solo ${B.recs.length} partite disponibili.`);
  return {
    names, A, B,
    cross: { A: r1((A.l10.scored + B.l10.allowed) / 2), B: r1((B.l10.scored + A.l10.allowed) / 2) },
    main, aggressive: [...pA.aggressive, ...pB.aggressive].sort(sortSig),
    uncertain: [...pA.uncertain, ...pB.uncertain].sort(sortSig),
    team, combos: combos([...main, ...team]), warnings,
  };
}
