// Motore di analisi Calcio · versione 11 (riscrittura del motore di studio).
//
// Componenti indipendenti:
//   fb-data.js      raccolta e normalizzazione dei dati API-Football
//   fb-strength.js  forza delle squadre (quote 1X2, ClubElo, livello del campionato)
//   fb-models.js    modelli per mercato (statistiche di squadra, gol Dixon-Coles)
//   fb-players.js   giocatori: titolarità, posizione, duelli, proiezioni
//   fb-cards.js     modulo Giocatore ammonito
//   fb-streaks.js   modulo Ritardo statistico
//   value.js        quote, valore atteso, calibrazione, classi, doppie, metriche
// Questo file mette insieme i pezzi: costruisce le selezioni, cerca ATTIVAMENTE le contraddizioni
// (non solo le conferme), assegna l'affidabilità e la classe.
import { FINISHED, TEAM_METRICS, compactFixture, gridFromLineups, slimFixture, seasonRows } from './fb-data.js';
import { makeRatings, normTeam, LEAGUE_LEVEL, UEFA } from './fb-strength.js';
import { METRICS, mergeParams, teamSample, teamMetricModel, blendMarket, lineProb, goalsModel, scoreMatrix, goalMarkets, fitMarketLambdas, totalOf } from './fb-models.js';
import { PLAYER_MARKETS, projectPlayers, playerLineProb, squad, zoneBaselines, realDuels } from './fb-players.js';
import { cardsModule } from './fb-cards.js';
import { streaksModule } from './fb-streaks.js';
import { samePlayer } from './book365-match.js';
import { calibrate, priceInfo, classifyFb, relLabel, FB, LEVEL_W, levelW, rankW, bestDouble, LONGSHOT, checkApiOdds } from './value.js';
import { clamp, meanOf, nbAtLeast, nbMedian } from './prob.js';

export { FINISHED, TEAM_METRICS, compactFixture, gridFromLineups, slimFixture, PLAYER_MARKETS, LEVEL_W };
export const LEVELS = FB;
export const MODEL_VERSION = 'calcio-13.0';
export const r1 = v => Math.round(v * 10) / 10;
const fmt = v => String(r1(v)).replace('.', ',');
const pct = p => Math.round(p * 100) + '%';
const PRIO = { shots: 1, pshots: 2, fouls: 3, sot: 4, offsides: 5, corners: 6, cards: 7, goals: 8 };
export const PRIO_LABEL = { 1: 'Tiri squadra', 2: 'Tiri giocatori', 3: 'Falli e duelli', 4: 'Tiri in porta', 5: 'Fuorigioco', 6: 'Corner', 7: 'Cartellini', 8: 'Gol' };
const VOLUME = new Set(['shots', 'sot', 'corners', 'offsides']);

export const sigKey = s => s.type === 'player' ? `${s.player.id}-${s.mkey}-${s.k}` : s.type === 'goals' ? `goals-${s.mkt}` : `${s.label}-${s.line}`;
const gOf = (delta, D) => (delta == null || !D ? 1 : Math.pow(10, delta / D));

// ---------- Quote Bet365 da API-Football ----------
export function parseOdds(resp) {
  const bks = resp?.[0]?.bookmakers || [];
  const bk = bks.find(b => b.id === 8) || bks[0];
  if (!bk) return null;
  const out = { book: bk.name, x12: null, ou: {}, btts: null, btts1h: null, btts2h: null, booking: {} };
  const pairs = bet => {
    const lines = {};
    for (const x of bet.values || []) {
      const mm = String(x.value).match(/^(Over|Under)\s+([\d.]+)/i);
      if (!mm) continue;
      const L = parseFloat(mm[2]);
      if (Math.abs((L % 1) - 0.5) > 1e-6) continue;
      (lines[L] ||= { line: L })[mm[1].toLowerCase()] = parseFloat(x.odd);
    }
    return Object.values(lines).filter(p => p.over && p.under);
  };
  const yesNo = bet => { const v = Object.fromEntries((bet.values || []).map(x => [String(x.value).toLowerCase(), parseFloat(x.odd)])); return v.yes > 1 && v.no > 1 ? { yes: v.yes, no: v.no } : null; };
  const put = (metric, scope, pr) => { if (pr.length) (out.ou[metric] ||= {})[scope] = pr; };
  for (const bet of bk.bets || []) {
    const name = String(bet.name || '');
    if (/^match winner$/i.test(name)) {
      const v = Object.fromEntries((bet.values || []).map(x => [x.value, parseFloat(x.odd)]));
      if (v.Home > 1 && v.Draw > 1 && v.Away > 1) {
        const s = 1 / v.Home + 1 / v.Draw + 1 / v.Away;
        out.x12 = { pH: 1 / v.Home / s, pD: 1 / v.Draw / s, pA: 1 / v.Away / s, odds: { H: v.Home, D: v.Draw, A: v.Away } };
      }
      continue;
    }
    if (/both teams (to )?score/i.test(name)) {
      if (/first half|1st half/i.test(name)) out.btts1h = yesNo(bet);
      else if (/second half|2nd half/i.test(name)) out.btts2h = yesNo(bet);
      else if (!/half|minute|both halves/i.test(name)) out.btts = yesNo(bet);
      continue;
    }
    if (/book|carded|to be shown/i.test(name)) {
      for (const x of bet.values || []) if (!/^(over|under|yes|no)\b/i.test(String(x.value))) out.booking[normTeam(x.value)] = parseFloat(x.odd);
      continue;
    }
    if (/half|1st|2nd|asian|1x2|odd|even|exact|handicap|race|first|last|minute|3 way|range/i.test(name)) continue;
    if (/^goals over\/under$/i.test(name)) { put('goals', 'T', pairs(bet)); continue; }
    if (/^total - home$/i.test(name)) { put('goals', 'A', pairs(bet)); continue; }
    if (/^total - away$/i.test(name)) { put('goals', 'B', pairs(bet)); continue; }
    const metric = /corner/i.test(name) ? 'corners' : /card/i.test(name) ? 'cards' : /shot.?on.?(goal|target)/i.test(name) ? 'sot' : /foul/i.test(name) ? 'fouls' : null;
    if (!metric) continue;
    put(metric, /home/i.test(name) ? 'A' : /away/i.test(name) ? 'B' : 'T', pairs(bet));
  }
  return out;
}

// Dalle quote over/under alla media attesa dal bookmaker (linea più vicina al 50/50)
export function marketMean(pairs, phi) {
  let best = null;
  for (const p of pairs || []) {
    if (!(p.over > 1 && p.under > 1)) continue;
    const po = (1 / p.over) / (1 / p.over + 1 / p.under);
    if (!best || Math.abs(po - 0.5) < Math.abs(best.po - 0.5)) best = { ...p, po };
  }
  if (!best) return null;
  const k = Math.floor(best.line) + 1;
  let lo = 0.05, hi = 60;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (nbAtLeast(mid, phi, k) < best.po) lo = mid; else hi = mid; }
  return { mu: (lo + hi) / 2, line: best.line, pOver: best.po };
}
const ouOdds = (pairs, dir, k) => {
  const L = dir === 'over' ? k - 0.5 : k + 0.5;
  const p = (pairs || []).find(x => Math.abs(x.line - L) < 1e-6);
  return p ? { odds: dir === 'over' ? p.over : p.under, other: dir === 'over' ? p.under : p.over } : null;
};

// ---------- Linee realistiche (quelle che Bet365 propone davvero) ----------
// Tiri partita 19,5–29,5 (fino a 35,5 con dislivello enorme) · tiri squadra 5,5 (molto sfavorita) – 22,5 (super favorita)
// Falli squadra 8,5–15,5 · falli partita 18,5–29,5. delta = vantaggio Elo con il campo (per 'T' il valore assoluto).
function lineBounds(m, sc, delta) {
  const d = delta ?? 0;
  if (m === 'shots') {
    if (sc === 'T') return [19.5, d >= 300 ? 35.5 : 29.5];
    return [d <= -250 ? 5.5 : d <= -100 ? 6.5 : 8.5, d >= 250 ? 22.5 : d >= 100 ? 19.5 : 17.5];
  }
  if (m === 'fouls') return sc === 'T' ? [18.5, 29.5] : [8.5, 15.5];
  return [-Infinity, Infinity];
}

