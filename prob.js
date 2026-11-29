// Stima di probabilità e "quota stimata" per un segnale.
// Mescola la frequenza osservata (corretta per campioni piccoli) con un modello
// statistico sulla media del giocatore/squadra. È una STIMA, non la quota reale.

export const MARGIN = 0.93; // i bookmaker pagano circa il 7% in meno della quota "equa"

export function poissonAtLeast(lambda, k) {
  if (k <= 0) return 1;
  if (lambda <= 0) return 0;
  let cdf = 0, term = Math.exp(-lambda);
  for (let i = 0; i < k; i++) { cdf += term; term *= lambda / (i + 1); }
  return Math.max(0, 1 - cdf);
}

function erf(x) {
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const Phi = z => 0.5 * (1 + erf(z / Math.SQRT2));

// P(X >= k) per valori interi, approssimazione normale con correzione di continuità
export function normalAtLeast(mean, sd, k) {
  return 1 - Phi((k - 0.5 - mean) / Math.max(sd, 0.75));
}

export const sdOf = a => {
  if (a.length < 2) return 0;
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

export function estimate(hits, n, pModel) {
  const pEmp = (hits + 1) / (n + 2);
  const p = Math.min(0.99, Math.max(0.01, 0.5 * pEmp + 0.5 * pModel));
  return { p, odds: Math.round((MARGIN / p) * 100) / 100 };
}

// Binomiale negativa: come la Poisson ma con più variabilità (phi = varianza/media > 1).
// Nel calcio tiri e falli dei giocatori sono "sovradispersi": la Poisson sovrastima P(1+) e sottostima gli 0.
export function nbAtLeast(mu, phi, k) {
  if (k <= 0) return 1;
  if (!(mu > 0)) return 0;
  if (!(phi > 1.02)) return poissonAtLeast(mu, k);
  const r = mu / (phi - 1), q = mu / (r + mu);
  let p = Math.pow(r / (r + mu), r), cdf = 0;
  for (let x = 0; x < k; x++) { cdf += p; p *= (x + r) / (x + 1) * q; }
  return Math.max(0, Math.min(1, 1 - cdf));
}
