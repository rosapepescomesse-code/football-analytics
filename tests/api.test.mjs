// prova delle funzioni server con fetch finto
const calls = [];
globalThis.fetch = async (url, o = {}) => { calls.push([String(url), o.method || 'GET', o.body]); if (String(url).includes('slow')) await new Promise((r, j) => o.signal.addEventListener('abort', () => j(Object.assign(new Error('x'), { name: 'TimeoutError' })))); 
  if (String(url).includes('key-value-stores?name')) return new Response(JSON.stringify({ data: { id: 'S1' } }));
  if (String(url).includes('records/state')) return o.method === 'PUT' ? new Response('', { status: 201 }) : new Response(JSON.stringify({ v: 1, data: {} }));
  return new Response(JSON.stringify({ response: [1] }), { headers: { 'x-ratelimit-requests-remaining': '99' } }); };
const mkRes = () => { const r = { code: 0, h: {}, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; }, setHeader(k, v) { r.h[k] = v; } }; return r; };
const sync = (await import('../api/sync.js')).default;
const football = (await import('../api/football.js')).default;
const { fetchT } = await import('../api/_lib.js');
const t = async (name, fn, req, exp) => { const res = mkRes(); await fn(req, res); const ok = exp(res); console.log(ok ? '✓' : '✗', name, res.code, JSON.stringify(res.body).slice(0, 80)); if (!ok) process.exitCode = 1; };
process.env.APIFY_TOKEN = 'tok'; process.env.API_FOOTBALL_KEY = 'k';
await t('sync GET stessa origine', sync, { method: 'GET', headers: { 'sec-fetch-site': 'same-origin', host: 'a.app' }, query: {} }, r => r.code === 200);
await t('sync GET senza intestazioni (app vecchia/curl)', sync, { method: 'GET', headers: { host: 'a.app' } }, r => r.code === 200);
await t('sync POST da altro sito bloccato', sync, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.com', host: 'a.app' }, body: '{"v":1,"data":{}}' }, r => r.code === 403);
await t('sync POST Origin diverso bloccato', sync, { method: 'POST', headers: { origin: 'https://evil.com', host: 'a.app' }, body: '{"v":1,"data":{}}' }, r => r.code === 403);
await t('sync POST formato errato', sync, { method: 'POST', headers: { origin: 'https://a.app', host: 'a.app' }, body: 'ciao' }, r => r.code === 400);
await t('sync POST valido', sync, { method: 'POST', headers: { origin: 'https://a.app', host: 'a.app', 'sec-fetch-site': 'same-origin' }, body: { v: 1, at: 1, data: { 'fa-basket': [] } } }, r => r.code === 200 && calls.at(-1)[1] === 'PUT');
process.env.APP_PASSWORD = 'segreta';
await t('password errata', football, { headers: { 'x-app-pass': 'segret' }, query: { path: 'status' } }, r => r.code === 401);
await t('password mancante', football, { headers: {}, query: { path: 'status' } }, r => r.code === 401);
await t('password giusta', football, { headers: { 'x-app-pass': 'segreta' }, query: { path: 'status' } }, r => r.code === 200 && r.h['x-quota-remaining'] === '99');
await t('percorso non consentito', football, { headers: { 'x-app-pass': 'segreta' }, query: { path: 'players/squads' } }, r => r.code === 400);
setTimeout(() => {}, 1000); try { await fetchT('https://slow.x', {}, 200); console.log('✗ timeout'); } catch (e) { console.log(e.message.includes('entro') ? '✓' : '✗', 'timeout:', e.message); }
