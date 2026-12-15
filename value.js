// Valore delle quote, calibrazione, classificazione, doppie e metriche di verifica.
// Condiviso da Calcio e NBA. Regola base: la classe dipende dal VALORE ATTESO (probabilità × quota),
// dall'affidabilità dei dati e dalle contraddizioni, mai dalla sola probabilità di successo.
import { clamp, logit, sigmoid, jointProb } from './prob.js';

// Classi di VALORE (servono una quota reale verificata): Fortissimo · Molto forte · Forte · Interessante.
// Senza quota una selezione è un "Candidato" statistico (grado A/B/C = forza dei dati), mai una giocata di valore.
export const FB = { XX: 'Fortissimo', TOP: 'Fortissimo', MF: 'Molto forte', F: 'Forte', INT: 'Interessante', CAND: 'Candidato', NO: 'Da evitare' };
export const NB = { XX: 'Fortissimo', MF: 'Molto forte', F: 'Forte', M: 'Medio', INT: 'Interessante', CAND: 'Candidato', NO: 'Da evitare' };
// Peso per ordinare e filtrare (le vecchie etichette restano per lo storico già salvato)
export const LEVEL_W = { Top: 6, Fortissimo: 6, 'Molto forte': 5, Forte: 4, Medio: 3, Buona: 2, Interessante: 2, Candidato: 1.5, 'Da evitare': 0 };
export const levelW = l => LEVEL_W[l] ?? 1;
export const STAT_W = { A: 0.85, B: 0.6, C: 0.1 }; // Candidato A sopra un Interessante già quotato senza vantaggio
// ordine dentro la stessa classe: i candidati A prima dei B
// v13.2: un "Interessante" con prezzo vero e valore atteso ≥ +2% sta sopra un Candidato senza quota
// (prima una quota inserita dall'utente con valore poteva far sparire la selezione dalla classifica).
export const rankW = s => levelW(s.level) + (s.level === 'Candidato' ? STAT_W[s.stat] || 0 : 0)
  + (s.level === 'Interessante' && s.odds > 1 && s.ev >= 0.02 ? 0.5 : 0);

// Classe di valore da una quota reale. stat = grado statistico (A/B/C), cap = tetto per titolarità incerta.
// Soglie: EV = p·quota − 1; EV prudente con la probabilità del 25° percentile; edge = p − probabilità del bookmaker senza margine.
export function valueClass({ ev, evLow, edge, rel, minor, stat, cap = null, top, mid }) {
  if (ev < -0.03) return { level: 'Da evitare', why: `la quota paga meno della quota giusta (valore atteso ${Math.round(ev * 100)}%)` };
  const e = edge ?? ev / 2;
  let lv, why = null;
  if (ev >= 0.08 && evLow >= 0.03 && e >= 0.04 && rel >= 0.72 && minor === 0 && stat === 'A') lv = top;
  else if (ev >= 0.05 && evLow >= 0.01 && rel >= 0.64 && minor <= 1 && stat !== 'C') lv = mid;
  else if (ev >= 0.03 && evLow >= -0.01 && rel >= 0.55 && minor <= 1) lv = 'Forte';
  else { lv = 'Interessante'; why = ev < 0.03 ? 'prezzo in linea con la stima: nessun vantaggio misurabile' : 'valore presente ma dati o conferme non abbastanza solidi'; }
  const order = [top, mid, 'Forte', 'Interessante'];
  if (cap && order.indexOf(lv) < order.indexOf(cap)) { lv = cap; why = 'titolarità non confermata: classe limitata'; }
  return { level: lv, why };
}

