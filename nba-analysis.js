// Motore di analisi NBA · versione 11.
// Proiezione = minuti attesi (con scenari) × tassi per minuto e per OPPORTUNITÀ, corretti per ritmo, avversario,
// assenze dei compagni (solo se dimostrate dai dati con/senza) e rischio di partita a senso unico.
// Distribuzione dei risultati con simulazione Monte Carlo (tentativi binomiale negativa, canestri binomiali).
// Solo OVER per i giocatori. La classe dipende dal valore atteso alla quota Bet365 inserita.
import { samePlayer } from './book365-match.js';
import { clamp, meanOf, sdOf, medianOf, Phi } from './prob.js';
import { teamGameTotals, teamProfile, leagueBase, gameEnvironment, playerRates, roleBase, simulatePlayer, probAtLeast, distStats, hashSeed } from './nba-model.js';
import { calibrate, priceInfo, classifyNba, relLabel, NB, levelW, rankW, bestDouble, checkApiOdds } from './value.js';
import { nbaStat } from './resolve.js';

export const MODEL_VERSION = 'nba-13.0';
export const isFinished = g => g.status?.short === 3 || g.status?.long === 'Finished';
const n0 = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const nOrNull = v => (v == null || v === '' ? null : Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
const fmt = v => (v == null ? '–' : String(Math.round(v * 10) / 10).replace('.', ','));
const pct = p => Math.round(p * 100) + '%';

export const NBA_MARKETS = {
  points: { label: 'Punti', lines: [10, 15, 20, 25, 30, 35, 40], unit: 'punti', opp: 'tiri tentati, liberi, % ristrette' },
  reb: { label: 'Rimbalzi', lines: [4, 6, 8, 10, 12, 14], unit: 'rimbalzi', opp: 'palloni disponibili in campo' },
  ast: { label: 'Assist', lines: [2, 4, 6, 8, 10, 12], unit: 'assist', opp: 'canestri dei compagni in campo' },
  tpm: { label: 'Triple segnate', lines: [1, 2, 3, 4, 5, 6], unit: 'triple', opp: 'triple tentate' },
  blk: { label: 'Stoppate', lines: [1, 2, 3], unit: 'stoppate', opp: 'tiri da 2 avversari' },
  stl: { label: 'Recuperi', lines: [1, 2, 3], unit: 'recuperi', opp: 'possessi avversari' },
  pr: { label: 'Punti+Rimbalzi', lines: [15, 20, 25, 30, 35, 40], unit: 'P+R' },
  pa: { label: 'Punti+Assist', lines: [15, 20, 25, 30, 35, 40], unit: 'P+A' },
  ra: { label: 'Rimbalzi+Assist', lines: [6, 8, 10, 12, 15, 20], unit: 'R+A' },
  pra: { label: 'Punti+Rimbalzi+Assist', lines: [20, 25, 30, 35, 40, 45, 50], unit: 'PRA' },
};
export const sigKey = s => s.type === 'player' ? `nba-${s.player.id}-${s.mkey}-${s.k}` : `nba-${s.label}-${s.line}`;

// Ruolo: G = guardie, F = ali, C = centri
export const bucketOf = pos => {
  const p = String(pos || '').toUpperCase();
  if (!p) return null;
  if (p.startsWith('C')) return 'C';
  if (p.startsWith('PG') || p.startsWith('SG') || p.startsWith('G')) return 'G';
  if (p.startsWith('SF') || p.startsWith('PF') || p.startsWith('F')) return 'F';
  return null;
};
const BUCKET_NAME = { G: 'guardie', F: 'ali', C: 'centri' };
function bucketFromStats(rows) {
  const l = rows.filter(r => r.min >= 10);
  if (!l.length) return null;
  const min = l.reduce((s, r) => s + r.min, 0);
  const reb36 = l.reduce((s, r) => s + r.reb, 0) / min * 36, ast36 = l.reduce((s, r) => s + r.ast, 0) / min * 36;
  if (reb36 >= 10 && ast36 < 4.5) return 'C';
  if (ast36 >= 5.5 || ast36 >= reb36 * 0.9) return 'G';
  return 'F';
}
export function roleMap(rows) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.pid)) by.set(r.pid, []); by.get(r.pid).push(r); }
  const out = new Map();
  for (const [pid, l] of by) {
    const cnt = {};
    for (const r of l) { const b = bucketOf(r.pos); if (b) cnt[b] = (cnt[b] || 0) + 1; }
    out.set(pid, Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] || bucketFromStats(l) || 'F');
  }
  return out;
}

const parseMin = m => { if (m == null) return 0; const [a, b] = String(m).split(':'); return n0(a) + n0(b) / 60; };
// Righe di API-NBA /players/statistics → formato compatto (con le opportunità)
export function compactStats(rows) {
  return rows.map(s => ({
    pid: s.player?.id, name: `${s.player?.firstname || ''} ${s.player?.lastname || ''}`.trim(),
    gid: s.game?.id, tid: s.team?.id, pos: s.pos || '',
    min: parseMin(s.min), points: n0(s.points), reb: n0(s.totReb), ast: n0(s.assists), tpm: n0(s.tpm), stl: n0(s.steals), blk: n0(s.blocks),
    fgm: nOrNull(s.fgm), fga: nOrNull(s.fga), ftm: nOrNull(s.ftm), fta: nOrNull(s.fta), tpa: nOrNull(s.tpa),
    oreb: nOrNull(s.offReb), dreb: nOrNull(s.defReb), tov: nOrNull(s.turnovers), pf: nOrNull(s.pFouls), pm: nOrNull(s.plusMinus),
  })).filter(s => s.pid && s.gid);
}

