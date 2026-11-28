// Motore di analisi: applica il metodo "Football Analytics" ai dati di API-Football.
// Nessun numero viene inventato: tutto deriva dalle partite scaricate.

import { estimate, poissonAtLeast, normalAtLeast, sdOf } from './prob.js';
import { LV, LEVEL_W, scorePlayer, scoreTeam } from './score.js';

export const LEVELS = LV;

const STAT_MAP = {
  'Total Shots': 'shots', 'Shots on Goal': 'sot', 'Fouls': 'fouls',
  'Corner Kicks': 'corners', 'Offsides': 'offsides',
};
export const TEAM_METRICS = {
  shots: 'Tiri', sot: 'Tiri in porta', fouls: 'Falli', corners: 'Corner', offsides: 'Fuorigioco',
};

// Mercati individuali: metrica squadra avversaria da incrociare
export const PLAYER_MARKETS = {
  shots:   { label: 'Tiri totali',    ks: [1, 2, 3, 4, 5, 6], opp: ['conc', 'shots'],   oppText: v => `L'avversario concede ${v} tiri a gara` },
  sot:     { label: 'Tiri in porta',  ks: [1, 2, 3],       opp: ['conc', 'sot'],     oppText: v => `L'avversario concede ${v} tiri in porta a gara` },
  foulsC:  { label: 'Falli commessi', ks: [1, 2, 3],       opp: ['conc', 'fouls'],   oppText: v => `L'avversario subisce ${v} falli a gara` },
  foulsD:  { label: 'Falli subiti',   ks: [1, 2, 3, 4],    opp: ['made', 'fouls'],   oppText: v => `L'avversario commette ${v} falli a gara` },
  offsides:{ label: 'Fuorigioco',     ks: [1, 2],          opp: ['conc', 'offsides'],oppText: v => `L'avversario provoca ${v} fuorigioco a gara` },
};

const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export const r1 = v => Math.round(v * 10) / 10;
export const FINISHED = new Set(['FT', 'AET', 'PEN']);

// Posizione in campo dalle formazioni: reparto (G/D/M/F) e fascia (0 = un lato, 1 = l'altro)
export function gridFromLineups(lineups) {
  const grid = {};
  for (const t of lineups || []) {
    const rows = {};
    for (const x of t.startXI || []) {
      const p = x.player;
      if (!p || !p.grid) continue;
      const [r, c] = String(p.grid).split(':').map(Number);
      if (!r || !c) continue;
      (rows[r] ||= []).push({ id: p.id, c });
    }
    const keys = Object.keys(rows).map(Number);
    if (!keys.length) continue;
    const maxRow = Math.max(...keys), g = {};
    for (const [r, list] of Object.entries(rows)) {
      const row = Number(r);
      const zone = row === 1 ? 'G' : row === maxRow ? 'F' : row === 2 ? 'D' : 'M';
      for (const p of list) g[p.id] = { zone, lat: list.length > 1 ? (p.c - 1) / (list.length - 1) : 0.5 };
    }
    grid[t.team.id] = g;
  }
  return grid;
}

// Riduce una partita completa di API-Football a un formato compatto
export function compactFixture(f) {
  const teams = {};
  for (const s of f.statistics || []) {
    const o = {};
    for (const it of s.statistics || []) {
      const k = STAT_MAP[it.type];
      if (k) o[k] = num(it.value);
    }
    if (Object.keys(o).length) teams[s.team.id] = o;
  }
  const players = {};
  for (const t of f.players || []) {
    players[t.team.id] = (t.players || []).map(p => {
      const st = (p.statistics || [])[0] || {};
      const g = st.games || {};
      return {
        id: p.player.id, name: p.player.name, photo: p.player.photo,
        min: num(g.minutes), pos: g.position || '', sub: !!g.substitute,
        shots: num(st.shots?.total), sot: num(st.shots?.on),
        foulsC: num(st.fouls?.committed), foulsD: num(st.fouls?.drawn),
        offsides: num(st.offsides),
      };
    }).filter(p => p.min > 0);
  }
  return {
    grid: gridFromLineups(f.lineups),
    id: f.fixture.id, date: f.fixture.date,
    league: { id: f.league.id, name: f.league.name },
    home: { id: f.teams.home.id, name: f.teams.home.name },
    away: { id: f.teams.away.id, name: f.teams.away.name },
    teams, players,
  };
}

