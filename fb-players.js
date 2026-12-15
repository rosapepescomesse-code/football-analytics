// Calcio · giocatori: titolarità, posizione reale in campo, tassi ogni 90', duelli diretti e proiezioni.
// La proiezione parte dai MINUTI previsti e dal tasso ogni 90' (ristretto verso la media del ruolo se il
// campione è piccolo), poi applica l'incrocio con l'avversario per posizione e il contesto di squadra
// (quanti tiri/falli produrrà la sua squadra in QUESTA partita secondo il modello di squadra).
import { clamp, meanOf, nbAtLeast } from './prob.js';

export const PLAYER_MARKETS = {
  shots:    { label: 'Tiri totali',    ks: [1, 2, 3, 4, 5], unit: 'tiri', prio: 2, team: 'shots' },
  foulsC:   { label: 'Falli commessi', ks: [1, 2, 3],       unit: 'falli', prio: 3, team: 'fouls' },
  foulsD:   { label: 'Falli subiti',   ks: [1, 2, 3, 4],    unit: 'falli subiti', prio: 3, team: 'fouls' },
  sot:      { label: 'Tiri in porta',  ks: [1, 2, 3],       unit: 'tiri in porta', prio: 4, team: 'sot' },
  offsides: { label: 'Fuorigioco',     ks: [1, 2],          unit: 'fuorigioco', prio: 5, team: 'offsides' },
};
const PHI_P = { shots: 1.25, sot: 1.15, foulsC: 1.15, foulsD: 1.2, offsides: 1.3, ycard: 1 };
const DECAY = 0.92;
const wts = n => Array.from({ length: n }, (_, i) => Math.pow(DECAY, i));
const per90 = (stat, min) => (min > 0 ? stat / min * 90 : 0);
export const ZONE_NAME = { D: 'difensori', M: 'centrocampisti', F: 'attaccanti', G: 'portieri' };
const fmt = v => String(Math.round(v * 10) / 10).replace('.', ',');

export function playerPool(teamId, fixtures) {
  // Dato mancante ≠ zero: se in una partita nessun giocatore della squadra ha duelli, contrasti, tiri o falli,
  // API-Football non ha coperto le statistiche individuali di quel match (non è una partita "a zero"): la escludo.
  const covered = fx => (fx.players?.[teamId] || []).some(p => (p.duels || 0) + (p.tkl || 0) + (p.shots || 0) + (p.foulsC || 0) + (p.foulsD || 0) + (p.keyP || 0) > 0);
  const withP = fixtures.filter(fx => (fx.players?.[teamId] || []).length && covered(fx));
  const pool = new Map();
  withP.forEach((fx, idx) => {
    const isHome = fx.home.id === teamId;
    for (const p of fx.players[teamId]) {
      if (!pool.has(p.id)) pool.set(p.id, { id: p.id, name: p.name, photo: p.photo, pos: p.pos, apps: [] });
      pool.get(p.id).apps.push({ ...p, isHome, idx, date: fx.date, oppName: isHome ? fx.away.name : fx.home.name, oppId: isHome ? fx.away.id : fx.home.id, g: fx.grid?.[teamId]?.[p.id], league: fx.league?.id });
    }
  });
  return { pool: [...pool.values()], teamMatches: withP.length };
}

// lineup.teams = squadre di cui conosciamo l'undici (può uscire prima una sola squadra)
export const hasLineup = (lineup, teamId) => !!lineup && (!lineup.teams || lineup.teams.has(teamId));

