// Punteggio 0-100 e livelli (Top / Forte / Buona / Interessante).
// Base statistica (frequenza, forma, minuti, campo, margine, campione) + fattori di contesto
// (avversario, indice incrociato, arbitro). Più fattori favorevoli insieme = bonus convergenza;
// un fattore contrario impedisce il Top, due fattori contrari limitano a Buona.

export const LV = { TOP: 'Top', F: 'Forte', B: 'Buona', INT: 'Interessante' };
export const LEVEL_W = { Top: 4, 'Molto forte': 4, Forte: 3, Buona: 2, Interessante: 1 };

const CTX_PTS = {
  opp: { good: 8, bad: -10 },
  index: { good: 6, bad: -6 },
  ref: { good: 6, bad: -8 },
  duel: { good: 6, bad: -8 },
  min: { good: 6, bad: -10 },
  h2h: { good: 4, bad: -6 },
};

function finish(base, factors, official) {
  const good = factors.filter(f => f.v > 0).length;
  const bad = factors.filter(f => f.v < 0).length;
  let score = base;
  for (const f of factors) if (f.v) score += CTX_PTS[f.key][f.v > 0 ? 'good' : 'bad'];
  if (good >= 3) score += 10; else if (good === 2) score += 6;
  if (official) score += 3;
  score = Math.max(0, Math.min(100, Math.round(score)));
  let level = score >= 80 ? LV.TOP : score >= 65 ? LV.F : score >= 50 ? LV.B : LV.INT;
  if (level === LV.TOP && (bad > 0 || good === 0)) level = LV.F;
  if (bad >= 2 && (level === LV.TOP || level === LV.F)) level = LV.B;
  return { score, level, factors, good, bad };
}

const grade = v => (v === 'favorevole' ? 1 : v === 'sfavorevole' ? -1 : 0);

export function scorePlayer({ r, n, h5, n5, avgMin, venueHits, venueN, avg, k, opp, index, ref, duel, minProj, h2h, official }) {
  const freq = r >= 1 ? 35 : r >= 0.9 ? 30 : r >= 0.8 ? 24 : r >= 0.7 ? 16 : r >= 0.6 ? 8 : 0;
  const f5 = n5 ? h5 / n5 : 0;
  const form = f5 >= 1 ? 15 : f5 >= 0.8 ? 10 : f5 >= 0.6 ? 4 : 0;
  const mins = avgMin >= 80 ? 10 : avgMin >= 70 ? 7 : avgMin >= 60 ? 3 : 0;
  const vr = venueN ? venueHits / venueN : 0;
  const venue = venueN < 3 ? 5 : vr >= r ? 10 : vr >= 0.75 ? 6 : 0;
  const d = avg - k;
  const margin = d >= 1 ? 10 : d >= 0.5 ? 6 : d >= 0 ? 3 : 0;
  const sample = n >= 10 ? 5 : n >= 8 ? 3 : 0;
  const factors = [];
  if (opp !== 'n.d.') factors.push({ key: 'opp', label: 'Avversario', v: grade(opp) });
  if (index) factors.push({ key: 'index', label: 'Indice', v: grade(index) });
  if (ref != null) factors.push({ key: 'ref', label: 'Arbitro', v: ref });
  if (h2h != null) factors.push({ key: 'h2h', label: 'Precedenti', v: h2h });
  if (minProj != null) factors.push({ key: 'min', label: 'Minuti', v: minProj });
  if (duel != null) factors.push({ key: 'duel', label: 'Duello', v: duel });
  return finish(freq + form + mins + venue + margin + sample, factors, official);
}

// NBA: i minuti hanno un'altra scala (una partita dura 48')
export const nbaMinutes = m => (m >= 34 ? 80 : m >= 30 ? 70 : m >= 26 ? 60 : 0);

export function scoreTeam({ r, n, recentHits, recentN, opp, rel, ref, h2h }) {
  const freq = r >= 0.9 ? 40 : r >= 0.85 ? 35 : r >= 0.8 ? 29 : r >= 0.75 ? 22 : r >= 0.7 ? 15 : 0;
  const rr = recentN ? recentHits / recentN : 0;
  const recent = rr >= 1 ? 15 : rr >= 0.9 ? 12 : rr >= 0.8 ? 9 : rr >= 0.7 ? 5 : 0;
  const margin = rel >= 0.15 ? 10 : rel >= 0.08 ? 6 : rel >= 0 ? 2 : 0;
  const sample = n >= 20 ? 5 : n >= 16 ? 3 : 0;
  const factors = [{ key: 'index', label: 'Indice', v: grade(opp) }];
  if (ref) factors.push({ key: 'ref', label: 'Arbitro', v: ref });
  if (h2h != null) factors.push({ key: 'h2h', label: 'Precedenti', v: h2h });
  // per i mercati di squadra l'indice pesa di più: è l'unico fattore di contesto
  const base = freq + recent + margin + sample + (grade(opp) > 0 ? 9 : grade(opp) < 0 ? -4 : 0);
  return finish(base, factors, false);
}

export const factorChips = s => (s.factors || []).map(f =>
  `<span class="fchip ${f.v > 0 ? 'good' : f.v < 0 ? 'bad' : 'neu'}">${f.v > 0 ? '✓' : f.v < 0 ? '✗' : '–'} ${f.label}</span>`).join('');
