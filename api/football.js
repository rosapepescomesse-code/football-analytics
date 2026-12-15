// Funzione server (Vercel): fa da tramite verso API-Football tenendo nascosta la chiave.
const ALLOWED = new Set(['fixtures', 'fixtures/statistics', 'fixtures/players', 'fixtures/lineups', 'fixtures/headtohead', 'injuries', 'odds', 'coachs', 'status']);

export default async function handler(req, res) {
  const key = process.env.API_FOOTBALL_KEY;
  if (!key) return res.status(500).json({ error: 'Chiave API mancante: imposta API_FOOTBALL_KEY su Vercel.' });

  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers['x-app-pass'] !== pass) {
    return res.status(401).json({ error: 'Password errata o mancante.' });
  }

  const { path, ...query } = req.query || {};
  if (!ALLOWED.has(path)) return res.status(400).json({ error: 'Richiesta non consentita.' });

  const url = new URL('https://v3.football.api-sports.io/' + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));

  try {
    const r = await fetch(url, { headers: { 'x-apisports-key': key } });
    const body = await r.json();
    const remaining = r.headers.get('x-ratelimit-requests-remaining');
    if (remaining != null) res.setHeader('x-quota-remaining', remaining);

    // Gli errori non vanno mai tenuti in memoria (es. piano appena attivato).
    const e = body && body.errors;
    const hasErr = !r.ok || (e && (Array.isArray(e) ? e.length : Object.keys(e).length));
    let maxAge = 600;
    if (query.ids) maxAge = 86400;
    else if (query.team) maxAge = 3600;
    // Formazioni e infortuni cambiano a ridosso della partita: mai tenere in memoria una risposta vuota
    const live = path === 'fixtures/lineups' || path === 'injuries';
    const empty = !body || !Array.isArray(body.response) || !body.response.length;
    if (live) maxAge = 120;
    res.setHeader('Cache-Control', hasErr || (live && empty) ? 'no-store'
      : pass ? `private, max-age=${maxAge}` : `s-maxage=${maxAge}, stale-while-revalidate=300`);
    return res.status(r.status).json(body);
  } catch (e) {
    return res.status(502).json({ error: 'API-Football non raggiungibile: ' + e.message });
  }
}
