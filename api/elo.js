// Funzione server (Vercel): rating Elo di tutti i club europei da ClubElo (clubelo.com, gratuito, senza chiave).
// Restituisce { date, response: [{ c: club, k: paese, l: livello, e: elo }] }. Con ?date=AAAA-MM-GG i valori di quel giorno
// (serve al backtest: per una partita passata si usa la forza che le squadre avevano PRIMA della partita).
export default async function handler(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers['x-app-pass'] !== pass) return res.status(401).json({ error: 'Password errata o mancante.' });
  const q = String(req.query?.date || '');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : new Date().toISOString().slice(0, 10);
  try {
    const r = await fetch(`http://api.clubelo.com/${d}`);
    if (!r.ok) return res.status(502).json({ error: `ClubElo non raggiungibile (${r.status})` });
    const lines = (await r.text()).trim().split(/\r?\n/);
    const head = (lines.shift() || '').split(',');
    const iC = head.indexOf('Club'), iK = head.indexOf('Country'), iL = head.indexOf('Level'), iE = head.indexOf('Elo');
    if (iC < 0 || iE < 0) return res.status(502).json({ error: 'Formato ClubElo inatteso.' });
    const rows = lines.map(l => l.split(',')).map(c => ({ c: c[iC], k: c[iK], l: Number(c[iL]) || null, e: Math.round(Number(c[iE])) }))
      .filter(x => x.c && x.e > 0);
    res.setHeader('Cache-Control', pass ? 'private, max-age=21600' : 's-maxage=21600, stale-while-revalidate=3600');
    return res.status(200).json({ date: d, source: 'clubelo.com', response: rows });
  } catch (e) {
    return res.status(502).json({ error: 'ClubElo non raggiungibile: ' + e.message });
  }
}
