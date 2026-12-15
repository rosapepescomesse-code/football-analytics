// Calcio · modelli statistici, uno per famiglia di mercato.
//
// STATISTICHE DI SQUADRA (tiri, tiri in porta, corner, falli, fuorigioco, cartellini)
//   Modello moltiplicativo produzione × concessione (Maher), non la media aritmetica:
//     μ(T contro O) = g(Δ) · a_T · d_O / B
//   a_T = quanto produce T contro un avversario di pari livello, d_O = quanto concede O a un pari livello,
//   B = media tra squadre pari, g(Δ) = 10^(Δ/D) effetto della differenza di forza Δ (Elo, campo incluso).
//   Ogni partita passata viene prima "riportata" a un avversario di pari livello con il suo Δ:
//   così i corner concessi dall'Hertha contro squadre di 2. Bundesliga non valgono come quelli contro il Bayern.
//   a e d sono stimati con pesi decrescenti (recenti contano di più) e "ristretti" verso B (bayesiano:
//   pochi dati → stima prudente). Correttivo casa/trasferta 75/25 come nel manuale (verificabile col backtest).
//   Corner e tiri in porta hanno anche un secondo canale tattico (tiri × corner-per-tiro dello stile delle due
//   squadre; tiri × precisione), combinato al primo (ensemble).
//   Distribuzione: binomiale negativa (= Poisson composta) + incertezza della stima della media.
//
// GOL: Dixon-Coles (Poisson con correzione dei punteggi bassi) su gol + xG (o tiri in porta) normalizzati per livello,
//   eventualmente combinato con il mercato (1X2 e Under/Over 2,5 di Bet365).
import { clamp, nbAtLeast, meanOf } from './prob.js';
import { HFA } from './fb-strength.js';

export const METRICS = ['shots', 'sot', 'corners', 'fouls', 'offsides', 'cards'];
export const DEFAULT_PARAMS = {
  D: { shots: 1600, sot: 1500, corners: 1500, fouls: -8000, offsides: 2500, cards: -5000, goals: 1450 },
  k: { shots: 3, sot: 4, corners: 5, fouls: 3, offsides: 6, cards: 6, goals: 8 },
  phi0: { shots: 1.3, sot: 1.25, corners: 1.35, fouls: 1.2, offsides: 1.45, cards: 1.25 },
  venueW: { shots: 0.25, sot: 0.25, corners: 0.25, fouls: 0.15, offsides: 0.15, cards: 0.15, goals: 0.25 },
  decay: 0.92, marketW: 0.5, channelW: { corners: 0.4, sot: 0.35 }, rho: -0.08, hfa: HFA,
};
export function mergeParams(p) {
  const d = DEFAULT_PARAMS;
  if (!p) return d;
  return {
    ...d, ...p,
    D: { ...d.D, ...(p.D || {}) }, k: { ...d.k, ...(p.k || {}) }, phi0: { ...d.phi0, ...(p.phi0 || {}) },
    venueW: { ...d.venueW, ...(p.venueW || {}) }, channelW: { ...d.channelW, ...(p.channelW || {}) },
  };
}

const gOf = (delta, D) => (delta == null || !D ? 1 : Math.pow(10, delta / D));

// Partite di una squadra con Δ (forza squadra − forza avversario ± campo) e peso
export function teamSample(teamId, fixtures, ratings, params, coachStart = null) {
  const R = teamId === ratings.A?.id ? ratings.A.R : teamId === ratings.B?.id ? ratings.B.R : null;
  const out = [];
  fixtures.forEach((fx, i) => {
    const isHome = fx.home.id === teamId;
    const oppId = isHome ? fx.away.id : fx.home.id;
    const own = fx.teams?.[teamId], opp = fx.teams?.[oppId];
    if (!own || !opp || !('shots' in own) || !('shots' in opp)) return;
    const o = ratings.oppRating(fx, teamId);
    const delta = R != null && o.R != null ? R - o.R + (isHome ? params.hfa : -params.hfa) : null;
    let w = Math.pow(params.decay, out.length);
    if (coachStart && new Date(fx.date) < coachStart) w *= 0.5; // partite del vecchio allenatore pesano la metà
    out.push({ fx, isHome, own, opp, delta, w, oppName: isHome ? fx.away.name : fx.home.name, oppSrc: o.src, date: fx.date, idx: i });
  });
  return out;
}