// Titolarità: probabilità stimata di partire titolare e di entrare dalla panchina
export function titolarita(pl, teamMatches, lineup, teamId, inj) {
  const subs10 = pl.apps.filter(a => a.idx < 10 && a.sub);
  const subMin = subs10.length ? meanOf(subs10.map(a => a.min)) : 18;
  const starts10 = pl.apps.filter(a => a.idx < 10 && !a.sub).length;
  const pEnter = clamp((subs10.length + 1) / (Math.max(0, Math.min(10, teamMatches) - starts10) + 2), 0.1, 0.85);
  if (hasLineup(lineup, teamId)) {
    const on = lineup.ids.has(pl.id);
    return { label: on ? (lineup.source === 'manuale' ? 'ufficiale (inserita da te)' : 'ufficiale') : 'in panchina (ufficiale)', ok: on, official: true, pStart: on ? 1 : 0, pEnter: on ? 0 : pEnter, subMin, s5: 0, last5: 0 };
  }
  const last5 = Math.min(5, teamMatches);
  const s5 = pl.apps.filter(a => a.idx < 5 && !a.sub).length;
  const startedLast = pl.apps.some(a => a.idx === 0 && !a.sub);
  let pStart = last5 >= 4 ? (s5 >= last5 ? 0.92 : s5 === last5 - 1 ? (startedLast ? 0.84 : 0.7) : s5 === last5 - 2 ? 0.55 : s5 >= 1 ? 0.3 : 0.1) : 0.5;
  let label = pStart >= 0.9 ? 'molto probabile' : pStart >= 0.8 ? 'probabile' : pStart >= 0.5 ? 'incerta' : 'improbabile';
  if (inj?.out) { pStart = 0; label = 'indisponibile (' + inj.reason + ')'; }
  else if (inj) { pStart *= 0.55; label = 'in dubbio (' + inj.reason + ')'; }
  return { label, ok: pStart >= 0.8, official: false, pStart, pEnter, subMin, s5, last5 };
}

// Posizione tipica (reparto più frequente + fascia media)
export function typicalPos(pl, lineup) {
  const off = lineup?.grid?.get(pl.id);
  if (off) return off;
  const gs = pl.apps.filter(a => !a.sub && a.g).slice(0, 10).map(a => a.g);
  if (gs.length < 3) return null;
  const cnt = {};
  for (const g of gs) cnt[g.zone] = (cnt[g.zone] || 0) + 1;
  const zone = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
  const lats = gs.filter(g => g.zone === zone).map(g => g.lat);
  return { zone, lat: meanOf(lats) };
}
const zoneOf = (fx, tid, p) => fx.grid?.[tid]?.[p.id]?.zone || p.pos || null;
const latOf = (fx, tid, p) => fx.grid?.[tid]?.[p.id]?.lat ?? null;

// Media ogni 90' per reparto di tutti i titolari presenti nei dati (anche gli avversari): il "punto di ritorno"
export function zoneBaselines(fixtures) {
  const acc = {};
  const keys = ['shots', 'sot', 'foulsC', 'foulsD', 'offsides', 'ycard', 'yel', 'drib', 'dribS', 'duels', 'duelsW', 'goals', 'ast'];
  for (const fx of fixtures) {
    for (const [tid, list] of Object.entries(fx.players || {})) {
      for (const p of list) {
        if (p.sub || p.min < 45) continue;
        for (const z of [zoneOf(fx, tid, p), 'ALL']) {
          if (!z || z === 'G') continue;
          const b = (acc[z] ||= { min: 0 });
          b.min += p.min;
          for (const k of keys) b[k] = (b[k] || 0) + (p[k] || 0);
        }
      }
    }
  }
  const out = {};
  for (const [z, b] of Object.entries(acc)) {
    out[z] = { min: b.min };
    for (const k of keys) out[z][k] = per90(b[k], b.min);
  }
  return out;
}

// Quanto una squadra CONCEDE ai giocatori avversari di un reparto (e, se possibile, della stessa fascia)
export function concededTo(teamId, fixtures, zone, lat, m) {
  const collect = useLat => {
    let s = 0, min = 0;
    for (const fx of fixtures) {
      for (const [tid, list] of Object.entries(fx.players || {})) {
        if (Number(tid) === teamId) continue;
        for (const p of list) {
          if (p.sub || p.min < 45 || zoneOf(fx, tid, p) !== zone) continue;
          const l = latOf(fx, tid, p);
          if (useLat && (l == null || Math.abs(l - lat) > 0.3)) continue;
          s += p[m] || 0; min += p.min;
        }
      }
    }
    return { rate: per90(s, min), min };
  };
  if (lat != null && (lat <= 0.25 || lat >= 0.75)) {
    const side = collect(true);
    if (side.min >= 450) return { ...side, side: true };
  }
  return { ...collect(false), side: false };
}
export function producedBy(teamId, fixtures, zone, m) {
  let s = 0, min = 0;
  for (const fx of fixtures) for (const p of fx.players?.[teamId] || []) {
    if (p.sub || p.min < 45 || zoneOf(fx, teamId, p) !== zone) continue;
    s += p[m] || 0; min += p.min;
  }
  return { rate: per90(s, min), min };
}
const shrinkRatio = (ratio, min, full = 1500) => 1 + (ratio - 1) * Math.min(1, min / full);

