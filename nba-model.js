// NBA · modello basato sulle OPPORTUNITÀ, non solo sui risultati.
//
// Punti     = minuti × (tiri da 2 tentati/min × % da 2 + tiri da 3 tentati/min × % da 3 + liberi tentati/min × % liberi)
//             → i TENTATIVI (volume, stabili) pesano molto; le PERCENTUALI (rumorose) vengono riportate verso la media
//               del giocatore e del ruolo: 30 punti con pochi tiri non vengono presi come ripetibili.
// Rimbalzi  = palloni disponibili mentre è in campo (tiri sbagliati della sua squadra e degli avversari) × % di rimbalzi presi
// Assist    = canestri dei compagni mentre è in campo × % di quei canestri che passano da lui
// Triple    = triple tentate/min × % da 3 (molto ristretta verso la media)
// Stoppate  = tiri da 2 avversari mentre è in campo × % stoppati
// Recuperi  = possessi avversari mentre è in campo × % di palle rubate
// Le opportunità della partita dipendono dal ritmo e dallo stile di ENTRAMBE le squadre (es. contro una squadra che
// tira male ci sono più rimbalzi difensivi). Dati non disponibili gratuitamente (touches, potential assists,
// rebound chances "vere", deflections): sostituiti da queste stime dal box score, dichiarate come tali.
import { clamp, meanOf, sdOf, rng, hashSeed, randNormal, randNB, randBinom, randBeta } from './prob.js';

const sum = (l, f) => l.reduce((s, x) => s + (f(x) || 0), 0);

// Totali per squadra e partita, dalle righe dei giocatori
export function teamGameTotals(rows) {
  const m = new Map();
  for (const r of rows) {
    if (r.gid == null || r.tid == null) continue;
    const k = `${r.gid}|${r.tid}`;
    const t = m.get(k) || { gid: r.gid, tid: r.tid, min: 0, pts: 0, fga: 0, fgm: 0, tpa: 0, tpm: 0, fta: 0, ftm: 0, oreb: 0, dreb: 0, reb: 0, ast: 0, tov: 0, stl: 0, blk: 0, n: 0, full: true };
    t.min += r.min || 0; t.pts += r.points || 0; t.fga += r.fga ?? 0; t.fgm += r.fgm ?? 0; t.tpa += r.tpa ?? 0; t.tpm += r.tpm || 0;
    t.fta += r.fta ?? 0; t.ftm += r.ftm ?? 0; t.oreb += r.oreb ?? 0; t.dreb += r.dreb ?? 0; t.reb += r.reb || 0; t.ast += r.ast || 0;
    t.tov += r.tov ?? 0; t.stl += r.stl || 0; t.blk += r.blk || 0; t.n++;
    if (r.fga == null) t.full = false;
    m.set(k, t);
  }
  for (const t of m.values()) t.poss = t.fga + 0.44 * t.fta - t.oreb + t.tov;
  return m;
}

// Profilo di squadra (ultime partite): produzione, concessioni, ritmo, efficienza
export function teamProfile(teamId, games, totals) {
  const own = [], allowed = [];
  for (const g of games) {
    const o = totals.get(`${g.id}|${teamId}`);
    const oppId = g.teams.home.id === teamId ? g.teams.visitors.id : g.teams.home.id;
    const a = totals.get(`${g.id}|${oppId}`);
    if (o && o.full && o.min > 150) own.push(o);
    if (a && a.full && a.min > 150) allowed.push(a);
  }
  const avg = (l, k) => (l.length ? meanOf(l.map(x => x[k])) : null);
  const keys = ['pts', 'fga', 'fgm', 'tpa', 'tpm', 'fta', 'ftm', 'oreb', 'dreb', 'reb', 'ast', 'tov', 'stl', 'blk', 'poss'];
  const P = { n: own.length, nOpp: allowed.length, own: {}, opp: {} };
  for (const k of keys) { P.own[k] = avg(own, k); P.opp[k] = avg(allowed, k); }
  const pace = own.length && allowed.length ? (P.own.poss + P.opp.poss) / 2 : P.own.poss;
  P.pace = pace;
  P.ortg = P.own.pts != null && pace ? P.own.pts / pace * 100 : null;
  P.drtg = P.opp.pts != null && pace ? P.opp.pts / pace * 100 : null;
  return P;
}