// Media "tra pari livello" di una statistica in tutte le partite dei dati (entrambe le squadre di ogni partita)
export function baseOf(metric, samples, D) {
  let s = 0, n = 0;
  for (const smp of samples) for (const r of smp) {
    if (r.own[metric] == null || r.opp[metric] == null) continue;
    s += r.own[metric] / gOf(r.delta, D) + r.opp[metric] / gOf(r.delta == null ? null : -r.delta, D);
    n += 2;
  }
  return n ? s / n : null;
}

// Stima pesata e ristretta verso la base. side 'made' (prodotto) o 'conc' (concesso)
function estimate(sample, metric, side, B, params, venueNext) {
  const D = params.D[metric], k = params.k[metric], vw = params.venueW[metric] ?? 0.2;
  let sw = 0, swx = 0, sw2 = 0, svw = 0, svx = 0, nv = 0;
  const norm = [];
  // Protezione dalle partite eccezionali: ogni valore (già riportato a pari livello) è limitato a
  // max(2 × mediana, mediana + 3·√mediana). Una sola partita da 18 corner non gonfia la stima.
  const pre = [];
  for (const r of sample) { const v = side === 'made' ? r.own[metric] : r.opp[metric]; if (v == null) continue; const d = side === 'made' ? r.delta : r.delta == null ? null : -r.delta; pre.push(v / gOf(d, D)); }
  const srt = [...pre].sort((x, y) => x - y), med = srt.length ? srt[Math.floor(srt.length / 2)] : 0;
  const capV = srt.length >= 5 && med > 0 ? Math.max(2 * med, med + 3 * Math.sqrt(med)) : Infinity;
  let capped = 0;
  for (const r of sample) {
    const v = side === 'made' ? r.own[metric] : r.opp[metric];
    if (v == null) continue;
    const delta = side === 'made' ? r.delta : r.delta == null ? null : -r.delta;
    let x = v / gOf(delta, D);
    if (x > capV) { x = capV; capped++; }
    norm.push(x);
    sw += r.w; swx += r.w * x; sw2 += r.w * r.w;
    if (venueNext != null && r.isHome === venueNext) { svw += r.w; svx += r.w * x; nv++; }
  }
  if (!sw || !(B > 0)) return null;
  const est = (swx + k * B) / (sw + k);
  const ven = nv ? (svx + 3 * est) / (svw + 3) : est;
  const wv = vw * Math.min(1, nv / 5);
  const fin = Math.exp((1 - wv) * Math.log(est) + wv * Math.log(ven));
  const neff = sw * sw / sw2;
  const m = meanOf(norm);
  const varN = norm.length > 2 ? norm.reduce((s, x) => s + (x - m) ** 2, 0) / (norm.length - 1) : null;
  return { est: fin, general: est, venue: ven, nv, wv, n: norm.length, neff, sw, capped, disp: varN != null && m > 0 ? varN / m : null };
}

function ratioEst(sample, num, den, side, base, kDen = 60) {
  let a = 0, b = 0;
  for (const r of sample) {
    const src = side === 'made' ? r.own : r.opp;
    if (src[num] == null || src[den] == null) continue;
    a += r.w * src[num]; b += r.w * src[den];
  }
  return (a + kDen * base) / (b + kDen);
}