// Rosa con posizione e tassi utili ai duelli
export function squad(teamId, fixtures, lineup) {
  const { pool, teamMatches } = playerPool(teamId, fixtures);
  return pool.map(pl => {
    const starts = pl.apps.filter(a => !a.sub).slice(0, 15);
    const tit = titolarita(pl, teamMatches, lineup, teamId);
    const min = starts.reduce((t, a) => t + a.min, 0);
    const sum = k => starts.reduce((t, a) => t + (a[k] || 0), 0);
    return {
      id: pl.id, name: pl.name, pos: typicalPos(pl, lineup), ok: tit.pStart >= 0.55 && starts.length >= 3, min,
      fc: per90(sum('foulsC'), min), fd: per90(sum('foulsD'), min), drib: per90(sum('drib'), min), dribS: per90(sum('dribS'), min),
      duelsW: sum('duels') ? sum('duelsW') / sum('duels') : null, y90: per90(sum('yel'), min),
    };
  }).filter(p => p.pos && p.pos.zone !== 'G');
}

const FACING = { F: 'D', D: 'F', M: 'M' };
export function directOpponents(pos, oppSquad) {
  if (!pos || pos.zone === 'G') return [];
  const target = FACING[pos.zone], mirror = 1 - pos.lat;
  return oppSquad.filter(o => o.ok && o.pos.zone === target && Math.abs(o.pos.lat - mirror) <= 0.34)
    .sort((a, b) => Math.abs(a.pos.lat - mirror) - Math.abs(b.pos.lat - mirror)).slice(0, 2);
}

