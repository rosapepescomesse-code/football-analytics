// Calcio · forza delle squadre su una scala unica (Elo), confrontabile tra campionati diversi.
// Fonti, in ordine di affidabilità:
//   1. quote 1X2 di Bet365 (il mercato conosce assenze, motivazioni e turnover)
//   2. ClubElo (clubelo.com, gratuito, aggiornato ogni giorno, prime due divisioni dei paesi europei)
//   3. livello medio del campionato + dominio nei tiri (stima, solo quando mancano 1 e 2)
// Il vantaggio del campo è separato: le valutazioni sono "a campo neutro".

export const HFA = 65; // vantaggio del campo in punti Elo

// Livello medio indicativo dei campionati su scala Elo (stile ClubElo/Opta). Solo come ripiego.
export const LEAGUE_LEVEL = {
  39: 1780, 140: 1720, 135: 1715, 78: 1700, 61: 1660,
  94: 1590, 88: 1590, 40: 1590, 144: 1560, 71: 1560, 203: 1540,
  79: 1540, 235: 1520, 128: 1520, 141: 1520, 136: 1500, 207: 1500, 218: 1500, 119: 1500, 307: 1500,
  62: 1480, 197: 1480, 253: 1480, 262: 1480, 179: 1450, 41: 1450, 113: 1440, 103: 1440, 80: 1420, 138: 1380, 42: 1360,
  2: 1830, 3: 1700, 848: 1580,
};
export const UEFA = new Set([2, 3, 848, 531]);

const COUNTRY = {
  England: 'ENG', Germany: 'GER', Spain: 'ESP', Italy: 'ITA', France: 'FRA', Netherlands: 'NED', Portugal: 'POR', Belgium: 'BEL',
  Turkey: 'TUR', Scotland: 'SCO', Austria: 'AUT', Switzerland: 'SUI', Greece: 'GRE', Denmark: 'DEN', Sweden: 'SWE', Norway: 'NOR',
  Russia: 'RUS', Ukraine: 'UKR', 'Czech-Republic': 'CZE', Poland: 'POL', Croatia: 'CRO', Serbia: 'SRB', Romania: 'ROM', Hungary: 'HUN',
  Bulgaria: 'BUL', Israel: 'ISR', Cyprus: 'CYP', Slovakia: 'SVK', Slovenia: 'SVN', Finland: 'FIN', Ireland: 'IRL', Wales: 'WAL',
  'Northern-Ireland': 'NIR', Iceland: 'ISL', Bosnia: 'BIH', Azerbaijan: 'AZE', Kazakhstan: 'KAZ', Belarus: 'BLR', Georgia: 'GEO',
  Moldova: 'MDA', Albania: 'ALB', Armenia: 'ARM', Latvia: 'LVA', Lithuania: 'LTU', Estonia: 'EST', Luxembourg: 'LUX', Malta: 'MLT',
  Montenegro: 'MNE', 'North-Macedonia': 'MKD', 'Faroe-Islands': 'FRO', Kosovo: 'KOS',
};
export const countryCode = c => COUNTRY[c] || null;

const STOP = new Set(['fc', 'cf', 'sc', 'ac', 'as', 'ss', 'us', 'afc', 'sv', 'vfb', 'vfl', 'tsg', 'fsv', 'bsc', 'tsv', 'spvgg', 'ssc', 'sd',
  'cd', 'ud', 'rcd', 'club', 'calcio', 'de', 'fk', 'sk', 'nk', 'bk', 'if', 'ik', 'cp', 'kv', 'krc', 'rc', 'jk', 'ks', 'sp', 'ssv', 'sg',
  '1', '04', '05', '07', '09', '96', '98', '1846', '1860', '1874', '1896', '1899', '1900', '1901', '1903', '1904', '1905', '1907', '1909', '1910', '1913']);
export const normTeam = s => String(s || '').toLowerCase()
  .replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ı/g, 'i').replace(/ł/g, 'l').replace(/đ/g, 'd')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const strip = s => normTeam(s).split(' ').filter(t => t && !STOP.has(t)).join(' ');
const deUml = s => s.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');