// Media "di lega" dalle squadre presenti nei dati
export function leagueBase(profiles) {
  const pick = (k, side) => profiles.map(p => p[side]?.[k]).filter(v => v != null);
  const out = {};
  for (const k of ['pts', 'fga', 'fgm', 'tpa', 'tpm', 'fta', 'ftm', 'oreb', 'dreb', 'reb', 'ast', 'tov', 'stl', 'blk', 'poss']) {
    const v = [...pick(k, 'own'), ...pick(k, 'opp')];
    out[k] = v.length ? meanOf(v) : null;
  }
  out.pace = out.poss;
  out.rtg = out.pts && out.poss ? out.pts / out.poss * 100 : 112;
  return out;
}

// Ambiente della partita: ritmo e opportunità attese per ciascuna squadra
export function gameEnvironment(PA, PB, L) {
  const r = (x, y, z) => (x != null && y != null && z ? x * y / z : x ?? y ?? z);
  const pace = PA.pace && PB.pace && L.pace ? PA.pace * PB.pace / L.pace : PA.pace || PB.pace || 99;
  const side = (P, O) => {
    const k = pace / (P.pace || pace);
    const fga = r(P.own.fga, O.opp.fga, L.fga) * k, tpa = r(P.own.tpa, O.opp.tpa, L.tpa) * k, fta = r(P.own.fta, O.opp.fta, L.fta) * k;
    const fgPct = r(P.own.fgm / P.own.fga, O.opp.fgm / O.opp.fga, L.fgm / L.fga);
    const fgm = fga * fgPct, miss = fga - fgm;
    const tov = r(P.own.tov, O.opp.tov, L.tov) * k;
    const pts = pace * r(P.ortg ?? L.rtg, O.drtg ?? L.rtg, L.rtg) / 100;
    return { fga, tpa, fta, fgm, miss, tov, pts, poss: pace, ftMiss: fta * 0.22, fg2a: fga - tpa };
  };
  const A = side(PA, PB), B = side(PB, PA);
  return { pace, A, B };
}

