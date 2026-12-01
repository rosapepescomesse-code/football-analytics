// Registro di TUTTE le previsioni generate (anche quelle non giocate), per verificare il modello in modo oggettivo.
// Salvato nel browser (IndexedDB: spazio ampio). Una previsione viene registrata solo PRIMA del calcio d'inizio
// (nessuna informazione successiva entra nella verifica) e aggiornata finché la partita non comincia.
const DBN = 'betlab', STORE = 'preds';
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('IndexedDB non disponibile')); return; }
    const r = indexedDB.open(DBN, 1);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), st = t.objectStore(STORE);
    const out = fn(st);
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
};
export async function allPreds() {
  try { const d = await db(); return await new Promise((res, rej) => { const r = d.transaction(STORE).objectStore(STORE).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); }); }
  catch { return []; }
}
// items: { id, sport, matchId, match, kickoff, family, level, p, pQ, pLow, pHigh, fair, odds, oddsSrc, ev, rel, label, line, spec, shown, version }
export async function logPreds(items) {
  const now = Date.now();
  const due = items.filter(x => x && x.id && x.kickoff && now < Date.parse(x.kickoff) && x.spec);
  if (!due.length) return 0;
  try {
    const old = new Map((await allPreds()).map(x => [x.id, x]));
    await tx('readwrite', st => { for (const x of due) { const o = old.get(x.id); st.put({ ...o, ...x, createdAt: o?.createdAt || now, updatedAt: now, y: null, actual: null }); } });
    return due.length;
  } catch { return 0; }
}
export async function updatePreds(list) { try { await tx('readwrite', st => { for (const x of list) st.put(x); }); } catch { /* niente */ } }
export async function clearPreds() { try { await tx('readwrite', st => st.clear()); } catch { /* niente */ } }