// ---------- Calibrazione ----------
// p' = σ(a + b·logit p). Senza dati storici b = 0,9: leggera prudenza (nessuna frequenza è una certezza).
// Con il backtest l'app stima a e b per ogni famiglia di mercato (servono almeno 150 esiti).
export const DEFAULT_CAL = { a: 0, b: 0.9, n: 0 };
export function calibrate(p, family, calib) {
  const fam = String(family || '');
  const c = (calib && (calib[fam] || calib[fam.split(':')[0]] || calib._all)) || DEFAULT_CAL;
  return clamp(sigmoid(c.a + c.b * logit(clamp(p, 0.002, 0.998))), 0.005, 0.995);
}
// Regressione logistica (Platt) con piccolo vincolo verso a=0, b=1 per non sovradattarsi
export function fitPlatt(pairs, lambda = 2) {
  const data = pairs.filter(x => x.p > 0 && x.p < 1 && (x.y === 0 || x.y === 1));
  if (data.length < 30) return null;
  let a = 0, b = 1;
  for (let it = 0; it < 50; it++) {
    let ga = lambda * a, gb = lambda * (b - 1), haa = lambda, hab = 0, hbb = lambda;
    for (const { p, y } of data) {
      const x = logit(clamp(p, 0.002, 0.998)), q = sigmoid(a + b * x), w = q * (1 - q);
      ga += q - y; gb += (q - y) * x; haa += w; hab += w * x; hbb += w * x * x;
    }
    const det = haa * hbb - hab * hab;
    if (Math.abs(det) < 1e-9) break;
    const da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
    a -= da; b -= db;
    if (Math.abs(da) + Math.abs(db) < 1e-7) break;
  }
  return { a: clamp(a, -2, 2), b: clamp(b, 0.3, 1.6), n: data.length };
}

// ---------- Quote e valore ----------
// p = probabilità stimata (calibrata), pLow = estremo basso dell'intervallo di incertezza (80%)
export function priceInfo({ p, pLow, odds, oddsOther }) {
  const out = {
    fair: p > 0 ? 1 / p : null,
    target: p > 0 ? 1.05 / p : null,                                   // da qui almeno +5% di valore atteso
    targetForte: Math.max(1.03 / p, 0.98 / Math.max(pLow, 1e-3)),
    targetTop: Math.max(1.06 / p, 1.02 / Math.max(pLow, 1e-3)),
    odds: odds > 1 ? odds : null, implied: null, pMkt: null, margin: null, edge: null, ev: null, evLow: null,
  };
  if (out.odds) {
    out.implied = 1 / out.odds;
    if (oddsOther > 1) {
      const s = 1 / out.odds + 1 / oddsOther;
      out.pMkt = (1 / out.odds) / s;      // probabilità del bookmaker senza margine
      out.margin = s - 1;                 // margine del bookmaker su quel mercato
    }
    out.edge = p - (out.pMkt ?? out.implied);
    out.ev = p * out.odds - 1;
    out.evLow = pLow * out.odds - 1;
  }
  return out;
}

// Controllo delle quote che arrivano dall'API: una quota senza margine (es. 2,00 / 2,00) o lontanissima dalla stima
// quasi sempre è riferita a un'altra linea o a un altro mercato. Meglio scartarla che mostrare un valore atteso falso.
// Le quote inserite a mano non vengono mai scartate.
export function checkApiOdds(p, odds, other) {
  if (!(odds > 1)) return { ok: false };
  let pBook;
  if (other > 1) {
    const s = 1 / odds + 1 / other;
    if (s < 1.015) return { ok: false, reason: 'senza margine del bookmaker (non è una quota reale di quella linea)' };
    if (s > 1.3) return { ok: false, reason: 'margine anomalo' };
    pBook = (1 / odds) / s;
  } else pBook = 0.95 / odds;
  if (p != null && Math.abs(p - pBook) > 0.28) return { ok: false, reason: `troppo lontana dalla stima (${Math.round(p * 100)}% contro ${Math.round(pBook * 100)}% del bookmaker): probabilmente è di un'altra linea o di un altro mercato` };
  return { ok: true };
}

export const relLabel = r => (r >= 0.75 ? 'alta' : r >= 0.55 ? 'media' : 'bassa');