// ---------- Profilo di un giocatore: tassi per minuto e per opportunità, ristretti verso il ruolo ----------
// rows: righe del giocatore (più recenti prima), ognuna con il contesto { teamTot, oppTot, curSeason, sameTeam }
export function playerRates(rows, base) {
  const W = rows.map((r, i) => (r.curSeason ? Math.pow(0.95, i) : Math.pow(0.95, i) * r.prevW * (r.sameTeam ? 1 : 0.5)));
  const wsum = (f) => rows.reduce((s, r, i) => s + W[i] * (f(r) || 0), 0);
  const minW = wsum(r => r.min);
  const per = (f, prior, K) => (wsum(f) + prior * K) / (minW + K); // tasso per minuto ristretto
  const K = 240; // ≈ 7 partite da 34' verso il ruolo
  const fg2a = per(r => (r.fga ?? 0) - (r.tpa ?? 0), base.fg2a, K), tpa = per(r => r.tpa ?? 0, base.tpa, K), fta = per(r => r.fta ?? 0, base.fta, K), tov = per(r => r.tov ?? 0, base.tov, K);
  const att2 = wsum(r => (r.fga ?? 0) - (r.tpa ?? 0)), m2 = wsum(r => (r.fgm ?? 0) - (r.tpm ?? 0));
  const att3 = wsum(r => r.tpa ?? 0), m3 = wsum(r => r.tpm ?? 0), attF = wsum(r => r.fta ?? 0), mF = wsum(r => r.ftm ?? 0);
  const p2 = (m2 + base.p2 * 120) / (att2 + 120), p3 = (m3 + base.p3 * 220) / (att3 + 220), pft = (mF + base.pft * 60) / (attF + 60);
  // opportunità mentre è in campo (quota di minuti sul totale: min / 48)
  const oc = (r, f) => (r.teamTot && r.min ? f(r) * r.min / 48 : null);
  const ratio = (num, chances, prior, K2) => {
    let a = 0, b = 0;
    rows.forEach((r, i) => { const c = chances(r); if (c != null && c > 0) { a += W[i] * (num(r) || 0); b += W[i] * c; } });
    return { rate: (a + prior * K2) / (b + K2), chances: b };
  };
  const oreb = ratio(r => r.oreb ?? 0, r => oc(r, x => x.teamTot.fga - x.teamTot.fgm), base.orebR, 25);
  const dreb = ratio(r => r.dreb ?? 0, r => (r.oppTot ? oc(r, x => x.oppTot.fga - x.oppTot.fgm) : null), base.drebR, 40);
  const ast = ratio(r => r.ast ?? 0, r => oc(r, x => x.teamTot.fgm - (x.fgm ?? 0)), base.astR, 30);
  const blk = ratio(r => r.blk ?? 0, r => (r.oppTot ? oc(r, x => x.oppTot.fga - x.oppTot.tpa) : null), base.blkR, 60);
  const stl = ratio(r => r.stl ?? 0, r => (r.oppTot ? oc(r, x => x.oppTot.poss) : null), base.stlR, 60);
  // ripiego per minuto quando mancano le opportunità degli avversari
  const rebPm = per(r => r.reb, base.rebPm, K), astPm = per(r => r.ast, base.astPm, K), blkPm = per(r => r.blk, base.blkPm, K), stlPm = per(r => r.stl, base.stlPm, K);
  const usage = (fg2a + tpa + 0.44 * fta + tov); // tentativi per minuto (proxy dell'utilizzo)
  const ownFgmPm = minW ? wsum(r => r.fgm ?? 0) / minW : 0;
  return { fg2a, tpa, fta, tov, p2, p3, pft, oreb, dreb, ast, blk, stl, rebPm, astPm, blkPm, stlPm, usage, minW, att2, att3, attF, ownFgmPm,
    drebKnown: dreb.chances > 25, blkKnown: blk.chances > 40, stlKnown: stl.chances > 60, drebPm: per(r => r.dreb ?? (r.reb || 0) * 0.75, base.rebPm * 0.75, K) };
}

// Ruolo per i valori di base (guardie / ali / centri)
export function roleBase(rowsByRole, L) {
  const out = {};
  for (const [role, rows] of Object.entries(rowsByRole)) {
    const l = rows.filter(r => r.min >= 12);
    const m = sum(l, r => r.min) || 1;
    const att2 = sum(l, r => (r.fga ?? 0) - (r.tpa ?? 0)), att3 = sum(l, r => r.tpa ?? 0), attF = sum(l, r => r.fta ?? 0);
    const teamMiss = sum(l, r => (r.teamTot ? (r.teamTot.fga - r.teamTot.fgm) * r.min / 48 : 0));
    const oppMiss = sum(l, r => (r.oppTot ? (r.oppTot.fga - r.oppTot.fgm) * r.min / 48 : 0));
    const mateFgm = sum(l, r => (r.teamTot ? (r.teamTot.fgm - (r.fgm ?? 0)) * r.min / 48 : 0));
    const opp2a = sum(l, r => (r.oppTot ? (r.oppTot.fga - r.oppTot.tpa) * r.min / 48 : 0));
    const oppPoss = sum(l, r => (r.oppTot ? r.oppTot.poss * r.min / 48 : 0));
    const lOpp = l.filter(r => r.oppTot);
    out[role] = {
      fg2a: att2 / m, tpa: att3 / m, fta: attF / m, tov: sum(l, r => r.tov ?? 0) / m,
      p2: att2 ? sum(l, r => (r.fgm ?? 0) - (r.tpm ?? 0)) / att2 : 0.53, p3: att3 ? sum(l, r => r.tpm ?? 0) / att3 : 0.355, pft: attF ? sum(l, r => r.ftm ?? 0) / attF : 0.78,
      orebR: teamMiss ? sum(l, r => r.oreb ?? 0) / teamMiss : 0.05, drebR: oppMiss ? sum(lOpp, r => r.dreb ?? 0) / oppMiss : 0.15,
      astR: mateFgm ? sum(l, r => r.ast ?? 0) / mateFgm : 0.15, blkR: opp2a ? sum(lOpp, r => r.blk ?? 0) / opp2a : 0.02, stlR: oppPoss ? sum(lOpp, r => r.stl ?? 0) / oppPoss : 0.015,
      rebPm: sum(l, r => r.reb) / m, astPm: sum(l, r => r.ast) / m, blkPm: sum(l, r => r.blk) / m, stlPm: sum(l, r => r.stl) / m,
    };
    for (const [k, v] of Object.entries(out[role])) if (!Number.isFinite(v)) out[role][k] = 0;
  }
  return out;
}