function teamRecords(teamId, fixtures) {
  return fixtures.map(fx => {
    const isHome = fx.home.id === teamId;
    const oppId = isHome ? fx.away.id : fx.home.id;
    const own = fx.teams[teamId], opp = fx.teams[oppId];
    return { fx, isHome, own, opp, ok: !!(own && opp && 'shots' in own && 'shots' in opp) };
  });
}

function summarize(recs) {
  const block = list => {
    const made = {}, conc = {};
    for (const m of Object.keys(TEAM_METRICS)) {
      made[m] = r1(mean(list.map(r => r.own[m] ?? 0)));
      conc[m] = r1(mean(list.map(r => r.opp[m] ?? 0)));
    }
    return { n: list.length, made, conc };
  };
  const ok = recs.filter(r => r.ok);
  return {
    l10: block(ok.slice(0, 10)), l5: block(ok.slice(0, 5)),
    home: block(ok.filter(r => r.isHome)), away: block(ok.filter(r => !r.isHome)),
    recs: ok,
  };
}

function gradeOpp(value, baseline) {
  if (!baseline) return 'neutro';
  const q = value / baseline;
  if (q >= 1.05) return 'favorevole';
  if (q <= 0.9) return 'sfavorevole';
  return 'neutro';
}

// ---------- Mercati di squadra ----------
function teamMarkets(ctx) {
  const out = [];
  const { A, B, names, minOdds, ref } = ctx;
  const add = (label, samples, expected, meta) => {
    const n = samples.length;
    if (n < 8) return;
    const max = Math.max(...samples);
    const sd = sdOf(samples);
    // Over: la soglia più probabile che abbia frequenza >= 80% e quota stimata >= minima
    for (let k = 2; k <= max; k++) {
      const hits = samples.filter(v => v >= k).length;
      if (hits / n < 0.7) break;
      const est = estimate(hits, n, normalAtLeast(expected, sd, k));
      if (est.odds >= minOdds) {
        const margin = Math.max(1, k * 0.15);
        const opp = expected >= k + margin ? 'favorevole' : expected < k ? 'sfavorevole' : 'neutro';
        out.push(mkTeam(label, `Almeno ${k}`, hits, n, expected, opp, est, samples.map(v => v >= k), { ...meta, dir: 'over', k }));
        break;
      }
    }
    // Under: la soglia più probabile con frequenza >= 80% e quota stimata >= minima
    for (let u = max; u >= 0; u--) {
      const hits = samples.filter(v => v <= u).length;
      if (hits / n < 0.7) break;
      const est = estimate(hits, n, 1 - normalAtLeast(expected, sd, u + 1));
      if (est.odds >= minOdds) {
        const margin = Math.max(1, u * 0.15);
        const opp = expected <= u - margin ? 'favorevole' : expected > u ? 'sfavorevole' : 'neutro';
        out.push(mkTeam(label, `Massimo ${u}`, hits, n, expected, opp, est, samples.map(v => v <= u), { ...meta, dir: 'under', k: u }));
        break;
      }
    }
  };
  const mkTeam = (label, line, hits, n, expected, opp, est, series, meta) => {
    const r = hits / n;
    const half = series.length / 2;
    const recent = [...series.slice(0, 5), ...series.slice(half, half + 5)];
    const rel = meta.dir === 'over' ? (expected - meta.k) / Math.max(meta.k, 1) : (meta.k - expected) / Math.max(meta.k, 1);
    let refv = 0;
    if (meta.metric === 'fouls' && ref && ref.grade !== 'medio') refv = (ref.grade === 'alto') === (meta.dir === 'over') ? 1 : -1;
    const sc = scoreTeam({ r, n, recentHits: recent.filter(Boolean).length, recentN: recent.length, opp, rel, ref: meta.metric === 'fouls' && ref ? refv : null });
    return {
      type: 'team', label, line, hits, n, r, expected: r1(expected), opp, level: sc.level, score: sc.score, factors: sc.factors, odds: est.odds, p: est.p, series, ...meta,
      text: `${hits}/${n} nei campioni incrociati. Indice incrociato ${String(r1(expected)).replace(".", ",")}.`,
    };
  };
  for (const m of ['shots', 'sot', 'corners', 'offsides', 'fouls']) {
    for (const [T, O, name, scope] of [[A, B, names.A, 'A'], [B, A, names.B, 'B']]) {
      const samples = [...T.recs.slice(0, 10).map(r => r.own[m] ?? 0), ...O.recs.slice(0, 10).map(r => r.opp[m] ?? 0)];
      const expected = (T.l10.made[m] + O.l10.conc[m]) / 2;
      add(`${TEAM_METRICS[m]} ${name}`, samples, expected, { metric: m, scope, team: name });
    }
  }
  for (const m of ['corners', 'fouls', 'shots', 'sot', 'offsides']) {
    const samples = [...A.recs.slice(0, 10), ...B.recs.slice(0, 10)].map(r => (r.own[m] ?? 0) + (r.opp[m] ?? 0));
    const expected = (A.l10.made[m] + B.l10.conc[m]) / 2 + (B.l10.made[m] + A.l10.conc[m]) / 2;
    add(`${TEAM_METRICS[m]} totali partita`, samples, expected, { metric: m, scope: 'T' });
  }
  return out;
}