// ---------- Modello di una statistica di squadra ----------
// ctx: { A:{id}, B:{id}, sA, sB (campioni), ratings, params, allSamples }
export function teamMetricModel(metric, ctx) {
  const { sA, sB, ratings, params } = ctx;
  const D = params.D[metric];
  const B = baseOf(metric, [sA, sB], D);
  if (!(B > 0)) return null;
  const aA = estimate(sA, metric, 'made', B, params, true), dB = estimate(sB, metric, 'conc', B, params, false);
  const aB = estimate(sB, metric, 'made', B, params, false), dA = estimate(sA, metric, 'conc', B, params, true);
  if (!aA || !dB || !aB || !dA) return null;
  const gap = ratings.gap; // A − B a campo neutro
  const dAm = gap == null ? null : gap + params.hfa, dBm = gap == null ? null : -gap - params.hfa;
  const gA = gOf(dAm, D), gB = gOf(dBm, D);
  let muA = gA * aA.est * dB.est / B, muB = gB * aB.est * dA.est / B;
  const comps = { A: { direct: muA }, B: { direct: muB } };
  // Secondo canale tattico (solo corner e tiri in porta): parte dai tiri attesi
  const cw = params.channelW[metric];
  if (cw && ctx.shotsModel) {
    const num = metric, den = 'shots';
    let tot = 0, totS = 0;
    for (const smp of [sA, sB]) for (const r of smp) { if (r.own[num] != null && r.own[den] != null) { tot += r.own[num] + (r.opp[num] || 0); totS += r.own[den] + (r.opp[den] || 0); } }
    const base = totS ? tot / totS : null;
    if (base > 0) {
      const rA = ratioEst(sA, num, den, 'made', base), rBc = ratioEst(sB, num, den, 'conc', base);
      const rB = ratioEst(sB, num, den, 'made', base), rAc = ratioEst(sA, num, den, 'conc', base);
      const altA = ctx.shotsModel.A.mu * rA * rBc / base, altB = ctx.shotsModel.B.mu * rB * rAc / base;
      comps.A.alt = altA; comps.B.alt = altB;
      comps.A.style = { own: rA, opp: rBc, base }; comps.B.style = { own: rB, opp: rAc, base };
      muA = Math.exp((1 - cw) * Math.log(muA) + cw * Math.log(altA));
      muB = Math.exp((1 - cw) * Math.log(muB) + cw * Math.log(altB));
    }
  }
  // Dispersione (varianza/media) delle partite già normalizzate, ristretta verso un valore tipico
  const phi0 = params.phi0[metric] ?? 1.3;
  const pool = (x, y) => {
    const n = (x.n || 0) + (y.n || 0), dv = [x.disp, y.disp].filter(v => v != null);
    const obs = dv.length ? meanOf(dv) : phi0;
    return clamp((obs * n + phi0 * 12) / (n + 12), 1, 3);
  };
  const phiA = pool(aA, dB), phiB = pool(aB, dA);
  // Incertezza della media: campione + forza delle squadre + errore di modello
  const cvR2 = Math.pow(Math.LN10 * (ratings.sigma || 200) / Math.abs(D || 1e9), 2);
  const k = params.k[metric];
  const cv2 = (a, d, phi) => phi / Math.max(0.2, a.est * (a.neff + k)) + phi / Math.max(0.2, d.est * (d.neff + k));
  const cv2A = cv2(aA, dB, phiA) + cvR2 + 0.01, cv2B = cv2(aB, dA, phiB) + cvR2 + 0.01;
  const side = (mu, phi, cv2v, a, d, g, dm) => ({ mu, muModel: mu, phi, cv: Math.sqrt(cv2v), phiPred: phi + mu * cv2v, a, d, g, delta: dm });
  const out = { metric, base: B, comps, A: side(muA, phiA, cv2A, aA, dB, gA, dAm), B: side(muB, phiB, cv2B, aB, dA, gB, dBm) };
  out.T = totalOf(out.A, out.B);
  return out;
}

export function totalOf(A, B) {
  const mu = A.mu + B.mu;
  const varBase = A.mu * A.phi + B.mu * B.phi, varU = (A.mu * A.cv) ** 2 + (B.mu * B.cv) ** 2;
  return { mu, muModel: A.muModel + B.muModel, phi: varBase / mu, cv: Math.sqrt(varU) / mu, phiPred: (varBase + varU) / mu };
}

// Combina modello e mercato (media del bookmaker) in scala logaritmica
export function blendMarket(side, muMkt, w) {
  if (!(muMkt > 0)) return side;
  const mu = Math.exp(w * Math.log(side.muModel) + (1 - w) * Math.log(muMkt));
  const cv = side.cv * Math.sqrt(w); // il mercato riduce l'incertezza
  return { ...side, mu, muMkt, cv, phiPred: side.phi + mu * cv * cv };
}

