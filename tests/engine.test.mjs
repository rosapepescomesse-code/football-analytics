// Test dei calcoli con valori noti. Avvio: node tests/engine.test.mjs (Node 18+). Nessuna dipendenza.
import assert from 'node:assert/strict';
import { priceInfo, classifyFb, valueClass, checkApiOdds, wilson, roiCI, scoreSet, calibrationBins, rankW } from '../value.js';
import { nbAtLeast, poissonAtLeast } from '../prob.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);

t('quota giusta, valore atteso, margine, edge', () => {
  const r = priceInfo({ p: 0.6, pLow: 0.55, odds: 1.9, oddsOther: 1.9 });
  near(r.fair, 1 / 0.6); near(r.ev, 0.6 * 1.9 - 1); near(r.evLow, 0.55 * 1.9 - 1);
  near(r.pMkt, 0.5); near(r.margin, 2 / 1.9 - 1); near(r.edge, 0.1); near(r.implied, 1 / 1.9);
  const nq = priceInfo({ p: 0.6, pLow: 0.55, odds: null });
  assert.equal(nq.ev, null); assert.equal(nq.edge, null); // senza quota nessun valore atteso
});
t('Poisson e binomiale negativa', () => {
  near(poissonAtLeast(1, 1), 1 - Math.exp(-1));
  near(nbAtLeast(1.82, 1.2, 1), 0.810, 2e-3);       // valore verificato a mano: (r/(r+μ))^r con r = μ/(φ−1)
  assert.ok(nbAtLeast(1.5, 1.4, 1) < poissonAtLeast(1.5, 1)); // più variabilità → più zeri
});
t('intervallo di Wilson', () => { const w = wilson(60, 100); near(w.lo, 0.502, 2e-3); near(w.hi, 0.691, 2e-3); });
t('ROI e Brier', () => {
  const rows = [{ p: 0.6, y: 1, odds: 2 }, { p: 0.6, y: 0, odds: 2 }, { p: 0.6, y: 1, odds: 2 }];
  const s = scoreSet(rows); near(s.roi, (1 - 1 + 1) / 3); near(s.brier, (0.16 + 0.36 + 0.16) / 3);
  assert.ok(roiCI(rows).lo < s.roi && roiCI(rows).hi > s.roi);
  assert.equal(calibrationBins(rows)[0].n, 3);
});
t('classi: senza quota solo Candidato', () => {
  const c = classifyFb({ p: 0.7, rel: 0.8, cons: [], fair: 1.43, win: { h10: 9, n10: 10 } });
  assert.equal(c.level, 'Candidato'); assert.equal(c.stat, 'A');
});
t('classi di valore', () => {
  const base = { rel: 0.8, minor: 0, stat: 'A', top: 'Fortissimo', mid: 'Molto forte' };
  assert.equal(valueClass({ ...base, ev: 0.1, evLow: 0.04, edge: 0.06 }).level, 'Fortissimo');
  assert.equal(valueClass({ ...base, ev: 0.06, evLow: 0.02, edge: 0.03 }).level, 'Molto forte');
  assert.equal(valueClass({ ...base, ev: 0.035, evLow: 0 }).level, 'Forte');
  assert.equal(valueClass({ ...base, ev: 0.01, evLow: -0.05 }).level, 'Interessante');
  assert.equal(valueClass({ ...base, ev: -0.05, evLow: -0.1 }).level, 'Da evitare');
  assert.equal(valueClass({ ...base, ev: 0.1, evLow: 0.04, edge: 0.06, cap: 'Forte' }).level, 'Forte'); // titolarità incerta
  assert.equal(valueClass({ ...base, stat: 'C', ev: 0.1, evLow: 0.04, edge: 0.06 }).level, 'Forte');    // dati deboli: niente classi alte
});
t('ordinamento: candidato A sopra Interessante, sotto Forte', () => {
  assert.ok(rankW({ level: 'Candidato', stat: 'A' }) > rankW({ level: 'Interessante' }));
  assert.ok(rankW({ level: 'Forte' }) > rankW({ level: 'Candidato', stat: 'A' }));
});
t('quote API incoerenti scartate', () => {
  assert.equal(checkApiOdds(0.93, 2, 2).ok, false);     // senza margine
  assert.equal(checkApiOdds(0.93, 2, null).ok, false);  // lontanissima dalla stima
  assert.equal(checkApiOdds(0.58, 1.85, 1.95).ok, true);
});
console.log(`\n${n} gruppi di test superati`);