// ---------- Giocatori ----------
function playerPool(teamId, fixtures) {
  const withP = fixtures.filter(fx => (fx.players[teamId] || []).length);
  const pool = new Map();
  withP.forEach((fx, idx) => {
    const isHome = fx.home.id === teamId;
    for (const p of fx.players[teamId]) {
      if (!pool.has(p.id)) pool.set(p.id, { id: p.id, name: p.name, photo: p.photo, pos: p.pos, apps: [] });
      pool.get(p.id).apps.push({ ...p, isHome, idx, date: fx.date, oppName: isHome ? fx.away.name : fx.home.name, g: fx.grid?.[teamId]?.[p.id] });
    }
  });
  return { pool: [...pool.values()], teamMatches: withP.length };
}

function titolarita(pl, teamMatches, lineup) {
  if (lineup) return lineup.ids.has(pl.id) ? { label: 'ufficiale', ok: true, s5: 0, last5: 0, official: true } : null;
  const last5 = Math.min(5, teamMatches);
  const s5 = pl.apps.filter(a => a.idx < 5 && !a.sub).length;
  const startedLast = pl.apps.some(a => a.idx === 0 && !a.sub);
  if (last5 >= 4 && s5 >= last5 - 1 && startedLast) return { label: 'molto probabile', ok: true, s5, last5 };
  return { label: 'incerta', ok: false, s5, last5 };
}

// Posizione tipica (reparto più frequente + fascia media) e medie falli da titolare
function typicalPos(pl, lineup) {
  const off = lineup?.grid?.get(pl.id);
  if (off) return off;
  const gs = pl.apps.filter(a => !a.sub && a.g).slice(0, 10).map(a => a.g);
  if (gs.length < 3) return null;
  const cnt = {};
  for (const g of gs) cnt[g.zone] = (cnt[g.zone] || 0) + 1;
  const zone = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
  const lats = gs.filter(g => g.zone === zone).map(g => g.lat);
  return { zone, lat: mean(lats) };
}

export function squad(teamId, fixtures, lineup) {
  const { pool, teamMatches } = playerPool(teamId, fixtures);
  return pool.map(pl => {
    const starts = pl.apps.filter(a => !a.sub).slice(0, 10);
    const tit = titolarita(pl, teamMatches, lineup);
    return {
      id: pl.id, name: pl.name, pos: typicalPos(pl, lineup), ok: !!(tit && tit.ok) && starts.length >= 3,
      fc: mean(starts.map(a => a.foulsC)), fd: mean(starts.map(a => a.foulsD)),
    };
  }).filter(p => p.pos && p.pos.zone !== 'G');
}

