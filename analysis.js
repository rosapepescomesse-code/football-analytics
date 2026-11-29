// Motore di analisi Calcio · versione 9
// Segue il manuale "Studio dei segnali": incrocio produzione/concessione, correttivo casa/trasferta,
// tassi ogni 90' pesati sul recente (5/10/15 partite), regressione verso la media del ruolo,
// concessione avversaria PER POSIZIONE, duelli diretti, arbitro, binomiale negativa,
// scala completa delle linee (prudenti, centrali, ambiziose) con quota giusta e quota minima di valore.
// Nessun numero viene inventato: tutto deriva dalle partite scaricate da API-Football.

import { nbAtLeast } from './prob.js';

export const LEVELS = { TOP: 'Top', MF: 'Molto forte', F: 'Forte', INT: 'Interessante' };
export const LEVEL_W = { Top: 5, 'Molto forte': 4, Forte: 3, Buona: 2, Interessante: 1 };
const LV = LEVELS;

const STAT_MAP = {
  'Total Shots': 'shots', 'Shots on Goal': 'sot', 'Fouls': 'fouls',
  'Corner Kicks': 'corners', 'Offsides': 'offsides', 'Yellow Cards': 'cards',
};
export const TEAM_METRICS = {
  shots: 'Tiri', sot: 'Tiri in porta', fouls: 'Falli', corners: 'Corner', offsides: 'Fuorigioco', cards: 'Cartellini',
};

// Mercati individuali (ordine = priorità del manuale)
export const PLAYER_MARKETS = {
  shots:    { label: 'Tiri totali',    ks: [1, 2, 3, 4, 5], unit: 'tiri', prio: 6 },
  foulsC:   { label: 'Falli commessi', ks: [1, 2, 3],       unit: 'falli', prio: 5 },
  foulsD:   { label: 'Falli subiti',   ks: [1, 2, 3, 4],    unit: 'falli subiti', prio: 5 },
  sot:      { label: 'Tiri in porta',  ks: [1, 2, 3],       unit: 'tiri in porta', prio: 4 },
  offsides: { label: 'Fuorigioco',     ks: [1, 2],          unit: 'fuorigioco', prio: 3 },
  ycard:    { label: 'Ammonizione',    ks: [1],             unit: 'gialli', prio: 1 },
};
const TEAM_PRIO = { shots: 7, fouls: 5, sot: 4, offsides: 3, corners: 2, cards: 1 };

// Variabilità tipica (varianza/media) usata come punto di partenza della binomiale negativa
const PHI_P = { shots: 1.25, sot: 1.15, foulsC: 1.15, foulsD: 1.2, offsides: 1.3, ycard: 1 };
const PHI_T = { shots: 1.3, sot: 1.25, fouls: 1.2, corners: 1.35, offsides: 1.45, cards: 1.25 };
// Peso del casa/trasferta: 25% per tiri/corner (manuale), meno per le statistiche più instabili
const VENUE_W = { shots: 0.25, sot: 0.25, corners: 0.25, fouls: 0.15, offsides: 0.15, cards: 0.15 };
const DECAY = 0.92; // peso di ogni partita rispetto a quella successiva (le recenti contano di più)

const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const r1 = v => Math.round(v * 10) / 10;
const r2 = v => Math.round(v * 100) / 100;
const fmt = v => String(r1(v)).replace('.', ',');
const pct = p => Math.round(p * 100) + '%';
export const FINISHED = new Set(['FT', 'AET', 'PEN']);
const wts = n => Array.from({ length: n }, (_, i) => Math.pow(DECAY, i));
function wmean(list, get) {
  const w = wts(list.length);
  let s = 0, t = 0;
  list.forEach((x, i) => { s += w[i] * get(x); t += w[i]; });
  return t ? s / t : 0;
}
function dispersion(vals) {
  if (vals.length < 4) return null;
  const m = mean(vals);
  if (m <= 0) return null;
  const v = vals.reduce((s, x) => s + (x - m) ** 2, 0) / (vals.length - 1);
  return v / m;
}
// Calibrazione prudente: nessuna frequenza storica è una certezza (il manuale lo vieta)
const calib = (p, k) => clamp(0.5 + (p - 0.5) * (k >= 3 ? 0.88 : 0.93), 0.02, 0.96);
const fairOf = p => r2(1 / p);
const targetOf = p => r2(1.05 / p); // quota da cui la giocata ha almeno +5% di valore atteso

// ---------- Formazioni → posizione in campo ----------
// Reparto (G/D/M/F) e fascia (0 = un lato, 1 = l'altro) dalla griglia delle formazioni
export function gridFromLineups(lineups) {
  const grid = {};
  for (const t of lineups || []) {
    const rows = {};
    for (const x of t.startXI || []) {
      const p = x.player;
      if (!p || !p.grid) continue;
      const [r, c] = String(p.grid).split(':').map(Number);
      if (!r || !c) continue;
      (rows[r] ||= []).push({ id: p.id, c });
    }
    const keys = Object.keys(rows).map(Number);
    if (!keys.length) continue;
    const maxRow = Math.max(...keys), g = {};
    for (const [r, list] of Object.entries(rows)) {
      const row = Number(r);
      const zone = row === 1 ? 'G' : row === maxRow ? 'F' : row === 2 ? 'D' : 'M';
      for (const p of list) g[p.id] = { zone, lat: list.length > 1 ? (p.c - 1) / (list.length - 1) : 0.5 };
    }
    grid[t.team.id] = g;
  }
  return grid;
}