// ---------- Infortuni (ESPN) ----------
const normN = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const nick = s => normN(s).split(' ').pop();
const STATUS_PLAY = s => { const x = String(s || '').toLowerCase(); return /out|ofs|suspend/.test(x) ? 0 : /doubt/.test(x) ? 0.25 : /question/.test(x) ? 0.5 : /day|gtd/.test(x) ? 0.6 : /probable/.test(x) ? 0.85 : 0.5; };
export function injuriesFor(list, teamName) {
  const n = nick(teamName);
  const m = new Map();
  for (const x of list || []) {
    if (nick(x.team) !== n && !normN(x.team).includes(n)) continue;
    const st = x.fantasy === 'OUT' || x.fantasy === 'OFS' ? 'Out' : x.status;
    m.set(normN(x.name), { name: x.name, status: st, pPlay: STATUS_PLAY(x.fantasy === 'GTD' ? 'gtd' : st), comment: x.comment, ret: x.ret });
  }
  return m;
}

// ---------- Analisi completa ----------
export function analyzeNba(input) {
  const { game, homeGames = [], awayGames = [], homeStats = [], awayStats = [], homeOppRows = [], awayOppRows = [], homeSeasonGames = [], awaySeasonGames = [],
    injuries = null, userOdds = null, calib = null, minOdds = 1.5, bookLines = null, now = Date.now() } = input;
  const hId = game.teams.home.id, aId = game.teams.visitors.id;
  const names = { A: game.teams.home.name, B: game.teams.visitors.name };
  const warnings = [], info = [];
  const t0 = Date.parse(game.date) || now;

  // ----- righe e totali per partita -----
  const rowKey = r => `${r.pid}|${r.gid}`;
  const rows = [...new Map([...homeStats, ...awayStats, ...homeOppRows, ...awayOppRows].map(r => [rowKey(r), r])).values()];
  const gmeta = new Map();
  for (const g of [...homeSeasonGames, ...awaySeasonGames, ...homeGames, ...awayGames]) if (g && g.id != null) gmeta.set(g.id, g);
  const before = r => { const g = gmeta.get(r.gid); return g && isFinished(g) && Date.parse(g.date) < t0; };
  const rowsB = rows.filter(before);
  const totals = teamGameTotals(rowsB);
  const PA = teamProfile(hId, homeGames, totals), PB = teamProfile(aId, awayGames, totals);
  const L = leagueBase([PA, PB]);
  const env = gameEnvironment(PA, PB, L);
  const roles = roleMap(rowsB);
  if (PA.nOpp < 5 || PB.nOpp < 5) warnings.push('Pochi box score completi degli avversari: rimbalzi, stoppate e recuperi stimati in parte per minuto.');
  const fullOpp = Math.min(1, (PA.nOpp + PB.nOpp) / 20);

  // ----- punteggio atteso, scarto e rischio di partita a senso unico -----
  const HCA = 1.5;
  const ptsA = env.A.pts + HCA, ptsB = env.B.pts - HCA, margin = ptsA - ptsB;
  const pBlow = (1 - Phi((15 - margin) / 12.5)) + Phi((-15 - margin) / 12.5);
  info.push(`Ritmo atteso ${fmt(env.pace)} possessi · punti attesi ${names.A} ${fmt(ptsA)} – ${names.B} ${fmt(ptsB)} · rischio partita a senso unico ${pct(pBlow)}.`);

  // ----- infortuni -----
  const injA = injuriesFor(injuries, names.A), injB = injuriesFor(injuries, names.B);
  if (!injuries) warnings.push('Injury report non disponibile: controlla le assenze prima di giocare.');

  // ----- giocatori -----
  const ctxRow = r => {
    const g = gmeta.get(r.gid);
    const oppId = g ? (g.teams.home.id === r.tid ? g.teams.visitors.id : g.teams.home.id) : null;
    return { ...r, teamTot: totals.get(`${r.gid}|${r.tid}`) || null, oppTot: oppId ? totals.get(`${r.gid}|${oppId}`) || null : null, date: g?.date, season: g?.season, isHome: g ? g.teams.home.id === r.tid : null, oppName: g ? (g.teams.home.id === r.tid ? g.teams.visitors.name : g.teams.home.name) : '', oppId };
  };
  const curSeason = game.season;
  const byRole = { G: [], F: [], C: [] };
  const ctxRows = rowsB.map(ctxRow).filter(r => r.teamTot && r.min > 0);
  for (const r of ctxRows) (byRole[roles.get(r.pid) || 'F'] ||= []).push(r);
  const RB = roleBase(byRole, L);

  const players = [];
  const teamSide = (teamId, P, envOwn, envOpp, inj, oppP, sideKey) => {
    const pids = [...new Set(ctxRows.filter(r => r.tid === teamId && r.season === curSeason).map(r => r.pid))];
    const pidSet = new Set(pids);
    const teamRows = ctxRows.filter(r => pidSet.has(r.pid));
    const played = new Map();
    for (const r of ctxRows) if (r.min > 0) { if (!played.has(r.gid)) played.set(r.gid, new Set()); played.get(r.gid).add(r.pid); }
    const teamGamesCur = [...new Set(ctxRows.filter(r => r.tid === teamId && r.season === curSeason).map(r => r.gid))].sort((a, b) => Date.parse(gmeta.get(b)?.date) - Date.parse(gmeta.get(a)?.date));
    const lastGameDate = gmeta.get(teamGamesCur[0])?.date;
    const b2b = lastGameDate && t0 - Date.parse(lastGameDate) < 32 * 3600e3;
    // assenti certi (Out) e incerti tra i giocatori della squadra
    const nameOf = new Map(ctxRows.filter(r => r.tid === teamId).map(r => [r.pid, r.name]));
    const statusOf = pid => inj.get(normN(nameOf.get(pid)));
    const outIds = pids.filter(pid => statusOf(pid)?.pPlay === 0);
    const doubtIds = pids.filter(pid => { const s = statusOf(pid); return s && s.pPlay > 0 && s.pPlay < 1; });
    const keyAbs = [...outIds, ...doubtIds].filter(pid => meanOf(ctxRows.filter(r => r.pid === pid && r.season === curSeason).slice(0, 10).map(r => r.min)) >= 22);
    for (const pid of pids) {
      const st = statusOf(pid);
      if (st?.pPlay === 0) continue;
      const pr = teamRows.filter(r => r.pid === pid).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      const cur = pr.filter(r => r.season === curSeason && r.tid === teamId);
      if (cur.length < 3) continue;
      const recentMin = meanOf(cur.slice(0, 5).map(r => r.min));
      if (recentMin < 12) continue;
      const prevW = clamp(10 / (10 + cur.length), 0.12, 0.6);
      const rws = pr.map(r => ({ ...r, curSeason: r.season === curSeason, prevW, sameTeam: r.tid === teamId }));
      const role = roles.get(pid) || 'F';
      const base = RB[role] || RB.F;
      const rates = playerRates(rws, base);
      // ---- minuti ----
      const mSeason = meanOf(cur.map(r => r.min)), m5 = meanOf(cur.slice(0, 5).map(r => r.min)), mSd = Math.max(3.5, sdOf(cur.slice(0, 10).map(r => r.min)));
      let mProj = cur.length >= 5 ? 0.55 * m5 + 0.45 * mSeason : mSeason;
      const reasons = [];
      // rientro da infortunio: ha saltato partite recenti della squadra
      const missed = teamGamesCur.slice(0, 6).filter(gid => !cur.some(r => r.gid === gid)).length;
      let restrict = false;
      if (missed >= 2 && cur[0] && cur[0].gid === teamGamesCur[0] && cur[0].min < mSeason * 0.8) { restrict = true; mProj *= 0.9; reasons.push(`rientro recente: ${missed} delle ultime 6 saltate, minuti forse limitati`); }
      if (b2b) { mProj *= 0.96; reasons.push('back-to-back'); }
      // compagni assenti: effetto solo se dimostrato dalle partite in cui mancavano
      const absEff = { min: 1, vol: 1, ast: 1, reb: 1, evidence: [] };
      for (const x of keyAbs) {
        if (x === pid) continue;
        const without = cur.filter(r => !played.get(r.gid)?.has(x));
        const withX = cur.filter(r => played.get(r.gid)?.has(x));
        const pPlayX = statusOf(x)?.pPlay ?? 1;
        const xName = nameOf.get(x) || 'compagno';
        if (without.length >= 3 && withX.length >= 3) {
          const k = without.length / (without.length + 4);
          const rat = (f) => { const a = meanOf(without.map(f)), b = meanOf(withX.map(f)); return b > 0 ? 1 + (a / b - 1) * k : 1; };
          const mR = clamp(rat(r => r.min), 0.8, 1.3), vR = clamp(rat(r => ((r.fga ?? 0) + 0.44 * (r.fta ?? 0)) / Math.max(1, r.min)), 0.8, 1.35);
          const aR = clamp(rat(r => r.ast / Math.max(1, r.min)), 0.8, 1.4), rR = clamp(rat(r => r.reb / Math.max(1, r.min)), 0.8, 1.35);
          const w = 1 - pPlayX; // effetto pesato per la probabilità che manchi davvero
          absEff.min *= 1 + (mR - 1) * w; absEff.vol *= 1 + (vR - 1) * w; absEff.ast *= 1 + (aR - 1) * w; absEff.reb *= 1 + (rR - 1) * w;
          absEff.evidence.push({ name: xName, n: without.length, pPlay: pPlayX, mR, vR, aR, rR, proven: true });
        } else absEff.evidence.push({ name: xName, n: without.length, pPlay: pPlayX, proven: false });
      }
      mProj = clamp(mProj * absEff.min, 4, 44);
      const cvMin = mSd / Math.max(10, mProj);
      // ---- avversario ----
      const shr = (x, w = 0.5) => (x == null || !Number.isFinite(x) ? 1 : 1 + (x - 1) * w);
      const effAllowed = oppP.opp.fga && L.fga ? (oppP.opp.fgm / oppP.opp.fga) / (L.fgm / L.fga) : null;
      const eff3Allowed = oppP.opp.tpa && L.tpa ? (oppP.opp.tpm / oppP.opp.tpa) / (L.tpm / L.tpa) : null;
      const adj = {
        vol: clamp((envOwn.fga / (P.own.fga || envOwn.fga)) * absEff.vol, 0.75, 1.35), ft: clamp((envOwn.fta / (P.own.fta || envOwn.fta)) * absEff.vol, 0.7, 1.4),
        eff: clamp(shr(effAllowed), 0.9, 1.1), eff3: clamp(shr(eff3Allowed), 0.9, 1.1), ast: absEff.ast, stl: clamp(shr(envOpp.tov / (oppP.own.tov || envOpp.tov)), 0.85, 1.15),
      };
      // difesa contro il ruolo (correzione leggera, campione verificato)
      const posAllowed = (key) => {
        const opp = ctxRows.filter(r => r.oppId === (teamId === hId ? aId : hId) && r.tid !== (teamId === hId ? aId : hId) && (roles.get(r.pid) || 'F') === role && r.min >= 20);
        const pool = ctxRows.filter(r => (roles.get(r.pid) || 'F') === role && r.min >= 20);
        if (opp.length < 6 || pool.length < 20) return null;
        return { ratio: meanOf(opp.map(r => nbaStat(r, key) / r.min)) / meanOf(pool.map(r => nbaStat(r, key) / r.min)), n: opp.length };
      };
      const dvp = { points: posAllowed('points'), reb: posAllowed('reb'), ast: posAllowed('ast'), tpm: posAllowed('tpm') };
      if (dvp.points) adj.eff *= clamp(shr(dvp.points.ratio, 0.25 * Math.min(1, dvp.points.n / 15)), 0.94, 1.06);
      if (dvp.ast) adj.ast *= clamp(shr(dvp.ast.ratio, 0.25 * Math.min(1, dvp.ast.n / 15)), 0.92, 1.08);
      const rebAdj = dvp.reb ? clamp(shr(dvp.reb.ratio, 0.25 * Math.min(1, dvp.reb.n / 15)), 0.92, 1.08) * absEff.reb : absEff.reb;
      const ratesAdj = { ...rates, oreb: { ...rates.oreb, rate: rates.oreb.rate * rebAdj }, dreb: { ...rates.dreb, rate: rates.dreb.rate * rebAdj }, drebPm: rates.drebPm * rebAdj };
      // ---- simulazione ----
      const starter = mProj >= 28;
      const mins = { mean: mProj, sd: mSd * (restrict ? 1.3 : 1), pBlow: starter ? pBlow : pBlow * 0.3, blowCut: starter ? 0.86 : 1.2 };
      const cv = { rate: clamp(0.25 / Math.sqrt(Math.max(60, rates.minW) / 300), 0.05, 0.3) };
      const seed = hashSeed(String(game.id), String(pid));
      const envPl = { own: envOwn, opp: envOpp };
      const sim = simulatePlayer(ratesAdj, envPl, mins, adj, cv, seed, 2400);
      const simLo = simulatePlayer(ratesAdj, envPl, mins, adj, cv, seed + 1, 800, -1.28);
      const simHi = simulatePlayer(ratesAdj, envPl, mins, adj, cv, seed + 2, 800, 1.28);
      const combo = (s, k) => k === 'pr' ? s.points.map((v, i) => v + s.reb[i]) : k === 'pa' ? s.points.map((v, i) => v + s.ast[i]) : k === 'ra' ? s.reb.map((v, i) => v + s.ast[i]) : k === 'pra' ? s.points.map((v, i) => v + s.reb[i] + s.ast[i]) : s[k];
      const dist = {}, distLo = {}, distHi = {};
      for (const k of Object.keys(NBA_MARKETS)) { dist[k] = combo(sim, k); distLo[k] = combo(simLo, k); distHi[k] = combo(simHi, k); }
      // ---- dati reali per i controlli ----
      const last = cur.slice(0, 15);
      const games = cur.slice(0, 10).map(r => ({ date: r.date, opp: r.oppName, home: r.isHome, min: Math.round(r.min), points: r.points, reb: r.reb, ast: r.ast, tpm: r.tpm, blk: r.blk, stl: r.stl, pra: r.points + r.reb + r.ast, fga: r.fga, fta: r.fta, tpa: r.tpa }));
      // fortuna recente: punti segnati contro punti attesi dai tentativi (stesse percentuali ristrette)
      const luck = cur.slice(0, 5).map(r => r.fga == null ? null : r.points - (2 * ((r.fga - (r.tpa ?? 0)) * rates.p2) + 3 * ((r.tpa ?? 0) * rates.p3) + (r.fta ?? 0) * rates.pft)).filter(v => v != null);
      const h2hRows = pr.filter(r => r.oppId === (teamId === hId ? aId : hId)).slice(0, 4);
      const name = nameOf.get(pid) || pr[0]?.name || '';
      players.push({
        pid, name, team: teamId === hId ? names.A : names.B, teamId, side: sideKey, role, rates: ratesAdj, adj, mins, cvMin, restrict, reasons, absEff, starter,
        status: st || null, dist, distLo, distHi, stats: Object.fromEntries(Object.keys(NBA_MARKETS).map(k => [k, distStats(dist[k])])),
        last, games, mSeason, m5, luck: luck.length ? meanOf(luck) : null, h2hRows, dvp, nCur: cur.length, prevN: pr.length - cur.length,
        opp: {
          fga36: (rates.fg2a + rates.tpa) * 36, tpa36: rates.tpa * 36, fta36: rates.fta * 36, usage36: rates.usage * 36,
          ts: (2 * rates.fg2a * rates.p2 + 3 * rates.tpa * rates.p3 + rates.fta * rates.pft) / (2 * (rates.fg2a + rates.tpa + 0.44 * rates.fta) || 1),
          orebR: rates.oreb.rate, drebR: rates.dreb.rate, astR: rates.ast.rate, blkR: rates.blk.rate, stlR: rates.stl.rate,
          rebCh: envOwn.miss * mProj / 48 + envOpp.miss * mProj / 48, astCh: Math.max(0, envOwn.fgm - rates.ownFgmPm * mProj) * mProj / 48,
          blkCh: envOpp.fg2a * mProj / 48, stlCh: envOpp.poss * mProj / 48,
        },
      });
    }
    return { b2b, keyAbs: keyAbs.map(id => nameOf.get(id)), outNames: outIds.map(id => nameOf.get(id)), doubtNames: doubtIds.map(id => nameOf.get(id)) };
  };
  const sideA = teamSide(hId, PA, env.A, env.B, injA, PB, 'A');
  const sideB = teamSide(aId, PB, env.B, env.A, injB, PA, 'B');
  for (const [s, nm] of [[sideA, names.A], [sideB, names.B]]) {
    if (s.outNames.length) info.push(`${nm}: fuori ${s.outNames.join(', ')} (ESPN).`);
    if (s.doubtNames.length) warnings.push(`${nm}: in dubbio ${s.doubtNames.join(', ')}: le proiezioni dei compagni dipendono dalla loro presenza.`);
    if (s.b2b) info.push(`${nm}: seconda partita in due giorni (back-to-back).`);
  }

  // ----- selezioni giocatori (solo over) -----
  const sels = [];
  const linesByPM = {};
  const fam = k => 'nba:' + k;
  for (const pl of players) {
    for (const [mk, def] of Object.entries(NBA_MARKETS)) {
      const d = pl.dist[mk], st = pl.stats[mk];
      if (!d || st.mean < 0.4) continue;
      const lines = [];
      const bookP = (bookLines || []).filter(x => x.mkey === mk && samePlayer(x.player, pl.name));
      for (const k of bookP.length ? [...new Set(bookP.map(x => x.k))] : def.lines) {
        const bp = bookP.find(x => x.k === k);
        const raw = probAtLeast(d, k);
        if (raw < 0.12 || raw > 0.97) continue;
        const p = calibrate(raw, fam(mk), calib), lo = calibrate(probAtLeast(pl.distLo[mk], k), fam(mk), calib), hi = calibrate(probAtLeast(pl.distHi[mk], k), fam(mk), calib);
        const vals = pl.last.map(r => nbaStat(r, mk));
        const h5 = vals.slice(0, 5).filter(v => v >= k).length, h10 = vals.slice(0, 10).filter(v => v >= k).length, h15 = vals.filter(v => v >= k).length;
        const cons = [], pros = [];
        let agree = 0;
        if (pl.status) cons.push({ sev: pl.status.pPlay < 0.7 ? 'major' : 'minor', text: `${pl.status.status}${pl.status.comment ? ': ' + pl.status.comment : ''}` });
        if (pl.restrict) cons.push({ sev: 'major', text: pl.reasons[0] });
        if (pl.cvMin > 0.28) cons.push({ sev: 'minor', text: `minutaggio molto variabile (±${Math.round(pl.mins.sd)}')` });
        else { pros.push(`minuti prevedibili: ≈${Math.round(pl.mins.mean)}' (±${Math.round(pl.mins.sd)})`); agree++; }
        const meanV = meanOf(vals);
        if (vals.length >= 8 && meanV >= k + 1 && h15 / vals.length <= 0.4) cons.push({ sev: 'minor', text: `media ${fmt(meanV)} sopra la linea ma la supera solo ${h15}/${vals.length}: distribuzione asimmetrica (mediana ${fmt(medianOf(vals))})` });
        if (vals.length >= 5 && h5 / Math.min(5, vals.length) >= 0.8 && p < 0.5) cons.push({ sev: 'minor', text: `ultime 5 positive (${h5}/5) ma la proiezione è più bassa: controlla minuti e ruolo` });
        if (vals.length >= 8 && h10 / Math.min(10, vals.length) <= 0.25 && p >= 0.6) cons.push({ sev: 'major', text: `nelle ultime ${Math.min(10, vals.length)} ha raggiunto ${k}+ solo ${h10} volte: la proiezione va contro i risultati reali` });
        else if (vals.length >= 8 && h10 / Math.min(10, vals.length) >= 0.7) { pros.push(`${h10}/${Math.min(10, vals.length)} nelle ultime 10`); agree++; }
        const proven = pl.absEff.evidence.filter(e => e.proven && e.pPlay > 0 && e.pPlay < 1);
        if (proven.length) cons.push({ sev: 'minor', text: `dipende anche dalla presenza di ${proven.map(e => e.name).join(', ')} (in dubbio)` });
        const unproven = pl.absEff.evidence.filter(e => !e.proven && e.pPlay < 1);
        if (unproven.length) cons.push({ sev: 'minor', text: `assenza di ${unproven.map(e => e.name).join(', ')}: solo ${unproven[0].n} partite senza, aumento di ruolo non dimostrabile (non applicato)` });
        const provenOut = pl.absEff.evidence.filter(e => e.proven && e.pPlay === 0 && (e.vR > 1.04 || e.mR > 1.04 || e.aR > 1.04));
        if (provenOut.length) { pros.push(`senza ${provenOut.map(e => e.name).join(', ')} (dato reale su ${provenOut[0].n} partite) aumentano minuti/tiri`); agree++; }
        if (pl.starter && pBlow >= 0.28) cons.push({ sev: 'minor', text: `rischio di partita a senso unico ${pct(pBlow)}: minuti dei titolari possibili in calo` });
        if (pl.nCur < 6 && !pl.prevN) cons.push({ sev: 'minor', text: `campione piccolo (${pl.nCur} partite, nessuna stagione precedente)` });
        const dv = pl.dvp[mk === 'pra' || mk === 'pr' || mk === 'pa' ? 'points' : mk === 'ra' ? 'reb' : mk];
        if (dv && dv.ratio >= 1.08) {
          if (pl.opp.usage36 < (RB[pl.role]?.fg2a + RB[pl.role]?.tpa) * 36 * 0.7 && (mk === 'points' || mk === 'pra')) cons.push({ sev: 'minor', text: `l'avversario concede molto alle ${BUCKET_NAME[pl.role]} ma il giocatore ha poche opportunità di tiro` });
          else { pros.push(`l'avversario concede +${Math.round((dv.ratio - 1) * 100)}% alle ${BUCKET_NAME[pl.role]} (${dv.n} casi)`); agree++; }
        }
        if (pl.adj.vol >= 1.04) { pros.push(`ritmo/opportunità di squadra sopra il solito (×${pl.adj.vol.toFixed(2).replace('.', ',')})`); agree++; }
        if ((mk === 'points' || mk === 'pra' || mk === 'pr' || mk === 'pa') && pl.luck != null && pl.luck >= 3) cons.push({ sev: 'minor', text: `ultime 5: ${fmt(pl.luck)} punti a partita sopra quanto giustificato dai tiri tentati (percentuali difficili da ripetere)` });
        const h2h = pl.h2hRows.map(r => nbaStat(r, mk));
        if (h2h.length >= 2 && h2h.every(v => v < k)) cons.push({ sev: 'minor', text: `contro questo avversario: ${h2h.join(' · ')} (peso limitato)` });
        const relBase = clamp(0.3 * Math.min(1, pl.rates.minW / 1500) + 0.25 * (1 - Math.min(1, pl.cvMin)) + 0.2 * (pl.status ? pl.status.pPlay : 1) + 0.15 * fullOpp + 0.1 * (pl.prevN ? 1 : 0.6), 0, 1);
        const sel = {
          type: 'player', group: 'player', family: fam(mk), mkey: mk, k, apiOdds: bp?.over, line: bp ? `Over ${String(bp.line).replace('.', ',')}` : `${k}+`, market: def.label, side: pl.side,
          player: { id: pl.pid, name: pl.name }, team: pl.team, role: pl.role, p, pLow: Math.min(lo, p), pHigh: Math.max(hi, p), pModel: raw,
          proj: st.mean, median: st.median, sd: st.sd, p10: st.p10, p90: st.p90, mins: pl.mins, win: { h5, n5: Math.min(5, vals.length), h10, n10: Math.min(10, vals.length), h15, n15: vals.length },
          seasonAvg: meanOf(pl.last.map(r => nbaStat(r, mk))), avg5: meanOf(vals.slice(0, 5)), avg10: meanOf(vals.slice(0, 10)),
          relBase, cons, pros, agree, restrict: !!pl.restrict, cvMin: pl.cvMin, games: pl.games, series: vals.slice(0, 10).reverse(), thr: k, spec: { type: 'player', pid: pl.pid, mkey: mk, k }, opp: pl.opp, status: pl.status,
        };
        finalizeNba(sel, userOdds);
        sel.text = `Proiezione ${fmt(st.mean)} ${def.unit} (mediana ${fmt(st.median)}, 80% tra ${fmt(st.p10)} e ${fmt(st.p90)}) in ≈${Math.round(pl.mins.mean)}'. Ultime 5 ${fmt(sel.avg5)} · ultime 10 ${fmt(sel.avg10)} · stagione ${fmt(sel.seasonAvg)}. Probabilità ${pct(sel.p)} (intervallo ${pct(sel.pLow)}–${pct(sel.pHigh)}).`;
        lines.push(sel);
      }
      if (!lines.length) continue;
      for (const l of lines) l.ladder = lines.map(x => ({ k: x.k, line: x.line, p: x.p, fair: x.fair, level: x.level, ev: x.ev }));
      linesByPM[`${pl.pid}|${mk}`] = lines;
      const ok = lines.filter(l => l.level !== NB.NO);
      const inBand = ok.filter(l => l.fair >= minOdds && l.fair <= 2.2);
      const withOdds = inBand.filter(l => l.ev != null && l.ev > 0).sort((a, b) => b.ev - a.ev);
      const priced = ok.filter(l => l.apiOdds > 1);
      const pBand = priced.filter(l => l.apiOdds >= minOdds && l.apiOdds <= 2.6 && l.fair >= minOdds - 0.005);
      const best = priced.length ? (pBand.filter(l => l.ev > 0.02).sort((a, b) => b.ev - a.ev)[0] || pBand.filter(l => l.p >= 0.42).sort((a, b) => b.p - a.p)[0] || null)
        : withOdds[0] || inBand.filter(l => l.p >= 0.45).sort((a, b) => b.p - a.p)[0] || null;
      if (best) sels.push(best);
      const alt = ok.filter(l => l !== best && l.fair >= 1.6 && l.fair <= 3.2 && (!best || l.k > best.k)).sort((a, b) => ((b.ev ?? -9) - (a.ev ?? -9)) || a.k - b.k)[0];
      if (alt) sels.push({ ...alt, kind: 'valore' });
      const trap = lines.find(l => l.level === NB.NO && l.win.n10 >= 6 && l.win.h10 / l.win.n10 >= 0.7);
      if (trap) sels.push({ ...trap, hidden: true });
    }
  }

  // ----- mercati di squadra: totale, punti squadra, handicap (Over e Under) -----
  const teamSels = [];
  const sdTot = 18, sdTeam = 11, sdMar = 12.5;
  const tm = (label, mkt, line, dir, mu, sd, side) => {
    const z = (line - mu) / sd;
    const raw = dir === 'over' ? 1 - Phi(z) : Phi(z);
    const sdU = sd * 1.12, zl = (line - mu) / sdU;
    const p = calibrate(raw, 'nba:team', calib);
    const lo = calibrate(dir === 'over' ? 1 - Phi(zl + 0.25) : Phi(zl - 0.25), 'nba:team', calib), hi = calibrate(dir === 'over' ? 1 - Phi(zl - 0.25) : Phi(zl + 0.25), 'nba:team', calib);
    const sel = { type: 'nbateam', group: 'team', family: 'nba:team', label, mkt, line: `${dir === 'over' ? 'Over' : 'Under'} ${fmt(line)}`, lineV: line, dir, side, p, pLow: Math.min(lo, p), pHigh: Math.max(hi, p), pModel: raw, proj: mu, relBase: clamp(0.4 * Math.min(1, (PA.n + PB.n) / 20) + 0.3 * fullOpp + 0.3, 0, 1), cons: [], pros: [], agree: 1, spec: { type: 'nbateam', mkt, line, dir, side } };
    if (pBlow >= 0.3 && mkt !== 'spread') sel.cons.push({ sev: 'minor', text: `rischio di partita a senso unico ${pct(pBlow)}: i totali diventano più incerti` });
    finalizeNba(sel, userOdds);
    sel.text = `Proiezione ${fmt(mu)} (deviazione tipica ±${sd}). Probabilità ${pct(sel.p)}.`;
    return sel;
  };
  const tot = ptsA + ptsB;
  for (const d of [-6, -3, 0, 3, 6]) { const L0 = Math.round(tot + d) + 0.5; teamSels.push(tm('Punti totali partita', 'total', L0, 'over', tot, sdTot), tm('Punti totali partita', 'total', L0, 'under', tot, sdTot)); }
  for (const [nm, mu, mkt] of [[names.A, ptsA, 'teamA'], [names.B, ptsB, 'teamB']]) for (const d of [-4, 0, 4]) { const L0 = Math.round(mu + d) + 0.5; teamSels.push(tm(`Punti ${nm}`, mkt, L0, 'over', mu, sdTeam), tm(`Punti ${nm}`, mkt, L0, 'under', mu, sdTeam)); }
  // handicap: linea = -margine arrotondato (favorita)
  const fav = margin >= 0 ? 'A' : 'B', mAbs = Math.abs(margin);
  for (const d of [-3, 0, 3]) {
    const line = Math.max(0.5, Math.round(mAbs + d) + 0.5);
    const z = (line - mAbs) / sdMar;
    const raw = 1 - Phi(z); // la favorita vince con più di "line" punti
    const p = calibrate(raw, 'nba:team', calib);
    const s = { type: 'nbateam', group: 'team', family: 'nba:team', label: `Handicap ${names[fav]}`, mkt: 'spread', line: `-${fmt(line)}`, lineV: line, dir: 'over', side: fav, p, pLow: calibrate(1 - Phi(z + 0.3), 'nba:team', calib), pHigh: calibrate(1 - Phi(z - 0.3), 'nba:team', calib), pModel: raw, proj: mAbs, relBase: 0.6, cons: [], pros: [], agree: 1, spec: { type: 'nbateam', mkt: 'spread', line: -line, side: fav } };
    finalizeNba(s, userOdds);
    s.text = `Scarto atteso ${fmt(mAbs)} punti per ${names[fav]} (±${sdMar}). Probabilità che vinca con più di ${fmt(line)} punti: ${pct(s.p)}.`;
    teamSels.push(s);
  }

  // ----- gruppi -----
  const shown = sels.filter(s => !s.hidden);
  const longshots = [...shown, ...teamSels].filter(s => s.longshot && s.level !== NB.NO && s.p >= 0.25).sort((x, y) => (y.p * y.rel) - (x.p * x.rel)).slice(0, 4);
  const visible = shown.filter(s => s.level !== NB.NO && !s.longshot);
  const byMarket = {};
  for (const s of visible) (byMarket[s.mkey] ||= []).push(s);
  const order = (a, b) => (rankW(b) - rankW(a)) || (Math.round(b.p * 100) - Math.round(a.p * 100)) || ((b.ev ?? -9) - (a.ev ?? -9)) || (b.rel - a.rel);
  for (const k of Object.keys(byMarket)) byMarket[k].sort(order);
  const best = [...visible, ...teamSels].filter(s => levelW(s.level) >= 4).sort(order);
  const avoid = sels.filter(s => s.hidden || s.level === NB.NO).sort((a, b) => b.p - a.p).slice(0, 10);
  const teamVis = teamSels.filter(s => s.level !== NB.NO && !s.longshot && s.p >= 0.5).sort(order);
  // al massimo 2 Fortissimo per partita e 10 segnali in classifica
  [...visible, ...teamVis].filter(s => s.level === NB.XX).sort(order).slice(2).forEach(s => { s.level = NB.F; s.why = 'già due Fortissimo in questa partita'; });
  const top10 = [...visible, ...teamVis.slice(0, 3)].filter(s => s.fair >= minOdds - 0.005).sort(order).slice(0, 10);
  // doppia della partita (correlazioni NBA)
  const cand = [...visible.filter(s => s.kind !== 'valore'), ...teamVis.slice(0, 6)];
  for (const s of cand) { s.matchId = game.id; s.conflictKey = s.type === 'player' ? `p-${s.player.id}-${s.mkey}` : `t-${s.mkt}`; }
  for (const s of top10) { s.matchId = game.id; s.conflictKey = s.type === 'player' ? `p-${s.player.id}-${s.mkey}` : `t-${s.mkt}`; }
  let double = null;
  for (let i = 0; i < top10.length && !double; i++) for (let j = i + 1; j < top10.length && !double; j++)
    double = bestDouble([top10[i], top10[j]], rhoNba, { sameMatch: true, maxRho: 0.6, minFair: 1, maxFair: 99, legMinFair: 1 });
  const provisional = true;
  return {
    version: MODEL_VERSION, names, ids: { A: hId, B: aId }, env, PA, PB, L, ptsA, ptsB, margin, pBlow, players,
    selections: sels, linesByPM, visible, best, byMarket, team: teamSels, teamVis, avoid, double, warnings, info, provisional, top10, longshots,
    dataInfo: { nA: PA.n, nB: PB.n, boxA: PA.nOpp, boxB: PB.nOpp, sources: ['API-NBA (partite e box score)', injuries ? 'ESPN (injury report, non ufficiale NBA)' : null].filter(Boolean),
      missing: ['touches, potential assists, rebound chances, deflections e on/off: non disponibili gratuitamente, stimati dal box score', 'quote Bet365: da inserire nelle schede'] },
    // compatibilità
    main: visible, aggressive: visible.filter(s => s.kind === 'valore'), uncertain: [],
  };
}

