// Elementi grafici condivisi tra Calcio e NBA: pannello filtri, caricamento stile terminale,
// numeri animati, mini barre delle ultime partite.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt2 = v => Number(v).toFixed(2).replace('.', ',');

// ---------- Impostazioni salvate ----------
const KEY = 'fa-settings';
export function getSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* vuoto */ }
  return { minOdds: s.minOdds || 1.2, level: s.level || 'all', market: s.market || 'all' };
}
export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* pieno */ }
  return s;
}

// ---------- Pannello di controllo ----------
export function controlsHtml(markets) {
  const s = getSettings();
  const lv = [['all', 'Tutti'], ['strong', 'Forte +'], ['mf', 'Molto forte']];
  return `
  <div class="controls">
    <label class="ctl"><span>QUOTA MIN.</span>
      <input type="number" id="min-odds" step="0.05" min="1.01" max="3" value="${s.minOdds.toFixed(2)}">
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

export function bindControls(root, { onOdds, onFilter }) {
  const inp = root.querySelector('#min-odds');
  if (inp) inp.addEventListener('change', () => {
    const v = Math.min(3, Math.max(1.01, parseFloat(String(inp.value).replace(',', '.')) || 1.2));
    saveSettings({ minOdds: v }); onOdds();
  });
  root.querySelectorAll('[data-lvl]').forEach(b => b.addEventListener('click', () => { saveSettings({ level: b.dataset.lvl }); onFilter(); }));
  const sel = root.querySelector('#mkt-filter');
  if (sel) sel.addEventListener('change', () => { saveSettings({ market: sel.value }); onFilter(); });
}

export function applyFilters(list) {
  const s = getSettings();
  return list.filter(x => {
    if (s.level === 'strong' && x.level === 'Interessante') return false;
    if (s.level === 'mf' && x.level !== 'Molto forte') return false;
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