// Riduce una partita completa di API-Football a un formato compatto (entrambe le squadre)
export function compactFixture(f) {
  const teams = {};
  for (const s of f.statistics || []) {
    const o = {};
    for (const it of s.statistics || []) {
      const k = STAT_MAP[it.type];
      if (k) o[k] = num(it.value);
    }
    if (Object.keys(o).length) teams[s.team.id] = o;
  }
  const players = {};
  for (const t of f.players || []) {
    players[t.team.id] = (t.players || []).map(p => {
      const st = (p.statistics || [])[0] || {};
      const g = st.games || {};
      return {
        id: p.player.id, name: p.player.name, photo: p.player.photo,
        min: num(g.minutes), pos: g.position || '', sub: !!g.substitute,
        shots: num(st.shots?.total), sot: num(st.shots?.on),
        foulsC: num(st.fouls?.committed), foulsD: num(st.fouls?.drawn),
        offsides: num(st.offsides), ycard: num(st.cards?.yellow) + num(st.cards?.red) > 0 ? 1 : 0,
        drib: num(st.dribbles?.attempts), tkl: num(st.tackles?.total),
      };
    }).filter(p => p.min > 0);
  }
  return {
    grid: gridFromLineups(f.lineups),
    id: f.fixture.id, date: f.fixture.date,
    league: { id: f.league.id, name: f.league.name },
    home: { id: f.teams.home.id, name: f.teams.home.name },
    away: { id: f.teams.away.id, name: f.teams.away.name },
    teams, players,
  };
}

// ---------- Squadre ----------
function teamRecords(teamId, fixtures) {
  return fixtures.map(fx => {
    const isHome = fx.home.id === teamId;
    const oppId = isHome ? fx.away.id : fx.home.id;
    const own = fx.teams[teamId], opp = fx.teams[oppId];
    return { fx, isHome, own, opp, oppName: isHome ? fx.away.name : fx.home.name, ok: !!(own && opp && 'shots' in own && 'shots' in opp) };
  });
}

function summarize(recs) {
  const ok = recs.filter(r => r.ok).slice(0, 15);
  const has = m => r => m in r.own && m in r.opp;
  const block = (list, weighted) => {
    const made = {}, conc = {};
    for (const m of Object.keys(TEAM_METRICS)) {
      const l = list.filter(has(m));
      made[m] = r1(weighted ? wmean(l, r => r.own[m]) : mean(l.map(r => r.own[m])));
      conc[m] = r1(weighted ? wmean(l, r => r.opp[m]) : mean(l.map(r => r.opp[m])));
    }
    return { n: list.length, made, conc };
  };
  return {
    gen: block(ok, true), l5: block(ok.slice(0, 5)), l10: block(ok.slice(0, 10)), l15: block(ok),
    home: block(ok.filter(r => r.isHome)), away: block(ok.filter(r => !r.isHome)),
    recs: ok,
  };
}

// Indice atteso = (produzione T + concessione O) / 2, con correttivo casa/trasferta pesato sul campione
function crossIdx(T, O, m, tHome) {
  const tv = tHome ? T.home : T.away, ov = tHome ? O.away : O.home;
  const w = VENUE_W[m] ?? 0.2;
  const bl = (g, v, n) => (n >= 3 ? (1 - w * Math.min(1, n / 5)) * g + w * Math.min(1, n / 5) * v : g);
  return (bl(T.gen.made[m], tv.made[m], tv.n) + bl(O.gen.conc[m], ov.conc[m], ov.n)) / 2;
}

// Precedenti: valori nelle ultime sfide dirette
function h2hOf(vals, test) {
  if (!vals.length) return null;
  const hits = vals.filter(test).length;
  const v = vals.length < 2 ? 0 : hits === vals.length ? 1 : hits / vals.length < 0.5 ? -1 : 0;
  return { hits, n: vals.length, vals, v };
}
const h2hText = h => (h ? ` Precedenti: ${h.hits}/${h.n} (${h.vals.map(fmt).join(' · ')}).` : '');

const fac = (key, label, v, note) => ({ key, label, v, note });

// ---------- Mercati di squadra: scala completa di over e under ----------
// dev = quanto l'incrocio di QUESTA partita si scosta dalla norma (1,20 = +20%): senza scostamento
// una linea "sicura" è solo una linea bassa, non un segnale. Per gli under dev è già invertito.
function teamLevel({ p, fo, fp, z, refv, dev }) {
  const devV = dev >= 1.1 ? 1 : dev < 0.97 ? -1 : 0;
  const goods = (fo >= 0.7) + (fp >= 0.7) + (z >= 0.75) + (refv > 0) + (devV > 0);
  const bads = (fo < 0.5) + (fp < 0.5) + (refv < 0) + (devV < 0);
  let level = null;
  if (p >= 0.72 && dev >= 1.2 && fo >= 0.7 && fp >= 0.7 && z >= 0.9 && bads === 0) level = LV.TOP;
  else if (p >= 0.65 && dev >= 1.1 && fo >= 0.6 && fp >= 0.6 && bads === 0) level = LV.MF;
  else if (p >= 0.55 && dev >= 1.0 && Math.min(fo, fp) >= 0.5 && bads <= 1) level = LV.F;
  else if (p >= 0.42 && dev >= 0.97 && Math.max(fo, fp) >= 0.6 && bads <= 1) level = LV.INT;
  const score = clamp(Math.round(42 * p + 30 * clamp((dev - 0.95) / 0.35, 0, 1) + 6 * goods - 9 * bads + 5 * clamp(z, 0, 1.5)), 0, 100);
  return { level, score, goods, bads, devV };
}

