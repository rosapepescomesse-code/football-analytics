// Confronto nomi squadre/giocatori tra API diverse (puro, usato anche dal motore)
export const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(fc|cf|afc|sc|ac|ssc|as|us|calcio|club|de|the)\b/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
export const surname = s => { const w = norm(s).split(' ').filter(Boolean); return w[w.length - 1] || ''; };
export const sameTeam = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x) || x.split(' ')[0] === y.split(' ')[0]); };
export const samePlayer = (a, b) => { const x = norm(a), y = norm(b); if (!x || !y) return false; if (x === y) return true; const sx = surname(a), sy = surname(b); return sx.length > 2 && sx === sy && x[0] === y[0]; };
