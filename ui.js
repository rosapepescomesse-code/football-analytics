// Elementi grafici condivisi tra Calcio e NBA: filtri, caricamento stile terminale, numeri animati,
// mini barre, classi, quote Bet365 e valore atteso, motivazioni favorevoli/contrarie.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt2 = v => Number(v).toFixed(2).replace('.', ',');
const pct = p => (p == null ? '–' : Math.round(p * 100) + '%');

// ---------- Impostazioni salvate ----------
const KEY = 'fa-settings';
export function getSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* vuoto */ }
  const lv = { mf: 'strong', buona: 'all' }[s.level] || s.level || 'all';
  return { minOdds: s.minOdds || 1.2, minFair: s.minFair || 1.3, level: lv, market: s.market || 'all', sort: s.sort || 'ev', nbaLevel: s.nbaLevel || 'all' };
}
export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* pieno */ }
  return s;
}

// ---------- Classi ----------
const LVL_CLS = { Top: 'top', Fortissimo: 'top', 'Molto forte': 'mf', Forte: 'f', Medio: 'b', Buona: 'b', Interessante: 'int', 'Da evitare': 'no' };
export const pillClass = l => LVL_CLS[l] || 'int';
export const pill = (l, pending = false) => `<span class="pill ${pillClass(l)}">${l === 'Top' || l === 'Fortissimo' ? '💎 ' : l === 'Da evitare' ? '🚫 ' : ''}${esc(l)}${pending ? ' · ⏳ quota' : ''}</span>`;
const W = { Top: 5, Fortissimo: 5, 'Molto forte': 4, Forte: 4, Medio: 3, Buona: 2, Interessante: 2, 'Da evitare': 0 };
// filtro: all = tutto tranne "da evitare" · avoid = anche da evitare · strong = Forte e sopra · medio (NBA) · top = solo Top/Fortissimo
export function applyLevel(level, f) {
  const w = W[level] ?? 1;
  if (f === 'avoid') return true;
  if (f === 'top') return w >= 5;
  if (f === 'strong') return w >= 4;
  if (f === 'medio') return w >= 3;
  return w > 0;
}
export function levelSeg(cur, sport) {
  const opts = sport === 'nba'
    ? [['all', 'Tutte'], ['medio', 'Medio +'], ['strong', 'Forte +'], ['top', 'Fortissimo'], ['avoid', '+ Da evitare']]
    : [['all', 'Tutte'], ['strong', 'Top e Forte'], ['top', 'Solo Top'], ['avoid', '+ Da evitare']];
  return `<div class="seg">${opts.map(([v, l]) => `<button data-lvl="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}

// ---------- Quota Bet365, valore atteso ----------
export function oddsBox(s, key) {
  const user = s.oddsSrc === 'utente';
  const ev = s.ev;
  const msg = ev == null
    ? `<span class="muted">Inserisci la quota: Forte da <b>${fmt2(s.targetForte)}</b>, ${String(s.family || '').startsWith('nba') ? 'Fortissimo' : 'Top'} da <b>${fmt2(s.targetTop)}</b></span>`
    : `<span class="${ev >= 0.03 ? 'okc' : ev >= 0 ? 'muted' : 'badc'}">EV <b>${ev >= 0 ? '+' : ''}${Math.round(ev * 100)}%</b> · prudente ${s.evLow >= 0 ? '+' : ''}${Math.round(s.evLow * 100)}% · implicita ${pct(s.implied)}${s.pMkt != null ? ` (senza margine ${pct(s.pMkt)})` : ''} · edge ${s.edge >= 0 ? '+' : ''}${Math.round(s.edge * 100)} punti</span>`;
  return `<div class="oddsrow"><label>Quota Bet365 <input class="odds-in" data-okey="${esc(key)}" inputmode="decimal" placeholder="${s.odds && !user ? fmt2(s.odds) : '1,85'}" value="${user ? fmt2(s.odds) : ''}"></label>
    ${s.odds && !user ? `<span class="small muted">API: <b>${fmt2(s.odds)}</b></span>` : ''}${msg}</div>`;
}
export function factorList(s, max = 3) {
  const pros = (s.pros || []).slice(0, max), cons = (s.cons || []).slice(0, max + 1);
  if (!pros.length && !cons.length) return '';
  return `<div class="facts">${cons.map(c => `<div class="fact bad ${c.sev === 'major' ? 'major' : ''}">✗ ${esc(c.text)}</div>`).join('')}${pros.map(p => `<div class="fact good">✓ ${esc(p)}</div>`).join('')}</div>`;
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

// ---------- Caricamento stile terminale ----------
export function terminal(view, title) {
  view.innerHTML = `<div class="term"><div class="term-head"><i></i><i></i><i></i><span>${esc(title)}</span></div><div class="term-body"></div></div>`;
  const body = view.querySelector('.term-body');
  let last = null;
  return {
    log(msg) {
      if (last) last.classList.add('done');
      last = document.createElement('div');
      last.className = 'tl';
      last.textContent = '> ' + msg;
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

// ---------- Sfondo animato: rete di punti luminosi ----------
(function startBackground() {
  if (typeof document === 'undefined' || document.getElementById('bgfx')) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.id = 'bgfx';
  document.body.prepend(c);
  const ctx = c.getContext('2d');
  const color = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#00e5ff';
  let Wd, H, pts;
  const init = () => {
    Wd = c.width = innerWidth; H = c.height = innerHeight;
    const n = Wd < 600 ? 28 : 64;
    pts = Array.from({ length: n }, () => ({ x: Math.random() * Wd, y: Math.random() * H, vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35 }));
  };
  init();
  addEventListener('resize', init);
  const tick = () => {
    ctx.clearRect(0, 0, Wd, H);
    for (const p of pts) { p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > Wd) p.vx *= -1; if (p.y < 0 || p.y > H) p.vy *= -1; }
    ctx.strokeStyle = color; ctx.fillStyle = color;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y, d = Math.hypot(dx, dy);
        if (d < 140) { ctx.globalAlpha = (1 - d / 140) * .35; ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[j].x, pts[j].y); ctx.stroke(); }
      }
      ctx.globalAlpha = .8; ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y, 1.6, 0, Math.PI * 2); ctx.fill();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();

// ---------- Finestra di dettaglio ----------
export function openModal(html) {
  closeModal();
  const o = document.createElement('div');
  o.className = 'modal-bg';
  o.innerHTML = `<div class="modal"><button class="ghost small modal-x" aria-label="Chiudi">✕</button>${html}</div>`;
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
    ${games.map(g => `<tr><td>${d(g.date)}</td><td style="text-align:left">${g.home ? '🏠' : '✈️'} ${esc(g.opp || '–')}</td><td>${Math.round(g.min)}'</td>
      ${cols.map(([key]) => `<td class="${key === focus ? 'fcol ' + (g[key] >= k ? 'hitc' : 'missc') : ''}">${esc(g[key])}</td>`).join('')}</tr>`).join('')}
  </table></div><p class="small muted">Dalla più recente alla più vecchia · 🏠 casa · ✈️ trasferta. Colonna evidenziata: il mercato della scheda (verde = soglia ${k}+ raggiunta).</p>`;
}

// ---------- Aggiornamento automatico ----------
export const APP_VERSION = '11.0';
async function checkUpdate() {
  try {
    const r = await fetch('/version.txt?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const v = (await r.text()).trim();
    if (v && v !== APP_VERSION && sessionStorage.getItem('fa-upd') !== v) {
      sessionStorage.setItem('fa-upd', v);
      if ('caches' in window) { for (const k of await caches.keys()) await caches.delete(k); }
      location.reload();
    }
  } catch { /* offline */ }
}
if (typeof document !== 'undefined') {
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
}
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// ---------- Stelline sui Top ----------
const rand = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
function sparkles(n = 16) {
  let h = '';
  for (let i = 0; i < n; i++) {
    const side = i % 4, t = rand(4, 96);
    const pos = side === 0 ? `top:-7px;left:${t}%` : side === 1 ? `right:-7px;top:${t}%` : side === 2 ? `bottom:-7px;left:${t}%` : `left:-7px;top:${t}%`;
    h += `<i class="spark" style="${pos};--d:${rand(0, 2.4)}s;--s:${rand(10, 19)}px;--t:${rand(1.6, 2.8)}s"></i>`;
  }
  return h;
}
export function fxLayer(kind, level) {
  return level === 'Top' || level === 'Fortissimo' ? `<div class="fx-layer" aria-hidden="true">${sparkles()}</div>` : '';
}
let io = null;
export function motion(root) {
  if (typeof window === 'undefined') return;
  if (!io && 'IntersectionObserver' in window) io = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('live', e.isIntersecting)), { rootMargin: '80px' });
  root.querySelectorAll('.sig.lvl-top').forEach(card => { if (io) io.observe(card); else card.classList.add('live'); });
}