const FACING = { F: 'D', D: 'F', M: 'M' };
function directOpponents(pos, oppSquad) {
  if (!pos || pos.zone === 'G') return [];
  const target = FACING[pos.zone], mirror = 1 - pos.lat;
  return oppSquad.filter(o => o.ok && o.pos.zone === target && Math.abs(o.pos.lat - mirror) <= 0.34)
    .sort((a, b) => Math.abs(a.pos.lat - mirror) - Math.abs(b.pos.lat - mirror)).slice(0, 2);
}

function playerSignals(ctx, side) {
  const { fixtures, teamId, oppSum, base, isHomeNext, teamName } = side;
  const { minOdds, lineup, ref, cross, duelBase } = ctx;
  const oppSquad = side.oppSquad || [];
  const own = side.scope, other = side.scope === 'A' ? 'B' : 'A';
  const { pool, teamMatches } = playerPool(teamId, fixtures);
  const main = [], aggressive = [], uncertain = [], profiles = [];

  for (const pl of pool) {
    if (pl.pos === 'G') continue;
    const starts = pl.apps.filter(a => !a.sub).slice(0, 10);
    const n = starts.length;
    if (n < 5) continue;
    const tit = titolarita(pl, teamMatches, lineup);
    if (!tit) continue;
    const games = starts.map(a => ({ date: a.date, opp: a.oppName, home: a.isHome, min: a.min, shots: a.shots, sot: a.sot, foulsC: a.foulsC, foulsD: a.foulsD, offsides: a.offsides }));
    const avgMin = Math.round(mean(starts.map(a => a.min)));
    const myPos = typicalPos(pl, lineup);
    const facing = directOpponents(myPos, oppSquad);
    const prof = { ...pl, tit, n, avgMin, team: teamName, avg: {} };

    for (const [m, def] of Object.entries(PLAYER_MARKETS)) {
      const rawAvg = mean(starts.map(a => a[m]));
      const avg = r1(rawAvg);
      const series = starts.map(a => a[m]).reverse();
      prof.avg[m] = avg;
      const [blk, metric] = def.opp;
      const oppValue = oppSum.l10[blk][metric];
      const opp = gradeOpp(oppValue, base[metric]);
      const venueApps = starts.filter(a => a.isHome === isHomeNext);
      // Indice incrociato pertinente al mercato
      const idxMetric = { shots: 'shots', sot: 'sot', foulsC: 'fouls', foulsD: 'fouls', offsides: 'offsides' }[m];
      const idxVal = m === 'foulsD' ? cross[idxMetric][other] : cross[idxMetric][own];
      const index = gradeOpp(idxVal, base[idxMetric]);
      const refv = (m === 'foulsC' || m === 'foulsD') && ref && ref.grade !== 'medio' ? (ref.grade === 'alto' ? 1 : -1) : null;
      const refUse = (m === 'foulsC' || m === 'foulsD') && ref ? (refv ?? 0) : null;
      // Duello diretto: chi subisce falli contro chi li commette (e viceversa)
      let duel = null, duelInfo = null;
      if ((m === 'foulsD' || m === 'foulsC') && facing.length && duelBase) {
        const key = m === 'foulsD' ? 'fc' : 'fd';
        const v = mean(facing.map(o => o[key])), b = duelBase[key];
        duel = v >= b * 1.2 ? 1 : v <= b * 0.8 ? -1 : 0;
        duelInfo = { names: facing.map(o => o.name), value: r1(v), verb: m === 'foulsD' ? 'commette' : 'subisce' };
      }

      const evals = def.ks.map(k => {
        const hits = starts.filter(a => a[m] >= k).length;
        const f5 = starts.slice(0, 5);
        const h5 = f5.filter(a => a[m] >= k).length;
        const vh = venueApps.filter(a => a[m] >= k).length;
        const r = hits / n;
        const est = estimate(hits, n, poissonAtLeast(rawAvg, k));
        const sc = scorePlayer({ r, n, h5, n5: f5.length, avgMin, venueHits: vh, venueN: venueApps.length, avg: rawAvg, k, opp, index, ref: refUse, duel, official: tit.official });
        return {
          type: 'player', player: { id: pl.id, name: pl.name, photo: pl.photo, pos: pl.pos }, team: teamName,
          market: def.label, mkey: m, k, hits, n, r, h5, n5: f5.length,
          venue: { hits: vh, n: venueApps.length, label: isHomeNext ? 'in casa' : 'in trasferta' },
          avg, avgMin, oppValue, opp, oppText: def.oppText(oppValue), tit, level: sc.level, score: sc.score, factors: sc.factors, odds: est.odds, p: est.p, series, games, idxVal, duelInfo,
        };
      });

      // Soglia prudente: tra le linee giocabili (frequenza >= 70%, quota stimata >= minima) quella col punteggio più alto
      const playable = evals.filter(e => e.r >= 0.7 && e.odds >= minOdds && e.level !== LV.INT);
      const prudent = playable.length ? playable.reduce((b, e) => (e.score > b.score ? e : b)) : null;
      if (prudent) {
        const sig = { ...prudent, text: explain(prudent) };
        if (tit.ok) main.push(sig);
        else if (prudent.score >= 65 && n >= 8) uncertain.push(sig);
      }
      // Soglia aggressiva: prima linea superiore con frequenza >= 60%
      if (tit.ok) {
        const above = evals.filter(e => (!prudent || e.k > prudent.k) && e.k >= 2 && e.r >= 0.6 && n >= 6 && e.opp !== 'sfavorevole' && e.odds >= minOdds);
        if (above.length) {
          const a = above[0];
          aggressive.push({ ...a, kind: 'aggressiva', text: explain(a) });
        }
      }
    }
    profiles.push(prof);
  }
  return { main, aggressive, uncertain, profiles };
}

