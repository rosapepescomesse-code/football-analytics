// Calcio · modulo RITARDO STATISTICO.
// Per ogni evento (Over 2,5, segna, corner sopra soglia, tiri di un giocatore…) calcola il ritardo attuale,
// la frequenza storica, il ritardo medio e massimo, e la probabilità di osservare un ritardo almeno così lungo
// se la probabilità fosse rimasta quella storica (modello di Bernoulli / geometrico).
// ATTENZIONE (fallacia del giocatore): un evento NON diventa più probabile perché manca da tante partite.
// La probabilità per la prossima partita arriva dal modello della partita, non dal ritardo.
import { clamp } from './prob.js';

const DAY = 86400e3;

const GOAL_EVENTS = [
  ['o15', 'Over 1,5', r => r.gf + r.ga >= 2], ['o25', 'Over 2,5', r => r.gf + r.ga >= 3], ['o35', 'Over 3,5', r => r.gf + r.ga >= 4],
  ['u15', 'Under 1,5', r => r.gf + r.ga <= 1], ['u25', 'Under 2,5', r => r.gf + r.ga <= 2], ['u35', 'Under 3,5', r => r.gf + r.ga <= 3],
  ['gg', 'Goal (segnano entrambe)', r => r.gf > 0 && r.ga > 0], ['ng', 'No Goal', r => !(r.gf > 0 && r.ga > 0)],
  ['win', 'Vittoria', r => r.gf > r.ga], ['draw', 'Pareggio', r => r.gf === r.ga], ['loss', 'Sconfitta', r => r.gf < r.ga],
  ['scored', 'Segna almeno un gol', r => r.gf > 0], ['conceded', 'Subisce almeno un gol', r => r.ga > 0], ['cs', 'Porta inviolata', r => r.ga === 0],
  ['g1h', 'Gol nel 1° tempo', r => r.hf == null ? null : r.hf + r.ha > 0], ['g2h', 'Gol nel 2° tempo', r => r.hf == null ? null : (r.gf - r.hf) + (r.ga - r.ha) > 0],
];
const STAT_LABEL = { shots: 'tiri', sot: 'tiri in porta', corners: 'corner', fouls: 'falli', cards: 'cartellini', offsides: 'fuorigioco' };
const PLAYER_EVENTS = [
  ['shots', 1, 'almeno 1 tiro'], ['shots', 2, 'almeno 2 tiri'], ['sot', 1, 'almeno 1 tiro in porta'], ['foulsC', 1, 'almeno 1 fallo commesso'],
  ['foulsC', 2, 'almeno 2 falli commessi'], ['foulsD', 1, 'almeno 1 fallo subito'], ['foulsD', 2, 'almeno 2 falli subiti'], ['ycard', 1, 'un cartellino'],
  ['offsides', 1, 'almeno 1 fuorigioco'], ['goals', 1, 'un gol'], ['ast', 1, 'un assist'],
];

// series: dalla più recente alla più vecchia, valori true/false (null = dato mancante, saltato)
export function droughtStats(series, dates, now) {
  const s = [], d = [];
  series.forEach((v, i) => { if (v === true || v === false) { s.push(v); d.push(dates[i]); } });
  const n = s.length;
  if (!n) return null;
  const occ = s.filter(Boolean).length;
  let cur = s.indexOf(true); if (cur < 0) cur = n;
  const before = s.slice(cur), nPre = before.length, kPre = before.filter(Boolean).length;
  const pHist = (kPre + 1) / (nPre + 2);            // probabilità storica (Beta 1,1) PRIMA del ritardo in corso
  const pAll = (occ + 1) / (n + 2);
  const fr = m => { const l = s.slice(0, m); return l.length ? l.filter(Boolean).length / l.length : null; };
  // ritardi passati tra due occorrenze (dal più vecchio al più recente)
  const gaps = [];
  let run = 0, seen = false;
  for (let i = n - 1; i >= cur; i--) { if (s[i]) { if (seen) gaps.push(run); seen = true; run = 0; } else run++; }
  const meanGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const maxGap = gaps.length ? Math.max(...gaps) : null;
  const pDrought = Math.pow(1 - pHist, cur);        // P(ritardo ≥ attuale) se la probabilità fosse rimasta quella storica
  // la probabilità è cambiata? confronto ultime partite vs precedenti (test sulle proporzioni)
  const w = Math.min(n, Math.max(8, cur));
  const recent = s.slice(0, w), older = s.slice(w);
  let changed = false, z = null;
  if (older.length >= 8) {
    const p1 = recent.filter(Boolean).length / recent.length, p2 = older.filter(Boolean).length / older.length;
    const pp = (recent.filter(Boolean).length + older.filter(Boolean).length) / (recent.length + older.length);
    const se = Math.sqrt(pp * (1 - pp) * (1 / recent.length + 1 / older.length));
    z = se > 0 ? (p1 - p2) / se : 0;
    changed = z <= -2;
  }
  const lastIdx = cur < n ? cur : null;
  const daysSince = lastIdx != null && d[lastIdx] ? Math.round((now - Date.parse(d[lastIdx])) / DAY) : null;
  const spanDays = cur > 0 && d[cur - 1] ? Math.round((now - Date.parse(d[cur - 1])) / DAY) : 0;
  return { n, occ, cur, nPre, kPre, pHist, pAll, f5: fr(5), f10: fr(10), f20: fr(20), meanGap, maxGap, pDrought, changed, z, daysSince, spanDays, series: s.slice(0, 20) };
}