// Nomi API-Football → nomi ClubElo per i club principali (gli altri vengono abbinati in automatico)
const ALIAS_RAW = {
  'Bayern München': 'Bayern', 'Borussia Dortmund': 'Dortmund', 'Bayer Leverkusen': 'Leverkusen', 'Eintracht Frankfurt': 'Frankfurt',
  'Borussia Mönchengladbach': 'Gladbach', '1899 Hoffenheim': 'Hoffenheim', 'FSV Mainz 05': 'Mainz', 'Werder Bremen': 'Werder',
  'FC St. Pauli': 'St Pauli', 'Holstein Kiel': 'Holstein', '1. FC Köln': 'Koeln', 'Hamburger SV': 'Hamburg', 'Hertha BSC': 'Hertha',
  'FC Schalke 04': 'Schalke', 'Fortuna Düsseldorf': 'Duesseldorf', '1. FC Nürnberg': 'Nuernberg', '1. FC Kaiserslautern': 'Lautern',
  'Karlsruher SC': 'Karlsruhe', 'SpVgg Greuther Fürth': 'Fuerth', 'Preußen Münster': 'Muenster', 'Jahn Regensburg': 'Regensburg',
  'Arminia Bielefeld': 'Bielefeld', 'Dynamo Dresden': 'Dresden', 'Eintracht Braunschweig': 'Braunschweig', 'Hansa Rostock': 'Rostock',
  'Manchester City': 'Man City', 'Manchester United': 'Man United', 'Nottingham Forest': 'Forest', 'Wolverhampton Wanderers': 'Wolves',
  'Sheffield Utd': 'Sheffield United', 'Sheffield Wednesday': 'Sheffield Weds', 'Queens Park Rangers': 'QPR', 'Brighton & Hove Albion': 'Brighton',
  'AC Milan': 'Milan', 'AS Roma': 'Roma', 'Hellas Verona': 'Verona', 'Inter': 'Inter', 'Südtirol': 'Suedtirol', 'Virtus Entella': 'Entella',
  'Atletico Madrid': 'Atletico', 'Athletic Club': 'Bilbao', 'Real Sociedad': 'Sociedad', 'Real Betis': 'Betis', 'Celta Vigo': 'Celta',
  'Real Oviedo': 'Oviedo', 'Real Zaragoza': 'Zaragoza', 'Deportivo La Coruna': 'La Coruna', 'Granada CF': 'Granada',
  'Paris Saint Germain': 'Paris SG', 'Stade Rennais': 'Rennes', 'Stade Brestois 29': 'Brest', 'Saint Etienne': 'Saint-Etienne', 'Olympique Lyonnais': 'Lyon',
  'Olympique Marseille': 'Marseille', 'Sporting CP': 'Sporting', 'FC Porto': 'Porto', 'SC Braga': 'Braga', 'PSV Eindhoven': 'PSV',
  'AZ Alkmaar': 'Alkmaar', 'Club Brugge KV': 'Brugge',
};
const ALIAS = new Map(Object.entries(ALIAS_RAW).map(([k, v]) => [strip(k), strip(v)]));

function bigrams(s) { const b = new Set(); for (let i = 0; i < s.length - 1; i++) b.add(s.slice(i, i + 2)); return b; }
function dice(a, b) {
  if (!a || !b) return 0;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size || 1);
}

// Tabella ClubElo (righe { c: club, k: paese, l: livello, e: elo }) → indice per paese
export function eloIndex(rows) {
  const all = [], byCountry = new Map();
  for (const r of rows || []) {
    if (!r || !(r.e > 0)) continue;
    const n = strip(r.c);
    const e = { club: r.c, cc: r.k, level: r.l, elo: r.e, n, v: deUml(n), toks: n.split(' ') };
    all.push(e);
    if (!byCountry.has(r.k)) byCountry.set(r.k, []);
    byCountry.get(r.k).push(e);
  }
  return { all, byCountry };
}

export function findElo(idx, name, cc) {
  if (!idx) return null;
  const n = strip(name), nv = deUml(n), toks = n.split(' ');
  if (!n) return null;
  const pool = cc ? idx.byCountry.get(cc) || [] : idx.all;
  const eq = t => pool.filter(e => e.n === t || e.v === t || e.n === deUml(t));
  const a = ALIAS.get(n);
  if (a) { const m = eq(a); if (m.length === 1) return m[0]; }
  let m = eq(n);
  if (!m.length && nv !== n) m = eq(nv);
  if (m.length === 1) return m[0];
  // tutte le parole del nome ClubElo dentro il nome API-Football ("bayern" ⊂ "bayern munchen")
  m = pool.filter(e => e.toks.every(t => toks.includes(t) || toks.map(deUml).includes(deUml(t))));
  if (m.length >= 1) {
    m.sort((x, y) => y.n.length - x.n.length);
    if (m.length === 1 || m[0].n.length > m[1].n.length) return m[0];
  }
  if (!cc) return null; // senza paese solo abbinamenti certi
  m = pool.filter(e => (e.v.length >= 5 && nv.includes(e.v)) || (nv.length >= 5 && e.v.includes(nv)));
  if (m.length === 1) return m[0];
  let best = null, second = 0;
  for (const e of pool) {
    const s = Math.max(dice(nv, e.v), dice(n, e.n));
    if (!best || s > best.s) { second = best ? best.s : 0; best = { e, s }; } else if (s > second) second = s;
  }
  return best && best.s >= 0.8 && best.s - second >= 0.08 ? best.e : null;
}