// ---------- Classi Calcio: Top · Forte · Interessante · Da evitare ----------
// Classe dai DATI (metodo di studio), poi confermata o ridimensionata dalla quota Bet365 se inserita.
// - quota giusta oltre 2,50: mai Forte/Top, la giocata va nella sezione "Quote alte" a fine studio;
// - senza quota: Top/Forte se probabilità, affidabilità, forma e criteri del metodo (es. duello sui falli) concordano;
// - con quota: valore atteso negativo → Da evitare; valore alto può promuovere di una classe.
export const LONGSHOT = 2.5;
const rate = w => (w && w.n10 >= 5 ? w.h10 / w.n10 : null);
export function classifyFb(o) {
  const st = statFb(o);
  if (st.level === FB.NO) return st;
  const stat = { Top: 'A', Forte: 'B' }[st.level] || 'C';
  if (o.ev == null) return { level: FB.CAND, stat, why: st.why || 'manca una quota reale: candidato statistico, non una giocata di valore', pending: true, longshot: st.longshot };
  if (st.longshot) return { ...st, stat };
  const minor = (o.cons || []).filter(c => c.sev !== 'major').length;
  return { ...valueClass({ ev: o.ev, evLow: o.evLow, edge: o.edge, rel: o.rel, minor, stat, cap: o.cap, top: FB.XX, mid: FB.MF }), stat, pending: false };
}
// Grado statistico (forza dei dati, senza prezzo)
function statFb({ p, ev, evLow, rel, cons = [], fair, method = null, win = null }) {
  const major = cons.filter(c => c.sev === 'major'), minor = cons.length - major.length;
  if (rel < 0.33) return { level: FB.NO, why: 'dati insufficienti per una stima affidabile' };
  if (major.length) return { level: FB.NO, why: major[0].text };
  // Bet365 trattiene un margine (6–8% sui mercati a due vie, di più sulle scale giocatori): una quota "giusta" ha già valore atteso
  // leggermente negativo. Da evitare solo se la quota paga nettamente meno del dovuto.
  if (fair > LONGSHOT) return { level: FB.INT, why: 'quota alta (oltre 2,50): mostrata a parte, non viene classificata', longshot: true, pending: ev == null };
  const r = rate(win), m = method ? method.score : null;
  let lv = FB.INT, why = 'probabilità o conferme non sufficienti per Forte';
  // soglie pensate per quote giuste 1,50–2,20 (probabilità 45–67%): conta la conferma dei dati, non la probabilità altissima
  if (p >= 0.57 && rel >= 0.66 && minor === 0 && (m == null ? r != null && r >= 0.7 : m >= 3) && (r == null || r >= 0.55)) { lv = FB.TOP; why = null; }
  else if (p >= 0.5 && rel >= 0.55 && minor <= 1 && (m == null ? (r == null ? p >= 0.55 : r >= 0.6) : m >= 3 || (m === 2 && p >= 0.56 && rel >= 0.62)) && (r == null || r >= 0.45)) { lv = FB.F; why = null; }
  else if (m != null && m < 2) why = `metodo: ${m}/3 criteri rispettati`;
  return { level: lv === FB.TOP ? 'Top' : lv, why };
}