function finalizeNba(sel, userOdds) {
  sel.key = sigKey(sel);
  const u = userOdds?.get?.(sel.key);
  const chk = !(u > 1) && sel.apiOdds > 1 ? checkApiOdds(sel.p, sel.apiOdds, sel.apiOther) : { ok: true };
  if (!chk.ok) { sel.apiRejected = sel.apiOdds; sel.apiRejectWhy = chk.reason; }
  const api = chk.ok && sel.apiOdds > 1 ? sel.apiOdds : null;
  sel.odds = u > 1 ? u : api; sel.oddsSrc = u > 1 ? 'utente' : api ? 'Bet365' : null;
  sel.pQ = clamp(sel.p - 0.53 * (sel.p - Math.min(sel.p, sel.pLow)), 0.001, 0.999);
  Object.assign(sel, priceInfo({ p: sel.p, pLow: sel.pQ, odds: sel.odds }));
  sel.targetForte = Math.max(1.04 / sel.p, 0.98 / sel.pQ); sel.targetTop = Math.max(1.08 / sel.p, 1.02 / sel.pQ); // soglie delle classi NBA
  const majors = sel.cons.filter(c => c.sev === 'major').length, minors = sel.cons.length - majors;
  sel.rel = clamp(sel.relBase - 0.07 * minors - 0.22 * majors, 0, 1);
  sel.relLabel = relLabel(sel.rel);
  // minuti incerti (limitazione, rientro, ruolo cambiato): mai una classe alta
  const pPlay = sel.status ? sel.status.pPlay : 1;
  const cap = sel.type === 'player' && (sel.restrict || pPlay < 0.85 || sel.cvMin > 0.35) ? (pPlay < 0.7 ? 'Interessante' : 'Forte') : null;
  const c = classifyNba({ p: sel.p, ev: sel.ev, evLow: sel.evLow, edge: sel.edge, rel: sel.rel, cons: sel.cons, agree: sel.agree, fair: sel.fair, win: sel.win, cap });
  sel.stat = c.stat || null;
  sel.level = c.level; sel.why = c.why || null; sel.pending = !!c.pending; sel.longshot = !!c.longshot;
  sel.score = sel.ev != null ? Math.round(clamp(55 + 320 * sel.ev, 0, 100)) : Math.round(clamp(100 * (0.55 * sel.p + 0.45 * sel.rel) - 6 * minors, 0, 100));
  return sel;
}