// Probabilità di una linea con intervallo all'80% (incertezza sulla media)
export function lineProb(side, dir, k) {
  const f = mu => (dir === 'over' ? nbAtLeast(mu, side.phi, k) : 1 - nbAtLeast(mu, side.phi, k + 1));
  const p = dir === 'over' ? nbAtLeast(side.mu, side.phiPred, k) : 1 - nbAtLeast(side.mu, side.phiPred, k + 1);
  const lo = side.mu * Math.exp(-1.2816 * side.cv), hi = side.mu * Math.exp(1.2816 * side.cv);
  const a = f(lo), b = f(hi);
  return { p, pLow: Math.min(a, b), pHigh: Math.max(a, b) };
}

// ---------- Gol: Dixon-Coles ----------
function pois(l, max = 10) { const o = new Array(max + 1); let t = Math.exp(-l); for (let x = 0; x <= max; x++) { o[x] = t; t *= l / (x + 1); } return o; }
export function scoreMatrix(lA, lB, rho = -0.08, max = 10) {
  const a = pois(lA, max), b = pois(lB, max), m = [];
  let tot = 0;
  for (let i = 0; i <= max; i++) {
    m[i] = [];
    for (let j = 0; j <= max; j++) {
      let t = 1;
      if (i === 0 && j === 0) t = 1 - lA * lB * rho;
      else if (i === 0 && j === 1) t = 1 + lA * rho;
      else if (i === 1 && j === 0) t = 1 + lB * rho;
      else if (i === 1 && j === 1) t = 1 - rho;
      m[i][j] = Math.max(0, a[i] * b[j] * t); tot += m[i][j];
    }
  }
  for (let i = 0; i <= max; i++) for (let j = 0; j <= max; j++) m[i][j] /= tot;
  return m;
}
export function goalMarkets(m) {
  const n = m.length;
  let H = 0, Dr = 0, Aw = 0, btts = 0, a0 = 0, b0 = 0;
  const over = { 0.5: 0, 1.5: 0, 2.5: 0, 3.5: 0, 4.5: 0 };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const p = m[i][j];
    if (i > j) H += p; else if (i === j) Dr += p; else Aw += p;
    if (i > 0 && j > 0) btts += p;
    if (i === 0) a0 += p;
    if (j === 0) b0 += p;
    for (const L of Object.keys(over)) if (i + j > Number(L)) over[L] += p;
  }
  return { H, D: Dr, A: Aw, btts, noBtts: 1 - btts, homeScores: 1 - a0, awayScores: 1 - b0, cleanA: b0, cleanB: a0, over };
}
// Parametri gol coerenti con il mercato (1X2 + Under/Over 2,5 + Goal/No Goal) — ricerca su griglia
export function fitMarketLambdas(target, rho, prior) {
  const cost = (lA, lB) => {
    const g = goalMarkets(scoreMatrix(lA, lB, rho, 9));
    let c = 0;
    if (target.pH != null) c += (g.H - target.pH) ** 2 + (g.A - target.pA) ** 2;
    if (target.pO25 != null) c += (g.over[2.5] - target.pO25) ** 2;
    if (target.pBtts != null) c += 0.5 * (g.btts - target.pBtts) ** 2;
    if (prior && target.pO25 == null) c += 0.02 * ((lA + lB - prior) / prior) ** 2; // senza Over/Under il totale resta quello del modello
    return c;
  };
  let best = null;
  for (let lA = 0.2; lA <= 4.01; lA += 0.1) for (let lB = 0.15; lB <= 3.51; lB += 0.1) {
    const c = cost(lA, lB); if (!best || c < best.c) best = { lA, lB, c };
  }
  for (let step of [0.03, 0.01]) {
    const c0 = best;
    for (let dA = -3; dA <= 3; dA++) for (let dB = -3; dB <= 3; dB++) {
      const lA = c0.lA + dA * step, lB = c0.lB + dB * step;
      if (lA <= 0.05 || lB <= 0.05) continue;
      const c = cost(lA, lB); if (c < best.c) best = { lA, lB, c };
    }
  }
  return best;
}

// Segnale gol di una partita: 55% gol reali + 45% xG (o, se manca, stima dai tiri in porta)
export function goalSignal(own) {
  if (!own) return null;
  const xg = own.xg != null ? own.xg : own.sot != null ? 0.27 * own.sot + 0.02 * Math.max(0, (own.shots || 0) - own.sot) : null;
  return { xg, src: own.xg != null ? 'xG' : own.sot != null ? 'tiri' : null };
}

