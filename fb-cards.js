// Calcio · modulo GIOCATORE AMMONITO.
// Probabilità di cartellino = falli attesi nella partita (tasso ogni 90' × minuti × duello diretto × contesto)
//   × cartellini per fallo del giocatore (ristretti verso la media del ruolo) × severità dell'arbitro × contesto
//   + una piccola quota di cartellini non dovuti a falli (proteste, perdite di tempo).
// p = 1 − e^(−λ). Accanto alla probabilità: uno SCORE di rischio (pesi 30/30/15/15/10 modificabili)
// e l'AFFIDABILITÀ della stima, tenuti separati.
import { clamp, meanOf } from './prob.js';
import { ZONE_NAME } from './fb-players.js';

export const CARD_WEIGHTS = { indiv: 0.30, duel: 0.30, hist: 0.15, ref: 0.15, ctx: 0.10 };
const fmt = v => String(Math.round(v * 10) / 10).replace('.', ',');
const per90 = (s, m) => (m > 0 ? s / m * 90 : 0);

export function cardsModule(ctx, sides, opts = {}) {
  const W = { ...CARD_WEIGHTS, ...(opts.weights || {}) };
  const { zoneBase, ref, h2h = [] } = ctx;
  const out = [];
  for (const side of sides) {
    const { players, teamModel, teamAvg, teamName, oppName } = side;
    // contesto: la squadra prende più o meno cartellini del solito rispetto ai falli? (forza, intensità)
    const cardsR = teamModel?.cards && teamAvg?.cards > 0 ? teamModel.cards.mu / teamAvg.cards : 1;
    const foulsR = teamModel?.fouls && teamAvg?.fouls > 0 ? teamModel.fouls.mu / teamAvg.fouls : 1;
    const ctxMult = clamp(Math.pow(cardsR / Math.max(0.5, foulsR), 0.7), 0.85, 1.2);
    for (const pr of players) {
      const fm = pr.markets.foulsC;
      if (!fm || pr.tit.pStart < 0.4 && !pr.tit.official) continue;
      const st = pr.starts;
      const min = st.reduce((s, a) => s + a.min, 0);
      const fouls = st.reduce((s, a) => s + (a.foulsC || 0), 0), yel = st.reduce((s, a) => s + (a.yel ?? a.ycard ?? 0), 0);
      const booked = st.filter(a => a.ycard).length;
      const zb = zoneBase[pr.zone] || zoneBase.ALL || {};
      const cpfZone = zb.foulsC > 0 ? clamp((zb.yel || zb.ycard || 0) / zb.foulsC, 0.05, 0.3) : 0.13;
      const cpf = (yel + 15 * cpfZone) / (fouls + 15);
      // arbitro: cartellini per fallo rispetto alle squadre (metà del peso: non basta un arbitro severo)
      let refMult = 1, refRatio = null;
      if (ref?.cardsAvg && ref?.cardsBase && ref?.avg && ref?.base) {
        refRatio = (ref.cardsAvg / ref.avg) / (ref.cardsBase / ref.base);
        refMult = clamp(Math.pow(refRatio, 0.6), 0.8, 1.25);
      }
      const lamF = fm.lam; // falli attesi (già con duello, contesto di squadra e arbitro sui falli)
      const lamStart = lamF * cpf * refMult * ctxMult + 0.012 * pr.projMin / 90;
      const lamBench = fm.lamBench * cpf * refMult * ctxMult + 0.012 * pr.tit.subMin / 90;
      const pS = 1 - Math.exp(-lamStart), pB = 1 - Math.exp(-lamBench);
      const pPlay = pr.tit.pStart + (1 - pr.tit.pStart) * pr.tit.pEnter;
      const p = pPlay > 0 ? (pr.tit.pStart * pS + (1 - pr.tit.pStart) * pr.tit.pEnter * pB) / pPlay : 0;
      const cv = Math.sqrt(1 / (yel + 15 * cpfZone + 2) + fm.cv * fm.cv);
      const f = Math.exp(1.2816 * cv);
      const pLow = 1 - Math.exp(-lamStart / f), pHigh = 1 - Math.exp(-lamStart * f);
      // duello diretto
      const opp = pr.facing.map(o => ({ name: o.name, fd90: o.fd, drib90: o.drib, dribS90: o.dribS, duelsW: o.duelsW }));
      const fz = { F: 'D', D: 'F', M: 'M' }[pr.zone];
      const zf = zoneBase[fz] || zoneBase.ALL || {};
      const duelIdx = opp.length && zf.foulsD > 0 ? meanOf(opp.map(o => 0.6 * (o.fd90 / zf.foulsD) + 0.4 * (zf.drib > 0 ? o.drib90 / zf.drib : 1))) : null;
      // precedenti contro questo avversario (peso limitato)
      const hApps = pr.hApps || [];
      const hCards = hApps.filter(x => x.ycard).length, hFouls = hApps.reduce((s, x) => s + (x.foulsC || 0), 0);
      // componenti dello score (0-1)
      const fc90 = per90(fouls, min), y90 = per90(yel, min);
      const comp = {
        indiv: clamp((0.5 * (zb.foulsC > 0 ? fc90 / zb.foulsC : 1) + 0.5 * ((zb.yel || zb.ycard) > 0 ? y90 / (zb.yel || zb.ycard) : 1)) / 2, 0, 1),
        duel: duelIdx == null ? 0.5 : clamp(duelIdx / 2, 0, 1),
        hist: hApps.length >= 2 ? clamp(0.5 + 0.25 * (hCards / hApps.length - 0.2) * 4, 0, 1) : 0.5,
        ref: refRatio == null ? 0.5 : clamp((refRatio - 0.6) / 0.8, 0, 1),
        ctx: clamp((ctxMult - 0.85) / 0.35, 0, 1),
      };
      const score = Math.round(100 * (W.indiv * comp.indiv + W.duel * comp.duel + W.hist * comp.hist + W.ref * comp.ref + W.ctx * comp.ctx) / (W.indiv + W.duel + W.hist + W.ref + W.ctx));
      // affidabilità della stima
      const rel = clamp(0.3 * Math.min(1, min / 1200) + 0.2 * (opp.length ? 1 : 0.4) + 0.15 * (refRatio != null ? 1 : 0.4) + 0.25 * (pr.tit.official ? 1 : pr.tit.pStart) + 0.1 * Math.min(1, st.length / 10), 0, 1);
      // motivo principale
      const reasons = [];
      reasons.push(`${roleIt(pr)}: ${fmt(fc90)} falli commessi ogni 90' (${fmt(fouls / st.length)} a partita), ammonito in ${booked}/${st.length} partite`);
      if (opp.length) reasons.push(`affronterà ${opp.map(o => `${o.name} (${fmt(o.fd90)} falli subiti/90${o.drib90 ? `, ${fmt(o.drib90)} dribbling/90` : ''})`).join(' e ')}`);
      else reasons.push('avversario diretto non identificabile dalle posizioni (duello non stimato)');
      if (refRatio != null) reasons.push(`arbitro ${ref.name}: ${fmt(ref.cardsAvg)} gialli a partita (${refRatio >= 1.1 ? 'più severo' : refRatio <= 0.9 ? 'meno severo' : 'in linea'} della media per fallo)`);
      const main = Object.entries({ indiv: comp.indiv * W.indiv, duel: comp.duel * W.duel, ref: comp.ref * W.ref }).sort((a, b) => b[1] - a[1])[0][0];
      const mainText = main === 'duel' && opp.length ? `Il duello con ${opp[0].name} può esporlo a interventi ripetuti.`
        : main === 'ref' && refRatio != null ? 'Arbitro severo rispetto ai falli fischiati.'
          : 'Propensione personale a falli e cartellini.';
      out.push({
        player: { id: pr.id, name: pr.name, photo: pr.photo, pos: pr.zone }, team: teamName, teamId: pr.teamId, oppName, zone: pr.zone, role: roleIt(pr),
        p, pLow: Math.min(pLow, p), pHigh: Math.max(pHigh, p), lam: lamStart, score, rel, comp,
        fc90, fcPg: fouls / st.length, y90, yPg: yel / st.length, bookedPct: booked / st.length,
        f5: st.slice(0, 5).reduce((s, a) => s + (a.foulsC || 0), 0), f10: st.slice(0, 10).reduce((s, a) => s + (a.foulsC || 0), 0),
        c5: st.slice(0, 5).filter(a => a.ycard).length, c10: st.slice(0, 10).filter(a => a.ycard).length,
        n: st.length, avgMin: pr.avgMin, subOff: pr.subOff, tit: pr.tit, opp, ref: refRatio != null ? { name: ref.name, cardsAvg: ref.cardsAvg } : null,
        h2h: hApps.length ? { n: hApps.length, cards: hCards, fouls: hFouls } : null, cpf, refMult, ctxMult,
        reasons, mainText, games: pr.games,
      });
    }
  }
  return out.sort((a, b) => b.p - a.p);
}

function roleIt(pr) {
  const z = pr.zone, lat = pr.pos?.lat;
  const side = lat == null ? '' : lat <= 0.25 ? ' (fascia)' : lat >= 0.75 ? ' (fascia)' : ' (centrale)';
  return ({ D: 'Difensore', M: 'Centrocampista', F: 'Attaccante' }[z] || 'Giocatore') + side;
}
export { ZONE_NAME };