function teamMarkets(ctx) {
  const { A, B, names, ref, h2h, ids, cross, minFair, leagueBase } = ctx;
  const head = [], value = [];
  const refMult = m => {
    if (!ref) return 1;
    if (m === 'fouls' && ref.base) return clamp(1 + 0.5 * (ref.avg / ref.base - 1), 0.9, 1.12);
    if (m === 'cards' && ref.cardsAvg && ref.cardsBase) return clamp(1 + 0.5 * (ref.cardsAvg / ref.cardsBase - 1), 0.88, 1.15);
    return 1;
  };
  const refGrade = m => (!ref ? null : m === 'fouls' ? ref.grade : m === 'cards' ? ref.cardsGrade : null);
  const has = m => r => m in r.own && m in r.opp;
  const h2hVal = (fx, m, scope) => {
    const a = fx.teams[ids.A]?.[m], b = fx.teams[ids.B]?.[m];
    if (a == null || b == null) return null;
    return scope === 'A' ? a : scope === 'B' ? b : a + b;
  };

  for (const m of Object.keys(TEAM_METRICS)) {
    for (const scope of ['A', 'B', 'T']) {
      const T = scope === 'B' ? B : A, O = scope === 'B' ? A : B;
      let mu, ownS, oppS, ownName, oppName;
      if (scope === 'T') {
        mu = cross[m].A + cross[m].B;
        ownS = A.recs.filter(has(m)).map(r => r.own[m] + r.opp[m]);
        oppS = B.recs.filter(has(m)).map(r => r.own[m] + r.opp[m]);
        ownName = `partite ${names.A}`; oppName = `partite ${names.B}`;
      } else {
        mu = cross[m][scope];
        ownS = T.recs.filter(has(m)).map(r => r.own[m]);
        oppS = O.recs.filter(has(m)).map(r => r.opp[m]);
        ownName = names[scope]; oppName = `concessi da ${names[scope === 'A' ? 'B' : 'A']}`;
      }
      if (ownS.length < 6 || oppS.length < 6 || !(mu > 0)) continue;
      mu *= refMult(m);
      const norm = (leagueBase[m] || mu / (scope === 'T' ? 2 : 1)) * (scope === 'T' ? 2 : 1);
      const devRaw = mu / norm;
      const all = [...ownS, ...oppS];
      const phi = clamp(((dispersion(all) ?? PHI_T[m]) * all.length + PHI_T[m] * 12) / (all.length + 12), 1.0, 3);
      const sd = Math.sqrt(mu * phi);
      const rg = refGrade(m), refv = rg ? (rg === 'alto' ? 1 : rg === 'basso' ? -1 : 0) : null;
      const label = scope === 'T' ? `${TEAM_METRICS[m]} totali partita` : `${TEAM_METRICS[m]} ${names[scope]}`;
      const hv = h2h.map(fx => h2hVal(fx, m, scope)).filter(v => v != null);

      for (const dir of ['over', 'under']) {
        const lines = [];
        const lo = Math.max(dir === 'over' ? 1 : 0, Math.floor(mu * 0.45)), hi = Math.ceil(mu * 1.6) + 1;
        for (let k = lo; k <= hi; k++) {
          const test = dir === 'over' ? v => v >= k : v => v <= k;
          const pm = dir === 'over' ? nbAtLeast(mu, phi, k) : 1 - nbAtLeast(mu, phi, k + 1);
          const ho = ownS.filter(test).length, hp = oppS.filter(test).length;
          const fo = ho / ownS.length, fp = hp / oppS.length;
          const hW = (wmean(ownS, x => +test(x)) + wmean(oppS, x => +test(x))) / 2;
          const p = calib((hW * 12 + 8 * pm) / 20, 1);
          const z = dir === 'over' ? (mu - (k - 0.5)) / sd : ((k + 0.5) - mu) / sd;
          const dev = dir === 'over' ? devRaw : 1 / devRaw;
          const ev = teamLevel({ p, fo, fp, z, refv, dev });
          if (!ev.level) continue;
          const hh = h2hOf(hv, test);
          const factors = [
            fac('dev', 'Incrocio', ev.devV),
            fac('own', scope === 'T' ? names.A : 'Squadra', fo >= 0.7 ? 1 : fo < 0.5 ? -1 : 0),
            fac('opp', scope === 'T' ? names.B : 'Avversaria', fp >= 0.7 ? 1 : fp < 0.5 ? -1 : 0),
            fac('margin', 'Margine', z >= 0.75 ? 1 : z < 0.2 ? -1 : 0),
          ];
          if (refv != null) factors.push(fac('ref', 'Arbitro', refv));
          if (hh) factors.push(fac('h2h', 'Precedenti', hh.v));
          const line = dir === 'over' ? `Over ${fmt(k - 0.5)}` : `Under ${fmt(k + 0.5)}`;
          lines.push({
            type: 'team', label, line, metric: m, scope, team: scope === 'T' ? null : names[scope], dir, k,
            hits: ho + hp, n: ownS.length + oppS.length, r: (ho + hp) / (ownS.length + oppS.length),
            fo: { h: ho, n: ownS.length, name: ownName }, fp: { h: hp, n: oppS.length, name: oppName },
            expected: r1(mu), norm: r1(norm), dev: r2(devRaw), p, fair: fairOf(p), target: targetOf(p), odds: fairOf(p),
            level: ev.level, score: ev.score, factors, h2h: hh, prio: TEAM_PRIO[m],
            series: [...ownS.slice(0, 10)].reverse().map(test),
            text: `Indice atteso ${fmt(mu)} ${TEAM_METRICS[m].toLowerCase()} (norma ${fmt(norm)}, ${devRaw >= 1 ? '+' : ''}${Math.round((devRaw - 1) * 100)}%). ${ownName}: ${ho}/${ownS.length} · ${oppName}: ${hp}/${oppS.length}. Probabilità stimata ${pct(p)}.${h2hText(hh)}`,
          });
        }
        if (!lines.length) continue;
        for (const l of lines) l.ladder = lines.map(x => ({ k: x.k, line: x.line, p: x.p, fair: x.fair, level: x.level }));
        const pool = lines.filter(l => l.fair >= minFair);
        const best = pool.sort((a, b) => LEVEL_W[b.level] - LEVEL_W[a.level] || b.fair - a.fair)[0];
        if (best) head.push(best);
        // Linea a quota più alta: la più ambiziosa ancora sostenuta dai dati (Forte), altrimenti Interessante con incrocio a favore
        const val = lines.filter(l => l !== best && l.fair >= 1.6 && l.fair <= 3.6 && (!best || l.fair > best.fair) &&
          (LEVEL_W[l.level] >= 3 || (l.level === LV.INT && (dir === 'over' ? devRaw : 1 / devRaw) >= 1.05)))
          .sort((a, b) => LEVEL_W[b.level] - LEVEL_W[a.level] || b.fair - a.fair)[0];
        if (val) value.push({ ...val, kind: 'valore' });
      }
    }
  }
  // Un solo verso per mercato: tra over e under della stessa statistica tengo il più forte
  const byKey = new Map();
  for (const s of head) {
    const k = s.metric + s.scope, o = byKey.get(k);
    if (!o || s.score > o.score) byKey.set(k, s);
  }
  const keep = new Set(byKey.values());
  return { head: head.filter(s => keep.has(s)), value: value.filter(v => [...keep].some(s => s.metric === v.metric && s.scope === v.scope && s.dir === v.dir)) };
}

