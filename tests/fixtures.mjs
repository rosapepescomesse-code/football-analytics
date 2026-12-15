// Dati SIMULATI e deterministici per i test (mai usati dal sito).
// Stesso seme → stessi numeri: servono a confrontare due versioni del motore sugli stessi input.
import { compactFixture } from '../analysis.js';
import { compactStats } from '../nba-analysis.js';

export function rng(seed = 11) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const pois = l => { let L = Math.exp(-l), k = 0, p = 1; do { k++; p *= rnd(); } while (p > L); return k - 1; };
  return { rnd, pois };
}

// ---------------- Calcio (formato grezzo API-Football → compactFixture) ----------------
const SHAPE = [['G', 1], ['D', 4], ['M', 3], ['F', 3]];
export function footballWorld(seed = 11) {
  const { rnd, pois } = rng(seed);
  const squad = (tid, prof = {}) => {
    const out = []; let j = 0;
    SHAPE.forEach(([z, c], r) => { for (let k = 1; k <= c; k++) { const i = j++; out.push({ id: tid * 100 + i, name: `G${tid}-${i}`, z, row: r + 1, col: k,
      rates: { shots: z === 'F' ? 2.3 : z === 'M' ? 1 : 0.45, sot: z === 'F' ? 0.9 : 0.3, foulsC: z === 'D' ? 1.05 : z === 'M' ? 1.3 : 0.9, foulsD: z === 'F' ? 1.4 : z === 'M' ? 1.2 : 0.6, offsides: z === 'F' ? 0.5 : 0.05, drib: z === 'F' ? 2 : 0.5, ycard: 0.17, ...(prof[i] || {}) } }); } });
    return out;
  };
  const LG = { id: 135, name: 'Serie A', country: 'Italy', season: 2026, logo: '', round: 'Regular Season - 15' };
  const team = id => ({ id, name: `Squadra ${id}`, logo: '' });
  const fx = (id, date, h, a, sh, sa, st = 'FT') => {
    const statistics = [], players = [], lineups = [], gl = {};
    for (const [tid, sq] of [[h, sh], [a, sa]]) {
      const ps = sq.map(p => {
        const r = p.rates, min = 78 + Math.round(rnd() * 12), s = {};
        for (const k of ['shots', 'sot', 'foulsC', 'foulsD', 'offsides', 'drib']) s[k] = pois(r[k] * min / 90);
        s.sot = Math.min(s.sot, s.shots);
        return { player: { id: p.id, name: p.name, photo: '' }, _s: s, statistics: [{ games: { minutes: min, position: p.z, substitute: false, rating: '6.9' }, shots: { total: s.shots || null, on: s.sot || null },
          fouls: { committed: s.foulsC || null, drawn: s.foulsD || null }, offsides: s.offsides || null, cards: { yellow: rnd() < r.ycard ? 1 : 0, red: 0 },
          dribbles: { attempts: s.drib || null, success: null }, tackles: { total: pois(1.5) || null }, duels: { total: pois(9), won: pois(4) }, goals: { total: null, assists: null }, passes: { key: pois(1) } }] };
      });
      players.push({ team: { id: tid }, players: ps });
      lineups.push({ team: { id: tid }, formation: '4-3-3', startXI: sq.map(p => ({ player: { id: p.id, name: p.name, grid: `${p.row}:${p.col}` } })) });
      const sum = k => ps.reduce((t, p) => t + p._s[k], 0);
      gl[tid] = pois(sum('sot') * 0.3);
      statistics.push({ team: { id: tid }, statistics: [{ type: 'Total Shots', value: sum('shots') + pois(2) }, { type: 'Shots on Goal', value: sum('sot') }, { type: 'Fouls', value: sum('foulsC') + pois(1) },
        { type: 'Corner Kicks', value: pois(5) }, { type: 'Offsides', value: sum('offsides') }, { type: 'Yellow Cards', value: pois(2) }, { type: 'Red Cards', value: null },
        { type: 'Ball Possession', value: `${40 + Math.round(rnd() * 20)}%` }, { type: 'expected_goals', value: (rnd() * 2.4).toFixed(2) }, { type: 'Blocked Shots', value: pois(3) }, { type: 'Shots insidebox', value: pois(8) }] });
    }
    const done = st === 'FT';
    return { fixture: { id, date, referee: 'D. Doveri, Italy', status: { short: st }, venue: { name: 'Stadio' } }, league: LG, teams: { home: { ...team(h), winner: null }, away: { ...team(a), winner: null } },
      goals: done ? { home: gl[h], away: gl[a] } : { home: null, away: null },
      score: { fulltime: done ? { home: gl[h], away: gl[a] } : { home: null, away: null }, halftime: done ? { home: Math.min(gl[h], 1), away: 0 } : { home: null, away: null } },
      statistics: done ? statistics : [], players: done ? players : [], lineups };
  };
  const SQ = { 1: squad(1, { 1: { foulsC: 1.6 }, 6: { foulsC: 2 } }), 2: squad(2, { 10: { foulsD: 2.4, drib: 3.6 }, 9: { shots: 3.6, sot: 1.4 } }) };
  const raw = { 1: [], 2: [] };
  let id = 1000;
  const T0 = Date.parse('2026-12-14T18:00:00Z');
  for (let i = 1; i <= 16; i++) for (const t of [1, 2]) {
    const opp = 20 + ((t * 7 + i) % 18); SQ[opp] ||= squad(opp);
    const date = new Date(T0 - i * 4 * 86400e3).toISOString().replace('.000Z', '+00:00');
    raw[t].push(i % 2 ? fx(id++, date, opp, t, SQ[opp], SQ[t]) : fx(id++, date, t, opp, SQ[t], SQ[opp]));
  }
  const next = fx(9990, '2026-12-15T19:45:00+00:00', 1, 2, SQ[1], SQ[2], 'NS');
  return { next, homeFixtures: raw[1].map(compactFixture), awayFixtures: raw[2].map(compactFixture), rawNextLineups: next.lineups };
}

