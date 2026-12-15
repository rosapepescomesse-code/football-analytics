import { checkPass, fetchT, crossSite } from './_lib.js';
// Funzione server (Vercel): salvataggio online di selezioni, storico, quote inserite e preferiti.
// Usa lo spazio dati (key-value store "betlab-sync") dell'account Apify già collegato con APIFY_TOKEN.
// GET → ultimo salvataggio · POST (corpo JSON) → nuovo salvataggio
const API = 'https://api.apify.com/v2';
let storeId = null;
async function getStore(token) {
  if (storeId) return storeId;
  const r = await fetchT(`${API}/key-value-stores?name=betlab-sync&token=${encodeURIComponent(token)}`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Apify ${r.status}`);
  storeId = j.data.id;
  return storeId;
}
export default async function handler(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (!checkPass(req, res)) return;
  // v13.2: senza APP_PASSWORD i dati restano raggiungibili da chi conosce l'indirizzo; almeno le pagine di ALTRI siti
  // non possono leggerli né sovrascriverli (es. un modulo nascosto che invia testo semplice).
  if (crossSite(req)) return res.status(403).json({ error: 'Richiesta da un altro sito: non consentita.' });
  const token = process.env.APIFY_TOKEN;
  if (!token) return res.status(503).json({ error: 'Salvataggio online non disponibile: manca APIFY_TOKEN su Vercel.' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    const id = await getStore(token);
    const url = `${API}/key-value-stores/${id}/records/state?token=${encodeURIComponent(token)}`;
    if (req.method === 'POST') {
      let obj = req.body;
      if (typeof obj === 'string') { try { obj = JSON.parse(obj); } catch { obj = null; } }
      // solo il formato scritto dall'app: { v: 1, at, times, hdel, data: {…} }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.v !== 1 || !obj.data || typeof obj.data !== 'object' || Array.isArray(obj.data))
        return res.status(400).json({ error: 'Formato dei dati non valido.' });
      const body = JSON.stringify(obj);
      if (body.length > 4_000_000) return res.status(413).json({ error: 'Dati troppo grandi' });
      const r = await fetchT(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
      if (!r.ok) return res.status(502).json({ error: `Salvataggio non riuscito (${r.status})` });
      return res.status(200).json({ ok: true, at: Date.now() });
    }
    const r = await fetchT(url, {}, 12000);
    if (r.status === 404) return res.status(200).json({ response: null });
    if (!r.ok) return res.status(502).json({ error: `Lettura non riuscita (${r.status})` });
    return res.status(200).json({ response: await r.json() });
  } catch (e) {
    return res.status(502).json({ error: 'Salvataggio online non raggiungibile: ' + e.message });
  }
}
