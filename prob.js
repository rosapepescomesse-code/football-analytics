// Matematica condivisa (calcio e NBA): distribuzioni, intervalli, copula per le doppie, generatori casuali.
// Nessun numero viene inventato: queste funzioni trasformano medie e dispersioni stimate dai dati in probabilità.

export const MARGIN = 0.93; // compatibilità con le versioni precedenti

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const logit = p => Math.log(p / (1 - p));
export const sigmoid = x => 1 / (1 + Math.exp(-x));

// ---------- Poisson / binomiale negativa ----------
export function poissonAtLeast(lambda, k) {
  if (k <= 0) return 1;
  if (lambda <= 0) return 0;
  let cdf = 0, term = Math.exp(-lambda);
  for (let i = 0; i < k; i++) { cdf += term; term *= lambda / (i + 1); }
  return Math.max(0, 1 - cdf);
}

// Binomiale negativa con media mu e phi = varianza/media (phi = 1 → Poisson).
// Equivale a una Poisson composta (gli eventi arrivano a grappoli: tipico di corner, tiri, falli).
export function nbAtLeast(mu, phi, k) {
  if (k <= 0) return 1;
  if (!(mu > 0)) return 0;
  if (!(phi > 1.02)) return poissonAtLeast(mu, k);
  const r = mu / (phi - 1), q = mu / (r + mu);
  let p = Math.pow(r / (r + mu), r), cdf = 0;
  for (let x = 0; x < k; x++) { cdf += p; p *= (x + r) / (x + 1) * q; }
  return clamp(1 - cdf, 0, 1);
}
export const nbAtMost = (mu, phi, k) => (k < 0 ? 0 : 1 - nbAtLeast(mu, phi, k + 1));
export function nbPmf(mu, phi, max) {
  const out = new Array(max + 1).fill(0);
  if (!(mu > 0)) { out[0] = 1; return out; }
  if (!(phi > 1.02)) {
    let t = Math.exp(-mu);
    for (let x = 0; x <= max; x++) { out[x] = t; t *= mu / (x + 1); }
    return out;
  }
  const r = mu / (phi - 1), q = mu / (r + mu);
  let p = Math.pow(r / (r + mu), r);
  for (let x = 0; x <= max; x++) { out[x] = p; p *= (x + r) / (x + 1) * q; }
  return out;
}
export function nbQuantile(mu, phi, q) {
  const pm = nbPmf(mu, phi, Math.ceil(mu * 6 + 30));
  let c = 0;
  for (let x = 0; x < pm.length; x++) { c += pm[x]; if (c >= q) return x; }
  return pm.length;
}
// Mediana veloce (senza ricalcolare la pmf ogni volta)
export function nbMedian(mu, phi) {
  const pm = nbPmf(mu, phi, Math.ceil(mu * 4 + 20));
  let c = 0;
  for (let x = 0; x < pm.length; x++) { c += pm[x]; if (c >= 0.5) return x; }
  return Math.round(mu);
}

// ---------- Normale ----------
function erf(x) {
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
export const Phi = z => 0.5 * (1 + erf(z / Math.SQRT2));
export const phiPdf = z => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
// Inversa della normale (algoritmo di Acklam)
export function PhiInv(p) {
  p = clamp(p, 1e-12, 1 - 1e-12);
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const pl = 0.02425, ph = 1 - pl;
  let q, r;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > ph) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  q = p - 0.5; r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// P(X >= k) per valori interi, approssimazione normale con correzione di continuità
export function normalAtLeast(mean, sd, k) {
  return 1 - Phi((k - 0.5 - mean) / Math.max(sd, 0.75));
}
export const sdOf = a => {
  if (a.length < 2) return 0;
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
export const meanOf = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export function medianOf(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Compatibilità (vecchio motore NBA)
export function estimate(hits, n, pModel) {
  const pEmp = (hits + 1) / (n + 2);
  const p = clamp(0.5 * pEmp + 0.5 * pModel, 0.01, 0.99);
  return { p, odds: Math.round((MARGIN / p) * 100) / 100 };
}

// ---------- Normale bivariata e probabilità congiunta (copula gaussiana) ----------
// P(X < h, Y < k) con correlazione rho: integrazione numerica di φ(x)·Φ((k − ρx)/√(1−ρ²)).
export function bvn(h, k, rho) {
  if (Math.abs(rho) < 1e-9) return Phi(h) * Phi(k);
  rho = clamp(rho, -0.995, 0.995);
  const s = Math.sqrt(1 - rho * rho);
  const lo = -8.5, hi = Math.min(h, 8.5);
  if (hi <= lo) return 0;
  const n = 240, step = (hi - lo) / n;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const x = lo + i * step;
    const w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2;
    sum += w * phiPdf(x) * Phi((k - rho * x) / s);
  }
  return clamp(sum * step / 3, 0, 1);
}
// Probabilità che due eventi (prob. p1 e p2) si verifichino insieme, con correlazione rho tra i due scenari
export function jointProb(p1, p2, rho) {
  if (!(p1 > 0) || !(p2 > 0)) return 0;
  return clamp(bvn(PhiInv(p1), PhiInv(p2), rho), 0, Math.min(p1, p2));
}

// ---------- Generatori casuali (riproducibili) ----------
export function rng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hashSeed = (...parts) => {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
export function randNormal(r) {
  let u = 0, v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function randGamma(r, shape) {
  if (shape < 1) { const g = randGamma(r, shape + 1); return g * Math.pow(r() || 1e-12, 1 / shape); }
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { x = randNormal(r); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = r();
    if (u < 1 - 0.0331 * x ** 4) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
export function randPoisson(r, lam) {
  if (!(lam > 0)) return 0;
  if (lam < 40) {
    const L = Math.exp(-lam);
    let k = 0, p = 1;
    do { k++; p *= r(); } while (p > L);
    return k - 1;
  }
  return Math.max(0, Math.round(lam + Math.sqrt(lam) * randNormal(r)));
}
export function randNB(r, mu, phi) {
  if (!(mu > 0)) return 0;
  if (!(phi > 1.02)) return randPoisson(r, mu);
  const shape = mu / (phi - 1);
  return randPoisson(r, randGamma(r, shape) * (phi - 1));
}
export function randBinom(r, n, p) {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  if (n < 60) { let k = 0; for (let i = 0; i < n; i++) if (r() < p) k++; return k; }
  return clamp(Math.round(n * p + Math.sqrt(n * p * (1 - p)) * randNormal(r)), 0, n);
}
export function randBeta(r, a, b) {
  const x = randGamma(r, a), y = randGamma(r, b);
  return x / (x + y);
}
