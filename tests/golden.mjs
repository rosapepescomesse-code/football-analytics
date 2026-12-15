// Test di regressione del motore: stessi input simulati → stesse uscite.
//   node tests/golden.mjs            confronta con tests/golden.json
//   node tests/golden.mjs --update   riscrive tests/golden.json (solo dopo un cambiamento VOLUTO, documentato)
// Confronta classe, grado, probabilità, quota giusta, valore atteso e affidabilità di ogni selezione.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { analyzeMatch, parseOdds, gridFromLineups } from '../analysis.js';
import { analyzeNba } from '../nba-analysis.js';
import { footballWorld, nbaWorld, ODDS_RAW } from './fixtures.mjs';

const FILE = new URL('./golden.json', import.meta.url);
const NOW = Date.parse('2026-12-15T12:00:00Z');
const r = (v, d = 4) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const digest = s => ({ key: s.key, level: s.level, stat: s.stat ?? null, line: s.line ?? null, p: r(s.p), fair: r(s.fair, 2), odds: r(s.odds, 2), ev: r(s.ev), rel: r(s.rel, 3) });
const fbDigest = res => ({
  top10: res.top10.map(digest), visible: res.visible.length, value: res.value.map(digest), avoid: res.avoid.length,
  goals: (res.goals?.sels || []).map(digest), cards: (res.cards || []).slice(0, 5).map(digest), warnings: res.warnings.length,
});
const nbDigest = res => ({ top10: (res.top10 || []).map(digest), visible: (res.visible || []).length, warnings: (res.warnings || []).length });

export function runScenarios() {
  const W = footballWorld();
  const base = { fixture: W.next, homeFixtures: W.homeFixtures, awayFixtures: W.awayFixtures, now: NOW, minFair: 1.3 };
  const g = gridFromLineups(W.rawNextLineups);
  const lineup = { ids: new Set(W.rawNextLineups.flatMap(t => t.startXI.map(x => x.player.id))), grid: new Map(Object.values(g).flatMap(t => Object.entries(t)).map(([id, p]) => [Number(id), p])), teams: new Set([1, 2]), source: 'api' };
  const ref = { status: 'ok', name: 'Arbitro', n: 12, avg: 27.5, base: 24, grade: 'alto', pct: 15, cardsAvg: 5.2, cardsBase: 4.4, cardsGrade: 'alto' };
  const f1 = analyzeMatch(base);
  const uo = new Map(f1.top10.slice(0, 3).map((s, i) => [s.key, [1.6, 1.25, 1.45][i]]));
  const N = nbaWorld();
  const n1 = analyzeNba({ ...N, now: NOW, minOdds: 1.3 });
  return {
    'calcio · base': fbDigest(f1),
    'calcio · quote API': fbDigest(analyzeMatch({ ...base, odds: parseOdds(ODDS_RAW) })),
    'calcio · formazioni ufficiali + arbitro': fbDigest(analyzeMatch({ ...base, lineup, ref })),
    'calcio · quote inserite': fbDigest(analyzeMatch({ ...base, userOdds: uo })),
    'calcio · quota minima 1,60': fbDigest(analyzeMatch({ ...base, minFair: 1.6 })),
    'nba · base': nbDigest(n1),
    'nba · quote inserite': nbDigest(analyzeNba({ ...N, now: NOW, minOdds: 1.3, userOdds: new Map((n1.top10 || []).slice(0, 2).map(s => [s.key, 1.7])) })),
  };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const out = runScenarios();
  if (process.argv.includes('--update') || !existsSync(FILE)) {
    writeFileSync(FILE, JSON.stringify(out, null, 1));
    const n = Object.values(out).reduce((t, s) => t + s.top10.length, 0);
    console.log(`golden.json scritto: ${Object.keys(out).length} scenari, ${n} selezioni in classifica`);
  } else {
    const exp = JSON.parse(readFileSync(FILE, 'utf8'));
    let diffs = 0;
    for (const [name, sc] of Object.entries(exp)) {
      const a = JSON.stringify(sc), b = JSON.stringify(out[name]);
      if (a !== b) {
        diffs++;
        console.log(`✗ ${name}`);
        const E = sc.top10, G = out[name]?.top10 || [];
        for (let i = 0; i < Math.max(E.length, G.length); i++) if (JSON.stringify(E[i]) !== JSON.stringify(G[i])) { console.log('   atteso ', JSON.stringify(E[i])); console.log('   ottenuto', JSON.stringify(G[i])); if (i > 4) break; }
      } else console.log(`✓ ${name}`);
    }
    if (diffs) { console.log(`\n${diffs} scenari diversi dalla versione di riferimento`); process.exit(1); }
    console.log('\nNessuna differenza: le uscite del motore sono identiche alla versione di riferimento');
  }
}