// Quote 1X2 senza margine → differenza di forza a campo neutro (punti Elo)
export function gapFromOdds(x, homeAdv = HFA) {
  const E = Math.min(0.97, Math.max(0.03, x.pH + 0.5 * x.pD));
  return 400 * Math.log10(E / (1 - E)) - homeAdv;
}

const freqLeague = (fixtures, teamId) => {
  const cnt = new Map();
  for (const fx of fixtures) {
    if (fx.home.id !== teamId && fx.away.id !== teamId) continue;
    const id = fx.league?.id;
    if (!id || UEFA.has(id) || !LEAGUE_LEVEL[id] && !/league|liga|serie|ligue|division|bundesliga|eredivisie|primeira|super|premiership|championship/i.test(fx.league?.name || '')) continue;
    const k = `${id}|${fx.league.country}`;
    cnt.set(k, (cnt.get(k) || 0) + 1);
  }
  const best = [...cnt].sort((a, b) => b[1] - a[1])[0];
  if (!best) return null;
  const [id, country] = best[0].split('|');
  return { id: Number(id), country, level: LEAGUE_LEVEL[id] ?? null };
};

// Valutazioni per la partita: squadre A e B + tutti gli avversari delle loro partite recenti
export function makeRatings({ eloRows = null, fixtures = [], A, B, odds = null, shotShare = null }) {
  const idx = eloRows?.length ? eloIndex(eloRows) : null;
  const dom = { [A.id]: freqLeague(fixtures, A.id), [B.id]: freqLeague(fixtures, B.id) };
  const memo = new Map();
  const lookup = (id, name, country) => {
    const key = `${id}|${country || ''}`;
    if (memo.has(key)) return memo.get(key);
    const cc = country ? countryCode(country) : null;
    let e = idx ? findElo(idx, name, cc) : null;
    if (!e && idx && cc) e = findElo(idx, name, null);
    const out = e ? { R: e.elo, src: 'elo', club: e.club } : null;
    memo.set(key, out);
    return out;
  };
  // A e B
  const team = (t) => {
    const d = dom[t.id];
    const e = lookup(t.id, t.name, d?.country || null);
    if (e) return { ...e, sigma: 55, dom: d };
    if (d?.level != null) {
      // ripiego: livello del campionato + quanto domina i tiri contro i suoi avversari abituali
      const s = shotShare?.[t.id];
      const rel = s ? 500 * Math.log10(Math.min(0.75, Math.max(0.25, s)) / (1 - Math.min(0.75, Math.max(0.25, s)))) : 0;
      return { R: d.level + rel, src: 'stima', sigma: 140, dom: d };
    }
    return { R: null, src: null, sigma: 220, dom: d };
  };
  const rA = team(A), rB = team(B);
  // avversario di una partita passata: ClubElo, altrimenti livello del campionato di quella partita
  const oppRating = (fx, teamId) => {
    const isHome = fx.home.id === teamId;
    const o = isHome ? fx.away : fx.home;
    if (o.id === A.id && rA.R != null) return { R: rA.R, src: rA.src };
    if (o.id === B.id && rB.R != null) return { R: rB.R, src: rB.src };
    const country = UEFA.has(fx.league?.id) ? null : fx.league?.country;
    const e = lookup(o.id, o.name, country);
    if (e) return { R: e.R, src: 'elo' };
    const L = LEAGUE_LEVEL[fx.league?.id];
    if (L && !UEFA.has(fx.league.id)) return { R: L, src: 'campionato' };
    if (L) return { R: L, src: 'campionato' };
    const own = teamId === A.id ? rA : teamId === B.id ? rB : null;
    const lev = own?.dom?.level;
    return lev != null ? { R: lev, src: 'ipotesi' } : { R: null, src: null };
  };
  // differenza di forza a campo neutro
  let gap = null, gapSrc = null, sigma = 200, gapElo = null, gapMkt = null;
  if (rA.R != null && rB.R != null) { gapElo = rA.R - rB.R; gap = gapElo; gapSrc = rA.src === 'elo' && rB.src === 'elo' ? 'ClubElo' : 'stima'; sigma = Math.hypot(rA.sigma, rB.sigma); }
  if (odds?.x12) {
    gapMkt = gapFromOdds(odds.x12);
    if (gapElo != null && gapSrc === 'ClubElo') { gap = 0.65 * gapMkt + 0.35 * gapElo; gapSrc = 'quote + ClubElo'; sigma = 45; }
    else { gap = gapMkt; gapSrc = 'quote Bet365'; sigma = 50; }
  }
  return { A: rA, B: rB, gap, gapSrc, sigma, gapElo, gapMkt, oppRating, dom, hasElo: !!idx };
}
