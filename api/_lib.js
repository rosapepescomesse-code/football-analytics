// Funzioni comuni delle funzioni server (il trattino basso iniziale: Vercel non lo pubblica come endpoint).
import { createHash, timingSafeEqual } from 'node:crypto';

const h = v => createHash('sha256').update(String(v ?? '')).digest();
// Password del sito (APP_PASSWORD): confronto a tempo costante. Senza APP_PASSWORD il sito è aperto come prima.
export function checkPass(req, res) {
  const pass = process.env.APP_PASSWORD;
  if (!pass) return true;
  const got = req.headers['x-app-pass'];
  if (typeof got === 'string' && timingSafeEqual(h(got), h(pass))) return true;
  res.status(401).json({ error: 'Password errata o mancante.' });
  return false;
}

// fetch con tempo massimo: una fonte esterna bloccata non deve tenere ferma la funzione fino al limite di Vercel.
export async function fetchT(url, opts = {}, ms = 15000) {
  try {
    return await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Error(`nessuna risposta entro ${Math.round(ms / 1000)} s`);
    throw e;
  }
}

// La richiesta arriva da una pagina di un altro sito? (protezione da scritture "di nascosto" quando manca APP_PASSWORD)
export function crossSite(req) {
  const sfs = req.headers['sec-fetch-site'];
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return true;
  const origin = req.headers.origin;
  if (origin) {
    try { return new URL(origin).host !== (req.headers['x-forwarded-host'] || req.headers.host); } catch { return true; }
  }
  return false;
}