// ---------- Simulazione Monte Carlo di un giocatore ----------
// env: opportunità attese della SUA squadra (own) e degli avversari (opp); adj: correzioni avversario (efficienza, liberi…)
// mins: { mean, sd, pBlow, blowCut } ; cv: incertezza dei tassi
export function simulatePlayer(rates, env, mins, adj, cv, seed, N = 3000, zShift = 0) {
  const r = rng(seed);
  const out = { points: [], reb: [], ast: [], tpm: [], blk: [], stl: [], min: [] };
  const shift = Math.exp(zShift * cv.rate);
  for (let i = 0; i < N; i++) {
    let m = mins.mean + mins.sd * randNormal(r);
    if (r() < mins.pBlow) m *= mins.blowCut;
    m = clamp(m, 0, 48);
    const G = Math.exp(0.07 * randNormal(r)) * shift;              // ritmo/andamento della partita
    const u = () => Math.exp(cv.rate * randNormal(r));               // incertezza sui tassi
    const f = m / 48;
    const a2 = randNB(r, rates.fg2a * m * G * adj.vol * u(), 1.15), a3 = randNB(r, rates.tpa * m * G * adj.vol * u(), 1.2), af = randNB(r, rates.fta * m * G * adj.ft * u(), 1.6);
    const p2 = clamp(randBeta(r, rates.p2 * 160 * adj.eff, (1 - rates.p2 * adj.eff) * 160), 0.2, 0.85);
    const p3 = clamp(randBeta(r, rates.p3 * 260 * adj.eff3, (1 - rates.p3 * adj.eff3) * 260), 0.05, 0.7);
    const m2 = randBinom(r, a2, p2), m3 = randBinom(r, a3, p3), mf = randBinom(r, af, rates.pft);
    const pts = 2 * m2 + 3 * m3 + mf;
    const rebMu = rates.oreb.rate * env.own.miss * f + (rates.drebKnown ? rates.dreb.rate * env.opp.miss * f : rates.drebPm * m);
    const reb = randNB(r, rebMu * G * u(), 1.15);
    const astMu = rates.ast.rate * Math.max(0, env.own.fgm - rates.ownFgmPm * m) * f;
    const ast = randNB(r, astMu * G * adj.ast * u(), 1.2);
    const blk = randNB(r, (rates.blkKnown ? rates.blk.rate * env.opp.fg2a * f : rates.blkPm * m) * G * u(), 1.3);
    const stl = randNB(r, (rates.stlKnown ? rates.stl.rate * env.opp.poss * f : rates.stlPm * m) * G * adj.stl * u(), 1.2);
    out.points.push(pts); out.reb.push(reb); out.ast.push(ast); out.tpm.push(m3); out.blk.push(blk); out.stl.push(stl); out.min.push(m);
  }
  return out;
}
export const probAtLeast = (arr, k) => arr.reduce((s, v) => s + (v >= k ? 1 : 0), 0) / arr.length;
export function distStats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return { mean: meanOf(arr), median: s[s.length >> 1], sd: sdOf(arr), p10: s[Math.floor(s.length * 0.1)], p90: s[Math.floor(s.length * 0.9)] };
}
export { hashSeed };
