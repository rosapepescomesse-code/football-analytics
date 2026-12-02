// Quote Bet365 reali: ricerca della partita, lettura dei mercati e conversione nel formato del motore.
// Il formato del servizio può variare: il parser è tollerante e ignora ciò che non riconosce.
import { callApi, store } from './slip.js';

import { norm, sameTeam, samePlayer } from './book365-match.js';
export { samePlayer };
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const listOf = b => (Array.isArray(b) ? b : b?.results || b?.matches || b?.events || b?.data || b?.markets || []);

// trova l'id Bet365 della partita cercando la squadra di casa
async function findEvent(home, away) {
  for (const q of [home, away]) {
    let r;
    try { r = await callApi('bet365', 'search', { q: norm(q).split(' ').slice(0, 2).join(' ') }); } catch (e) { if (/APIFY_TOKEN|configurate/.test(e.message)) throw e; continue; }
    for (const ev of listOf(r)) {
      const name = ev.name || ev.match || ev.event || `${ev.home || ev.home_team || ''} v ${ev.away || ev.away_team || ''}`;
      const [h, a] = String(name).split(/\s+(?:v|vs|@|-)\s+/i);
      const hh = ev.home || ev.home_team || h, aa = ev.away || ev.away_team || a;
      if ((sameTeam(hh, home) && sameTeam(aa, away)) || (sameTeam(hh, away) && sameTeam(aa, home))) return { id: ev.id || ev.match_id || ev.event_id, swapped: sameTeam(hh, away) };
    }
  }
  return null;
}

// righe Over/Under di un mercato (colonne Over/Under, righe = linea)
function ouRows(m) {
  const rows = {};
  for (const s of m.selections || m.odds || []) {
    const col = String(s.column || s.name || '').toLowerCase();
    const side = /^(over|più|piu|o)\b/.test(col) ? 'over' : /^(under|meno|u)\b/.test(col) ? 'under' : null;
    const line = num(s.row ?? s.line ?? s.handicap ?? s.hdp ?? (String(s.name).match(/([\d.]+)/) || [])[1]);
    const odds = num(s.odds ?? s.price);
    if (!side || line == null || !(odds > 1)) continue;
    (rows[line] ||= { line })[side] = odds;
  }
  return Object.values(rows).filter(r => Math.abs((r.line % 1) - 0.5) < 1e-6 && (r.over || r.under));
}
// mercati a scala dei giocatori (es. "Fouls Committed": riga = giocatore, colonne = 1+, 2+…)
function ladderRows(m) {
  const out = [];
  for (const s of m.selections || []) {
    const player = s.player || s.player_name || s.row || s.name;
    const odds = num(s.odds);
    const thr = num(s.milestone_threshold ?? s.rung ?? (String(s.column || '').match(/(\d+)/) || [])[1]);
    if (!player || !(odds > 1) || thr == null) continue;
    const isLine = Math.abs((thr % 1) - 0.5) < 1e-6;
    out.push({ player: String(player), k: isLine ? Math.floor(thr) + 1 : thr, over: odds, under: null });
  }
  return out;
}

const FB_PLAYER = [[/fouls? committed|falli commessi/i, 'foulsC'], [/to be fouled|fouls? (won|drawn)|falli subiti/i, 'foulsD'], [/shots? on target|tiri in porta/i, 'sot'], [/shots?|tiri/i, 'shots'], [/offside|fuorigioco/i, 'offsides']];
const FB_TEAM = [[/shots? on target|tiri in porta/i, 'sot'], [/shots?|tiri/i, 'shots'], [/corner|angol/i, 'corners'], [/fouls?|falli/i, 'fouls'], [/card|booking|cartellin/i, 'cards']];

