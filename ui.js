// Elementi grafici condivisi tra Calcio e NBA: icone, filtri, elaborazione a passi, numeri animati,
// mini barre, classi, banda di probabilità, quote Bet365 e valore atteso, motivazioni favorevoli/contrarie.
// Solo interfaccia: nessun calcolo del motore statistico vive qui.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt2 = v => Number(v).toFixed(2).replace('.', ',');
const pct = p => (p == null ? '–' : Math.round(p * 100) + '%');

// ---------- Icone (sprite SVG incluso nelle pagine) ----------
export const icon = (n, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
export const markSvg = (cls = 'mark') => `<svg class="${cls}" viewBox="0 0 120 120" aria-hidden="true"><use href="#bl-mark"/></svg>`;

// ---------- Impostazioni salvate ----------
const KEY = 'fa-settings';
export function getSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* vuoto */ }
  const lv = { buona: 'all' }[s.level] || s.level || 'all';
  return { minOdds: s.minOdds2 || 1.3, minFair: s.minFair2 || 1.3, scan: { view: 'sel', minEv: 0, minEdge: 0, minRel: 0.55, onlyLineup: false, ...(s.scan || {}) }, level: lv, fbMarket: s.fbMarket || 'all', nbaMarket: s.nbaMarket || 'all', sort: s.sort || 'ev', nbaLevel: s.nbaLevel || 'all' };
}
export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  delete s.market; // vecchio filtro condiviso calcio/NBA: un mercato NBA svuotava lo studio calcio
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* pieno */ }
  return s;
}

// ---------- Classi ----------
// Classi di valore (con quota reale): Fortissimo · Molto forte · Forte · Interessante · Da evitare.
// Senza quota: "Candidato" con grado statistico A/B/C (forza dei dati, non valore).
const LVL_CLS = { Top: 'top', Fortissimo: 'top', 'Molto forte': 'mf', Forte: 'f', Medio: 'b', Buona: 'b', Interessante: 'int', Candidato: 'cand', 'Da evitare': 'no' };
export const pillClass = l => LVL_CLS[l] || 'int';
export const pill = (l, pending = false, stat = null) => l === 'Candidato'
  ? `<span class="pill cand" title="Candidato statistico: manca una quota reale, il valore non è verificato. Grado ${stat || '–'} = forza dei dati">Candidato${stat ? `<b class="grade g-${stat}">${stat}</b>` : ''}</span>`
  : `<span class="pill ${pillClass(l)}">${l === 'Top' || l === 'Fortissimo' ? icon('gem') : l === 'Da evitare' ? icon('ban') : ''}${esc(l)}${pending ? `<span class="pend" title="Manca la quota Bet365: la classe è provvisoria">${icon('hourglass')}quota</span>` : ''}</span>`;