// ---------- Proiezioni dei giocatori di una squadra ----------
// side: { fixtures, oppFixtures, teamId, oppId, isHomeNext, teamName, oppName, oppSquad, scope, teamModel (per metrica: {mu, cv}), oppTeamModel, teamAvg, oppAvg }
export function projectPlayers(ctx, side) {
  const { lineup, ref, injuries, zoneBase, h2h = [] } = ctx;
  const { fixtures, oppFixtures, teamId, oppId, isHomeNext, oppName, oppSquad } = side;
  const { pool, teamMatches } = playerPool(teamId, fixtures);
  const out = [];
  for (const pl of pool) {
    if (pl.pos === 'G') continue;
    const starts = pl.apps.filter(a => !a.sub).slice(0, 20);
    const n = starts.length;
    if (n < 4) continue;
    const inj = injuries?.get(pl.id);
    const tit = titolarita(pl, teamMatches, lineup, teamId, inj);
    if (tit.pStart < 0.3 && !(tit.official && tit.pStart > 0)) continue;
    const pos = typicalPos(pl, lineup);
    const zone = pos?.zone || pl.pos;
    if (!zone || zone === 'G') continue;
    const facing = directOpponents(pos, oppSquad);
    const avgMin = Math.round(meanOf(starts.map(a => a.min)));
    const projMin = clamp(meanOf(starts.slice(0, 5).map(a => a.min)), 30, 93);
    const subOff = starts.filter(a => a.min < 80).length / n;
    const w = wts(n), wMin = starts.reduce((s, a, i) => s + w[i] * a.min, 0);
    const venueApps = starts.filter(a => a.isHome === isHomeNext);
    const hApps = h2h.map(fx => (fx.players?.[teamId] || []).find(x => x.id === pl.id)).filter(x => x && x.min >= 45);
    const games = starts.map(a => ({ date: a.date, opp: a.oppName, home: a.isHome, min: a.min, shots: a.shots, sot: a.sot, foulsC: a.foulsC, foulsD: a.foulsD, offsides: a.offsides, ycard: a.ycard }));
    const prof = { id: pl.id, name: pl.name, photo: pl.photo, zone, pos, tit, n, avgMin, projMin, subOff, facing, games, starts, hApps, team: side.teamName, teamId, markets: {} };
    const base = zoneBase[zone] || zoneBase.ALL || {};

    for (const [m, def] of Object.entries(PLAYER_MARKETS)) {
      const vals = starts.map(a => a[m] || 0);
      const prior = base[m] ?? per90(vals.reduce((s, x) => s + x, 0), starts.reduce((s, a) => s + a.min, 0));
      const wStat = starts.reduce((s, a, i) => s + w[i] * (a[m] || 0), 0);
      const K = 360;
      const rate90 = (wStat + prior / 90 * K) / (wMin + K) * 90;
      if (rate90 < 0.06) continue;
      let vMult = 1;
      if (venueApps.length >= 3) {
        const all = per90(vals.reduce((s, x) => s + x, 0), starts.reduce((s, a) => s + a.min, 0));
        const vr = per90(venueApps.reduce((s, a) => s + (a[m] || 0), 0), venueApps.reduce((s, a) => s + a.min, 0));
        if (all > 0) vMult = clamp(1 + 0.25 * (vr / all - 1), 0.88, 1.12);
      }
      // incrocio con l'avversario
      let prim = 1, primKey = 'pos', primLabel = 'Posizione', primText = '', dribR = null, refM = 1, refv = null;
      if (m === 'shots' || m === 'sot' || m === 'offsides') {
        const c = concededTo(oppId, oppFixtures, zone, pos?.lat ?? null, m);
        prim = base[m] > 0 && c.min > 0 ? shrinkRatio(c.rate / base[m], c.min) : 1;
        primText = c.min > 0 ? `${oppName} concede ${fmt(c.rate)} ${def.unit}/90 ai ${ZONE_NAME[zone]}${c.side ? ' di quella fascia' : ''} (media ${fmt(base[m] || 0)})`
          : `concessioni di ${oppName} per ruolo non disponibili`;
      } else {
        const want = m === 'foulsD' ? 'fc' : 'fd';
        const fz = FACING[zone];
        const fb = (zoneBase[fz] || zoneBase.ALL || {})[m === 'foulsD' ? 'foulsC' : 'foulsD'];
        if (facing.length && fb > 0) {
          const v = meanOf(facing.map(o => o[want]));
          prim = shrinkRatio(v / fb, Math.min(...facing.map(o => o.min || 0)));
          primKey = 'duel'; primLabel = 'Duello';
          primText = `Affronta ${facing.map(o => o.name).join(' / ')}: ${m === 'foulsD' ? 'commette' : 'subisce'} ${fmt(v)} falli/90 (media ruolo ${fmt(fb)})`;
          if (m === 'foulsC') { const d = meanOf(facing.map(o => o.drib)), db = (zoneBase[fz] || {}).drib; if (db > 0) dribR = d / db; }
        } else {
          const c = producedBy(oppId, oppFixtures, fz, m === 'foulsD' ? 'foulsC' : 'foulsD');
          prim = fb > 0 && c.min > 0 ? shrinkRatio(c.rate / fb, c.min) : 1;
          primText = c.min > 0 ? `I ${ZONE_NAME[fz]} di ${oppName} ${m === 'foulsD' ? 'commettono' : 'subiscono'} ${fmt(c.rate)} falli/90 (media ${fmt(fb || 0)})`
            : `dati di ${oppName} per ruolo non disponibili`;
        }
        if (ref) {
          refM = ref.base ? clamp(1 + 0.5 * (ref.avg / ref.base - 1), 0.9, 1.12) : 1;
          refv = ref.grade === 'alto' ? 1 : ref.grade === 'basso' ? -1 : 0;
        }
      }
      // contesto di squadra: quanto produrrà la squadra in questa partita rispetto al solito (dal modello di squadra)
      const tm = m === 'foulsD' ? side.oppTeamModel?.fouls : side.teamModel?.[def.team];
      const avg = m === 'foulsD' ? side.oppAvg?.fouls : side.teamAvg?.[def.team];
      const teamR = tm && avg > 0 ? clamp(tm.mu / avg, 0.55, 1.8) : 1;
      const mult = m === 'shots' || m === 'sot' || m === 'offsides'
        ? clamp(Math.pow(teamR, 0.85) * (1 + 0.35 * (prim - 1)), 0.5, 1.9)
        : clamp((1 + 0.45 * (prim - 1)) * Math.pow(teamR, 0.6) * refM, 0.55, 1.7);
      const lam = rate90 * projMin / 90 * vMult * mult;
      const lamBench = rate90 * tit.subMin / 90 * mult;
      const mm = meanOf(vals), dv = vals.length > 3 && mm > 0 ? vals.reduce((s, x) => s + (x - mm) ** 2, 0) / (vals.length - 1) / mm : null;
      const phi = clamp(((dv ?? PHI_P[m]) * n + PHI_P[m] * 10) / (n + 10), 1, 2.2);
      const events = wStat + prior / 90 * K;
      const cv2 = phi / Math.max(0.5, events) + 0.012 + 0.5 * (tm?.cv || 0) ** 2;
      prof.markets[m] = {
        m, lam, lamBench, phi, cv: Math.sqrt(cv2), phiPred: phi + lam * cv2, rate90, prim, primKey, primLabel, primText, teamR, vMult, refM, refv,
        dribR, vals, rawAvg: mm, venueN: venueApps.length, venueHits: k => venueApps.filter(a => (a[m] || 0) >= k).length,
        hVals: hApps.map(x => x[m] || 0),
      };
    }
    out.push(prof);
  }
  return out;
}