// ---------- Giocatori ----------
function playerPool(teamId, fixtures) {
  const withP = fixtures.filter(fx => (fx.players[teamId] || []).length);
  const pool = new Map();
  withP.forEach((fx, idx) => {
    const isHome = fx.home.id === teamId;
    for (const p of fx.players[teamId]) {
      if (!pool.has(p.id)) pool.set(p.id, { id: p.id, name: p.name, photo: p.photo, pos: p.pos, apps: [] });
      pool.get(p.id).apps.push({ ...p, isHome, idx, date: fx.date, oppName: isHome ? fx.away.name : fx.home.name, g: fx.grid?.[teamId]?.[p.id] });
    }
  });
  return { pool: [...pool.values()], teamMatches: withP.length };
}

// lineup.teams = squadre di cui conosciamo l'undici (può uscire prima una sola squadra)
const hasLineup = (lineup, teamId) => !!lineup && (!lineup.teams || lineup.teams.has(teamId));
function titolarita(pl, teamMatches, lineup, teamId) {
  if (hasLineup(lineup, teamId)) return lineup.ids.has(pl.id) ? { label: lineup.source === 'manuale' ? 'ufficiale (inserita da te)' : 'ufficiale', ok: true, s5: 0, last5: 0, official: true } : null;
  const last5 = Math.min(5, teamMatches);
  const s5 = pl.apps.filter(a => a.idx < 5 && !a.sub).length;
  const startedLast = pl.apps.some(a => a.idx === 0 && !a.sub);
  if (s5 >= last5 - 1 && last5 >= 4 && startedLast) return { label: s5 === last5 ? 'molto probabile' : 'probabile', ok: true, s5, last5 };
  if (s5 >= 3) return { label: 'incerta', ok: false, s5, last5 };
  return null;
}

// Posizione tipica (reparto più frequente + fascia media)
function typicalPos(pl, lineup) {
  const off = lineup?.grid?.get(pl.id);
  if (off) return off;
  const gs = pl.apps.filter(a => !a.sub && a.g).slice(0, 10).map(a => a.g);
  if (gs.length < 3) return null;
  const cnt = {};
  for (const g of gs) cnt[g.zone] = (cnt[g.zone] || 0) + 1;
  const zone = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
  const lats = gs.filter(g => g.zone === zone).map(g => g.lat);
  return { zone, lat: mean(lats) };
}
const ZONE_NAME = { D: 'difensori', M: 'centrocampisti', F: 'attaccanti', G: 'portieri' };
const zoneOf = (fx, tid, p) => fx.grid?.[tid]?.[p.id]?.zone || p.pos || null;
const latOf = (fx, tid, p) => fx.grid?.[tid]?.[p.id]?.lat ?? null;
const per90 = (stat, min) => (min > 0 ? stat / min * 90 : 0);