// Correlazioni tra due giocate della stessa partita NBA
export function rhoNba(a, b) {
  if (a.type === 'player' && b.type === 'player') {
    if (a.player.id === b.player.id) {
      const has = (s, x) => s.mkey === x || (s.mkey.length > 1 && s.mkey.includes(x[0]) && ['pr', 'pa', 'ra', 'pra'].includes(s.mkey));
      if (['pr', 'pa', 'ra', 'pra'].includes(a.mkey) || ['pr', 'pa', 'ra', 'pra'].includes(b.mkey)) return 0.55;
      if ((a.mkey === 'points' && b.mkey === 'tpm') || (a.mkey === 'tpm' && b.mkey === 'points')) return 0.6;
      return has(a, b.mkey) ? 0.5 : 0.25;
    }
    if (a.side === b.side) return a.mkey === 'points' && b.mkey === 'points' ? -0.08 : a.mkey === 'ast' || b.mkey === 'ast' ? 0.12 : 0.03;
    return 0.08; // ritmo comune
  }
  if (a.type === 'nbateam' && b.type === 'nbateam') return a.mkt === b.mkt ? null : 0.5 * (a.dir === b.dir ? 1 : -1);
  const pl = a.type === 'player' ? a : b, t = a.type === 'player' ? b : a;
  if (t.mkt === 'total') return (pl.mkey === 'points' || pl.mkey === 'pra' ? 0.3 : 0.15) * (t.dir === 'over' ? 1 : -1);
  if ((t.mkt === 'teamA' && pl.side === 'A') || (t.mkt === 'teamB' && pl.side === 'B')) return (pl.mkey === 'points' ? 0.4 : 0.2) * (t.dir === 'over' ? 1 : -1);
  if (t.mkt === 'spread') return pl.side === t.side ? 0.1 : -0.15;
  return 0.05;
}