function explain(s) {
  const v = s.venue.n >= 3 ? ` ${s.venue.hits}/${s.venue.n} ${s.venue.label}.` : '';
  const d = s.duelInfo ? ` Duello: affronta ${s.duelInfo.names.join(' / ')} (${s.duelInfo.verb} ${String(s.duelInfo.value).replace('.', ',')} falli a gara).` : '';
  return `${s.hits}/${s.n} da titolare (${s.h5}/${s.n5} nelle ultime 5). Media ${String(s.avg).replace('.', ',')}.${v} ${s.oppText.replace(/(\d)\.(\d)/, '$1,$2')}.${d} Titolare ${s.tit.label}.`;
}

// ---------- Duelli potenziali ----------
function duels(profA, profB, nameA, nameB) {
  const pick = (attackers, defenders, aTeam, dTeam) => {
    const atk = attackers.filter(p => p.tit.ok && ['F', 'M'].includes(p.pos) && p.avg.foulsD >= 1.3);
    const def = defenders.filter(p => p.tit.ok && ['D', 'M'].includes(p.pos) && p.avg.foulsC >= 1.0);
    const pairs = [];
    for (const a of atk) for (const d of def) {
      pairs.push({ a, d, aTeam, dTeam, score: a.avg.foulsD * d.avg.foulsC });
    }
    pairs.sort((x, y) => y.score - x.score);
    const used = new Set(), out = [];
    for (const p of pairs) {
      if (used.has(p.a.id) || used.has(p.d.id)) continue;
      used.add(p.a.id); used.add(p.d.id); out.push(p);
      if (out.length === 3) break;
    }
    return out;
  };
  return [...pick(profA, profB, nameA, nameB), ...pick(profB, profA, nameB, nameA)];
}