// Media ogni 90' per reparto di tutti i titolari presenti nei dati (anche gli avversari): il "punto di ritorno"
function zoneBaselines(fixtures) {
  const acc = {};
  const keys = [...Object.keys(PLAYER_MARKETS), 'drib'];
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
function concededTo(teamId, fixtures, zone, lat, m) {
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
// Quanto producono i giocatori di un reparto della squadra stessa (es. quanti falli subiscono i suoi attaccanti)
function producedBy(teamId, fixtures, zone, m) {
  let s = 0, min = 0;
  for (const fx of fixtures) for (const p of fx.players?.[teamId] || []) {
    if (p.sub || p.min < 45 || zoneOf(fx, teamId, p) !== zone) continue;
    s += p[m] || 0; min += p.min;
  }
  return { rate: per90(s, min), min };
}
const shrinkRatio = (ratio, min, full = 1500) => 1 + (ratio - 1) * Math.min(1, min / full);

export function squad(teamId, fixtures, lineup) {
  const { pool, teamMatches } = playerPool(teamId, fixtures);
  return pool.map(pl => {
    const starts = pl.apps.filter(a => !a.sub).slice(0, 15);
    const tit = titolarita(pl, teamMatches, lineup, teamId);
    const min = starts.reduce((t, a) => t + a.min, 0);
    const sum = k => starts.reduce((t, a) => t + (a[k] || 0), 0);
    return {
      id: pl.id, name: pl.name, pos: typicalPos(pl, lineup), ok: !!(tit && tit.ok) && starts.length >= 3,
      fc: per90(sum('foulsC'), min), fd: per90(sum('foulsD'), min), drib: per90(sum('drib'), min),
    };
  }).filter(p => p.pos && p.pos.zone !== 'G');
}

const FACING = { F: 'D', D: 'F', M: 'M' };
function directOpponents(pos, oppSquad) {
  if (!pos || pos.zone === 'G') return [];
  const target = FACING[pos.zone], mirror = 1 - pos.lat;
  return oppSquad.filter(o => o.ok && o.pos.zone === target && Math.abs(o.pos.lat - mirror) <= 0.34)
    .sort((a, b) => Math.abs(a.pos.lat - mirror) - Math.abs(b.pos.lat - mirror)).slice(0, 2);
}

function playerLevel({ p, prim, forma, minuti, goods, bads, n, ok, ycard }) {
  let level = null;
  if (ycard) {
    if (p >= 0.3 && prim >= 1.15 && bads === 0) level = LV.INT;
  } else if (p >= 0.68 && prim >= 1.4 && forma > 0 && minuti > 0 && bads === 0 && goods >= 4 && n >= 8 && ok) level = LV.TOP;
  else if (p >= 0.63 && prim >= 1.2 && bads === 0 && goods >= 3 && n >= 6) level = LV.MF;
  else if (p >= 0.54 && prim > 0.88 && bads <= 1 && goods >= 2) level = LV.F;
  else if (p >= 0.42 && prim > 0.88 && goods >= 1) level = LV.INT;
  if (!ok && level && LEVEL_W[level] > 3) level = LV.F; // titolarità incerta: mai sopra Forte
  const score = clamp(Math.round(45 * p + 28 * clamp((prim - 0.85) / 0.75, 0, 1) + 5 * goods - 8 * bads), 0, 100);
  return { level, score };
}

function playerSignals(ctx, side) {
  const { fixtures, oppFixtures, teamId, oppId, T, O, isHomeNext, teamName, oppName, oppSquad, scope } = side;
  const { minFair, lineup, ref, cross, injuries, zoneBase, h2h = [] } = ctx;
  const other = scope === 'A' ? 'B' : 'A';
  const { pool, teamMatches } = playerPool(teamId, fixtures);
  const head = [], value = [], uncertain = [], profiles = [];

  for (const pl of pool) {
    if (pl.pos === 'G') continue;
    const starts = pl.apps.filter(a => !a.sub).slice(0, 15);
    const n = starts.length;
    if (n < 5) continue;
    let tit = titolarita(pl, teamMatches, lineup, teamId);
    if (!tit) continue;
    const inj = injuries?.get(pl.id);
    if (inj?.out && !tit.official) continue;
    if (inj && !inj.out && !tit.official) tit = { ...tit, label: 'in dubbio (' + inj.reason + ')', ok: false };

    const pos = typicalPos(pl, lineup);
    const zone = pos?.zone || pl.pos;
    if (!zone || zone === 'G') continue;
    const facing = directOpponents(pos, oppSquad);
    const avgMin = Math.round(mean(starts.map(a => a.min)));
    const projMin = clamp(mean(starts.slice(0, 5).map(a => a.min)), 30, 93);
    const w = wts(n), wSum = w.reduce((s, x) => s + x, 0);
    const wMin = starts.reduce((s, a, i) => s + w[i] * a.min, 0);
    const games = starts.map(a => ({ date: a.date, opp: a.oppName, home: a.isHome, min: a.min, shots: a.shots, sot: a.sot, foulsC: a.foulsC, foulsD: a.foulsD, offsides: a.offsides, ycard: a.ycard }));
    const prof = { id: pl.id, name: pl.name, tit, n, avgMin, team: teamName, avg: {} };
    const venueApps = starts.filter(a => a.isHome === isHomeNext);
    const minutiV = projMin >= 80 ? 1 : projMin < 65 ? -1 : 0;
    const hApps = h2h.map(fx => (fx.players[teamId] || []).find(x => x.id === pl.id)).filter(x => x && x.min >= 45);

    for (const [m, def] of Object.entries(PLAYER_MARKETS)) {
      const vals = starts.map(a => a[m] || 0);
      const rawAvg = mean(vals);
      prof.avg[m] = r1(rawAvg);
      if (m === 'ycard' && zone === 'F') continue;
      const base = zoneBase[zone] || zoneBase.ALL || {};
      const prior = base[m] ?? per90(vals.reduce((s, x) => s + x, 0), starts.reduce((s, a) => s + a.min, 0));
      const wStat = starts.reduce((s, a, i) => s + w[i] * (a[m] || 0), 0);
      const K = 360;
      const rate90 = (wStat + prior / 90 * K) / (wMin + K) * 90;
      if (rate90 < 0.08) continue;

      // Casa/trasferta del giocatore (25%, solo con almeno 3 gare)
      let vMult = 1;
      if (venueApps.length >= 3) {
        const all = per90(vals.reduce((s, x) => s + x, 0), starts.reduce((s, a) => s + a.min, 0));
        const vr = per90(venueApps.reduce((s, a) => s + (a[m] || 0), 0), venueApps.reduce((s, a) => s + a.min, 0));
        if (all > 0) vMult = clamp(1 + 0.25 * (vr / all - 1), 0.88, 1.12);
      }

      // Incrocio con l'avversario
      let prim = 1, primKey = 'pos', primLabel = 'Posizione', primText = '', teamR = 1, mult = 1, refM = 1, refv = null, dribR = null;
      const metricOf = { shots: 'shots', sot: 'sot', offsides: 'offsides', foulsC: 'fouls', foulsD: 'fouls', ycard: 'fouls' }[m];
      if (m === 'shots' || m === 'sot' || m === 'offsides') {
        const c = concededTo(oppId, oppFixtures, zone, pos?.lat ?? null, m);
        prim = base[m] > 0 && c.min > 0 ? shrinkRatio(c.rate / base[m], c.min) : 1;
        primText = `${oppName} concede ${fmt(c.rate)} ${def.unit}/90 ai ${ZONE_NAME[zone]}${c.side ? ' di quella fascia' : ''} (media ${fmt(base[m])})`;
        const own = m === 'offsides' ? T.gen.made.offsides : T.gen.made[metricOf];
        teamR = own > 0 ? cross[metricOf][scope] / own : 1;
        mult = clamp(Math.pow(1 + 0.5 * (prim - 1), 0.7) * Math.pow(1 + 0.5 * (teamR - 1), 0.3), 0.7, 1.4);
      } else {
        // Falli: avversario diretto (dalle posizioni in campo) o, in mancanza, il reparto che affronta
        const want = m === 'foulsD' ? 'fc' : 'fd';
        const fz = FACING[zone];
        const fb = (zoneBase[fz] || zoneBase.ALL || {})[m === 'foulsD' ? 'foulsC' : 'foulsD'];
        if (facing.length && fb > 0) {
          const v = mean(facing.map(o => o[want]));
          prim = v / fb; primKey = 'duel'; primLabel = 'Duello';
          primText = `Affronta ${facing.map(o => o.name).join(' / ')}: ${m === 'foulsD' ? 'commette' : 'subisce'} ${fmt(v)} falli/90 (media ruolo ${fmt(fb)})`;
          if (m === 'foulsC') {
            const d = mean(facing.map(o => o.drib)), db = (zoneBase[fz] || {}).drib;
            if (db > 0) dribR = d / db;
          }
        } else {
          const c = producedBy(oppId, oppFixtures, fz, m === 'foulsD' ? 'foulsC' : 'foulsD');
          prim = fb > 0 && c.min > 0 ? shrinkRatio(c.rate / fb, c.min) : 1;
          primText = `I ${ZONE_NAME[fz]} di ${oppName} ${m === 'foulsD' ? 'commettono' : 'subiscono'} ${fmt(c.rate)} falli/90 (media ${fmt(fb)})`;
        }
        const tt = m === 'foulsD' ? O : T, sc = m === 'foulsD' ? other : scope;
        teamR = tt.gen.made.fouls > 0 ? cross.fouls[sc] / tt.gen.made.fouls : 1;
        if (ref) {
          refM = m === 'ycard' && ref.cardsAvg && ref.cardsBase ? clamp(1 + 0.5 * (ref.cardsAvg / ref.cardsBase - 1), 0.85, 1.18)
            : ref.base ? clamp(1 + 0.5 * (ref.avg / ref.base - 1), 0.9, 1.12) : 1;
          const g = m === 'ycard' ? ref.cardsGrade : ref.grade;
          refv = g === 'alto' ? 1 : g === 'basso' ? -1 : 0;
        }
        mult = clamp((1 + 0.45 * (prim - 1)) * (1 + 0.3 * (teamR - 1)) * refM, 0.65, 1.5);
      }
      const lam = rate90 * projMin / 90 * vMult * mult;
      const phiI = dispersion(vals);
      const phi = clamp(((phiI ?? PHI_P[m]) * n + PHI_P[m] * 10) / (n + 10), 1, 2.2);

      const ladder = [];
      for (const k of def.ks) {
        const pm = nbAtLeast(lam, phi, k);
        const hW = vals.reduce((s, v, i) => s + w[i] * (v >= k), 0) / wSum;
        const p = calib((hW * wSum + 6 * pm) / (wSum + 6), k);
        const hit = l => l.filter(v => v >= k).length;
        const win = { h5: hit(vals.slice(0, 5)), n5: Math.min(5, n), h10: hit(vals.slice(0, 10)), n10: Math.min(10, n), h15: hit(vals), n15: n };
        const f5 = win.h5 / win.n5, f10 = win.h10 / win.n10, f15 = win.h15 / win.n15;
        const forma = Math.min(f5, f10, f15) >= 0.6 ? 1 : (f5 < f15 - 0.25 || f5 < 0.4) ? -1 : 0;
        const vh = venueApps.filter(a => (a[m] || 0) >= k).length;
        const hh = h2hOf(hApps.map(x => x[m] || 0), v => v >= k);
        const factors = [fac(primKey, primLabel, prim >= 1.15 ? 1 : prim <= 0.88 ? -1 : 0)];
        factors.push(fac('team', 'Squadra', teamR >= 1.06 ? 1 : teamR <= 0.94 ? -1 : 0));
        if (refv != null) factors.push(fac('ref', 'Arbitro', refv));
        factors.push(fac('form', 'Forma 5/10/15', forma));
        factors.push(fac('min', 'Minuti', minutiV));
        if (venueApps.length >= 3) factors.push(fac('venue', isHomeNext ? 'Casa' : 'Trasferta', vMult >= 1.05 ? 1 : vMult <= 0.95 ? -1 : 0));
        if (dribR != null) factors.push(fac('drib', 'Dribbling avv.', dribR >= 1.3 ? 1 : dribR <= 0.75 ? -1 : 0));
        if (hh) factors.push(fac('h2h', 'Precedenti', hh.v));
        const goods = factors.filter(f => f.v > 0 && f.key !== 'h2h').length + (hh?.v > 0 ? 0.5 : 0);
        const bads = factors.filter(f => f.v < 0).length;
        const ev = playerLevel({ p, prim, forma, minuti: minutiV, goods, bads, n, ok: tit.ok, ycard: m === 'ycard' });
        if (!ev.level) continue;
        ladder.push({
          type: 'player', player: { id: pl.id, name: pl.name, photo: pl.photo, pos: zone }, team: teamName,
          market: def.label, mkey: m, k, line: `${k}+`, hits: win.h15, n, r: f15, win, h5: win.h5, n5: win.n5,
          venue: { hits: vh, n: venueApps.length, label: isHomeNext ? 'in casa' : 'in trasferta' },
          avg: r1(rawAvg), avgMin, projMin: Math.round(projMin), lam: r2(lam), phi: r2(phi), rate90: r2(rate90),
          prim: r2(prim), primText, teamR: r2(teamR), p, fair: fairOf(p), target: targetOf(p), odds: fairOf(p),
          level: ev.level, score: ev.score, factors, tit, h2h: hh, prio: def.prio,
          series: vals.slice(0, 10).reverse(), games,
        });
      }
      if (!ladder.length) continue;
      const lad = ladder.map(x => ({ k: x.k, line: x.line, p: x.p, fair: x.fair, level: x.level }));
      for (const x of ladder) { x.ladder = lad; x.text = explain(x); }
      const pool2 = ladder.filter(l => l.fair >= minFair);
      const best = [...pool2].sort((a, b) => LEVEL_W[b.level] - LEVEL_W[a.level] || b.fair - a.fair)[0];
      const val = ladder.filter(l => l !== best && (!best || l.k > best.k) && l.fair >= 1.6 && l.fair <= 4 &&
        (LEVEL_W[l.level] >= 3 || (l.level === LV.INT && l.prim >= 1.1) || m === 'ycard'))
        .sort((a, b) => LEVEL_W[b.level] - LEVEL_W[a.level] || b.fair - a.fair)[0];
      if (tit.ok) {
        if (best && m !== 'ycard') head.push(best);
        if (val) value.push({ ...val, kind: 'valore' });
      } else if (best && LEVEL_W[best.level] >= 3) uncertain.push(best);
    }
    profiles.push(prof);
  }
  return { head, value, uncertain, profiles };
}

function explain(s) {
  const w = s.win;
  return `Ultime 5: ${w.h5}/${w.n5} · 10: ${w.h10}/${w.n10} · 15: ${w.h15}/${w.n15}. ` +
    `${fmt(s.rate90)} ${PLAYER_MARKETS[s.mkey].unit}/90 → attesi ≈${fmt(s.lam)} in ${s.projMin}'. ${s.primText}.` +
    ` Probabilità stimata ${pct(s.p)}.${h2hText(s.h2h)}`;
}

// ---------- Duelli sui falli (dalle posizioni in campo) ----------
function realDuels(sqA, sqB, nameA, nameB, zoneBase) {
  const fdB = zoneBase.F?.foulsD || zoneBase.ALL?.foulsD || 1, fcB = zoneBase.D?.foulsC || zoneBase.ALL?.foulsC || 1;
  const pick = (atkSq, defSq, aTeam, dTeam) => {
    const out = [];
    for (const a of atkSq.filter(p => p.ok && p.fd >= 1.3)) {
      for (const d of directOpponents(a.pos, defSq)) {
        if (d.fc >= 1.0) out.push({ a: { name: a.name, fd: r1(a.fd), drib: r1(a.drib) }, d: { name: d.name, fc: r1(d.fc) }, aTeam, dTeam, score: (a.fd / fdB) * (d.fc / fcB) });
      }
    }
    return out.sort((x, y) => y.score - x.score).slice(0, 3);
  };
  if (!sqA.length || !sqB.length) return [];
  return [...pick(sqA, sqB, nameA, nameB), ...pick(sqB, sqA, nameB, nameA)].sort((x, y) => y.score - x.score);
}

// ---------- Doppie: principale (equilibrio) e ambiziosa (quota più alta), mai forzate ----------
function combos(signals) {
  const c = signals.filter(s => LEVEL_W[s.level] >= 3).sort((a, b) => b.score - a.score).slice(0, 12);
  const pairs = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    const a = c[i], b = c[j];
    if (a.type === 'player' && b.type === 'player' && a.player.id === b.player.id) continue;
    if (a.type === 'team' && b.type === 'team' && a.metric === b.metric) continue;
    if (a.mkey && a.mkey === b.mkey && a.team === b.team) continue; // stesso flusso di gioco
    const notes = [];
    let corr = 0;
    if (a.team && a.team === b.team) { notes.push('stessa squadra: dipendono in parte dallo stesso scenario'); corr = 0.04; }
    const fouls = s => s.mkey === 'foulsC' || s.mkey === 'foulsD' || s.metric === 'fouls';
    if (fouls(a) && fouls(b)) { notes.push('entrambe sui falli: stesso arbitro e stessa intensità'); corr += 0.03; }
    const p = Math.max(0.01, a.p * b.p - corr);
    pairs.push({ a, b, p, fair: r2(1 / p), q: Math.sqrt(a.score * b.score), notes });
  }
  const main = pairs.filter(x => LEVEL_W[x.a.level] >= 4 || LEVEL_W[x.b.level] >= 4).sort((x, y) => y.q * y.p - x.q * x.p)[0];
  const amb = pairs.filter(x => x !== main && x.fair >= 2.2 && x.p >= 0.33).sort((x, y) => y.q * y.fair * y.p - x.q * x.fair * x.p)[0];
  return [main && { ...main, kind: 'Doppia principale' }, amb && { ...amb, kind: 'Alternativa ambiziosa' }].filter(Boolean);
}
export const sigKey = s => s.type === 'player' ? `${s.player.id}-${s.mkey}-${s.k}` : `${s.label}-${s.line}`;

// ---------- Analisi completa ----------
export function analyzeMatch({ fixture, homeFixtures, awayFixtures, minFair = 1.3, lineup = null, ref = null, injuries = null, h2h = [] }) {
  const hId = fixture.teams.home.id, aId = fixture.teams.away.id;
  const names = { A: fixture.teams.home.name, B: fixture.teams.away.name };
  const A = summarize(teamRecords(hId, homeFixtures));
  const B = summarize(teamRecords(aId, awayFixtures));

  const cross = {};
  for (const m of Object.keys(TEAM_METRICS)) cross[m] = { A: r1(crossIdx(A, B, m, true)), B: r1(crossIdx(B, A, m, false)) };

  const allFx = [...new Map([...homeFixtures, ...awayFixtures, ...h2h].map(f => [f.id, f])).values()];
  const zoneBase = zoneBaselines(allFx);
  // Norma di riferimento per squadra e partita (tutte le squadre presenti nei dati, avversari compresi)
  const leagueBase = {};
  for (const m of Object.keys(TEAM_METRICS)) {
    const v = allFx.flatMap(f => Object.values(f.teams || {}).map(t => t[m]).filter(x => x != null));
    leagueBase[m] = v.length >= 10 ? mean(v) : null;
  }
  const sqA = squad(hId, homeFixtures, lineup), sqB = squad(aId, awayFixtures, lineup);
  const refOk = ref && ref.status === 'ok' ? ref : null;
  const ctx = { A, B, names, minFair, lineup, ref: refOk, cross, injuries, zoneBase, leagueBase, h2h, ids: { A: hId, B: aId } };
  const pA = playerSignals(ctx, { fixtures: homeFixtures, oppFixtures: awayFixtures, teamId: hId, oppId: aId, T: A, O: B, isHomeNext: true, teamName: names.A, oppName: names.B, scope: 'A', oppSquad: sqB });
  const pB = playerSignals(ctx, { fixtures: awayFixtures, oppFixtures: homeFixtures, teamId: aId, oppId: hId, T: B, O: A, isHomeNext: false, teamName: names.B, oppName: names.A, scope: 'B', oppSquad: sqA });
  const tm = teamMarkets(ctx);

  // TOP deve essere raro: al massimo 2 per partita, gli altri scendono a Molto forte
  const allHead = [...pA.head, ...pB.head, ...tm.head];
  allHead.filter(s => s.level === LV.TOP).sort((a, b) => b.score - a.score).slice(2).forEach(s => { s.level = LV.MF; });

  const sortSig = (x, y) => LEVEL_W[y.level] - LEVEL_W[x.level] || y.score - x.score || (y.prio || 0) - (x.prio || 0);
  const players = [...pA.head, ...pB.head].sort(sortSig);
  const value = [...pA.value, ...pB.value, ...tm.value].sort((x, y) => LEVEL_W[y.level] - LEVEL_W[x.level] || y.fair * y.p - x.fair * x.p);
  const uncertain = [...pA.uncertain, ...pB.uncertain].sort(sortSig);
  const team = tm.head.sort(sortSig);
  const elite = [...players, ...team].filter(s => LEVEL_W[s.level] >= 4).sort(sortSig);

  const warnings = [];
  if (A.recs.length < 8) warnings.push(`${names.A}: solo ${A.recs.length} partite con statistiche disponibili.`);
  if (B.recs.length < 8) warnings.push(`${names.B}: solo ${B.recs.length} partite con statistiche disponibili.`);
  if (injuries?.size) {
    const out = [...injuries.values()].filter(i => i.out).map(i => i.name), dub = [...injuries.values()].filter(i => !i.out).map(i => i.name);
    if (out.length) warnings.push(`Indisponibili (esclusi dai segnali): ${out.join(', ')}.`);
    if (dub.length) warnings.push(`In dubbio (spostati tra gli incerti): ${dub.join(', ')}.`);
  } else if (injuries) warnings.push('Nessun indisponibile segnalato da API-Football: controlla comunque le notizie.');

  return {
    names, A, B, cross, zoneBase, leagueBase,
    elite, players, value, uncertain, team,
    main: players, aggressive: value, // compatibilità con lo scanner
    duels: realDuels(sqA, sqB, names.A, names.B, zoneBase),
    combos: combos([...players, ...team, ...value]),
    warnings,
  };
}
