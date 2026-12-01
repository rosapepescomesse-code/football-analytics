// Esito di una selezione a partita finita (calcio e NBA). Usato dallo storico e dalla verifica del modello.
// Regole Bet365: mercati calcio sui 90' regolamentari; giocatore che non scende in campo = selezione annullata.

const comboNba = { pra: p => p.points + p.reb + p.ast, pr: p => p.points + p.reb, pa: p => p.points + p.ast, ra: p => p.reb + p.ast };
export const nbaStat = (p, mkey) => (comboNba[mkey] ? comboNba[mkey](p) : p[mkey]);

// c = partita compatta (fb-data.js), homeId/awayId = squadre della selezione
export function resolveFootball(spec, c, homeId, awayId) {
  if (!spec || !c) return { status: 'attesa' };
  if (spec.type === 'player') {
    const all = Object.entries(c.players || {});
    const p = all.flatMap(([, l]) => l).find(x => x.id === spec.pid);
    if (!all.some(([, l]) => l.length)) return { status: 'attesa', actual: 'statistiche giocatori non ancora pubblicate' };
    if (!p || !p.min) return { status: 'annullata', actual: 'non ha giocato' };
    const v = p[spec.mkey] ?? 0;
    return { status: v >= spec.k ? 'vinta' : 'persa', actual: v };
  }
  if (spec.type === 'team') {
    const h = c.teams?.[homeId], a = c.teams?.[awayId];
    if (!h || !a || h[spec.metric] == null || a[spec.metric] == null) return { status: 'annullata', actual: 'dati mancanti' };
    const v = spec.scope === 'A' ? h[spec.metric] : spec.scope === 'B' ? a[spec.metric] : h[spec.metric] + a[spec.metric];
    const win = spec.dir === 'over' ? v >= spec.k : v <= spec.k;
    return { status: win ? 'vinta' : 'persa', actual: v };
  }
  if (spec.type === 'goals') {
    if (!c.goals) return { status: 'attesa' };
    const gh = c.home.id === homeId ? c.goals.h : c.goals.a, ga = c.home.id === homeId ? c.goals.a : c.goals.h;
    const ht = c.ht ? { h: c.home.id === homeId ? c.ht.h : c.ht.a, a: c.home.id === homeId ? c.ht.a : c.ht.h } : null;
    let win;
    switch (spec.mkt) {
      case 'btts': win = gh > 0 && ga > 0; break;
      case 'nobtts': win = !(gh > 0 && ga > 0); break;
      case 'hs': win = gh > 0; break;
      case 'as': win = ga > 0; break;
      case 'ou': win = spec.dir === 'over' ? gh + ga > spec.line : gh + ga < spec.line; break;
      case 'btts1h': if (!ht) return { status: 'annullata', actual: 'primo tempo non disponibile' }; win = ht.h > 0 && ht.a > 0; break;
      case 'btts2h': if (!ht) return { status: 'annullata', actual: 'primo tempo non disponibile' }; win = gh - ht.h > 0 && ga - ht.a > 0; break;
      default: return { status: 'annullata', actual: 'mercato non verificabile' };
    }
    return { status: win ? 'vinta' : 'persa', actual: `${gh}-${ga}${ht ? ` (${ht.h}-${ht.a})` : ''}` };
  }
  return { status: 'annullata', actual: 'tipo non verificabile' };
}

// g = partita NBA (punteggi), rows = statistiche compatte dei giocatori di quella partita
export function resolveNba(spec, g, rows, homeId) {
  if (!spec || !g) return { status: 'attesa' };
  if (spec.type === 'player') {
    const p = (rows || []).find(r => r.pid === spec.pid);
    if (!rows?.length) return { status: 'attesa' };
    if (!p || !p.min) return { status: 'annullata', actual: 'non ha giocato' };
    const v = nbaStat(p, spec.mkey);
    return { status: v >= spec.k ? 'vinta' : 'persa', actual: v };
  }
  const h = Number(g.scores?.home?.points) || 0, a = Number(g.scores?.visitors?.points) || 0;
  if (!h || !a) return { status: 'attesa' };
  if (spec.type === 'team') { // vecchie selezioni (punti squadra/totale)
    const v = spec.scope === 'A' ? h : spec.scope === 'B' ? a : h + a;
    return { status: (spec.dir === 'over' ? v > spec.k : v < spec.k) ? 'vinta' : 'persa', actual: v };
  }
  if (spec.type === 'nbateam') {
    const v = spec.mkt === 'total' ? h + a : spec.mkt === 'teamA' ? h : spec.mkt === 'teamB' ? a : h - a;
    if (spec.mkt === 'spread') { const m = spec.side === 'A' ? h - a + spec.line : a - h + spec.line; return { status: m > 0 ? 'vinta' : m < 0 ? 'persa' : 'annullata', actual: `${h}-${a}` }; }
    return { status: (spec.dir === 'over' ? v > spec.line : v < spec.line) ? 'vinta' : 'persa', actual: v };
  }
  return { status: 'annullata', actual: 'tipo non verificabile' };
}