// ---------- Contesto della giocata: perché ha senso in QUESTA partita ----------
const METRIC_WORD = { shots: 'tiri', sot: 'tiri in porta', corners: 'corner', fouls: 'falli', offsides: 'fuorigioco', cards: 'cartellini' };
function teamContext({ m, sc, dir, L, mu, delta, names, hv, ref }) {
  const w = METRIC_WORD[m] || m;
  const parts = [];
  if (delta != null) {
    const fav = sc === 'T' ? (delta >= 0 ? names.A : names.B) : (delta >= 0 ? names[sc] : null);
    const a = Math.abs(Math.round(delta));
    if (sc === 'T') parts.push(a >= 300 ? `Partita a senso unico: ${fav} nettamente superiore (+${a} Elo con il campo).` : a >= 120 ? `${fav} favorita (+${a} Elo con il campo).` : 'Partita equilibrata.');
    else parts.push(delta >= 300 ? `${names[sc]} super favorita (+${a} Elo): tende a tenere palla e attaccare.` : delta >= 120 ? `${names[sc]} favorita (+${a} Elo).` : delta <= -300 ? `${names[sc]} molto sfavorita (−${a} Elo): probabile partita in difesa.` : delta <= -120 ? `${names[sc]} sfavorita (−${a} Elo).` : `${names[sc]} alla pari con l'avversario.`);
  }
  const marg = dir === 'over' ? mu - L : L - mu;
  parts.push(`Attesi ${fmt(mu)} ${w}: ${marg >= 0 ? `margine di ${fmt(Math.abs(marg))} sulla linea ${fmt(L)}` : `linea ${fmt(L)} oltre l'atteso di ${fmt(Math.abs(marg))}, giocata contro la media`}.`);
  if (hv.length >= 2) parts.push(`Precedenti: ${hv.join(' · ')}.`);
  if ((m === 'fouls' || m === 'cards') && ref?.status === 'ok' && ref.name) parts.push(`Arbitro ${ref.name}${ref.grade === 'alto' ? ', fischia sopra la media' : ref.grade === 'basso' ? ', fischia sotto la media' : ''}.`);
  return parts.join(' ');
}

// ---------- Metodo di studio dei giocatori (regole semplici e verificabili) ----------
// Falli fatti: media ≥ linea+0,2 (1+ → 1,2) · l'avversario diretto subisce ≥ 1,5 falli/90 · fallo in almeno 2 precedenti su 3.
// Falli subiti: media ≥ linea+0,5 (1+ → 1,5) · l'avversario diretto commette ≥ 1,2 falli/90 · precedenti 2 su 3.
// Tiri, tiri in porta, fuorigioco: media ≥ linea+0,2 · l'avversario concede più della media a quel ruolo (×1,10) · precedenti 2 su 3.
// Senza almeno 2 precedenti, il terzo criterio è la forma: linea raggiunta in almeno 7 delle ultime 10.
function studyMethod(mk, k, mm, pr, win) {
  const avg = mm.rawAvg ?? 0;
  const f = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const items = [];
  if (mk === 'foulsC' || mk === 'foulsD') {
    const need = mk === 'foulsC' ? k + 0.2 : k + 0.5;
    items.push({ ok: avg >= need, short: `media ${f(avg)}`, text: `media ${f(avg)} ${mk === 'foulsC' ? 'falli fatti' : 'falli subiti'} a partita (serve ${f(need)})` });
    const fac = pr.facing || [];
    if (fac.length) {
      const v = meanOf(fac.map(o => (mk === 'foulsC' ? o.fd : o.fc) || 0)), thr = mk === 'foulsC' ? 1.5 : 1.2;
      items.push({ ok: v >= thr, short: `${fac.map(o => o.name).join('/')} ${mk === 'foulsC' ? 'subisce' : 'commette'} ${f(v)}`, text: `avversario diretto ${fac.map(o => o.name).join(' / ')}: ${mk === 'foulsC' ? 'subisce' : 'commette'} ${f(v)} falli/90 (serve ${f(thr)})` });
    } else items.push({ ok: false, short: 'avversario non identificato', text: 'avversario diretto non identificato' });
  } else {
    const need = k + 0.2;
    items.push({ ok: avg >= need, short: `media ${f(avg)}`, text: `media ${f(avg)} a partita (serve ${f(need)})` });
    items.push({ ok: (mm.prim ?? 1) >= 1.1, short: `avversario ×${f(mm.prim ?? 1)}`, text: `l'avversario concede ×${f(mm.prim ?? 1)} rispetto alla media del ruolo (serve ×1,1)` });
  }
  const hv = mm.hVals || [];
  if (hv.length >= 2) {
    const hh = hv.filter(v => v >= k).length;
    items.push({ ok: hh >= Math.ceil(hv.length * 2 / 3), short: `precedenti ${hh}/${hv.length}`, text: `precedenti contro questo avversario: ${hh}/${hv.length} (servono 2 su 3)` });
  } else {
    const ok = win.n10 >= 6 && win.h10 / win.n10 >= 0.7;
    items.push({ ok, short: `forma ${win.h10}/${win.n10}`, text: `pochi precedenti: forma ${win.h10}/${win.n10} nelle ultime 10 (servono 7)` });
  }
  return { score: items.filter(x => x.ok).length, items };
}

// Mercati di squadra: linea rispettata in almeno 7 su 10 dalla squadra · nelle partite dell'avversario · precedenti 2 su 3 (o ultime 10 grezze ≥ 7)
function teamMethod(sel) {
  const ok = (x, n) => n >= 5 && x / n >= 0.7;
  const test = v => (sel.dir === 'over' ? v >= sel.k : v <= sel.k);
  const items = [
    { ok: ok(sel.fo.h, sel.fo.n), short: `${sel.fo.name} ${sel.fo.h}/${sel.fo.n}`, text: `partite di ${sel.fo.name}: linea rispettata ${sel.fo.h}/${sel.fo.n} (almeno 70%)` },
    { ok: ok(sel.fp.h, sel.fp.n), short: `${sel.fp.name} ${sel.fp.h}/${sel.fp.n}`, text: `partite di ${sel.fp.name}: linea rispettata ${sel.fp.h}/${sel.fp.n} (almeno 70%)` },
  ];
  const hv = sel.h2h || [];
  if (hv.length >= 2) { const hh = hv.filter(test).length; items.push({ ok: hh >= Math.ceil(hv.length * 2 / 3), short: `precedenti ${hh}/${hv.length}`, text: `precedenti: ${hh}/${hv.length} (servono 2 su 3)` }); }
  else items.push({ ok: ok(sel.raw.h, sel.raw.n), short: `ultime 10 ${sel.raw.h}/${sel.raw.n}`, text: `pochi precedenti: ultime 10 grezze ${sel.raw.h}/${sel.raw.n} (servono 7)` });
  return { score: items.filter(x => x.ok).length, items };
}

// ---------- Selezione: prezzo, affidabilità, classe ----------
function finalize(sel, ctx) {
  sel.key = sigKey(sel);
  const user = ctx.userOdds?.get?.(sel.key);
  if (user > 1) { sel.odds = user; sel.oddsSrc = 'utente'; sel.oddsOther = null; }
  else if (sel.apiOdds > 1) {
    const chk = checkApiOdds(sel.p, sel.apiOdds, sel.apiOther);
    if (chk.ok) { sel.odds = sel.apiOdds; sel.oddsSrc = 'Bet365 (API)'; sel.oddsOther = sel.apiOther || null; }
    else { sel.odds = null; sel.oddsSrc = null; sel.apiRejected = sel.apiOdds; sel.apiRejectWhy = chk.reason; }
  }
  else { sel.odds = null; sel.oddsSrc = null; }
  // scenario prudente (25° percentile dell'incertezza): serve a verificare che il valore regga anche se la stima è un po' ottimista
  sel.pQ = clamp(sel.p - 0.53 * (sel.p - Math.min(sel.p, sel.pLow ?? sel.p)), 0.001, 0.999);
  Object.assign(sel, priceInfo({ p: sel.p, pLow: sel.pQ, odds: sel.odds, oddsOther: sel.oddsOther }));
  // calibrazione storica di questo mercato peggiorata (pendenza < 0,8 = probabilità troppo estreme): meno fiducia
  const fam = String(sel.family || ''), cf = ctx.calib && (ctx.calib[fam] || ctx.calib[fam.split(':')[0]]);
  if (cf && cf.n >= 150 && cf.b < 0.8 && !sel.cons.some(c => c.calib)) sel.cons.push({ sev: 'minor', calib: true, text: `calibrazione storica di questo mercato debole (pendenza ${cf.b.toFixed(2).replace('.', ',')} su ${cf.n} esiti): stime troppo sicure in passato` });
  const majors = sel.cons.filter(c => c.sev === 'major').length, minors = sel.cons.length - majors;
  sel.rel = clamp((sel.relBase ?? 0.6) - 0.07 * minors - 0.22 * majors, 0, 1);
  sel.relLabel = relLabel(sel.rel);
  const win = sel.win || (sel.raw ? { h10: sel.raw.h, n10: sel.raw.n } : null);
  if (sel.type === 'team' && sel.fo && !sel.method) sel.method = teamMethod(sel);
  // titolarità non confermata: mai una classe alta
  const t = sel.tit;
  const cap = t && !t.official ? (t.pStart >= 0.85 ? null : t.pStart >= 0.7 ? 'Forte' : 'Interessante') : null;
  const c = classifyFb({ p: sel.p, ev: sel.ev, evLow: sel.evLow, edge: sel.edge, rel: sel.rel, cons: sel.cons, fair: sel.fair, method: sel.method, win, cap });
  sel.level = c.level; sel.stat = c.stat || null; sel.why = c.why || null; sel.pending = !!c.pending; sel.longshot = !!c.longshot;
  const mBonus = sel.method ? 6 * sel.method.score - 6 : 0;
  sel.score = sel.ev != null ? Math.round(clamp(55 + 320 * sel.ev + mBonus, 0, 100)) : Math.round(clamp(100 * (0.55 * sel.p + 0.45 * sel.rel) - 6 * minors + mBonus, 0, 100));
  return sel;
}
// classifica: prima la classe, poi a parità di classe la probabilità più alta (a pari probabilità: valore, poi affidabilità)
const better = (a, b) => (rankW(b) - rankW(a)) || (Math.round(b.p * 100) - Math.round(a.p * 100)) || ((b.ev ?? -9) - (a.ev ?? -9)) || (b.rel - a.rel);

// Scegli la linea da mostrare: con quote → valore atteso più alto; senza → la più probabile che paga almeno la quota giusta minima
// Linea proposta: nella fascia di quota giusta [minFair, MAX_FAIR] (default 1,50–2,20), la più probabile.
// Le linee sotto 1,50 hanno margine troppo piccolo: un errore di stima di pochi punti le rende perdenti.
export const MAX_FAIR = 2.2;
function pickLine(lines, minFair) {
  // quote vere: tra le linee del bookmaker, quella con più valore atteso, solo se la quota è nella fascia giocabile
  const live = lines.filter(l => l.level !== FB.NO);
  const inOdds = l => l.odds >= minFair && l.odds <= 2.6 && l.fair >= minFair - 0.005;
  const val = live.filter(l => l.odds > 1 && inOdds(l) && l.ev > 0.02).sort((a, b) => b.ev - a.ev)[0];
  if (val) return val;
  // nessuna quota con vantaggio: la linea più probabile tra quelle quotate nella fascia giocabile, poi quelle del modello
  const book = live.filter(l => l.odds > 1 && inOdds(l) && l.p >= 0.42).sort((a, b) => b.p - a.p)[0];
  if (book) return book;
  const ok = live.filter(l => !(l.odds > 1) && l.fair >= minFair && l.fair <= MAX_FAIR);
  const withOdds = ok.filter(l => l.ev != null && l.ev > 0);
  if (withOdds.length) return withOdds.sort((a, b) => b.ev - a.ev)[0];
  return ok.filter(l => l.p >= 0.45).sort((a, b) => b.p - a.p)[0] || null;
}
function pickValue(lines, best) {
  return lines.filter(l => l !== best && l.level !== FB.NO && l.fair >= 1.6 && l.fair <= 3.6 && l.p >= 0.3 && (!best || l.fair > best.fair))
    .sort((a, b) => ((b.ev ?? -9) - (a.ev ?? -9)) || (b.p * b.rel - a.p * a.rel))[0] || null;
}

// ---------- Analisi completa ----------
export function analyzeMatch(input) {
  const { fixture, homeFixtures = [], awayFixtures = [], minFair = 1.5, lineup = null, ref = null, injuries = null, h2h = [], odds = null,
    eloRows = null, calib = null, userOdds = null, homeSeason = null, awaySeason = null, coach = null, now = Date.now() } = input;
  const params = mergeParams(input.params);
  const hId = fixture.teams.home.id, aId = fixture.teams.away.id;
  const names = { A: fixture.teams.home.name, B: fixture.teams.away.name };
  const fxA = homeFixtures.slice(0, 20), fxB = awayFixtures.slice(0, 20);
  const allFx = [...new Map([...fxA, ...fxB, ...h2h].map(f => [f.id, f])).values()];
  const warnings = [], info = [];

  // ----- forza delle squadre -----
  const share = list => { let a = 0, b = 0; list.forEach((fx, i) => { const isH = fx.home.id === (list === fxA ? hId : aId); const own = fx.teams?.[isH ? fx.home.id : fx.away.id], op = fx.teams?.[isH ? fx.away.id : fx.home.id]; if (own?.shots != null && op?.shots != null) { const w = Math.pow(0.92, i); a += w * own.shots; b += w * op.shots; } }); return a + b ? a / (a + b) : null; };
  const ratings = makeRatings({ eloRows, fixtures: allFx, A: { id: hId, name: names.A }, B: { id: aId, name: names.B }, odds, shotShare: { [hId]: share(fxA), [aId]: share(fxB) } });
  ratings.A.id = hId; ratings.B.id = aId;
  const coachA = coach?.A ? new Date(coach.A) : null, coachB = coach?.B ? new Date(coach.B) : null;
  const sA = teamSample(hId, fxA, ratings, params, coachA), sB = teamSample(aId, fxB, ratings, params, coachB);
  const ctx = { A: { id: hId }, B: { id: aId }, sA, sB, ratings, params, userOdds, calib, odds, minFair, ref, injuries, lineup, h2h, date: fixture.fixture?.date };

  // ----- modelli di squadra -----
  const team = {};
  team.shots = teamMetricModel('shots', ctx);
  ctx.shotsModel = team.shots;
  for (const m of METRICS) if (m !== 'shots') team[m] = teamMetricModel(m, ctx);
  // mercato: media del bookmaker per le linee disponibili (corner, cartellini, tiri in porta…)
  for (const m of METRICS) {
    const tm = team[m];
    if (!tm) continue;
    for (const sc of ['A', 'B', 'T']) {
      const pr = odds?.ou?.[m]?.[sc];
      if (!pr) continue;
      const mk = marketMean(pr, tm[sc].phi);
      if (mk) { tm[sc] = blendMarket(tm[sc], mk.mu, params.marketW); tm[sc].mkt = mk; }
    }
    if (!odds?.ou?.[m]?.T && (tm.A.muMkt || tm.B.muMkt)) tm.T = { ...totalOf(tm.A, tm.B), muModel: tm.A.muModel + tm.B.muModel };
  }
  // medie grezze pesate (per il contesto dei giocatori e per le tabelle)
  const wAvg = (smp, key, side = 'own') => { let s = 0, w = 0; for (const r of smp) { const v = r[side]?.[key]; if (v != null) { s += r.w * v; w += r.w; } } return w ? s / w : null; };
  const teamAvg = { A: {}, B: {}, Ac: {}, Bc: {} };
  for (const m of METRICS) { teamAvg.A[m] = wAvg(sA, m); teamAvg.B[m] = wAvg(sB, m); teamAvg.Ac[m] = wAvg(sA, m, 'opp'); teamAvg.Bc[m] = wAvg(sB, m, 'opp'); }

  // ----- qualità dei dati -----
  const ratingQ = ratings.gapSrc?.includes('quote') ? 1 : ratings.gapSrc === 'ClubElo' ? 0.9 : ratings.gapSrc === 'stima' ? 0.6 : 0.35;
  if (sA.length < 8) warnings.push(`${names.A}: solo ${sA.length} partite con statistiche complete.`);
  if (sB.length < 8) warnings.push(`${names.B}: solo ${sB.length} partite con statistiche complete.`);
  if (ratings.gap == null) warnings.push('Livello delle due squadre non misurabile (niente quote 1X2, squadre non presenti su ClubElo): i numeri non sono corretti per la forza dell\'avversario. Affidabilità ridotta.');
  else {
    const fav = ratings.gap >= 0 ? names.A : names.B;
    info.push(`Forza (${ratings.gapSrc}): ${fav} più forte di ${Math.round(Math.abs(ratings.gap))} punti Elo a campo neutro${ratings.A.R ? ` · ${names.A} ${Math.round(ratings.A.R)}` : ''}${ratings.B.R ? ` · ${names.B} ${Math.round(ratings.B.R)}` : ''}.`);
    if (ratings.gapMkt != null && ratings.gapElo != null && Math.abs(ratings.gapMkt - ratings.gapElo) > 150) warnings.push(`Il mercato vede le squadre diversamente da ClubElo (${Math.round(ratings.gapMkt)} contro ${Math.round(ratings.gapElo)} punti): possibili assenze, turnover o motivazioni. Uso soprattutto le quote.`);
  }
  const dA = ratings.dom[hId], dB = ratings.dom[aId];
  const isCup = !LEAGUE_LEVEL[fixture.league?.id] && !(dA && dA.id === fixture.league?.id) && !UEFA.has(fixture.league?.id);
  if (dA && dB && dA.id !== dB.id && dA.level && dB.level && Math.abs(dA.level - dB.level) >= 80) warnings.push(`Squadre di campionati di livello diverso${isCup ? ' (partita di coppa)' : ''}: i dati di ciascuna sono raccolti contro avversari di altro livello e sono stati riportati alla forza dell'avversario di oggi.${isCup ? ' In coppa la favorita può fare turnover: controlla le formazioni.' : ''}`);
  if (coachA && sA.some(r => new Date(r.date) < coachA)) info.push(`${names.A}: cambio di allenatore il ${coachA.toLocaleDateString('it-IT')} → partite precedenti pesate la metà.`);
  if (coachB && sB.some(r => new Date(r.date) < coachB)) info.push(`${names.B}: cambio di allenatore il ${coachB.toLocaleDateString('it-IT')} → partite precedenti pesate la metà.`);
  const aetN = [...sA, ...sB].filter(r => r.fx.aet).length;
  if (aetN) info.push(`${aetN} partite del campione sono finite ai supplementari: le loro statistiche includono i 30' extra.`);

  // ----- giocatori -----
  const zoneBase = zoneBaselines(allFx);
  const sqA = squad(hId, fxA, lineup), sqB = squad(aId, fxB, lineup);
  const pctx = { lineup, ref: ref && ref.status === 'ok' ? ref : null, injuries, zoneBase, h2h };
  const mA = {}, mB = {};
  for (const m of METRICS) { if (team[m]) { mA[m] = team[m].A; mB[m] = team[m].B; } }
  const plA = projectPlayers(pctx, { fixtures: fxA, oppFixtures: fxB, teamId: hId, oppId: aId, isHomeNext: true, teamName: names.A, oppName: names.B, oppSquad: sqB, teamModel: mA, oppTeamModel: mB, teamAvg: teamAvg.A, oppAvg: teamAvg.B });
  const plB = projectPlayers(pctx, { fixtures: fxB, oppFixtures: fxA, teamId: aId, oppId: hId, isHomeNext: false, teamName: names.B, oppName: names.A, oppSquad: sqA, teamModel: mB, oppTeamModel: mA, teamAvg: teamAvg.B, oppAvg: teamAvg.A });

  // ----- selezioni -----
  const sels = [];
  const valueSels = [];
  const scopeName = sc => (sc === 'T' ? 'totali partita' : names[sc]);

  // === statistiche di squadra ===
  const now0 = ctx.date ? Date.parse(ctx.date) : now;
  for (const m of METRICS) {
    const tm = team[m];
    if (!tm) continue;
    const D = params.D[m];
    for (const sc of ['A', 'B', 'T']) {
      const side = tm[sc];
      if (!(side?.mu > 0)) continue;
      // campioni "riportati a oggi": ogni partita passata come se fosse giocata contro l'avversario di oggi
      const adjOf = (smp, which, gNow, styleK) => smp.map(r => {
        const v = which === 'made' ? r.own[m] : r.opp[m];
        if (v == null) return null;
        const d = which === 'made' ? r.delta : r.delta == null ? null : -r.delta;
        return v / gOf(d, D) * gNow * styleK;
      }).filter(v => v != null);
      let adjOwn, adjOpp, rawOwn, rawOpp, ownName, oppName;
      if (sc === 'T') {
        const tot = smp => smp.map(r => (r.own[m] != null && r.opp[m] != null ? r.own[m] + r.opp[m] : null)).filter(v => v != null);
        rawOwn = tot(sA); rawOpp = tot(sB);
        const k = side.muModel / Math.max(0.1, (meanOf(rawOwn) + meanOf(rawOpp)) / 2);
        adjOwn = rawOwn.map(v => v * k); adjOpp = rawOpp.map(v => v * k);
        ownName = `partite ${names.A}`; oppName = `partite ${names.B}`;
      } else {
        const own = sc === 'A' ? sA : sB, opp = sc === 'A' ? sB : sA, s0 = tm[sc];
        rawOwn = own.map(r => r.own[m]).filter(v => v != null); rawOpp = opp.map(r => r.opp[m]).filter(v => v != null);
        adjOwn = adjOf(own, 'made', s0.g, s0.d.est / tm.base); adjOpp = adjOf(opp, 'conc', s0.g, s0.a.est / tm.base);
        ownName = names[sc]; oppName = `concessi da ${names[sc === 'A' ? 'B' : 'A']}`;
      }
      const hv = h2h.filter(fx => (now0 - Date.parse(fx.date)) / 3.156e10 <= 4).map(fx => {
        const a = fx.teams?.[hId]?.[m], b = fx.teams?.[aId]?.[m];
        if (a == null || b == null) return null;
        return sc === 'A' ? a : sc === 'B' ? b : a + b;
      }).filter(v => v != null);
      const strongSide = sc === 'T' ? null : (sc === 'A' ? tm.A.delta : tm.B.delta);
      const lines = { over: [], under: [] };
      for (const dir of ['over', 'under']) {
        const lo = Math.max(dir === 'over' ? 1 : 0, Math.floor(side.mu * 0.45)), hi = Math.ceil(side.mu * 1.7) + 1;
        for (let k = lo; k <= hi; k++) {
          const L = dir === 'over' ? k - 0.5 : k + 0.5;
          // con le quote vere, solo le linee che il bookmaker offre davvero
          const bookL = odds?.ou?.[m]?.[sc];
          if (bookL?.length && !bookL.some(x => Math.abs(x.line - L) < 1e-6 && (dir === 'over' ? x.over : x.under))) continue;
          const [bMin, bMax] = lineBounds(m, sc, sc === 'T' ? Math.abs(tm.A.delta ?? 0) : (strongSide ?? 0));
          if (L < bMin || L > bMax) continue;
          const lp = lineProb(side, dir, k);
          const fam = 'team:' + m;
          const p = calibrate(lp.p, fam, calib), pLow = calibrate(lp.pLow, fam, calib), pHigh = calibrate(lp.pHigh, fam, calib);
          if (p < 0.2 || p > 0.985) continue;
          const test = dir === 'over' ? v => v > k - 0.5 : v => v < k + 0.5;
          const share = l => (l.length ? l.filter(test).length / l.length : null);
          const cons = [], pros = [];
          const sAdj = share(adjOwn), sAdjO = share(adjOpp), sRaw = share(rawOwn.slice(0, 10));
          const lineTxt = dir === 'over' ? `Over ${fmt(k - 0.5)}` : `Under ${fmt(k + 0.5)}`;
          if (sAdj != null && sAdj < 0.45) cons.push({ sev: sAdj < 0.35 ? 'major' : 'minor', text: `${ownName}: riportate alla forza di oggi, solo ${Math.round(sAdj * 100)}% delle partite rispettano ${lineTxt}` });
          else if (sAdj >= 0.7) pros.push(`${ownName}: ${Math.round(sAdj * 100)}% delle partite (riportate al livello di oggi) rispettano la linea`);
          if (sAdjO != null && sAdjO < 0.4) cons.push({ sev: 'minor', text: `${oppName}: solo ${Math.round(sAdjO * 100)}% dei casi va nella stessa direzione` });
          else if (sAdjO >= 0.7) pros.push(`${oppName}: ${Math.round(sAdjO * 100)}% dei casi va nella stessa direzione`);
          if (sRaw != null && sRaw < 0.4 && (sAdj ?? 0) >= 0.45) cons.push({ sev: 'minor', text: `nei dati grezzi (ultime 10) solo ${Math.round(sRaw * 100)}%: la differenza nasce dalla correzione per il livello dell'avversario, verificala` });
          if (hv.length >= 2) {
            const hh = hv.filter(test).length, hm = meanOf(hv);
            const margin = dir === 'over' ? (k - 0.5 - hm) / (k - 0.5) : (hm - (k + 0.5)) / (k + 0.5);
            if (hh === 0 && margin >= 0.2) cons.push({ sev: 'major', text: `precedenti diretti tutti contrari (${hv.join(' · ')}), con margine ampio` });
            else if (hh / hv.length < 0.5) cons.push({ sev: 'minor', text: `precedenti diretti contrari: ${hh}/${hv.length} (${hv.join(' · ')})` });
            else if (hh === hv.length) pros.push(`precedenti diretti favorevoli: ${hh}/${hv.length} (${hv.join(' · ')})`);
          }
          if (side.muMkt) {
            const ratio = side.muModel / side.muMkt;
            const lr = Math.abs(Math.log(ratio));
            if (lr > Math.log(1.28)) cons.push({ sev: 'major', text: `il modello (${fmt(side.muModel)}) si discosta del ${Math.round(Math.abs(ratio - 1) * 100)}% dalla media del bookmaker (${fmt(side.muMkt)}): manca probabilmente un'informazione (assenze, turnover)` });
            else if (lr > Math.log(1.12)) cons.push({ sev: 'minor', text: `modello ${fmt(side.muModel)} contro mercato ${fmt(side.muMkt)}` });
            else pros.push(`modello in linea con il bookmaker (${fmt(side.muModel)} contro ${fmt(side.muMkt)})`);
          }
          if (strongSide != null && VOLUME.has(m)) {
            if (dir === 'under' && strongSide >= 200) cons.push({ sev: 'minor', text: `${names[sc]} è nettamente più forte (+${Math.round(strongSide)} Elo con il campo): la partita può svilupparsi a senso unico, attenzione agli Under` });
            if (dir === 'over' && strongSide <= -200) cons.push({ sev: 'minor', text: `${names[sc]} è nettamente più debole (${Math.round(strongSide)} Elo): rischio di subire la partita` });
            if (dir === 'over' && strongSide >= 200) pros.push(`${names[sc]} nettamente più forte: probabile dominio territoriale`);
          }
          if (sc !== 'T') {
            const s0 = tm[sc];
            const venR = s0.a.venue / s0.a.general;
            const muV = s0.mu * venR;
            if (s0.a.nv >= 4 && (dir === 'over' ? muV < k - 0.5 : muV > k + 0.5) && (dir === 'over' ? s0.mu > k - 0.5 : s0.mu < k + 0.5)) cons.push({ sev: 'minor', text: `il rendimento ${sc === 'A' ? 'in casa' : 'in trasferta'} (${fmt(muV)}) va nella direzione opposta` });
            const own = sc === 'A' ? adjOwn : adjOwn;
            const m5 = meanOf(own.slice(0, 5)), mAll = meanOf(own);
            if (own.length >= 10 && dir === 'over' && m5 < mAll * 0.8) cons.push({ sev: 'minor', text: `calo nelle ultime 5 (${fmt(m5)} contro ${fmt(mAll)})` });
            if (own.length >= 10 && dir === 'under' && m5 > mAll * 1.2) cons.push({ sev: 'minor', text: `crescita nelle ultime 5 (${fmt(m5)} contro ${fmt(mAll)})` });
          }
          if ((m === 'fouls' || m === 'cards') && ref?.status === 'ok') {
            const g = m === 'cards' ? ref.cardsGrade : ref.grade;
            if (g === 'alto') (dir === 'over' ? pros : cons).push(dir === 'over' ? `arbitro sopra la media (${m === 'cards' ? 'cartellini' : 'falli'})` : { sev: 'minor', text: 'arbitro che fischia sopra la media' });
            if (g === 'basso') (dir === 'under' ? pros : cons).push(dir === 'under' ? 'arbitro sotto la media' : { sev: 'minor', text: 'arbitro che fischia sotto la media' });
          }
          const sd = Math.sqrt(side.mu * side.phiPred);
          const z = dir === 'over' ? (side.mu - (k - 0.5)) / sd : ((k + 0.5) - side.mu) / sd;
          if (Math.abs(z) < 0.25) cons.push({ sev: 'minor', text: `linea vicinissima all'atteso (${fmt(side.mu)}): esito molto incerto` });
          if (sA.length < 8 || sB.length < 8) cons.push({ sev: 'minor', text: 'campione ridotto' });
          if (ratings.gap == null) cons.push({ sev: 'minor', text: 'livello delle squadre non misurato' });
          // a precedenti tutti contrari serve una spiegazione: ricalcolo con i precedenti dentro la probabilità
          let pF = p, pLowF = pLow;
          if (hv.length >= 2) {
            const hh = hv.filter(test).length;
            pF = (p * 12 + hh) / (12 + hv.length); pLowF = Math.min(pLow, pF);
          }
          const odd = ouOdds(odds?.ou?.[m]?.[sc], dir, k);
          const sel = finalize({
            type: 'team', group: 'team', family: 'team:' + m, metric: m, scope: sc, dir, k, prio: PRIO[m],
            label: `${TEAM_METRICS[m]} ${scopeName(sc)}`, line: lineTxt, team: sc === 'T' ? null : names[sc],
            p: pF, pLow: pLowF, pHigh, pModel: lp.p, expected: r1(side.mu), muModel: r1(side.muModel), muMkt: side.muMkt ? r1(side.muMkt) : null,
            median: nbMedian(side.mu, side.phiPred), cv: side.cv, base: r1(sc === 'T' ? tm.base * 2 : tm.base), apiOdds: odd?.odds, apiOther: odd?.other,
            relBase: clamp(0.35 * Math.min(1, (sA.length + sB.length) / 30) + 0.25 * ratingQ + 0.15 * Math.min(1, Math.min(rawOwn.length, rawOpp.length) / 12) + 0.25 * (side.muMkt ? 1 : 0.85), 0, 1),
            cons, pros, h2h: hv, fo: { h: adjOwn.filter(test).length, n: adjOwn.length, name: ownName }, fp: { h: adjOpp.filter(test).length, n: adjOpp.length, name: oppName },
            raw: { h: rawOwn.slice(0, 10).filter(test).length, n: Math.min(10, rawOwn.length) },
            series: rawOwn.slice(0, 10).reverse(), thr: dir === 'over' ? k - 0.5 : k + 0.5,
            spec: { type: 'team', metric: m, scope: sc, dir, k },
          }, ctx);
          sel.context = teamContext({ m, sc, dir, L: dir === 'over' ? k - 0.5 : k + 0.5, mu: side.mu, delta: sc === 'T' ? (tm.A.delta ?? null) : strongSide, names, hv, ref, home: names.A });
          sel.text = `Atteso ${fmt(side.mu)} ${TEAM_METRICS[m].toLowerCase()}${side.muMkt ? ` (modello ${fmt(side.muModel)}, bookmaker ${fmt(side.muMkt)})` : ''} · tra squadre pari livello ${fmt(sc === 'T' ? tm.base * 2 : tm.base)}. Probabilità ${pct(sel.p)} (intervallo ${pct(sel.pLow)}–${pct(sel.pHigh)}).`;
          lines[dir].push(sel);
        }
      }
      for (const dir of ['over', 'under']) for (const l of lines[dir]) l.ladder = lines[dir].map(x => ({ k: x.k, line: x.line, p: x.p, fair: x.fair, level: x.level, ev: x.ev }));
      const bo = pickLine(lines.over, minFair), bu = pickLine(lines.under, minFair);
      const head = [bo, bu].filter(Boolean).sort(better)[0];
      if (head) { sels.push(head); const v = pickValue(lines[head.dir], head); if (v) valueSels.push({ ...v, kind: 'valore' }); }
      // Selezioni che "sembrano sicure" (frequenza grezza alta) ma che il motore scarta: le mostro con il motivo
      for (const dir of ['over', 'under']) for (const l of lines[dir]) if (l.level === FB.NO && l.raw.n >= 6 && l.raw.h / l.raw.n >= 0.7 && l.fair >= 1.15) l.trap = true;
      const traps = [...lines.over, ...lines.under].filter(l => l.trap).sort((a, b) => b.raw.h / b.raw.n - a.raw.h / a.raw.n);
      if (traps[0]) sels.push({ ...traps[0], hidden: true });
    }
  }

  // === giocatori ===
  const playerSels = (profiles, scope) => {
    for (const pr of profiles) for (const [mk, def] of Object.entries(PLAYER_MARKETS)) {
      const mm = pr.markets[mk];
      if (!mm) continue;
      const lines = [];
      const bookP = (odds?.players || []).filter(x => x.mkey === mk && samePlayer(x.player, pr.name));
      const ks = bookP.length ? [...new Set(bookP.map(x => x.k))].filter(k => k >= 1 && k <= 8) : def.ks;
      for (const k of ks) {
        const lp = playerLineProb(pr, mm, k);
        const bp = bookP.find(x => x.k === k);
        const fam = 'player:' + mk;
        const p = calibrate(lp.p, fam, calib), pLow = calibrate(lp.pLow, fam, calib), pHigh = calibrate(lp.pHigh, fam, calib);
        if (p < 0.25 || p > 0.985) continue;
        const vals = mm.vals;
        const win = { h5: vals.slice(0, 5).filter(v => v >= k).length, n5: Math.min(5, vals.length), h10: vals.slice(0, 10).filter(v => v >= k).length, n10: Math.min(10, vals.length), h15: vals.filter(v => v >= k).length, n15: vals.length };
        const cons = [], pros = [];
        if (!pr.tit.official) {
          if (pr.tit.pStart < 0.6) cons.push({ sev: 'major', text: `titolarità incerta (${pct(pr.tit.pStart)})` });
          else if (pr.tit.pStart < 0.8) cons.push({ sev: 'minor', text: `titolarità non sicura (${pct(pr.tit.pStart)}): aggiorna con le ufficiali` });
        } else pros.push('titolare ufficiale');
        if (/dubbio/.test(pr.tit.label)) cons.push({ sev: 'major', text: pr.tit.label });
        const r10 = win.n10 ? win.h10 / win.n10 : null;
        if (r10 != null && p >= 0.6 && r10 <= 0.25) cons.push({ sev: 'major', text: `nelle ultime ${win.n10} da titolare ha raggiunto ${k}+ solo ${win.h10} volte` });
        else if (r10 != null && p >= 0.6 && r10 <= 0.4) cons.push({ sev: 'minor', text: `frequenza reale più bassa della stima: ${win.h10}/${win.n10} nelle ultime ${win.n10}` });
        else if (r10 >= 0.7) pros.push(`${win.h10}/${win.n10} nelle ultime ${win.n10} da titolare`);
        const rate5 = vals.slice(0, 5).reduce((s, v) => s + v, 0) / Math.max(1, pr.starts.slice(0, 5).reduce((s, a) => s + a.min, 0)) * 90;
        if (vals.length >= 8 && rate5 < mm.rate90 * 0.65) cons.push({ sev: 'minor', text: `calo nelle ultime 5 (${fmt(rate5)}/90 contro ${fmt(mm.rate90)}/90)` });
        if (mm.prim <= 0.85) cons.push({ sev: 'minor', text: `incrocio sfavorevole (×${fmt(mm.prim)}): ${mm.primText}` });
        else if (mm.prim >= 1.15) pros.push(`incrocio favorevole (×${fmt(mm.prim)}): ${mm.primText}`);
        if (mm.teamR >= 1.12) pros.push(`la squadra dovrebbe produrre più del solito in questa partita (×${fmt(mm.teamR)})`);
        else if (mm.teamR <= 0.85) cons.push({ sev: 'minor', text: `la squadra dovrebbe produrre meno del solito (×${fmt(mm.teamR)})` });
        if (pr.avgMin < 65) cons.push({ sev: 'minor', text: `minuti medi bassi (${pr.avgMin}')` });
        if (mm.venueN >= 3 && p >= 0.6 && mm.venueHits(k) / mm.venueN <= 0.35) cons.push({ sev: 'minor', text: `${mm.venueHits(k)}/${mm.venueN} ${scope === 'A' ? 'in casa' : 'in trasferta'}` });
        if (pr.n < 6) cons.push({ sev: 'minor', text: `solo ${pr.n} partite da titolare nel campione` });
        if (isCup && !pr.tit.official) cons.push({ sev: 'minor', text: 'partita di coppa: turnover possibile' });
        if (mm.hVals.length >= 2) {
          const hh = mm.hVals.filter(v => v >= k).length;
          if (hh === mm.hVals.length) pros.push(`precedenti contro ${pr.team === names.A ? names.B : names.A}: ${hh}/${mm.hVals.length}`);
          else if (hh === 0) cons.push({ sev: 'minor', text: `precedenti contro questo avversario: 0/${mm.hVals.length}` });
        }
        const method = studyMethod(mk, k, mm, pr, win);
        const pctx = method ? `${pr.name}${pr.pos ? ` (${({ G: 'portiere', D: 'difensore', M: 'centrocampista', F: 'attaccante' })[typeof pr.pos === 'object' ? pr.pos?.zone : pr.pos] || ''})`.replace(' ()', '') : ''}: ${method.items.map(x => x.text).join('; ')}.` : null;
        if (method) { if (method.score >= 2) pros.unshift(`metodo ${method.score}/3: ${method.items.filter(x => x.ok).map(x => x.short).join(' · ')}`); }
        if (mm.refv != null && (mk === 'foulsC' || mk === 'foulsD')) { if (mm.refv > 0) pros.push('arbitro che fischia sopra la media'); else if (mm.refv < 0) cons.push({ sev: 'minor', text: 'arbitro che fischia sotto la media' }); }
        const sel = finalize({
          type: 'player', group: 'player', family: 'player:' + mk, mkey: mk, k, side: scope, prio: mk === 'shots' ? PRIO.pshots : mk === 'sot' ? PRIO.sot : mk === 'offsides' ? PRIO.offsides : PRIO.fouls,
          player: { id: pr.id, name: pr.name, photo: pr.photo, pos: pr.zone }, team: pr.team, market: def.label, line: `${k}+`,
          p, pLow, pHigh, pModel: lp.p, pPlay: lp.pPlay, lam: r1(mm.lam), rate90: mm.rate90, prim: mm.prim, primText: mm.primText, primLabel: mm.primLabel, teamR: mm.teamR,
          avg: r1(mm.rawAvg), avgMin: pr.avgMin, projMin: Math.round(pr.projMin), tit: pr.tit, win, games: pr.games, series: vals.slice(0, 10).reverse(), thr: k,
          relBase: clamp(0.3 * Math.min(1, pr.n / 12) + 0.25 * (pr.tit.official ? 1 : pr.tit.pStart) + 0.2 * ratingQ + 0.15 * (pr.facing.length || mk === 'shots' || mk === 'sot' || mk === 'offsides' ? 1 : 0.6) + 0.1 * Math.min(1, pr.starts.reduce((s, a) => s + a.min, 0) / 1000), 0, 1),
          apiOdds: bp?.over, apiOther: bp?.under, cons, pros, method, context: pctx, spec: { type: 'player', pid: pr.id, mkey: mk, k },
        }, ctx);
        sel.text = `${fmt(mm.rate90)} ${def.unit}/90 → attesi ≈${fmt(mm.lam)} in ${Math.round(pr.projMin)}'. ${mm.primText}. Probabilità ${pct(sel.p)} se gioca (intervallo ${pct(sel.pLow)}–${pct(sel.pHigh)}).`;
        lines.push(sel);
      }
      if (!lines.length) continue;
      for (const l of lines) l.ladder = lines.map(x => ({ k: x.k, line: x.line, p: x.p, fair: x.fair, level: x.level, ev: x.ev }));
      const best = pickLine(lines, minFair);
      if (best) { sels.push(best); const v = pickValue(lines, best); if (v) valueSels.push({ ...v, kind: 'valore' }); }
      const trap = lines.find(l => l.level === FB.NO && l.win.n10 >= 6 && l.win.h10 / l.win.n10 >= 0.7 && l.fair >= 1.15);
      if (trap) sels.push({ ...trap, hidden: true });
    }
  };
  playerSels(plA, 'A'); playerSels(plB, 'B');

  // === GOAL / NO GOAL e gol ===
  const goals = buildGoals({ ctx, params, ratings, sA, sB, h2h, odds, calib, names, injuries, lineup, plA, plB, ratingQ, hId, aId, fxA, fxB, homeSeason, awaySeason });
  for (const s of goals.sels) sels.push(s);

  // === Giocatore ammonito ===
  const cardRaw = cardsModule({ zoneBase, ref: ref && ref.status === 'ok' ? ref : null, h2h }, [
    { players: plA, teamModel: mA, teamAvg: teamAvg.A, teamName: names.A, oppName: names.B },
    { players: plB, teamModel: mB, teamAvg: teamAvg.B, teamName: names.B, oppName: names.A },
  ]);
  const cards = cardRaw.map(c => {
    const fam = 'player:ycard';
    const p = calibrate(c.p, fam, calib), pLow = calibrate(c.pLow, fam, calib), pHigh = calibrate(c.pHigh, fam, calib);
    const cons = [], pros = [];
    if (!c.opp.length) cons.push({ sev: 'minor', text: 'avversario diretto non identificato: duello non stimato' });
    else pros.push(c.reasons[1]);
    if (!c.tit.official && c.tit.pStart < 0.8) cons.push({ sev: c.tit.pStart < 0.6 ? 'major' : 'minor', text: `titolarità ${c.tit.label} (${pct(c.tit.pStart)})` });
    if (!c.ref) cons.push({ sev: 'minor', text: 'arbitro non disponibile o con poche partite' });
    if (c.n < 6) cons.push({ sev: 'minor', text: `campione ridotto (${c.n} partite)` });
    if (c.subOff >= 0.4) cons.push({ sev: 'minor', text: `sostituito spesso prima dell'80' (${pct(c.subOff)})` });
    if (c.h2h?.cards) pros.push(`ammonito ${c.h2h.cards} volte nei ${c.h2h.n} precedenti contro questo avversario`);
    const api = odds?.booking?.[normTeam(c.player.name)];
    const sel = finalize({
      type: 'player', group: 'card', family: fam, mkey: 'ycard', k: 1, side: c.team === names.A ? 'A' : 'B', prio: PRIO.cards,
      player: c.player, team: c.team, market: 'Ammonizione', line: 'Sì', p, pLow, pHigh, pModel: c.p, apiOdds: api,
      relBase: c.rel, cons, pros, tit: c.tit, spec: { type: 'player', pid: c.player.id, mkey: 'ycard', k: 1 }, card: c,
      win: { h5: c.c5, n5: Math.min(5, c.n), h10: c.c10, n10: Math.min(10, c.n), h15: Math.round(c.bookedPct * c.n), n15: c.n }, games: c.games, avgMin: c.avgMin,
      series: (c.games || []).slice(0, 10).map(g => g.ycard).reverse(), thr: 1,
    }, ctx);
    sel.text = `${c.reasons[0]}. ${c.mainText} Probabilità ${pct(sel.p)} (intervallo ${pct(sel.pLow)}–${pct(sel.pHigh)}) · score di rischio ${c.score}/100.`;
    return sel;
  });
  // ammonito: dal più probabile; a 2 punti di differenza o meno passa avanti chi ha l'affidabilità più alta
  const RELW = { alta: 2, media: 1, bassa: 0 };
  cards.sort((x, y) => (Math.abs(x.p - y.p) <= 0.02 ? (RELW[y.relLabel] - RELW[x.relLabel]) || (y.p - x.p) : y.p - x.p));
  // l'ammonito è una sezione a parte (senza classe): non entra nella classifica dei segnali

  // === Ritardi statistici ===
  let streaks = { top: [], scanned: 0 };
  if (!input.skipStreaks) {
    const rowsA = homeSeason ? seasonRows(hId, homeSeason).filter(r => Date.parse(r.date) < now0) : [];
    const rowsB = awaySeason ? seasonRows(aId, awaySeason).filter(r => Date.parse(r.date) < now0) : [];
    const pById = new Map([...plA, ...plB].map(p => [p.id, p]));
    const nextProb = e => streakNext(e, { team, goals, pById, hId, aId, names, calib });
    streaks = streaksModule({ now: now0, nextProb, teams: [{ id: hId, name: names.A, rows: rowsA, fixtures: fxA }, { id: aId, name: names.B, rows: rowsB, fixtures: fxB }] });
    for (const e of streaks.top) {
      if (!e.sel) continue;
      const s = finalize({ ...e.sel, cons: [...(e.sel.cons || [])], pros: [] }, ctx);
      if (e.changed) s.cons.push({ sev: 'minor', text: 'la frequenza dell\'evento è calata di recente: il ritardo può riflettere un cambiamento reale' });
      e.selection = finalize(s, ctx);
    }
  }

  // ----- ordinamenti e gruppi -----
  const shown = sels.filter(s => !s.hidden);
  const avoid = sels.filter(s => s.hidden || s.level === FB.NO).sort((a, b) => b.p - a.p).slice(0, 12);
  // quote alte (quota giusta oltre 2,50): a parte, a fine studio
  const longshots = [...shown, ...valueSels].filter(s => s.longshot && s.level !== FB.NO && s.p >= 0.25)
    .filter((s, i, arr) => arr.findIndex(x => x.key === s.key) === i).sort((a, b) => (b.p * b.rel) - (a.p * a.rel)).slice(0, 4);
  const visible = shown.filter(s => s.level !== FB.NO && !s.longshot);
  // al massimo 2 Top per partita: gli altri restano Forte
  visible.filter(s => s.level === FB.XX).sort(better).slice(2).forEach(s => { s.level = FB.MF; s.why = 'già due Fortissimo in questa partita'; });
  const best = visible.filter(s => levelW(s.level) >= 4).sort(better);
  const byPrio = {};
  for (const s of visible) (byPrio[s.prio] ||= []).push(s);
  for (const k of Object.keys(byPrio)) byPrio[k].sort(better);
  const uncertain = visible.filter(s => s.type === 'player' && s.tit && !s.tit.official && s.tit.pStart < 0.8 && s.p >= 0.55).sort(better);
  const value = valueSels.filter(s => s.level !== FB.NO && !s.longshot).sort(better);
  // i 10 segnali migliori della partita (classifica unica)
  const top10 = [...visible, ...value].filter((s, i, arr) => arr.findIndex(x => x.key === s.key) === i && s.fair >= minFair - 0.005).sort(better).slice(0, 10);

  // ----- doppia della partita -----
  const cand = [...visible.filter(s => s.group !== 'goals' || s.p >= 0.45), ...value].filter((s, i, arr) => arr.findIndex(x => x.key === s.key) === i);
  for (const s of cand) { s.matchId = fixture.fixture.id; s.conflictKey = conflictKey(s); }
  // doppia della partita: le due migliori della classifica che si possono combinare (no stessa giocata, correlazione non eccessiva)
  for (const s of top10) { s.matchId = fixture.fixture.id; s.conflictKey = conflictKey(s); }
  let double = null;
  for (let i = 0; i < top10.length && !double; i++) for (let j = i + 1; j < top10.length && !double; j++)
    double = bestDouble([top10[i], top10[j]], rhoFb, { sameMatch: true, maxRho: 0.6, minFair: 1, maxFair: 99, legMinFair: 1 });

  // ----- tabelle e informazioni sui dati -----
  const table = {};
  for (const m of METRICS) {
    const tm = team[m];
    const blk = (smp, side) => ({ l5: meanOf(smp.slice(0, 5).map(r => r[side][m]).filter(v => v != null)), l10: meanOf(smp.slice(0, 10).map(r => r[side][m]).filter(v => v != null)), l20: meanOf(smp.map(r => r[side][m]).filter(v => v != null)), venue: meanOf(smp.filter(r => r.isHome === (smp === sA)).map(r => r[side][m]).filter(v => v != null)), nv: smp.filter(r => r.isHome === (smp === sA)).length });
    table[m] = { A: { made: blk(sA, 'own'), conc: blk(sA, 'opp'), mu: tm?.A.mu, muMkt: tm?.A.muMkt }, B: { made: blk(sB, 'own'), conc: blk(sB, 'opp'), mu: tm?.B.mu, muMkt: tm?.B.muMkt }, base: tm?.base, aA: tm?.A.a?.est, dB: tm?.A.d?.est, aB: tm?.B.a?.est, dA: tm?.B.d?.est };
  }
  const dates = [...sA, ...sB].map(r => Date.parse(r.date)).filter(Boolean);
  const dataInfo = {
    nA: sA.length, nB: sB.length, from: dates.length ? new Date(Math.min(...dates)) : null, to: dates.length ? new Date(Math.max(...dates)) : null,
    sources: ['API-Football (partite, statistiche, formazioni, infortuni, arbitro)', odds ? `${odds.book || 'Bet365'} via API-Football (quote)` : null, ratings.hasElo ? 'ClubElo (forza squadre)' : null].filter(Boolean),
    missing: [
      goals.xgShare < 0.3 ? 'xG non fornito da API-Football per queste partite: per i gol uso i tiri in porta' : null,
      !odds ? 'quote Bet365 non disponibili dall\'API: inseriscile nelle schede per il valore atteso' : null,
      'mappe di calore, cross e altezza della linea difensiva: non forniti dalle fonti gratuite (uso posizioni da formazione, fuorigioco provocati e corner per tiro)',
    ].filter(Boolean),
    rating: { gap: ratings.gap, src: ratings.gapSrc, A: ratings.A, B: ratings.B, gapElo: ratings.gapElo, gapMkt: ratings.gapMkt },
  };
  const noValue = !best.length;

  return {
    version: MODEL_VERSION, names, ids: { A: hId, B: aId }, isCup, params,
    selections: sels, visible, best, byPrio, value, avoid, uncertain, goals, cards, streaks, double, top10, longshots,
    team, table, duels: realDuels(sqA, sqB, names.A, names.B, zoneBase).map(d => ({ ...d, a: { ...d.a, fd: r1(d.a.fd), drib: r1(d.a.drib) }, d: { ...d.d, fc: r1(d.d.fc) } })),
    warnings, info, dataInfo, noValue, ratings: dataInfo.rating,
    A: { recs: sA }, B: { recs: sB },
    // compatibilità con le versioni precedenti dello scanner
    players: visible.filter(s => s.type === 'player'), elite: best, main: visible,
  };
}

// ---------- Solo modelli di squadra (taratura dei parametri nel backtest) ----------
export function teamModelsOnly(input) {
  const { fixture, homeFixtures = [], awayFixtures = [], odds = null, eloRows = null } = input;
  const params = mergeParams(input.params);
  const hId = fixture.teams.home.id, aId = fixture.teams.away.id;
  const fxA = homeFixtures.slice(0, 20), fxB = awayFixtures.slice(0, 20);
  const allFx = [...new Map([...fxA, ...fxB].map(f => [f.id, f])).values()];
  const ratings = makeRatings({ eloRows, fixtures: allFx, A: { id: hId, name: fixture.teams.home.name }, B: { id: aId, name: fixture.teams.away.name }, odds });
  ratings.A.id = hId; ratings.B.id = aId;
  const sA = teamSample(hId, fxA, ratings, params), sB = teamSample(aId, fxB, ratings, params);
  const ctx = { A: { id: hId }, B: { id: aId }, sA, sB, ratings, params };
  const team = {};
  team.shots = teamMetricModel('shots', ctx);
  ctx.shotsModel = team.shots;
  for (const m of METRICS) if (m !== 'shots') team[m] = teamMetricModel(m, ctx);
  return { team, ratings, nA: sA.length, nB: sB.length };
}

// ---------- GOAL / NO GOAL ----------
function buildGoals(o) {
  const { ctx, params, ratings, sA, sB, h2h, odds, calib, names, injuries, lineup, plA, plB, ratingQ, hId, aId } = o;
  const gm = goalsModel({ sA, sB, ratings, params, h2h, A: { id: hId }, B: { id: aId }, date: ctx.date });
  let lA = gm.lA, lB = gm.lB, src = 'modello (gol + xG/tiri in porta, corretti per livello)';
  const cons = [], pros = [];
  // assenze offensive e difensive (infortuni o formazione ufficiale)
  const absent = (profiles, teamId) => profiles.filter(p => (injuries?.get(p.id)?.out) || (lineup && (!lineup.teams || lineup.teams.has(teamId)) && !lineup.ids.has(p.id)));
  const shareOut = (teamId, fx) => {
    let tot = 0, out = 0;
    const outIds = new Set([...(injuries ? [...injuries].filter(([, v]) => v.out).map(([id]) => id) : [])]);
    if (lineup && (!lineup.teams || lineup.teams.has(teamId))) {
      const regs = new Map();
      for (const f of fx.slice(0, 10)) for (const p of f.players?.[teamId] || []) if (!p.sub) regs.set(p.id, (regs.get(p.id) || 0) + 1);
      for (const [id, c] of regs) if (c >= 6 && !lineup.ids.has(id)) outIds.add(id);
    }
    for (const f of fx.slice(0, 15)) for (const p of f.players?.[teamId] || []) { const v = (p.goals || 0) + 0.5 * (p.ast || 0) + 0.08 * (p.shots || 0); tot += v; if (outIds.has(p.id)) out += v; }
    return tot ? out / tot : 0;
  };
  const shA = shareOut(hId, o.fxA), shB = shareOut(aId, o.fxB);
  if (shA >= 0.08) { lA *= clamp(1 - 0.55 * shA, 0.75, 1); cons.push({ sev: 'minor', text: `${names.A}: assenti giocatori che valgono il ${Math.round(shA * 100)}% della produzione offensiva` }); }
  if (shB >= 0.08) { lB *= clamp(1 - 0.55 * shB, 0.75, 1); cons.push({ sev: 'minor', text: `${names.B}: assenti giocatori che valgono il ${Math.round(shB * 100)}% della produzione offensiva` }); }
  const lAm = lA, lBm = lB;
  // mercato: 1X2, Under/Over 2,5, Goal/No Goal
  let mkt = null;
  if (odds?.x12) {
    const t = { pH: odds.x12.pH, pA: odds.x12.pA };
    const ou = odds.ou?.goals?.T?.find(x => x.line === 2.5);
    if (ou) t.pO25 = (1 / ou.over) / (1 / ou.over + 1 / ou.under);
    if (odds.btts) t.pBtts = (1 / odds.btts.yes) / (1 / odds.btts.yes + 1 / odds.btts.no);
    const fit = fitMarketLambdas(t, params.rho, lA + lB);
    if (fit) {
      mkt = { lA: fit.lA, lB: fit.lB, t };
      lA = Math.exp(params.marketW * Math.log(lAm) + (1 - params.marketW) * Math.log(fit.lA));
      lB = Math.exp(params.marketW * Math.log(lBm) + (1 - params.marketW) * Math.log(fit.lB));
      src = 'modello + mercato Bet365 (1X2' + (t.pO25 != null ? ', Under/Over 2,5' : '') + (t.pBtts != null ? ', Goal/No Goal' : '') + ')';
    }
  }
  const M = scoreMatrix(lA, lB, params.rho), g = goalMarkets(M);
  const gModel = goalMarkets(scoreMatrix(lAm, lBm, params.rho));
  const cv = Math.sqrt(1 / (gm.aA.neff + params.k.goals) + 1 / (gm.dB.neff + params.k.goals) + Math.pow(Math.LN10 * (ratings.sigma || 200) / params.D.goals, 2) + 0.01) * (mkt ? Math.sqrt(params.marketW) : 1);
  const f = Math.exp(1.2816 * cv);
  const gLo = goalMarkets(scoreMatrix(lA / f, lB / f, params.rho)), gHi = goalMarkets(scoreMatrix(lA * f, lB * f, params.rho));
  const s1 = gm.s1;
  const half = (l1, l2) => (1 - Math.exp(-l1)) * (1 - Math.exp(-l2));
  const b1 = half(lA * s1, lB * s1), b2 = half(lA * (1 - s1), lB * (1 - s1));
  const b1lo = half(lA * s1 / f, lB * s1 / f), b1hi = half(lA * s1 * f, lB * s1 * f), b2lo = half(lA * (1 - s1) / f, lB * (1 - s1) / f), b2hi = half(lA * (1 - s1) * f, lB * (1 - s1) * f);
  // ultime 5/10: frequenze reali di GOAL e gol segnati (solo come controllo)
  const freq = (smp, fn) => { const l = smp.filter(r => r.fx.goals).map(r => fn(r.isHome ? r.fx.goals.h : r.fx.goals.a, r.isHome ? r.fx.goals.a : r.fx.goals.h)); return { f5: l.slice(0, 5), f10: l.slice(0, 10) }; };
  const bt = (gf, ga) => gf > 0 && ga > 0, sc = gf => gf > 0;
  const fA = freq(sA, bt), fB = freq(sB, bt), sAq = freq(sA, sc), sBq = freq(sB, sc);
  const rate = l => (l.length ? l.filter(Boolean).length / l.length : null);
  if (gm.xgShare < 0.3) cons.push({ sev: 'minor', text: 'xG non disponibile per gran parte del campione: stima dai tiri in porta' });
  else pros.push(`xG disponibile nel ${Math.round(gm.xgShare * 100)}% delle partite`);
  if (mkt) {
    const d = gModel.btts - (mkt.t.pBtts ?? goalMarkets(scoreMatrix(mkt.lA, mkt.lB, params.rho)).btts);
    if (Math.abs(d) > 0.15) cons.push({ sev: 'major', text: `il modello (GOAL ${Math.round(gModel.btts * 100)}%) si discosta molto dal mercato: manca probabilmente un'informazione` });
    else if (Math.abs(d) > 0.08) cons.push({ sev: 'minor', text: `modello e mercato non del tutto allineati sul GOAL (${d > 0 ? '+' : ''}${Math.round(d * 100)} punti)` });
    else pros.push('modello e mercato allineati');
  }
  const relBase = clamp(0.35 * Math.min(1, (gm.nA + gm.nB) / 30) + 0.25 * ratingQ + 0.2 * Math.min(1, gm.xgShare + 0.4) + 0.2 * (mkt ? 1 : 0.75), 0, 1);
  const mk = (mktKey, label, line, pRaw, lo, hi, api, apiOther, extraCons = [], extraPros = [], spec) => {
    const fam = 'goals:' + mktKey;
    const p = calibrate(pRaw, fam, calib);
    return finalize({
      type: 'goals', group: 'goals', family: fam, mkt: mktKey, prio: PRIO.goals, label, line, p, pLow: calibrate(Math.min(lo, hi, pRaw), fam, calib), pHigh: calibrate(Math.max(lo, hi, pRaw), fam, calib), pModel: pRaw,
      apiOdds: api, apiOther, relBase, cons: [...cons, ...extraCons], pros: [...pros, ...extraPros], spec,
    }, ctx);
  };
  const bttsOdd = odds?.btts, ou = L => odds?.ou?.goals?.T?.find(x => x.line === L), homeOU = odds?.ou?.goals?.A?.find(x => x.line === 0.5), awayOU = odds?.ou?.goals?.B?.find(x => x.line === 0.5);
  const formTxt = (l, n) => (l.length ? `${l.filter(Boolean).length}/${l.length}` : '–');
  const bttsCons = [], bttsPros = [];
  const rb = rate([...fA.f10, ...fB.f10]);
  if (rb != null) { if (g.btts >= 0.55 && rb < 0.35) bttsCons.push({ sev: 'minor', text: `nelle ultime 10 il GOAL è uscito solo ${formTxt([...fA.f10, ...fB.f10])}` }); if (g.btts >= 0.55 && rb >= 0.6) bttsPros.push(`GOAL in ${formTxt([...fA.f10, ...fB.f10])} delle ultime 10 delle due squadre`); }
  const sels = [
    mk('btts', 'GOAL (segnano entrambe)', 'Sì', g.btts, gLo.btts, gHi.btts, bttsOdd?.yes, bttsOdd?.no, bttsCons, bttsPros, { type: 'goals', mkt: 'btts' }),
    mk('nobtts', 'NO GOAL (almeno una a zero)', 'Sì', g.noBtts, 1 - gHi.btts, 1 - gLo.btts, bttsOdd?.no, bttsOdd?.yes, [], [], { type: 'goals', mkt: 'nobtts' }),
    mk('hs', `${names.A} segna`, 'Sì', g.homeScores, gLo.homeScores, gHi.homeScores, homeOU?.over, homeOU?.under, [], [], { type: 'goals', mkt: 'hs' }),
    mk('as', `${names.B} segna`, 'Sì', g.awayScores, gLo.awayScores, gHi.awayScores, awayOU?.over, awayOU?.under, [], [], { type: 'goals', mkt: 'as' }),
    ...[1.5, 2.5, 3.5].flatMap(L => [
      mk('o' + String(L).replace('.', ''), `Gol totali Over ${fmt(L)}`, `Over ${fmt(L)}`, g.over[L], gLo.over[L], gHi.over[L], ou(L)?.over, ou(L)?.under, [], [], { type: 'goals', mkt: 'ou', line: L, dir: 'over' }),
      mk('u' + String(L).replace('.', ''), `Gol totali Under ${fmt(L)}`, `Under ${fmt(L)}`, 1 - g.over[L], 1 - gHi.over[L], 1 - gLo.over[L], ou(L)?.under, ou(L)?.over, [], [], { type: 'goals', mkt: 'ou', line: L, dir: 'under' }),
    ]),
    mk('btts1h', 'GOAL nel 1° tempo', 'Sì', b1, b1lo, b1hi, odds?.btts1h?.yes, odds?.btts1h?.no, [], [], { type: 'goals', mkt: 'btts1h' }),
    mk('btts2h', 'GOAL nel 2° tempo', 'Sì', b2, b2lo, b2hi, odds?.btts2h?.yes, odds?.btts2h?.no, [], [], { type: 'goals', mkt: 'btts2h' }),
  ];
  for (const s of sels) s.text = `Gol attesi ${names.A} ${fmt(lA)} · ${names.B} ${fmt(lB)} (${src}). Probabilità ${pct(s.p)} (intervallo ${pct(s.pLow)}–${pct(s.pHigh)}).`;
  return {
    lA, lB, lAm, lBm, mkt, src, s1, xgShare: gm.xgShare, g, gModel, sels, cons, pros, rel: relBase,
    form: { A: { btts5: fA.f5, btts10: fA.f10, sc5: sAq.f5, sc10: sAq.f10 }, B: { btts5: fB.f5, btts10: fB.f10, sc5: sBq.f5, sc10: sBq.f10 } },
    p1x2: { H: g.H, D: g.D, A: g.A }, enough: gm.nA >= 6 && gm.nB >= 6,
  };
}

// ---------- probabilità per la prossima partita degli eventi in ritardo ----------
function streakNext(e, { team, goals, pById, hId, aId, names, calib }) {
  const isA = e.teamId === hId, sc = isA ? 'A' : 'B';
  const gg = goals?.g;
  const gs = (mkt, extra = {}) => goals.sels.find(s => s.mkt === mkt && Object.entries(extra).every(([k, v]) => s.spec[k] === v));
  if (e.kind === 'team' && gg) {
    const map = {
      o15: ['o15'], o25: ['o25'], o35: ['o35'], u15: ['u15'], u25: ['u25'], u35: ['u35'], gg: ['btts'], ng: ['nobtts'],
      scored: [isA ? 'hs' : 'as'],
    };
    if (map[e.ev]) { const s = goals.sels.find(x => x.mkt === map[e.ev][0]); if (s) return { p: s.p, src: 'modello gol (Dixon-Coles)', sel: s }; }
    if (e.ev === 'win') return { p: isA ? gg.H : gg.A, src: 'modello gol (Dixon-Coles)' };
    if (e.ev === 'draw') return { p: gg.D, src: 'modello gol (Dixon-Coles)' };
    if (e.ev === 'loss') return { p: isA ? gg.A : gg.H, src: 'modello gol (Dixon-Coles)' };
    if (e.ev === 'conceded') { const s = goals.sels.find(x => x.mkt === (isA ? 'as' : 'hs')); return s ? { p: s.p, src: 'modello gol (Dixon-Coles)' } : null; }
    if (e.ev === 'cs') return { p: isA ? gg.cleanA : gg.cleanB, src: 'modello gol (Dixon-Coles)' };
    if (e.ev === 'g1h') return { p: 1 - Math.exp(-(goals.lA + goals.lB) * goals.s1), src: 'modello gol (primo tempo)' };
    if (e.ev === 'g2h') return { p: 1 - Math.exp(-(goals.lA + goals.lB) * (1 - goals.s1)), src: 'modello gol (secondo tempo)' };
    return null;
  }
  if (e.kind === 'stat') {
    const tm = team[e.metric];
    if (!tm) return null;
    const side = e.sideKey === 'own' ? tm[sc] : tm[sc === 'A' ? 'B' : 'A'];
    const lp = lineProb(side, 'over', e.th);
    const p = calibrate(lp.p, 'team:' + e.metric, calib);
    const scope = e.sideKey === 'own' ? sc : sc === 'A' ? 'B' : 'A';
    return {
      p, src: 'modello della statistica di squadra',
      sel: { type: 'team', group: 'streak', family: 'team:' + e.metric, metric: e.metric, scope, dir: 'over', k: e.th, prio: PRIO[e.metric], label: `${TEAM_METRICS[e.metric]} ${names[scope]}`, line: `Over ${fmt(e.th - 0.5)}`, team: names[scope], p, pLow: calibrate(lp.pLow, 'team:' + e.metric, calib), pHigh: calibrate(lp.pHigh, 'team:' + e.metric, calib), relBase: 0.6, cons: [], spec: { type: 'team', metric: e.metric, scope, dir: 'over', k: e.th } },
    };
  }
  if (e.kind === 'player') {
    const pr = pById.get(e.player.id);
    const mm = pr?.markets?.[e.mkey];
    if (!pr || !mm) return null;
    const lp = playerLineProb(pr, mm, e.k);
    const p = calibrate(lp.p, 'player:' + e.mkey, calib);
    return {
      p, src: 'modello del giocatore (minuti × tasso × incrocio)',
      sel: { type: 'player', group: 'streak', family: 'player:' + e.mkey, mkey: e.mkey, k: e.k, side: sc, prio: PRIO.pshots, player: e.player, team: e.team, market: PLAYER_MARKETS[e.mkey].label, line: `${e.k}+`, p, pLow: calibrate(lp.pLow, 'player:' + e.mkey, calib), pHigh: calibrate(lp.pHigh, 'player:' + e.mkey, calib), relBase: 0.55, tit: pr.tit, cons: pr.tit.pStart < 0.8 && !pr.tit.official ? [{ sev: 'minor', text: 'titolarità non sicura' }] : [], spec: { type: 'player', pid: e.player.id, mkey: e.mkey, k: e.k } },
    };
  }
  return null;
}

// ---------- correlazioni per le doppie ----------
function conflictKey(s) {
  if (s.type === 'team') return `t-${s.metric}-${s.scope}`;
  if (s.type === 'player') return `p-${s.player.id}-${s.mkey}`;
  if (s.type === 'goals') return s.mkt === 'btts' || s.mkt === 'nobtts' ? 'g-btts' : s.spec?.mkt === 'ou' ? `g-ou-${s.spec.line}` : `g-${s.mkt}`;
  return s.key;
}
const famOf = s => s.type === 'team' ? s.metric : s.type === 'player' ? ({ shots: 'shots', sot: 'sot', offsides: 'offsides', foulsC: 'fouls', foulsD: 'foulsD', ycard: 'cards' })[s.mkey] : 'goals';
const sideOf = s => s.type === 'team' ? s.scope : s.type === 'player' ? s.side : 'T';
export function rhoFb(a, b) {
  const fa = famOf(a), fb = famOf(b), sa = sideOf(a), sb = sideOf(b);
  const da = a.dir || 'over', db = b.dir || 'over', same = da === db ? 1 : -1;
  if (a.type === 'player' && b.type === 'player' && a.player.id === b.player.id) {
    if ((fa === 'shots' && fb === 'sot') || (fa === 'sot' && fb === 'shots')) return 0.6;
    if ((fa === 'fouls' && fb === 'cards') || (fa === 'cards' && fb === 'fouls')) return 0.5;
    return 0.15;
  }
  if (fa === 'goals' && fb === 'goals') {
    const g = s => s.mkt;
    const pair = [g(a), g(b)].sort().join('|');
    if (/btts\|o(15|25|35)/.test(pair)) return 0.5;
    if (/nobtts\|u(15|25|35)/.test(pair)) return 0.5;
    if (/btts\|u|nobtts\|o/.test(pair)) return -0.45;
    return 0.25;
  }
  if (fa === 'goals' || fb === 'goals') return VOLUME.has(fa) || VOLUME.has(fb) ? 0.2 : 0.05;
  if (sa === 'T' || sb === 'T') return fa === fb ? 0.55 * same : 0.15 * same;
  if (sa === sb) {
    if (VOLUME.has(fa) && VOLUME.has(fb)) return (fa === fb ? 0.45 : 0.32) * same;
    if ((fa === 'fouls' || fa === 'cards') && (fb === 'fouls' || fb === 'cards')) return 0.4 * same;
    if (fa === 'foulsD' || fb === 'foulsD') return 0.1 * same;
    return 0.1 * same;
  }
  // squadre opposte
  if (VOLUME.has(fa) && VOLUME.has(fb)) return -0.12 * same;
  if ((fa === 'fouls' && fb === 'foulsD') || (fa === 'foulsD' && fb === 'fouls')) return 0.35 * same;
  if ((fa === 'cards' || fa === 'fouls') && (fb === 'cards' || fb === 'fouls')) return 0.25 * same;
  return 0.05;
}
