// Calcio · raccolta e normalizzazione dei dati di API-Football.
// Ogni partita viene ridotta a un formato compatto con statistiche di squadra, gol (90'), primo tempo,
// xG quando API-Football lo fornisce, e statistiche dei singoli giocatori. Un dato mancante resta mancante.

export const FINISHED = new Set(['FT', 'AET', 'PEN']);
const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const numOrNull = v => (v == null || v === '' ? null : Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);

// Tipi di statistica di squadra (minuscolo) → chiave compatta
const STAT_MAP = {
  'total shots': 'shots', 'shots on goal': 'sot', 'fouls': 'fouls', 'corner kicks': 'corners', 'offsides': 'offsides',
  'yellow cards': 'cards', 'red cards': 'red', 'blocked shots': 'blk', 'shots insidebox': 'sib', 'shots outsidebox': 'sob',
  'ball possession': 'poss', 'goalkeeper saves': 'saves', 'total passes': 'passes',
};
const XG_TYPES = new Set(['expected_goals', 'expected goals', 'xg']);

export const TEAM_METRICS = { shots: 'Tiri', sot: 'Tiri in porta', fouls: 'Falli', corners: 'Corner', offsides: 'Fuorigioco', cards: 'Cartellini' };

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

// Partita completa di API-Football → formato compatto (versione 4)
export function compactFixture(f) {
  const teams = {};
  for (const s of f.statistics || []) {
    const o = {};
    for (const it of s.statistics || []) {
      const t = String(it.type || '').toLowerCase();
      if (XG_TYPES.has(t)) { const v = numOrNull(it.value); if (v != null) o.xg = v; continue; }
      const k = STAT_MAP[t];
      if (k) o[k] = k === 'poss' ? numOrNull(String(it.value ?? '').replace('%', '')) : num(it.value);
    }
    if (Object.keys(o).length) teams[s.team.id] = o;
  }
  const players = {};
  for (const t of f.players || []) {
    players[t.team.id] = (t.players || []).map(p => {
      const st = (p.statistics || [])[0] || {};
      const g = st.games || {};
      const yel = num(st.cards?.yellow), red = num(st.cards?.red);
      return {
        id: p.player.id, name: p.player.name, photo: p.player.photo,
        min: num(g.minutes), pos: g.position || '', sub: !!g.substitute, rating: numOrNull(g.rating),
        shots: num(st.shots?.total), sot: num(st.shots?.on),
        foulsC: num(st.fouls?.committed), foulsD: num(st.fouls?.drawn),
        offsides: num(st.offsides), ycard: yel + red > 0 ? 1 : 0, yel, red,
        drib: num(st.dribbles?.attempts), dribS: num(st.dribbles?.success), tkl: num(st.tackles?.total),
        duels: num(st.duels?.total), duelsW: num(st.duels?.won),
        goals: num(st.goals?.total), ast: num(st.goals?.assists), keyP: num(st.passes?.key),
      };
    }).filter(p => p.min > 0);
  }
  const ft = f.score?.fulltime, ht = f.score?.halftime;
  const gh = ft?.home ?? f.goals?.home, ga = ft?.away ?? f.goals?.away;
  return {
    v: 4,
    grid: gridFromLineups(f.lineups),
    id: f.fixture.id, date: f.fixture.date, status: f.fixture.status?.short || '', referee: f.fixture.referee || null,
    league: { id: f.league.id, name: f.league.name, country: f.league.country, season: f.league.season, round: f.league.round },
    home: { id: f.teams.home.id, name: f.teams.home.name },
    away: { id: f.teams.away.id, name: f.teams.away.name },
    goals: gh != null && ga != null ? { h: num(gh), a: num(ga) } : null,       // risultato dei 90' (come Bet365)
    ht: ht?.home != null && ht?.away != null ? { h: num(ht.home), a: num(ht.away) } : null,
    aet: f.fixture.status?.short === 'AET' || f.fixture.status?.short === 'PEN', // statistiche con supplementari
    teams, players,
  };
}

// Partita "leggera" (lista stagionale): serve per gol, risultati e ritardi su tutta la stagione
export const slimFixture = f => ({
  fixture: { id: f.fixture.id, date: f.fixture.date, referee: f.fixture.referee || null, status: { short: f.fixture.status.short } },
  league: { id: f.league.id, name: f.league.name, country: f.league.country, season: f.league.season, logo: f.league.logo, round: f.league.round },
  teams: { home: { id: f.teams.home.id, name: f.teams.home.name, logo: f.teams.home.logo }, away: { id: f.teams.away.id, name: f.teams.away.name, logo: f.teams.away.logo } },
  goals: (f.score?.fulltime?.home ?? f.goals?.home) != null ? { h: f.score?.fulltime?.home ?? f.goals.home, a: f.score?.fulltime?.away ?? f.goals.away } : null,
  ht: f.score?.halftime?.home != null ? { h: f.score.halftime.home, a: f.score.halftime.away } : null,
});

// ---------- Righe per squadra ----------
// Per ogni partita della squadra: cosa ha prodotto (own), cosa ha concesso (opp), avversario, campo
export function teamRecords(teamId, fixtures) {
  return fixtures.map(fx => {
    const isHome = fx.home.id === teamId;
    const oppId = isHome ? fx.away.id : fx.home.id;
    const own = fx.teams?.[teamId], opp = fx.teams?.[oppId];
    const gf = fx.goals ? (isHome ? fx.goals.h : fx.goals.a) : null, ga = fx.goals ? (isHome ? fx.goals.a : fx.goals.h) : null;
    return {
      fx, isHome, oppId, oppName: isHome ? fx.away.name : fx.home.name, own, opp, gf, ga,
      ok: !!(own && opp && 'shots' in own && 'shots' in opp),
    };
  });
}

// Partite della stagione da una lista leggera, dal punto di vista della squadra
export function seasonRows(teamId, slimList) {
  return slimList.filter(f => f.goals && FINISHED.has(f.fixture.status.short)).map(f => {
    const isHome = f.teams.home.id === teamId;
    const gf = isHome ? f.goals.h : f.goals.a, ga = isHome ? f.goals.a : f.goals.h;
    const hf = f.ht ? (isHome ? f.ht.h : f.ht.a) : null, ha = f.ht ? (isHome ? f.ht.a : f.ht.h) : null;
    return { id: f.fixture.id, date: f.fixture.date, isHome, league: f.league, opp: isHome ? f.teams.away.name : f.teams.home.name, gf, ga, hf, ha };
  }).sort((a, b) => new Date(b.date) - new Date(a.date));
}