// ---------- Classi NBA: Fortissimo · Forte · Medio · Interessante (+ Da evitare) ----------
export function classifyNba(o) {
  const st = statNba(o);
  if (st.level === NB.NO) return st;
  const stat = { Fortissimo: 'A', Forte: 'B' }[st.level] || 'C';
  if (o.ev == null) return { level: NB.CAND, stat, why: st.why || 'manca una quota reale: candidato statistico, non una giocata di valore', pending: true, longshot: st.longshot };
  if (st.longshot) return { ...st, stat };
  const minor = (o.cons || []).filter(c => c.sev !== 'major').length;
  return { ...valueClass({ ev: o.ev, evLow: o.evLow, edge: o.edge, rel: o.rel, minor, stat, cap: o.cap, top: NB.XX, mid: NB.MF }), stat, pending: false };
}
function statNba({ p, ev, evLow, rel, cons = [], agree = 0, fair, win = null }) {
  const major = cons.filter(c => c.sev === 'major'), minor = cons.length - major.length;
  if (rel < 0.33) return { level: NB.NO, why: 'dati insufficienti per una stima affidabile' };
  if (major.length) return { level: NB.NO, why: major[0].text };
  if (fair > LONGSHOT) return { level: NB.INT, why: 'quota alta (oltre 2,50): mostrata a parte, non viene classificata', longshot: true, pending: ev == null };
  const r = rate(win);
  let lv = NB.INT, why = 'probabilità o conferme non sufficienti';
  if (p >= 0.58 && rel >= 0.7 && agree >= 3 && minor === 0 && (r == null || r >= 0.6)) { lv = NB.XX; why = null; }
  else if (p >= 0.52 && rel >= 0.62 && agree >= 2 && minor <= 1 && (r == null || r >= 0.55)) { lv = NB.F; why = null; }
  else if (p >= 0.47 && rel >= 0.45 && (r == null || r >= 0.4)) { lv = NB.M; why = null; }
  return { level: lv, why };
}

// ---------- Fasce di quota (per capire dove il modello sbaglia) ----------
export const ODDS_BUCKETS = [
  [0, 1.2, '< 1,20'], [1.2, 1.3, '1,20–1,29'], [1.3, 1.4, '1,30–1,39'], [1.4, 1.5, '1,40–1,49'],
  [1.5, 1.7, '1,50–1,69'], [1.7, 2.0, '1,70–1,99'], [2.0, 1e9, '2,00+'],
];
export const bucketOf = o => (ODDS_BUCKETS.find(([lo, hi]) => o >= lo && o < hi) || ODDS_BUCKETS[0])[2];

// ---------- Doppie ----------
// La probabilità congiunta usa una copula gaussiana: due giocate che dipendono dallo stesso andamento
// (es. tiri di squadra e tiri di un suo giocatore) hanno correlazione positiva e la doppia vale MENO del prodotto.
export function bestDouble(cands, rhoOf, { sameMatch = false, minFair = 1.7, maxFair = 5, maxRho = 0.6, legMinFair = 1.22 } = {}) {
  // gambe con quota troppo bassa (es. 1,08) non aggiungono valore e alzano solo il rischio
  const ok = cands.filter(s => s && s.level !== FB.NO && s.p > 0.3 && s.p < 0.97 && (s.odds > 1 ? s.odds >= legMinFair : 1 / s.p >= legMinFair));
  let best = null;
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = ok[i], b = ok[j];
    if (a.key === b.key || a.conflictKey && a.conflictKey === b.conflictKey) continue;
    if (!sameMatch && a.matchId === b.matchId) continue;
    const rho = rhoOf(a, b);
    if (rho == null || Math.abs(rho) > maxRho) continue; // non combinabili o troppo legate allo stesso andamento
    const pj = jointProb(a.p, b.p, rho), pjLow = jointProb(a.pQ ?? a.pLow ?? a.p, b.pQ ?? b.pLow ?? b.p, rho);
    if (!(pj > 0)) continue;
    const fair = 1 / pj;
    const both = a.odds > 1 && b.odds > 1;
    const odds = both ? a.odds * b.odds : null;
    const ev = both ? pj * odds - 1 : null, evLow = both ? pjLow * odds - 1 : null;
    let score;
    if (both) { if (ev <= 0) continue; score = 2 + ev + 0.5 * Math.min(evLow, 0.1); }
    else {
      if (fair < minFair || fair > maxFair) continue;
      score = pj * ((a.rel || 0.5) + (b.rel || 0.5)) / 2 + 0.03 * (levelW(a.level) + levelW(b.level)) - 0.15 * Math.max(0, rho);
    }
    if (!best || score > best.score) best = { a, b, rho, pj, pjLow, fair, odds, ev, evLow, score, provisional: !both };
  }
  if (!best) return null;
  best.notes = [];
  if (best.rho >= 0.2) best.notes.push(`le due giocate dipendono in parte dallo stesso andamento (correlazione ${best.rho.toFixed(2).replace('.', ',')}): probabilità ridotta di conseguenza`);
  if (best.rho <= -0.1) best.notes.push('le due giocate tendono a escludersi un po\' a vicenda: probabilità congiunta più bassa del prodotto');
  if (sameMatch) best.notes.push('stessa partita: su Bet365 si gioca con «Crea scommessa» e la quota offerta può essere inferiore al prodotto delle due quote');
  if (best.provisional) best.notes.push('quote non ancora inserite: valore della doppia da verificare (quota giusta indicata)');
  return best;
}

