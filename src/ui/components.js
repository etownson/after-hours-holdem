import { SUIT_SYMBOLS } from '../engine/cards.js';
import { exportSaveBundle, formatMoney } from '../career/state.js';

/**
 * Reusable UI helpers: playing cards, bankroll SVG chart, modals, toasts.
 */

export function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render an ivory playing card or decorative card-back.
 */
export function renderCardHTML(code, { size = 'md', faceDown = false, winning = false, dimmed = false } = {}) {
  const sizeClass = size === 'lg' ? 'card-lg' : size === 'sm' ? 'card-sm' : '';
  if (faceDown || !code) {
    return `<div class="card card-back ${sizeClass}" aria-label="Hidden card"></div>`;
  }
  const rank = code[0] === 'T' ? '10' : code[0];
  const suit = code[1];
  const sym = SUIT_SYMBOLS[suit] || '';
  const extra = `${winning ? 'winning-card' : ''} ${dimmed ? 'dimmed-card' : ''}`.trim();

  return `
    <div class="card ${sizeClass} card-suit-${suit} ${extra}" aria-label="${rank}${sym}">
      <div class="card-corner">
        <span class="card-rank">${rank}</span>
        <span class="card-suit-mini">${sym}</span>
      </div>
      <div class="card-center-pip">${sym}</div>
    </div>
  `;
}

/**
 * Render 1-5 difficulty stars with label.
 */
export function renderDifficultyStars(level, label = '') {
  const filled = '★'.repeat(Math.max(1, Math.min(5, level)));
  const empty = '☆'.repeat(Math.max(0, 5 - level));
  return `
    <div class="difficulty-stars" title="Difficulty ${level}/5 — ${escapeHTML(label)}">
      <span>${filled}<span style="opacity:0.32">${empty}</span></span>
      ${label ? `<span class="difficulty-label">${escapeHTML(label)}</span>` : ''}
    </div>
  `;
}

/**
 * Render a clean responsive SVG chart comparing Bankroll vs Net Poker Profit over time.
 */
export function renderBankrollChartSVG(history) {
  if (!history || history.length === 0) {
    return '<div class="text-muted" style="padding:24px;text-align:center;">No bankroll history yet.</div>';
  }

  const pts = history.length === 1 ? [history[0], history[0]] : history;
  const W = 440;
  const H = 140;
  const padL = 56;
  const padR = 14;
  const padT = 16;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = pts.flatMap((p) => [p.bankroll, p.pokerProfit, 0]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = Math.max(50000, rawMax - rawMin);
  // Snap min/max nicely to clean dollar grid steps
  const step = span <= 100000 ? 25000 : span <= 500000 ? 100000 : 500000;
  const minV = Math.floor(rawMin / step) * step;
  const maxV = Math.max(minV + step * 2, Math.ceil(rawMax / step) * step);

  const xOf = (idx) => padL + (pts.length === 1 ? plotW : (idx / (pts.length - 1)) * plotW);
  const yOf = (val) => padT + plotH - ((val - minV) / (maxV - minV)) * plotH;

  const brLine = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.bankroll).toFixed(1)}`).join(' ');
  const profitLine = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.pokerProfit).toFixed(1)}`).join(' ');
  const areaPath = `M ${xOf(0).toFixed(1)},${yOf(pts[0].bankroll).toFixed(1)} ` +
    pts.map((p, i) => `L ${xOf(i).toFixed(1)},${yOf(p.bankroll).toFixed(1)}`).join(' ') +
    ` L ${xOf(pts.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L ${xOf(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const zeroY = yOf(0);
  const last = pts[pts.length - 1];
  const profitColor = last.pokerProfit >= 0 ? '#34d399' : '#f87171';

  const tickVals = [maxV, Math.round((maxV + minV) / 2 / 100) * 100, minV];
  const ticksHTML = tickVals
    .map((v) => {
      const y = yOf(v);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.07)" />
        <text x="${padL - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10" font-family="ui-monospace, monospace">
          ${formatMoney(v)}
        </text>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="brAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#e2be53" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#e2be53" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${ticksHTML}
      ${
        zeroY >= padT && zeroY <= padT + plotH
          ? `<line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="rgba(255,255,255,0.2)" stroke-dasharray="3,3" />`
          : ''
      }
      <path d="${areaPath}" fill="url(#brAreaGrad)" />
      <polyline points="${profitLine}" fill="none" stroke="${profitColor}" stroke-width="1.8" stroke-dasharray="4,3" />
      <polyline points="${brLine}" fill="none" stroke="#e2be53" stroke-width="2.4" stroke-linejoin="round" />
      <circle cx="${xOf(pts.length - 1).toFixed(1)}" cy="${yOf(last.bankroll).toFixed(1)}" r="3.5" fill="#e2be53" />
      <circle cx="${xOf(pts.length - 1).toFixed(1)}" cy="${yOf(last.pokerProfit).toFixed(1)}" r="3" fill="${profitColor}" />
      <text x="${padL}" y="${H - 4}" fill="#64748b" font-size="10">${escapeHTML(pts[0].label)}</text>
      <text x="${W - padR}" y="${H - 4}" text-anchor="end" fill="#94a3b8" font-size="10">${escapeHTML(last.label)}</text>
    </svg>
  `;
}

let activeEscHandler = null;

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
  if (activeEscHandler) {
    document.removeEventListener('keydown', activeEscHandler);
    activeEscHandler = null;
  }
}

export function showModal({
  title,
  subtitle = '',
  bodyHTML = '',
  footerHTML = '',
  gold = false,
  dismissible = true,
  onMount = null,
}) {
  closeModal();
  const root = document.getElementById('modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="active-modal-backdrop">
      <div class="modal-card ${gold ? 'modal-gold' : ''}" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2 class="modal-title">${title}</h2>
            ${subtitle ? `<div class="text-muted" style="font-size:12px;margin-top:2px;">${subtitle}</div>` : ''}
          </div>
          ${dismissible ? `<button class="btn btn-ghost btn-sm" id="modal-close-x" aria-label="Close">✕</button>` : ''}
        </div>
        <div class="modal-body">${bodyHTML}</div>
        ${footerHTML ? `<div class="modal-actions">${footerHTML}</div>` : ''}
      </div>
    </div>
  `;

  if (dismissible) {
    const backdrop = document.getElementById('active-modal-backdrop');
    const closeBtn = document.getElementById('modal-close-x');
    closeBtn?.addEventListener('click', closeModal);
    backdrop?.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    activeEscHandler = (e) => {
      if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', activeEscHandler);
  }

  if (typeof onMount === 'function') {
    onMount(root);
  }
}

export function showToast(message, type = 'gold', durationMs = 3400) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, durationMs);
}

/**
 * Trigger a one-click browser download of the portable JSON save bundle.
 */
export function downloadSaveFile(careerState, activeSession = null) {
  const json = exportSaveBundle(careerState, activeSession);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const filename = `after-hours-holdem-day${careerState.dayIndex + 1}.json`;
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported save file (${filename}).`, 'success');
  return filename;
}