const W = { Top: 6, Fortissimo: 6, 'Molto forte': 5, Forte: 4, Medio: 3, Buona: 2, Interessante: 2, Candidato: 1.5, 'Da evitare': 0 };
// filtro: all = tutto tranne "da evitare" · avoid = anche da evitare · strong = Forte e sopra · mf = Molto forte e sopra · top = solo Fortissimo
export function applyLevel(level, f) {
  const w = W[level] ?? 1;
  if (f === 'avoid') return true;
  if (f === 'top') return w >= 6;
  if (f === 'mf') return w >= 5;
  if (f === 'strong') return w >= 4;
  if (f === 'medio') return w >= 3;
  if (f === 'value') return w >= 2 && level !== 'Candidato';
  return w > 0;
}
export function levelSeg(cur, sport) {
  const opts = [['all', 'Tutte'], ['value', 'Con quota'], ['strong', 'Forte +'], ['mf', 'Molto forte +'], ['top', 'Fortissimo'], ['avoid', '+ Da evitare']];
  return `<div class="seg">${opts.map(([v, l]) => `<button data-lvl="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}

// ---------- Tre indicatori separati: probabilità · affidabilità · valore ----------
// Probabilità = quanto è probabile l'evento (barra + intervallo all'80%). Affidabilità = qualità dei dati (0–1).
// Valore = valore atteso con una quota reale verificata; senza quota non viene calcolato.
export function meters(s) {
  if (s == null || s.p == null) return '';
  const w = v => `${Math.round(Math.max(0, Math.min(1, v)) * 1000) / 10}%`;
  const lo = s.pLow ?? s.p, hi = s.pHigh ?? s.p;
  const rel = s.rel ?? null, ev = s.ev;
  const evW = ev == null ? 0 : Math.min(1, Math.abs(ev) / 0.2) * 50;
  const evCls = ev == null ? '' : ev >= 0.03 ? 'pos' : ev >= 0 ? 'neu' : 'neg';
  return `<div class="meters">
    <div class="mtr" title="Probabilità stimata dell'evento; fascia = intervallo all'80%"><span class="ml">Probabilità</span><span class="mb"><i class="band" style="left:${w(lo)};width:${w(hi - lo)}"></i><i class="fill" style="width:${w(s.p)}"></i></span><b>${pct(s.p)}</b></div>
    ${rel != null ? `<div class="mtr" title="Qualità dei dati: campione, livello avversari, coerenza, contraddizioni"><span class="ml">Affidabilità</span><span class="mb"><i class="fill r-${s.relLabel || 'media'}" style="width:${w(rel)}"></i></span><b class="r-${s.relLabel || 'media'}">${esc(s.relLabel || '')}</b></div>` : ''}
    <div class="mtr" title="Valore atteso = probabilità × quota − 1, solo con una quota reale"><span class="ml">Valore</span>${ev == null
      ? `<span class="mna">nessuna quota verificata · conviene da <b>${fmt2(s.target)}</b></span>`
      : `<span class="mb ev"><i class="mid"></i><i class="fill ${evCls}" style="${ev >= 0 ? 'left:50%' : `left:${50 - evW}%`};width:${evW}%"></i></span><b class="${evCls}">${ev >= 0 ? '+' : ''}${Math.round(ev * 100)}%</b>`}</div>
  </div>`;
}

// ---------- Quota Bet365, valore atteso ----------
// Criteri del metodo di studio (falli, tiri…): ✓ rispettato, ✗ no
export function methodChips(s) {
  if (!s.method) return '';
  return `<div class="method" title="Metodo di studio: ${s.method.score} criteri su 3"><span class="mlabel">Metodo ${s.method.score}/3</span>${s.method.items.map(x => `<span class="mchip ${x.ok ? 'ok' : ''}" title="${esc(x.text)}">${icon(x.ok ? 'check' : 'x')}${esc(x.short)}</span>`).join('')}</div>`;
}
export const longPill = () => `<span class="pill long" title="Quota giusta oltre 2,50: non viene classificata">${icon('trend')}Quota alta</span>`;
export function oddsBox(s, key, opts = {}) {
  const user = s.oddsSrc === 'utente';
  const ev = s.ev;
  const msg = ev == null
    ? (opts.noClass || s.longshot ? `<span class="muted">Inserisci la quota Bet365 per vedere il valore atteso (conviene sopra <b>${fmt2(s.target)}</b>)</span>`
      : `<span class="muted">Quota Bet365 facoltativa: conferma la classe e calcola il valore (conviene sopra <b>${fmt2(s.target)}</b>)</span>`)
    : `<span class="${ev >= 0.03 ? 'okc' : ev >= 0 ? 'muted' : 'badc'}">EV <b>${ev >= 0 ? '+' : ''}${Math.round(ev * 100)}%</b> · prudente ${s.evLow >= 0 ? '+' : ''}${Math.round(s.evLow * 100)}% · implicita ${pct(s.implied)}${s.pMkt != null ? ` (senza margine ${pct(s.pMkt)})` : ''} · edge ${s.edge >= 0 ? '+' : ''}${Math.round(s.edge * 100)} punti</span>`;
  return `<div class="oddsrow"><label>Quota Bet365 <input class="odds-in" data-okey="${esc(key)}" inputmode="decimal" placeholder="${s.odds && !user ? fmt2(s.odds) : 'es. 1,85'}" value="${user ? fmt2(s.odds) : ''}"></label>
    ${s.odds && !user ? `<span class="small muted">API: <b>${fmt2(s.odds)}</b></span>` : ''}${s.apiRejected && !user ? `<span class="small badc" title="${esc(s.apiRejectWhy || '')}">API ${fmt2(s.apiRejected)} scartata: ${esc(s.apiRejectWhy || 'incoerente')}. Controlla la quota su Bet365 e inseriscila.</span>` : ''}${msg}</div>`;
}
export function factorList(s, max = 3) {
  const pros = (s.pros || []).slice(0, max), cons = (s.cons || []).slice(0, max + 1);
  if (!pros.length && !cons.length) return '';
  return `<div class="facts">${cons.map(c => `<div class="fact bad ${c.sev === 'major' ? 'major' : ''}">${icon('x')}<span>${esc(c.text)}</span></div>`).join('')}${pros.map(p => `<div class="fact good">${icon('check')}<span>${esc(p)}</span></div>`).join('')}</div>`;
}

// ---------- Banda di probabilità: stima, intervallo 80% e prezzo del bookmaker ----------
// Mostra solo valori già calcolati dal motore (p, pLow, pHigh, implied): nessun nuovo calcolo.
export function probGauge(s) {
  if (s == null || s.p == null) return '';
  const c = v => Math.max(0, Math.min(100, v * 100));
  const p = c(s.p), lo = s.pLow != null ? c(s.pLow) : null, hi = s.pHigh != null ? c(s.pHigh) : null;
  const m = s.implied != null && s.odds > 1 ? c(s.implied) : null;
  const state = m == null ? '' : p >= m ? 'pos' : 'neg';
  const gap = m == null ? '' : `<i class="gap" style="left:${Math.min(p, m)}%;width:${Math.abs(p - m)}%"></i>`;
  return `<div class="gauge ${state}" title="Punto = probabilità stimata · fascia = intervallo all'80%${m != null ? ' · linea arancio = probabilità implicita nella quota Bet365' : ''}">
    <i class="tr"></i>${lo != null && hi != null ? `<i class="band" style="left:${lo}%;width:${Math.max(1, hi - lo)}%"></i>` : ''}${gap}${m != null ? `<i class="mk" style="left:${m}%"></i>` : ''}<i class="pt" style="left:${p}%"></i></div>
    <div class="gauge-legend"><span>0%</span>${m != null ? `<span class="mkl">quota ${fmt2(s.odds)} = ${pct(s.implied)}</span>` : '<span>intervallo all\'80%</span>'}<span>100%</span></div>`;
}

// ---------- "Mostra tutti" ----------
const expanded = new Set();
export const resetExpanded = () => expanded.clear();
export function limit(key, items, max = 12) {
  if (items.length <= max || expanded.has(key)) return { shown: items, more: '' };
  return { shown: items.slice(0, max), more: `<button class="ghost more" data-more="${esc(key)}">Mostra tutti (${items.length})</button>` };
}
export function bindMore(root, rerender) {
  root.querySelectorAll('[data-more]').forEach(b => b.addEventListener('click', () => { expanded.add(b.dataset.more); rerender(); }));
}

// ---------- Elaborazione: elenco dei passi reali del motore ----------
export function terminal(view, title) {
  view.innerHTML = `<div class="term" role="status" aria-live="polite"><div class="term-head">${icon('nodes')}<span><b>Elaborazione in corso</b><small>${esc(title)}</small></span></div><div class="term-body"></div></div>`;
  const body = view.querySelector('.term-body');
  let last = null;
  return {
    log(msg) {
      if (last) last.classList.add('done');
      last = document.createElement('div');
      last.className = 'tl';
      last.textContent = msg;
      body.appendChild(last);
    },
  };
}

// ---------- Numeri che "contano" ----------
export function countUp(root) {
  root.querySelectorAll('[data-count]').forEach(el => {
    const target = parseFloat(el.dataset.count);
    if (!isFinite(target)) return;
    const dec = (el.dataset.count.split('.')[1] || '').length;
    const t0 = performance.now(), dur = 700;
    const step = t => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = (target * e).toFixed(dec).replace('.', ',');
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
export const num = v => `<span data-count="${esc(v)}">0</span>`;

// ---------- Mini barre ultime partite (dalla più vecchia alla più recente) ----------
export function bars(series, k, dir = 'over') {
  if (!series || !series.length) return '';
  const vals = series.map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const max = Math.max(1, ...vals, k || 0);
  return `<div class="bars" title="Ultime partite, dalla più vecchia alla più recente">${series.map(v => {
    const hit = typeof v === 'boolean' ? v : dir === 'under' ? v < k : v >= k;
    const h = typeof v === 'boolean' ? 100 : Math.max(12, (v / max) * 100);
    return `<i class="${hit ? 'hit' : 'miss'}" style="height:${h}%" title="${typeof v === 'boolean' ? (v ? 'sì' : 'no') : esc(v)}"></i>`;
  }).join('')}${typeof series[0] === 'boolean' || k == null ? '' : `<b class="thr" style="bottom:${(k / max) * 100}%"></b>`}</div>`;
}

export const oddsChip = o => (o ? `<span class="odds" title="Quota giusta = 1 / probabilità">${fmt2(o)}</span>` : '');

// ---------- Sfondo: rete neurale che si attiva SOLO con attività reale ----------
// A riposo è un'immagine ferma (nessun consumo di batteria). Si anima quando ci sono richieste di dati
// in corso (evento 'betlab:net' inviato da callApi) e si spegne poco dopo la fine.
(function startBackground() {
  if (typeof document === 'undefined' || document.getElementById('bgfx') || typeof window.matchMedia !== 'function') return;
  const c = document.createElement('canvas');
  if (!c.getContext) return;
  c.id = 'bgfx';
  document.body.prepend(c);
  const ctx = c.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, pts = [], edges = [], pulses = [], energy = 0, busy = false, raf = 0, last = 0;
  const init = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = document.documentElement.clientWidth || innerWidth; H = innerHeight; c.width = W * dpr; c.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = W < 640 ? 26 : 54;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    pts = Array.from({ length: n }, () => ({ x: rnd() * W, y: rnd() * H * 0.92, r: 0.8 + rnd() * 1.3 }));
    edges = [];
    for (let i = 0; i < n; i++) {
      const near = pts.map((q, j) => [j, Math.hypot(q.x - pts[i].x, q.y - pts[i].y)]).filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]).slice(0, 2);
      for (const [j, d] of near) if (d < (W < 640 ? 190 : 260) && !edges.some(e => (e[0] === j && e[1] === i))) edges.push([i, j]);
    }
    draw();
  };
  function draw() {
    ctx.clearRect(0, 0, W, H);
    const k = energy;
    ctx.lineWidth = 1;
    for (const [i, j] of edges) {
      const a = pts[i], b = pts[j], fade = 1 - Math.min(1, a.y / H) * 0.7;
      ctx.strokeStyle = `rgba(91,134,255,${(0.06 + 0.14 * k) * fade})`;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (const p of pts) {
      const fade = 1 - Math.min(1, p.y / H) * 0.7;
      ctx.fillStyle = `rgba(160,220,255,${(0.22 + 0.4 * k) * fade})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
    }
    for (const q of pulses) {
      const [i, j] = edges[q.e], a = pts[i], b = pts[j], t = q.t;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      const g = ctx.createRadialGradient(x, y, 0, x, y, 9);
      g.addColorStop(0, `rgba(59,224,240,${0.9 * k})`); g.addColorStop(1, 'rgba(59,224,240,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 9, 0, 6.283); ctx.fill();
    }
  }
  function tick(t) {
    const dt = Math.min(50, t - (last || t)); last = t;
    energy += ((busy ? 1 : 0) - energy) * Math.min(1, dt / (busy ? 260 : 700));
    if (busy && edges.length && pulses.length < (W < 640 ? 5 : 10) && Math.random() < 0.12) pulses.push({ e: Math.floor(Math.random() * edges.length), t: 0, v: 0.0006 + Math.random() * 0.0008 });
    pulses.forEach(q => { q.t += q.v * dt; }); pulses = pulses.filter(q => q.t < 1);
    draw();
    if (busy || energy > 0.02 || pulses.length) raf = requestAnimationFrame(tick);
    else { raf = 0; energy = 0; pulses = []; draw(); c.classList.remove('active'); }
  }
  init();
  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(init, 200); });
  addEventListener('betlab:net', e => {
    busy = (e.detail?.inflight || 0) > 0;
    if (busy) c.classList.add('active');
    if (!still && !raf) { last = 0; raf = requestAnimationFrame(tick); }
  });
})();

// ---------- Finestra di dettaglio ----------
export function openModal(html, cls = '') {
  closeModal();
  const o = document.createElement('div');
  o.className = 'modal-bg';
  o.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true"><button class="ghost small modal-x" aria-label="Chiudi">${icon('x')}</button>${html}</div>`;
  o.addEventListener('click', e => { if (e.target === o || e.target.closest('.modal-x')) closeModal(); });
  document.body.appendChild(o);
  document.addEventListener('keydown', escClose);
}
function escClose(e) { if (e.key === 'Escape') closeModal(); }
export function closeModal() { document.querySelector('.modal-bg')?.remove(); document.removeEventListener('keydown', escClose); }

// Tabella delle ultime partite di un giocatore
export function gamesTable(games, cols, focus, k) {
  const d = x => x ? new Date(x).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' }) : '–';
  return `<div class="table-wrap"><table class="gtab">
    <tr><th>Data</th><th>Avversario</th><th>Min</th>${cols.map(([key, lb]) => `<th class="${key === focus ? 'fcol' : ''}">${esc(lb)}</th>`).join('')}</tr>
    ${games.map(g => `<tr><td>${d(g.date)}</td><td style="text-align:left">${g.home ? icon('home') : icon('away')}${esc(g.opp || '–')}</td><td>${Math.round(g.min)}'</td>
      ${cols.map(([key]) => `<td class="${key === focus ? 'fcol ' + (g[key] >= k ? 'hitc' : 'missc') : ''}">${esc(g[key])}</td>`).join('')}</tr>`).join('')}
  </table></div><p class="small muted">Dalla più recente alla più vecchia · ${icon('home', 'sm')} casa · ${icon('away', 'sm')} trasferta. Colonna evidenziata: il mercato della scheda (verde = soglia ${k}+ raggiunta).</p>`;
}

// ---------- Aggiornamento automatico ----------
export const APP_VERSION = '13.1';
export const APP_DATE = '2026-12-15';
// stato reale dell'ultimo controllo (mostrato nel pannello Sistema)
export const update = { checkedAt: null, latest: null, error: null };
export async function checkUpdate() {
  try {
    const r = await fetch('/version.txt?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) { update.error = `risposta ${r.status}`; return update; }
    const v = (await r.text()).trim();
    update.checkedAt = Date.now(); update.latest = v || null; update.error = null;
    if (v && v !== APP_VERSION && sessionStorage.getItem('fa-upd') !== v) {
      sessionStorage.setItem('fa-upd', v);
      if ('caches' in window) { for (const k of await caches.keys()) await caches.delete(k); }
      location.reload();
    }
  } catch (e) { update.error = 'non raggiungibile'; }
  return update;
}
if (typeof document !== 'undefined') {
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
}
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// ---------- Top: il bordo luminoso si muove solo quando la scheda è visibile ----------
export function fxLayer() { return ''; }
let io = null;
export function motion(root) {
  if (typeof window === 'undefined') return;
  if (!io && 'IntersectionObserver' in window) io = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('live', e.isIntersecting)), { rootMargin: '80px' });
  root.querySelectorAll('.sig.lvl-top').forEach(card => { if (io) io.observe(card); else card.classList.add('live'); });
}