// Duelli reali dalle posizioni in campo (fallback: duels() per ruolo)
function realDuels(sqA, sqB, nameA, nameB) {
  const pick = (atkSq, defSq, aTeam, dTeam) => {
    const out = [];
    for (const a of atkSq.filter(p => p.ok && p.fd >= 1.3)) {
      for (const d of directOpponents(a.pos, defSq)) {
        if (d.fc >= 1.0) out.push({ a: { name: a.name, avg: { foulsD: r1(a.fd) } }, d: { name: d.name, avg: { foulsC: r1(d.fc) } }, aTeam, dTeam, score: a.fd * d.fc, real: true });
      }
    }
    out.sort((x, y) => y.score - x.score);
    return out.slice(0, 3);
  };
  if (!sqA.length || !sqB.length) return null;
  const res = [...pick(sqA, sqB, nameA, nameB), ...pick(sqB, sqA, nameB, nameA)];
  return res.length ? res : null;
}

// ---------- Abbinamenti ----------
function combos(signals) {
  const score = s => s.score;
  const c = signals.filter(s => s.level !== LV.INT).sort((a, b) => score(b) - score(a)).slice(0, 8);
  const pairs = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    const a = c[i], b = c[j];
    if (a.type === 'player' && b.type === 'player' && a.player.id === b.player.id) continue;
    let notes = [];
    let pen = 0;
    if (a.type === 'player' && b.type === 'player' && a.team === b.team && a.mkey === b.mkey) { pen = 15; notes.push('stessa squadra e stesso mercato: eventi correlati'); }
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
export const sigKey = s => s.type === 'player' ? `${s.player.id}-${s.mkey}-${s.k}` : `${s.label}-${s.line}`;

// ---------- Analisi completa ----------
export function analyzeMatch({ fixture, homeFixtures, awayFixtures, minOdds = 1.2, lineup = null, ref = null }) {
  const hId = fixture.teams.home.id, aId = fixture.teams.away.id;
  const names = { A: fixture.teams.home.name, B: fixture.teams.away.name };
  const A = summarize(teamRecords(hId, homeFixtures));
  const B = summarize(teamRecords(aId, awayFixtures));

  const base = {};
  for (const m of Object.keys(TEAM_METRICS)) base[m] = mean([A.l10.made[m], A.l10.conc[m], B.l10.made[m], B.l10.conc[m]]);

  const cross = {};
  for (const m of Object.keys(TEAM_METRICS)) {
    cross[m] = { A: r1((A.l10.made[m] + B.l10.conc[m]) / 2), B: r1((B.l10.made[m] + A.l10.conc[m]) / 2) };
  }

  const sqA = squad(hId, homeFixtures, lineup), sqB = squad(aId, awayFixtures, lineup);
  const okAll = [...sqA, ...sqB].filter(p => p.ok);
  const duelBase = okAll.length >= 10 ? { fc: mean(okAll.map(p => p.fc)), fd: mean(okAll.map(p => p.fd)) } : null;
  const ctx = { A, B, names, minOdds, lineup, ref: ref && ref.status === 'ok' ? ref : null, cross, duelBase };
  const pA = playerSignals(ctx, { fixtures: homeFixtures, teamId: hId, oppSum: B, base, isHomeNext: true, teamName: names.A, scope: 'A', oppSquad: sqB });
  const pB = playerSignals(ctx, { fixtures: awayFixtures, teamId: aId, oppSum: A, base, isHomeNext: false, teamName: names.B, scope: 'B', oppSquad: sqA });

  const sortSig = (x, y) => y.score - x.score || LEVEL_W[y.level] - LEVEL_W[x.level] || y.r - x.r;
  const main = [...pA.main, ...pB.main].sort(sortSig);
  const aggressive = [...pA.aggressive, ...pB.aggressive].sort(sortSig);
  const uncertain = [...pA.uncertain, ...pB.uncertain].sort(sortSig);
  const team = teamMarkets(ctx).sort(sortSig);

  const warnings = [];
  if (A.recs.length < 8) warnings.push(`${names.A}: solo ${A.recs.length} partite con statistiche disponibili.`);
  if (B.recs.length < 8) warnings.push(`${names.B}: solo ${B.recs.length} partite con statistiche disponibili.`);

  return {
    names, A, B, cross, main, aggressive, uncertain, team,
    duels: realDuels(sqA, sqB, names.A, names.B) || duels(pA.profiles, pB.profiles, names.A, names.B),
    combos: combos([...main, ...team]),
    warnings,
  };
}
