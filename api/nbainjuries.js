// Funzione server (Vercel): injury report NBA da ESPN (pubblico, gratuito, non ufficiale NBA).
// La risposta originale pesa più di 1 MB: qui viene ridotta ai soli campi utili (pochi KB).
export default async function handler(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers['x-app-pass'] !== pass) return res.status(401).json({ error: 'Password errata o mancante.' });
  try {
    const r = await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries');
    if (!r.ok) return res.status(502).json({ error: `ESPN non raggiungibile (${r.status})` });
    const j = await r.json();
    const out = [];
    for (const t of j.injuries || []) for (const x of t.injuries || []) {
      out.push({
        team: t.displayName || x.athlete?.team?.displayName || '', abbr: x.athlete?.team?.abbreviation || '',
        name: x.athlete?.displayName || '', status: x.status || '', fantasy: x.details?.fantasyStatus?.abbreviation || '',
        ret: x.details?.returnDate || null, type: x.details?.type || '', detail: x.details?.detail || '', comment: x.shortComment || '', date: x.date || null,
      });
    }
    res.setHeader('Cache-Control', pass ? 'private, max-age=600' : 's-maxage=600, stale-while-revalidate=300');
    return res.status(200).json({ source: 'ESPN', updated: j.timestamp || null, response: out });
  } catch (e) {
    return res.status(502).json({ error: 'Injury report non raggiungibile: ' + e.message });
  }
}