// ---------- Metriche di verifica ----------
export function scoreSet(rows) {
  // rows: [{ p, y (1/0), odds?, level?, family?, ts? }]
  const r = rows.filter(x => x.y === 0 || x.y === 1);
  const n = r.length;
  if (!n) return { n: 0 };
  let brier = 0, ll = 0, hits = 0, sumP = 0;
  for (const x of r) {
    const p = clamp(x.p, 0.001, 0.999);
    brier += (p - x.y) ** 2; ll += -(x.y ? Math.log(p) : Math.log(1 - p)); hits += x.y; sumP += x.p;
  }
  const out = { n, brier: brier / n, logloss: ll / n, hit: hits / n, meanP: sumP / n };
  // rendimento solo dove c'è una quota reale
  const q = r.filter(x => x.odds > 1).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  if (q.length) {
    let pl = 0, peak = 0, dd = 0, clv = [], stake = q.length;
    for (const x of q) {
      pl += x.y ? x.odds - 1 : -1;
      peak = Math.max(peak, pl); dd = Math.max(dd, peak - pl);
      if (x.closing > 1) clv.push(x.odds / x.closing - 1);
    }
    out.withOdds = q.length; out.profit = pl; out.roi = pl / stake; out.yield = pl / stake; out.drawdown = dd;
    out.clv = clv.length ? clv.reduce((s, v) => s + v, 0) / clv.length : null; out.clvN = clv.length;
  }
  return out;
}
// Intervallo di Wilson al 95% per una frequenza (riuscite su n)
export function wilson(h, n, z = 1.96) {
  if (!n) return null;
  const p = h / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { lo: Math.max(0, (c - m) / d), hi: Math.min(1, (c + m) / d) };
}
// Intervallo al 95% del rendimento medio per giocata (puntata fissa 1): media ± 1,96 · deviazione / √n
export function roiCI(rows) {
  const q = rows.filter(x => (x.y === 0 || x.y === 1) && x.odds > 1);
  if (q.length < 2) return null;
  const r = q.map(x => (x.y ? x.odds - 1 : -1)), m = r.reduce((s, v) => s + v, 0) / r.length;
  const sd = Math.sqrt(r.reduce((s, v) => s + (v - m) ** 2, 0) / (r.length - 1));
  return { lo: m - 1.96 * sd / Math.sqrt(r.length), hi: m + 1.96 * sd / Math.sqrt(r.length), n: r.length };
}
export const MIN_N = 50; // sotto questa soglia una riga di verifica non dice ancora nulla

// Curva di calibrazione: per fascia di probabilità prevista, quanto spesso è successo davvero
export function calibrationBins(rows, edges = [0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001]) {
  const bins = edges.slice(0, -1).map((lo, i) => ({ lo, hi: edges[i + 1], n: 0, sumP: 0, hits: 0 }));
  for (const x of rows) {
    if (x.y !== 0 && x.y !== 1) continue;
    const b = bins.find(b => x.p >= b.lo && x.p < b.hi);
    if (b) { b.n++; b.sumP += x.p; b.hits += x.y; }
  }
  return bins.filter(b => b.n).map(b => ({ ...b, meanP: b.sumP / b.n, rate: b.hits / b.n }));
}
export function groupBy(rows, keyFn) {
  const m = new Map();
  for (const x of rows) { const k = keyFn(x); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}
