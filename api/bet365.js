// Funzione server (Vercel): quote Bet365 tramite il servizio Apify "zen-studio/bet365-real-time-odds".
// Serve la variabile d'ambiente APIFY_TOKEN (Vercel → Settings → Environment Variables).
// path=search&q=…  → cerca la partita · path=match&id=…&tab=…&markets=… → mercati della partita
const BASE = 'https://zen-studio--bet365-real-time-odds.apify.actor';
export default async function handler(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers['x-app-pass'] !== pass) return res.status(401).json({ error: 'Password errata o mancante.' });
  const token = process.env.APIFY_TOKEN;
  if (!token) return res.status(503).json({ error: 'Quote Bet365 non configurate: manca APIFY_TOKEN su Vercel.', code: 'NO_TOKEN' });
  const q = req.query || {};
  let url;
  if (q.path === 'status') url = `${BASE}/health?token=${encodeURIComponent(token)}`;
  else if (q.path === 'search' && q.q) url = `${BASE}/search?q=${encodeURIComponent(String(q.q).slice(0, 60))}&token=${encodeURIComponent(token)}`;
  else if (q.path === 'match' && /^[\w-]+$/.test(String(q.id || ''))) {
    const p = new URLSearchParams({ token, odds_format: 'decimal' });
    if (q.tab) p.set('tab', String(q.tab).slice(0, 40));
    if (q.markets) p.set('markets', String(q.markets).slice(0, 300));
    url = `${BASE}/match/${q.id}?${p}`;
  } else return res.status(400).json({ error: 'Richiesta non valida' });
  try {
    const r = await fetch(url);
    const txt = await r.text();
    let body; try { body = JSON.parse(txt); } catch { body = { raw: txt.slice(0, 500) }; }
    if (!r.ok) return res.status(r.status === 402 ? 402 : 502).json({ error: body?.error?.message || body?.error || `Bet365 non raggiungibile (${r.status})` });
    res.setHeader('Cache-Control', pass ? 'private, max-age=600' : 's-maxage=600, stale-while-revalidate=300');
    return res.status(200).json({ source: 'Bet365 via Apify', response: body });
  } catch (e) {
    return res.status(502).json({ error: 'Bet365 non raggiungibile: ' + e.message });
  }
}