// Calcio: { ou: {metric: {A|B|T: [{line, over, under}]}}, players: [{player, mkey, k, over}] }
export async function bet365Football(fx) {
  const home = fx.teams.home.name, away = fx.teams.away.name;
  const key = 'fa-b365-' + fx.fixture.id;
  const c = store.get(key); if (c) return c;
  const ev = await findEvent(home, away);
  if (!ev?.id) return null;
  const out = { book: 'Bet365', ou: {}, players: [], at: Date.now() };
  const markets = [];
  for (const [tab, mk] of [['Bet Builder', 'Total Shots,Total Shots on Target'], ['Corners', ''], ['Shots', ''], ['Popular', '']]) {
    try { const r = await callApi('bet365', 'match', mk ? { id: ev.id, tab, markets: mk } : { id: ev.id, tab }); markets.push(...listOf(r?.markets ? r.markets : r)); } catch { /* scheda non disponibile */ }
  }
  for (const m of markets) {
    const name = String(m.name || '');
    const pm = FB_PLAYER.find(([re]) => re.test(name));
    const isPlayer = /player|giocatore|committed|to be fouled|anytime/i.test(name) || (m.selections || []).some(s => s.player_id);
    if (isPlayer && pm) { for (const r of ladderRows(m)) out.players.push({ ...r, mkey: pm[1] }); continue; }
    const tm = FB_TEAM.find(([re]) => re.test(name));
    if (!tm || /half|1st|2nd|tempo|race|handicap|asian/i.test(name)) continue;
    const scope = sameTeam(name, home) || /home|casa/i.test(name) ? (ev.swapped ? 'B' : 'A') : sameTeam(name, away) || /away|trasferta/i.test(name) ? (ev.swapped ? 'A' : 'B') : 'T';
    const rows = ouRows(m);
    if (rows.length) ((out.ou[tm[1]] ||= {})[scope] = rows);
  }
  store.set(key, out, 20 * 60 * 1000);
  return out;
}

const NBA_PLAYER = [[/points? ?\+? ?rebounds? ?\+? ?assists?|pts ?\+ ?reb ?\+ ?ast|pra/i, 'pra'], [/points? ?\+ ?rebounds?/i, 'pr'], [/points? ?\+ ?assists?/i, 'pa'], [/rebounds? ?\+ ?assists?/i, 'ra'], [/threes?|3-?point/i, 'tpm'], [/rebounds?/i, 'reb'], [/assists?/i, 'ast'], [/blocks?/i, 'blk'], [/steals?/i, 'stl'], [/points?/i, 'points']];
// NBA: [{player, mkey, line, k, over, under}]
export async function bet365Nba(g) {
  const key = 'nba-b365-' + g.id;
  const c = store.get(key); if (c) return c;
  const ev = await findEvent(g.teams.home.name, g.teams.visitors.name);
  if (!ev?.id) return null;
  const out = [];
  for (const tab of ['Points', 'Rebounds', 'Assists', 'Threes', 'Combos']) {
    let r; try { r = await callApi('bet365', 'match', { id: ev.id, tab }); } catch { continue; }
    for (const m of listOf(r?.markets ? r.markets : r)) {
      const mk = (NBA_PLAYER.find(([re]) => re.test(`${m.name} ${tab}`)) || [])[1];
      if (!mk) continue;
      // linea classica: riga = giocatore, colonne Over/Under, riga con la linea nel nome o campo line
      const rows = {};
      for (const s of m.selections || []) {
        const player = s.player || s.player_name || s.row || s.name;
        const col = String(s.column || '').toLowerCase();
        const odds = num(s.odds); const line = num(s.line ?? s.handicap ?? (String(s.name || '').match(/([\d]+\.5)/) || [])[1]);
        if (!player || !(odds > 1)) continue;
        if ((/over|più/.test(col) || /under|meno/.test(col)) && line != null) { const r0 = (rows[player + line] ||= { player, mkey: mk, line, k: Math.floor(line) + 1 }); r0[/over|più/.test(col) ? 'over' : 'under'] = odds; }
        else { const thr = num(s.milestone_threshold ?? s.rung ?? (col.match(/(\d+)/) || [])[1]); if (thr != null) out.push({ player, mkey: mk, line: thr - 0.5, k: thr, over: odds, under: null }); }
      }
      out.push(...Object.values(rows).filter(r => r.over));
    }
  }
  store.set(key, out, 20 * 60 * 1000);
  return out;
}