export function goalsModel(ctx) {
  const { sA, sB, ratings, params, h2h = [], A, B } = ctx;
  const D = params.D.goals, k = params.k.goals;
  const rowsOf = (smp, teamId) => smp.map(r => {
    const isHome = r.isHome;
    const gf = r.fx.goals ? (isHome ? r.fx.goals.h : r.fx.goals.a) : null, ga = r.fx.goals ? (isHome ? r.fx.goals.a : r.fx.goals.h) : null;
    const so = goalSignal(r.own), sc = goalSignal(r.opp);
    if (gf == null) return null;
    const f = so?.xg != null ? 0.55 * gf + 0.45 * so.xg : gf, c = sc?.xg != null ? 0.55 * ga + 0.45 * sc.xg : ga;
    return { ...r, gf, ga, f, c, xgSrc: so?.src || null };
  }).filter(Boolean);
  const rA = rowsOf(sA, A.id), rB = rowsOf(sB, B.id);
  // Precedenti: peso limitato (metà di una partita normale, meno se vecchi)
  const now = ctx.date ? Date.parse(ctx.date) : Date.now();
  for (const fx of h2h) {
    if (!fx.goals) continue;
    const age = (now - Date.parse(fx.date)) / 3.156e10;
    if (age > 4) continue;
    const w = 0.5 * Math.pow(0.5, age / 2);
    for (const [rows, id] of [[rA, A.id], [rB, B.id]]) {
      const isHome = fx.home.id === id;
      const gf = isHome ? fx.goals.h : fx.goals.a, ga = isHome ? fx.goals.a : fx.goals.h;
      const other = id === A.id ? ratings.B.R : ratings.A.R, own = id === A.id ? ratings.A.R : ratings.B.R;
      const delta = own != null && other != null ? own - other + (isHome ? params.hfa : -params.hfa) : null;
      rows.push({ f: gf, c: ga, gf, ga, delta, w, isHome, h2h: true });
    }
  }
  let s = 0, n = 0;
  for (const r of [...rA, ...rB]) { s += r.f / gOf(r.delta, D) + r.c / gOf(r.delta == null ? null : -r.delta, D); n += 2; }
  const Bg = n ? s / n : 1.35;
  const est = (rows, key, venueNext) => {
    let sw = 0, swx = 0, svw = 0, svx = 0, nv = 0, sw2 = 0;
    for (const r of rows) {
      const delta = key === 'f' ? r.delta : r.delta == null ? null : -r.delta;
      const x = r[key] / gOf(delta, D);
      sw += r.w; swx += r.w * x; sw2 += r.w * r.w;
      if (!r.h2h && r.isHome === venueNext) { svw += r.w; svx += r.w * x; nv++; }
    }
    const e = (swx + k * Bg) / (sw + k), v = nv ? (svx + 3 * e) / (svw + 3) : e, wv = (params.venueW.goals ?? 0.25) * Math.min(1, nv / 5);
    return { est: Math.exp((1 - wv) * Math.log(e) + wv * Math.log(v)), neff: sw2 ? sw * sw / sw2 : 0, n: rows.length };
  };
  const aA = est(rA, 'f', true), dB = est(rB, 'c', false), aB = est(rB, 'f', false), dA = est(rA, 'c', true);
  const gap = ratings.gap;
  const lA = gOf(gap == null ? null : gap + params.hfa, D) * aA.est * dB.est / Bg;
  const lB = gOf(gap == null ? null : -gap - params.hfa, D) * aB.est * dA.est / Bg;
  // quota di gol nel primo tempo (dalle partite con risultato a metà gara)
  let h1 = 0, ft = 0;
  for (const r of [...sA, ...sB]) { const fx = r.fx; if (fx.ht && fx.goals) { h1 += fx.ht.h + fx.ht.a; ft += fx.goals.h + fx.goals.a; } }
  const s1 = (h1 + 0.44 * 40) / (ft + 40);
  const xgShare = [...rA, ...rB].filter(r => r.xgSrc === 'xG').length / Math.max(1, rA.length + rB.length);
  return { lA, lB, base: Bg, aA, dB, aB, dA, s1, xgShare, nA: rA.length, nB: rB.length };
}