export const anomalyOf = p => (p <= 0.01 ? 'eccezionale' : p <= 0.05 ? 'anomalo' : p <= 0.15 ? 'interessante' : 'ordinario');

// soglia con frequenza storica vicina al 60% (eventi né banali né rari)
function threshold(values, over = true) {
  const vals = values.filter(v => v != null);
  if (vals.length < 10) return null;
  let best = null;
  const lo = Math.min(...vals), hi = Math.max(...vals);
  for (let t = Math.max(1, lo); t <= hi; t++) {
    const f = vals.filter(v => (over ? v >= t : v <= t)).length / vals.length;
    if (f < 0.4 || f > 0.85) continue;
    const d = Math.abs(f - 0.62);
    if (!best || d < best.d) best = { t, f, d };
  }
  return best?.t ?? null;
}

// ctx: { now, teams: [{ id, name, rows (stagione: gf, ga, hf, ha, date), fixtures (dettagliate) }], nextProb(ev) → { p, src } | null }
export function streaksModule(ctx) {
  const now = ctx.now || Date.now();
  const all = [];
  for (const t of ctx.teams) {
    // eventi di risultato/gol (stagione corrente + precedente)
    for (const [id, label, fn] of GOAL_EVENTS) {
      const rows = t.rows || [];
      const st = droughtStats(rows.map(r => fn(r)), rows.map(r => r.date), now);
      if (st) all.push({ id: `${t.id}-${id}`, kind: 'team', ev: id, who: t.name, teamId: t.id, label, cat: 'Risultato e gol', ...st });
    }
    // statistiche di squadra (partite con dati dettagliati)
    const recs = (t.fixtures || []).map(fx => {
      const isHome = fx.home.id === t.id, own = fx.teams?.[t.id], opp = fx.teams?.[isHome ? fx.away.id : fx.home.id];
      return own && opp ? { own, opp, date: fx.date } : null;
    }).filter(Boolean);
    for (const m of Object.keys(STAT_LABEL)) {
      for (const sideKey of ['own', 'opp']) {
        const vals = recs.map(r => r[sideKey][m] ?? null);
        const th = threshold(vals, true);
        if (th == null) continue;
        const st = droughtStats(vals.map(v => (v == null ? null : v >= th)), recs.map(r => r.date), now);
        if (!st) continue;
        const label = sideKey === 'own' ? `almeno ${th} ${STAT_LABEL[m]}` : `concede almeno ${th} ${STAT_LABEL[m]}`;
        all.push({ id: `${t.id}-${m}-${sideKey}-${th}`, kind: 'stat', ev: `${m}-${sideKey}`, metric: m, sideKey, th, who: t.name, teamId: t.id, label, cat: 'Statistiche di squadra', ...st });
      }
    }
    // giocatori (solo presenze, con almeno 8 partite giocate)
    const byP = new Map();
    for (const fx of t.fixtures || []) for (const p of fx.players?.[t.id] || []) {
      if (!byP.has(p.id)) byP.set(p.id, { id: p.id, name: p.name, photo: p.photo, apps: [] });
      byP.get(p.id).apps.push({ ...p, date: fx.date });
    }
    for (const pl of byP.values()) {
      const apps = pl.apps.filter(a => a.min >= 45);
      if (apps.length < 8) continue;
      for (const [m, k, txt] of PLAYER_EVENTS) {
        const st = droughtStats(apps.map(a => (a[m] || 0) >= k), apps.map(a => a.date), now);
        if (!st || st.pAll < 0.3) continue; // eventi rari: un ritardo lungo è normale
        all.push({ id: `${pl.id}-${m}-${k}`, kind: 'player', ev: `${m}-${k}`, mkey: m, k, who: pl.name, player: { id: pl.id, name: pl.name, photo: pl.photo }, teamId: t.id, team: t.name, label: txt, cat: 'Giocatori', ...st });
      }
    }
  }
  const M = all.length;
  for (const e of all) {
    e.anomaly = anomalyOf(e.pDrought);
    e.pAdj = 1 - Math.pow(1 - e.pDrought, Math.max(1, M / 4)); // tanti eventi controllati insieme: correzione per i confronti multipli
    e.rel = e.nPre >= 30 ? 'alta' : e.nPre >= 15 ? 'media' : 'bassa';
    const np = ctx.nextProb?.(e);
    if (np) { e.pNext = np.p; e.pNextSrc = np.src; e.sel = np.sel || null; }
    else { e.pNext = clamp(0.5 * e.pHist + 0.5 * ((e.f10 ?? e.pHist) * 10 + e.pHist * 2) / 12, 0.02, 0.98); e.pNextSrc = 'frequenza (nessun modello per questo evento)'; }
    e.context = e.pNext >= e.pHist + 0.05 ? 'conferma' : e.pNext <= e.pHist - 0.05 ? 'contrario' : 'neutro';
  }
  // selezione automatica: campione sufficiente, ritardo sopra la media, frequenza stabile
  const picked = all.filter(e => e.nPre >= 15 && e.cur >= 3 && e.pHist >= 0.3 && e.pHist <= 0.93 && e.pDrought <= 0.15 && (e.meanGap == null || e.cur > e.meanGap * 1.5))
    .sort((a, b) => (a.changed - b.changed) || a.pDrought - b.pDrought);
  const perWho = new Map(), out = [];
  for (const e of picked) {
    const c = perWho.get(e.who) || 0;
    if (c >= 3) continue;
    perWho.set(e.who, c + 1);
    out.push(e);
    if (out.length >= 12) break;
  }
  return { top: out, scanned: M, all };
}
