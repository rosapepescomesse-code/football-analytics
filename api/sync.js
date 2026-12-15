// Funzione server (Vercel): salvataggio online di selezioni, storico, quote inserite e preferiti.
// Usa lo spazio dati (key-value store "betlab-sync") dell'account Apify già collegato con APIFY_TOKEN.
// GET → ultimo salvataggio · POST (corpo JSON) → nuovo salvataggio
const API = 'https://api.apify.com/v2';
let storeId = null;
async function getStore(token) {
  if (storeId) return storeId;
  const r = await fetch(`${API}/key-value-stores?name=betlab-sync&token=${encodeURIComponent(token)}`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Apify ${r.status}`);
  storeId = j.data.id;
  return storeId;
}
export default async function handler(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (pass && req.headers['x-app-pass'] !== pass) return res.status(401).json({ error: 'Password errata o mancante.' });
  const token = process.env.APIFY_TOKEN;
  if (!token) return res.status(503).json({ error: 'Salvataggio online non disponibile: manca APIFY_TOKEN su Vercel.' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    const id = await getStore(token);
    const url = `${API}/key-value-stores/${id}/records/state?token=${encodeURIComponent(token)}`;
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
      if (body.length > 4_000_000) return res.status(413).json({ error: 'Dati troppo grandi' });
      const r = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
      if (!r.ok) return res.status(502).json({ error: `Salvataggio non riuscito (${r.status})` });
      return res.status(200).json({ ok: true, at: Date.now() });
    }
    const r = await fetch(url);
    if (r.status === 404) return res.status(200).json({ response: null });
    if (!r.ok) return res.status(502).json({ error: `Lettura non riuscita (${r.status})` });
    return res.status(200).json({ response: await r.json() });
  } catch (e) {
    return res.status(502).json({ error: 'Salvataggio online non raggiungibile: ' + e.message });
  }
}
