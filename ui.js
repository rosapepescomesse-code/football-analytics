// Elementi grafici condivisi tra Calcio e NBA: pannello filtri, caricamento stile terminale,
// numeri animati, mini barre delle ultime partite.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt2 = v => Number(v).toFixed(2).replace('.', ',');

// ---------- Impostazioni salvate ----------
const KEY = 'fa-settings';
export function getSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* vuoto */ }
  return { minOdds: s.minOdds || 1.2, minFair: s.minFair || 1.3, level: s.level || 'all', market: s.market || 'all' };
}
export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* pieno */ }
  return s;
}

// ---------- Pannello di controllo ----------
// oddsKey: 'minOdds' (NBA, quota stimata) oppure 'minFair' (calcio, quota giusta)
export function controlsHtml(markets, oddsKey = 'minOdds') {
  const s = getSettings();
  const lv = oddsKey === 'minFair'
    ? [['all', 'Tutti'], ['strong', 'Forte +'], ['mf', 'Molto forte +'], ['top', 'Solo Top']]
    : [['all', 'Tutti'], ['buona', 'Buona +'], ['strong', 'Forte +'], ['top', 'Solo Top']];
  return `
  <div class="controls">
    <label class="ctl"><span>${oddsKey === 'minFair' ? 'QUOTA GIUSTA MIN.' : 'QUOTA MIN.'}</span>
      <input type="number" id="min-odds" data-key="${oddsKey}" step="0.05" min="1.01" max="3" value="${s[oddsKey].toFixed(2)}">
    </label>
    <div class="ctl"><span>LIVELLO</span><div class="seg">
      ${lv.map(([v, l]) => `<button data-lvl="${v}" class="${s.level === v ? 'on' : ''}">${l}</button>`).join('')}
    </div></div>
    <label class="ctl"><span>MERCATO</span>
      <select id="mkt-filter"><option value="all">Tutti i mercati</option>
        ${markets.map(m => `<option value="${esc(m)}" ${s.market === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
      </select>
    </label>
  </div>`;
}

// ---------- "Mostra tutti" ----------
const expanded = new Set();
export const resetExpanded = () => expanded.clear();
export function limit(key, items, max = 12) {
  if (items.length <= max || expanded.has(key)) return { shown: items, more: '' };
  return { shown: items.slice(0, max), more: `<button class="ghost more" data-more="${esc(key)}">Mostra tutti (${items.length})</button>` };
}

export function bindControls(root, { onOdds, onFilter }) {
  root.querySelectorAll('[data-more]').forEach(b => b.addEventListener('click', () => { expanded.add(b.dataset.more); onFilter(); }));
  const inp = root.querySelector('#min-odds');
  if (inp) inp.addEventListener('change', () => {
    const v = Math.min(3, Math.max(1.01, parseFloat(String(inp.value).replace(',', '.')) || 1.2));
    saveSettings({ [inp.dataset.key || 'minOdds']: v }); onOdds();
  });
  root.querySelectorAll('[data-lvl]').forEach(b => b.addEventListener('click', () => { saveSettings({ level: b.dataset.lvl }); onFilter(); }));
  const sel = root.querySelector('#mkt-filter');
  if (sel) sel.addEventListener('change', () => { saveSettings({ market: sel.value }); onFilter(); });
}

export function applyFilters(list) {
  const s = getSettings();
  return list.filter(x => {
    const w = { Top: 5, 'Molto forte': 4, Forte: 3, Buona: 2, Interessante: 1 }[x.level] || 1;
    if (s.level === 'buona' && w < 2) return false;
    if (s.level === 'strong' && w < 3) return false;
    if (s.level === 'mf' && w < 4) return false;
    if (s.level === 'top' && w < 5) return false;
    if (s.market !== 'all') {
      const m = x.type === 'team' ? 'Squadra' : x.market;
      if (m !== s.market) return false;
    }
    return true;
  });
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
export function bars(series, k) {
  if (!series || !series.length) return '';
  const vals = series.map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const max = Math.max(1, ...vals);
  return `<div class="bars" title="Ultime partite, dalla più vecchia alla più recente">${series.map(v => {
    const hit = typeof v === 'boolean' ? v : v >= k;
    const h = typeof v === 'boolean' ? 100 : Math.max(12, (v / max) * 100);
    return `<i class="${hit ? 'hit' : 'miss'}" style="height:${h}%" title="${typeof v === 'boolean' ? (v ? 'sì' : 'no') : esc(v)}"></i>`;
  }).join('')}${typeof series[0] === 'boolean' ? '' : `<b class="thr" style="bottom:${(k / max) * 100}%"></b>`}</div>`;
}

export const oddsChip = o => (o ? `<span class="odds" title="Quota stimata dai dati, non la quota reale del bookmaker">≈ ${fmt2(o)}</span>` : '');

// ---------- Sfondo animato: rete di punti luminosi ----------
(function startBackground() {
  if (typeof document === 'undefined' || document.getElementById('bgfx')) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.id = 'bgfx';
  document.body.prepend(c);
  const ctx = c.getContext('2d');
  const color = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#00e5ff';
  let W, H, pts;
  const init = () => {
    W = c.width = innerWidth; H = c.height = innerHeight;
    const n = W < 600 ? 28 : 64;
    pts = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35 }));
  };
  init();
  addEventListener('resize', init);
  const tick = () => {
    ctx.clearRect(0, 0, W, H);
    for (const p of pts) {
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0 || p.x > W) p.vx *= -1;
      if (p.y < 0 || p.y > H) p.vy *= -1;
    }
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
// Ogni volta che il sito/app torna in primo piano controlla se è uscita una versione nuova e si ricarica da solo.
export const APP_VERSION = '9.2';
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

// ---------- App installabile (PWA) ----------
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}


// ---------- Stelline sui Top ----------
const rand = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
function sparkles(n = 16) {
  let h = '';
  for (let i = 0; i < n; i++) {
    // distribuite lungo il bordo: alto, destra, basso, sinistra
    const side = i % 4, t = rand(4, 96);
    const pos = side === 0 ? `top:-7px;left:${t}%` : side === 1 ? `right:-7px;top:${t}%` : side === 2 ? `bottom:-7px;left:${t}%` : `left:-7px;top:${t}%`;
    h += `<i class="spark" style="${pos};--d:${rand(0, 2.4)}s;--s:${rand(10, 19)}px;--t:${rand(1.6, 2.8)}s"></i>`;
  }
  return h;
}
export function fxLayer(kind, level) {
  return level === 'Top' ? `<div class="fx-layer" aria-hidden="true">${sparkles()}</div>` : '';
}

// Le stelline si animano solo quando la scheda è visibile (risparmia batteria)
let io = null;
export function motion(root) {
  if (typeof window === 'undefined') return;
  if (!io && 'IntersectionObserver' in window) {
    io = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('live', e.isIntersecting)), { rootMargin: '80px' });
  }
  root.querySelectorAll('.sig.lvl-top').forEach(card => { if (io) io.observe(card); else card.classList.add('live'); });
}