// Quote nel formato già interpretato da parseOdds (mercati di squadra e gol)
export const ODDS_RAW = [{ bookmakers: [{ id: 8, name: 'Bet365', bets: [
  { name: 'Match Winner', values: [{ value: 'Home', odd: '1.95' }, { value: 'Draw', odd: '3.50' }, { value: 'Away', odd: '3.90' }] },
  { name: 'Goals Over/Under', values: [{ value: 'Over 2.5', odd: '1.85' }, { value: 'Under 2.5', odd: '1.95' }] },
  { name: 'Both Teams Score', values: [{ value: 'Yes', odd: '1.80' }, { value: 'No', odd: '2.00' }] },
  { name: 'Corners Over Under', values: [{ value: 'Over 9.5', odd: '1.90' }, { value: 'Under 9.5', odd: '1.90' }, { value: 'Over 8.5', odd: '1.62' }, { value: 'Under 8.5', odd: '2.25' }] },
] }] }];

// ---------------- NBA (righe grezze API-NBA → compactStats) ----------------
export function nbaWorld(seed = 7) {
  const { rnd, pois } = rng(seed);
  const POS = ['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F', 'C', 'G'];
  const BASE = { PG: [18, 4, 7, 2], SG: [16, 4, 3, 2.4], SF: [14, 6, 3, 1.8], PF: [13, 8, 2.5, 1], C: [12, 10, 2, 0.3], G: [9, 3, 3, 1.2], F: [8, 5, 1.5, 0.8] };
  const roster = tid => POS.map((p, i) => ({ id: tid * 100 + i, first: `N${tid}`, last: `P${i}`, pos: p, min: i < 5 ? 32 : 18 }));
  const R = {};
  const rows = (g, tid, home) => (R[tid] ||= roster(tid)).map(pl => {
    const [pt, rb, as, tp] = BASE[pl.pos], f = (pl.min + (rnd() - 0.5) * 6) / 32;
    const fga = pois(pt * 0.8 * f), fgm = Math.min(fga, pois(pt * 0.37 * f)), tpa = pois(tp * 2.7 * f), tpm = Math.min(tpa, pois(tp * f)), fta = pois(3 * f), ftm = Math.min(fta, pois(2.4 * f));
    return { player: { id: pl.id, firstname: pl.first, lastname: pl.last }, game: { id: g.id }, team: { id: tid }, pos: pl.pos, min: `${Math.round(pl.min * f)}:00`,
      points: 2 * (fgm - tpm) + 3 * tpm + ftm, totReb: pois(rb * f), offReb: pois(rb * 0.25 * f), defReb: pois(rb * 0.75 * f), assists: pois(as * f), tpm, tpa, fgm, fga, ftm, fta,
      steals: pois(1 * f), blocks: pois(0.6 * f), turnovers: pois(1.8 * f), pFouls: pois(2.2 * f), plusMinus: Math.round((rnd() - 0.5) * 20) };
  });
  const T0 = Date.parse('2026-12-14T01:00:00Z');
  const mk = (id, i, h, v) => ({ id, date: new Date(T0 - i * 2 * 86400e3).toISOString(), status: { short: 3, long: 'Finished' }, teams: { home: { id: h, name: `Team ${h}` }, visitors: { id: v, name: `Team ${v}` } } });
  const out = { homeGames: [], awayGames: [], homeStats: [], awayStats: [], homeOppRows: [], awayOppRows: [] };
  let gid = 500;
  for (let i = 1; i <= 15; i++) for (const [t, k] of [[1, 'home'], [2, 'away']]) {
    const opp = 10 + ((t * 5 + i) % 12), g = i % 2 ? mk(gid++, i, t, opp) : mk(gid++, i, opp, t);
    out[k + 'Games'].push(g);
    out[k + 'Stats'].push(...compactStats(rows(g, t)));
    out[k + 'OppRows'].push(...compactStats(rows(g, opp)));
  }
  const game = { id: 999, date: '2026-12-16T01:00:00Z', status: { short: 1 }, teams: { home: { id: 1, name: 'Team 1' }, visitors: { id: 2, name: 'Team 2' } } };
  return { game, ...out, homeSeasonGames: out.homeGames, awaySeasonGames: out.awayGames };
}
