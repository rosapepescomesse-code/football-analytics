// v13.2: copia dei dati personali in un file (selezioni, storico, quote inserite, impostazioni, calibrazione,
// parametri, verifiche e registro delle previsioni) e ripristino da file. La password del sito NON viene esportata.
import { store, KEEP } from './slip.js';
import { allPreds, updatePreds } from './predlog.js';

const FORMAT = 'betlab-backup';
const KEYS = () => [...KEEP].filter(k => k !== 'fa-pass' && k !== 'fa-sync');

export async function buildBackup(version) {
  const data = {};
  for (const k of KEYS()) { const v = store.get(k); if (v != null) data[k] = v; }
  return { format: FORMAT, v: 1, app: version, at: new Date().toISOString(), data, preds: await allPreds() };
}

export async function exportBackup(version) {
  const b = await buildBackup(version);
  const blob = new Blob([JSON.stringify(b)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `betlab-copia-${b.at.slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return { keys: Object.keys(b.data).length, preds: b.preds.length };
}

const byId = (a, b, rank = () => 0) => {
  const m = new Map((a || []).map(x => [x.id, x]));
  for (const x of b || []) { const o = m.get(x.id); if (!o || rank(x) > rank(o)) m.set(x.id, x); }
  return [...m.values()];
};

// Unione prudente: lo storico e il registro si sommano (le voci già verificate vincono), le quote inserite tengono
// la più recente, le selezioni si sommano; impostazioni, calibrazione e parametri prendono il valore del file.
export async function applyBackup(b) {
  if (!b || b.format !== FORMAT || b.v !== 1 || !b.data || typeof b.data !== 'object') throw new Error('File non riconosciuto: serve una copia esportata da BetLab.');
  const allowed = new Set(KEYS());
  const done = [];
  for (const [k, v] of Object.entries(b.data)) {
    if (!allowed.has(k) || v == null) continue;
    let out = v;
    if (k === 'fa-history') out = byId(store.get(k), v, x => (x.status && x.status !== 'attesa' ? 1 : 0)).sort((x, y) => (y.savedAt || 0) - (x.savedAt || 0));
    else if (k === 'fa-basket') { const cur = store.get(k) || []; const have = new Set(cur.map(x => x.key)); out = [...cur, ...v.filter(x => x && !have.has(x.key))]; }
    else if (k === 'fa-uodds') { out = { ...(store.get(k) || {}) }; for (const [q, o] of Object.entries(v)) if (!out[q] || (o?.t || 0) > (out[q]?.t || 0)) out[q] = o; }
    if (store.set(k, out)) done.push(k);
  }
  let preds = 0;
  if (Array.isArray(b.preds) && b.preds.length) {
    const merged = byId(await allPreds(), b.preds.filter(x => x && x.id), x => (x.y === 0 || x.y === 1 ? 1 : 0));
    await updatePreds(merged); preds = b.preds.length;
  }
  return { keys: done.length, preds };
}

export function readFile(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => { try { res(JSON.parse(r.result)); } catch { rej(new Error('Il file non è un JSON valido.')); } };
    r.onerror = () => rej(new Error('Lettura del file non riuscita.'));
    r.readAsText(file);
  });
}