// Probabilità di "k o più" condizionata al fatto che il giocatore scenda in campo (se non gioca la giocata è annullata)
export function playerLineProb(prof, mk, k) {
  const { pStart, pEnter } = prof.tit;
  const pPlay = pStart + (1 - pStart) * pEnter;
  if (!(pPlay > 0)) return { p: 0, pLow: 0, pHigh: 0, pPlay };
  const mix = (lam, lamB, phi) => (pStart * nbAtLeast(lam, phi, k) + (1 - pStart) * pEnter * nbAtLeast(lamB, phi, k)) / pPlay;
  const p = mix(mk.lam, mk.lamBench, mk.phiPred);
  const f = Math.exp(1.2816 * mk.cv);
  const a = mix(mk.lam / f, mk.lamBench / f, mk.phi), b = mix(mk.lam * f, mk.lamBench * f, mk.phi);
  return { p, pLow: Math.min(a, b), pHigh: Math.max(a, b), pPlay };
}

// Duelli sui falli (dalle posizioni in campo)
export function realDuels(sqA, sqB, nameA, nameB, zoneBase) {
  const fdB = zoneBase.F?.foulsD || zoneBase.ALL?.foulsD || 1, fcB = zoneBase.D?.foulsC || zoneBase.ALL?.foulsC || 1;
  const pick = (atkSq, defSq, aTeam, dTeam) => {
    const out = [];
    for (const a of atkSq.filter(p => p.ok && p.fd >= 1.3)) {
      for (const d of directOpponents(a.pos, defSq)) {
        if (d.fc >= 1.0) out.push({ a: { name: a.name, fd: a.fd, drib: a.drib }, d: { name: d.name, fc: d.fc }, aTeam, dTeam, score: (a.fd / fdB) * (d.fc / fcB) });
      }
    }
    return out.sort((x, y) => y.score - x.score).slice(0, 3);
  };
  if (!sqA.length || !sqB.length) return [];
  return [...pick(sqA, sqB, nameA, nameB), ...pick(sqB, sqA, nameB, nameA)].sort((x, y) => y.score - x.score);
}
