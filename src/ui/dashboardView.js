import { ARCHETYPES } from '../ai/archetypes.js';
import {
  FORMAT_META,
  assessBankrollRisk,
  getDateInfo,
  getScheduleForDay,
} from '../career/events.js';
import { computePayoutSchedule } from '../career/mtt.js';
import {
  DAY_JOB,
  PRO_REQUIREMENTS,
  advanceCalendarToDay,
  executeTurnPro,
  formatMoney,
  getProProgress,
  loadActiveSession,
  parseImportedSave,
  saveCareerState,
  transferFromSavings,
} from '../career/state.js';
import {
  closeModal,
  downloadSaveFile,
  escapeHTML,
  renderBankrollChartSVG,
  renderDifficultyStars,
  showModal,
  showToast,
} from './components.js';

/**
 * Career Headquarters & Event Calendar View.
 */
export class DashboardView {
  constructor(rootEl, { getState, onStartEvent, onImportSave, onResetCareer }) {
    this.rootEl = rootEl;
    this.getState = getState;
    this.onStartEvent = onStartEvent;
    this.onImportSave = onImportSave;
    this.onResetCareer = onResetCareer;

    const st = this.getState();
    this.selectedDay = st.dayIndex;
    // Start 14-day grid on the Monday of the current week
    this.gridStartDay = Math.floor(st.dayIndex / 7) * 7;
    this.formatFilter = 'all'; // all | casual_sng | mtt | cash
  }

  syncToToday() {
    const st = this.getState();
    this.selectedDay = st.dayIndex;
    this.gridStartDay = Math.floor(st.dayIndex / 7) * 7;
  }

  render() {
    const state = this.getState();
    if (this.selectedDay < state.dayIndex) {
      this.selectedDay = state.dayIndex;
    }
    if (this.gridStartDay + 13 < state.dayIndex) {
      this.gridStartDay = Math.floor(state.dayIndex / 7) * 7;
    }

    const todayInfo = getDateInfo(state.dayIndex);
    const selectedInfo = getDateInfo(this.selectedDay);
    const pro = getProProgress(state);
    const daysToPayday = this.findDaysToNextPayday(state.dayIndex);

    const st = state.stats;
    const casualNet = st.casual.cashOuts - st.casual.buyIns;
    const casualRoi = st.casual.buyIns > 0 ? Math.round((casualNet / st.casual.buyIns) * 100) : 0;
    const mttNet = st.mtt.cashOuts - st.mtt.buyIns;
    const mttRoi = st.mtt.buyIns > 0 ? Math.round((mttNet / st.mtt.buyIns) * 100) : 0;
    const cashNet = st.cash.cashOuts - st.cash.buyIns;
    const cashBB100 = st.cash.hands > 0 ? ((st.cash.netBB / st.cash.hands) * 100).toFixed(1) : '0.0';
    const heroVpip = st.handsPlayed > 0 ? Math.round((st.vpipHands / st.handsPlayed) * 100) : 0;
    const heroPfr = st.handsPlayed > 0 ? Math.round((st.pfrHands / st.handsPlayed) * 100) : 0;

    const isBroke = state.bankroll < 2000;

    this.rootEl.innerHTML = `
      <div class="dash-shell">
        <header class="dash-topbar">
          <div class="brand-lockup">
            <div class="brand-emblem">♠</div>
            <div>
              <h1 class="brand-title serif">After-Hours Hold'em</h1>
              <div class="brand-sub">${state.hasTurnedPro ? 'Full-Time Pro Circuit' : 'No-Limit Sideline to Pro Career'}</div>
            </div>
          </div>

          <div class="topbar-metrics">
            <div class="metric-pill metric-bankroll">
              <span class="metric-label">Poker Bankroll</span>
              <span class="metric-value mono text-gold">${formatMoney(state.bankroll)}</span>
            </div>
            <div class="metric-pill">
              <span class="metric-label">Net Poker Profit</span>
              <span class="metric-value mono ${state.netPokerProfit >= 0 ? 'text-green' : 'text-red'}">
                ${formatMoney(state.netPokerProfit, { showSign: true })}
              </span>
            </div>
            ${
              !state.hasTurnedPro
                ? `
              <div class="metric-pill">
                <span class="metric-label">Day-Job Savings</span>
                <span class="metric-value mono">${formatMoney(state.personalSavings)}</span>
              </div>
              <div class="metric-pill">
                <span class="metric-label">PTO Days</span>
                <span class="metric-value mono text-cyan">${state.ptoDays}</span>
              </div>`
                : `
              <div class="metric-pill">
                <span class="metric-label">Career Status</span>
                <span class="metric-value text-gold">★ Touring Pro</span>
              </div>`
            }
            <div class="metric-pill">
              <span class="metric-label">Today</span>
              <span class="metric-value">${todayInfo.label}</span>
            </div>
          </div>

          <div class="topbar-actions">
            <button class="btn btn-sm" id="btn-styles-guide">Play Styles</button>
            <button class="btn btn-sm" id="btn-export-save" title="Download career save as JSON">Export</button>
            <button class="btn btn-sm" id="btn-import-save" title="Restore career from a JSON save file">Import</button>
            <input type="file" id="import-save-input" accept=".json,application/json" style="display:none;" />
            <button class="btn btn-ghost btn-sm" id="btn-new-career">Reset</button>
          </div>
        </header>

        <main class="dash-main">
          <!-- LEFT COLUMN: Calendar + Selected Day Events -->
          <section class="dash-left">
            ${
              isBroke
                ? `
              <div class="panel" style="border-color:rgba(239,68,68,0.45);background:rgba(127,29,29,0.22);">
                <div class="job-row">
                  <div>
                    <strong class="text-red">Bankroll Below Minimum Buy-In ($20)</strong>
                    <div class="text-muted" style="font-size:12px;">
                      That's why it's a sideline! Transfer hobby funds from your Day-Job Savings or advance to your next Payday to rebuild.
                    </div>
                  </div>
                  ${
                    state.personalSavings >= 2000
                      ? `<button class="btn btn-gold btn-sm" id="btn-emergency-reload">Transfer ${formatMoney(Math.min(25000, state.personalSavings))} to Bankroll</button>`
                      : `<button class="btn btn-primary btn-sm" id="btn-skip-payday-banner">Work Until Next Payday (+${formatMoney(DAY_JOB.biweeklySpareCash)})</button>`
                  }
                </div>
              </div>`
                : ''
            }

            <div class="panel">
              <div class="panel-header">
                <div>
                  <h2 class="panel-title">Event Calendar</h2>
                  <div class="text-muted" style="font-size:12px;">
                    Week ${getDateInfo(this.gridStartDay).weekNum}–${getDateInfo(this.gridStartDay + 13).weekNum} • Select any upcoming day to inspect events & register
                  </div>
                </div>
                <div class="cal-controls">
                  <button class="btn btn-sm" id="cal-prev" ${this.gridStartDay <= Math.floor(state.dayIndex / 7) * 7 ? 'disabled' : ''}>◀ Prev</button>
                  <button class="btn btn-sm" id="cal-today">Today</button>
                  <button class="btn btn-sm" id="cal-next">Next 2 Wks ▶</button>
                </div>
              </div>

              <div class="cal-filter-row">
                <div class="filter-pills">
                  ${this.renderFilterPill('all', 'All Formats')}
                  ${this.renderFilterPill('casual_sng', 'Friendly Casual')}
                  ${this.renderFilterPill('mtt', 'Multi-Table MTTs')}
                  ${this.renderFilterPill('cash', 'Sit-In Cash')}
                </div>
                <div class="text-muted" style="font-size:11px;">
                  <span style="color:var(--emerald)">●</span> Casual &nbsp;
                  <span style="color:var(--amber)">●</span> MTT &nbsp;
                  <span style="color:var(--cyan)">●</span> Cash
                </div>
              </div>

              <div class="cal-weekdays">
                <div class="cal-weekday">Mon</div>
                <div class="cal-weekday">Tue</div>
                <div class="cal-weekday">Wed</div>
                <div class="cal-weekday">Thu</div>
                <div class="cal-weekday">Fri</div>
                <div class="cal-weekday">Sat</div>
                <div class="cal-weekday">Sun</div>
              </div>

              <div class="cal-grid">
                ${this.renderCalendarDays(state)}
              </div>
            </div>

            <div class="panel">
              <div class="panel-header">
                <div>
                  <h2 class="panel-title">
                    Events on ${selectedInfo.label}
                    ${this.selectedDay === state.dayIndex ? '<span class="badge badge-casual_sng" style="margin-left:6px;">Today</span>' : `<span class="badge badge-gold" style="margin-left:6px;">+${this.selectedDay - state.dayIndex} Day${this.selectedDay - state.dayIndex > 1 ? 's' : ''}</span>`}
                  </h2>
                  <div class="text-muted" style="font-size:12px;">
                    Strictly No-Limit Texas Hold'em • Manage your bankroll risk before taking shots
                  </div>
                </div>
              </div>
              <div class="event-list">
                ${this.renderSelectedDayEvents(state)}
              </div>
            </div>
          </section>

          <!-- RIGHT COLUMN: Turn Pro Goal, Chart, Day Job, Format Telemetry, Ledger -->
          <aside class="dash-right">
            <div class="panel pro-card">
              <div class="panel-header" style="margin-bottom:10px;">
                <div>
                  <h2 class="panel-title text-gold">
                    ${state.hasTurnedPro ? '★ Pro Poker Career Active' : 'Goal: Quit Day Job & Turn Pro'}
                  </h2>
                  <div class="text-muted" style="font-size:12px;">
                    ${
                      state.hasTurnedPro
                        ? `Turned pro on ${getDateInfo(state.turnedProOnDay || 0).label}. Keep crushing the circuit!`
                        : 'Build a $50,000 bankroll with $25,000+ proven poker profit across 8+ events.'
                    }
                  </div>
                </div>
              </div>

              <div class="pro-bars">
                <div class="pro-bar-item">
                  <div class="pro-bar-head">
                    <span>Bankroll Target</span>
                    <span class="mono ${pro.meetsBankroll ? 'text-green' : 'text-gold'}">
                      ${formatMoney(state.bankroll)} / ${formatMoney(PRO_REQUIREMENTS.targetBankroll)}
                    </span>
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill" style="width:${pro.bankrollPct.toFixed(1)}%"></div>
                  </div>
                </div>

                <div class="pro-bar-item">
                  <div class="pro-bar-head">
                    <span>Proven Poker Profit</span>
                    <span class="mono ${pro.meetsProfit ? 'text-green' : ''}">
                      ${formatMoney(state.netPokerProfit, { showSign: true })} / +${formatMoney(PRO_REQUIREMENTS.minPokerProfit)}
                    </span>
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill fill-emerald" style="width:${pro.profitPct.toFixed(1)}%"></div>
                  </div>
                </div>

                <div class="pro-bar-item">
                  <div class="pro-bar-head">
                    <span>Completed Events</span>
                    <span class="mono ${pro.meetsEvents ? 'text-green' : ''}">
                      ${state.stats.eventsPlayed} / ${PRO_REQUIREMENTS.minEventsCompleted}
                    </span>
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill fill-cyan" style="width:${pro.eventsPct.toFixed(1)}%"></div>
                  </div>
                </div>
              </div>

              ${
                !state.hasTurnedPro
                  ? `<button class="btn btn-gold" style="width:100%;" id="btn-turn-pro" ${pro.canTurnPro ? '' : 'disabled'}>
                      ${pro.canTurnPro ? '★ Submit Two Weeks’ Notice — Turn Pro!' : 'Keep Grinding to Unlock Pro Status'}
                    </button>`
                  : `<div class="badge badge-gold" style="width:100%;justify-content:center;padding:6px;">No More 9-to-5 — Full-Time No-Limit Pro</div>`
              }
            </div>

            <div class="panel">
              <div class="panel-header" style="margin-bottom:8px;">
                <h2 class="panel-title">Bankroll Trajectory</h2>
                <div class="chart-legend">
                  <span><span class="legend-dot" style="background:#e2be53;"></span>Bankroll</span>
                  <span><span class="legend-dot" style="background:${state.netPokerProfit >= 0 ? '#34d399' : '#f87171'};"></span>Poker Profit</span>
                </div>
              </div>
              <div class="chart-wrap">
                ${renderBankrollChartSVG(state.bankrollHistory)}
              </div>
            </div>

            ${
              !state.hasTurnedPro
                ? `
              <div class="panel">
                <div class="panel-header" style="margin-bottom:8px;">
                  <div>
                    <h2 class="panel-title">Day Job & Hobby Budget</h2>
                    <div class="text-muted" style="font-size:12px;">${DAY_JOB.title} • Next Payday in ${daysToPayday} day${daysToPayday === 1 ? '' : 's'} (+${formatMoney(DAY_JOB.biweeklySpareCash)})</div>
                  </div>
                </div>
                <div class="job-row">
                  <div>
                    <div class="text-muted" style="font-size:11px;">Available Day-Job Savings</div>
                    <div class="mono" style="font-size:18px;font-weight:700;">${formatMoney(state.personalSavings)}</div>
                    <div class="text-muted" style="font-size:11px;">Total Deposited into Bankroll: ${formatMoney(state.personalDepositsTotal)}</div>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn btn-sm" id="btn-xfer-100" ${state.personalSavings < 10000 ? 'disabled' : ''}>+$100 to BR</button>
                    <button class="btn btn-sm" id="btn-xfer-all" ${state.personalSavings <= 0 ? 'disabled' : ''}>Transfer All</button>
                  </div>
                </div>
                <div class="job-actions">
                  <button class="btn btn-ghost btn-sm" id="btn-advance-day">Rest / Advance 1 Day</button>
                  <button class="btn btn-ghost btn-sm" id="btn-skip-payday">Work Until Next Payday</button>
                </div>
              </div>`
                : `
              <div class="panel">
                <div class="job-row">
                  <div>
                    <h2 class="panel-title">Pro Schedule</h2>
                    <div class="text-muted" style="font-size:12px;">Advance days freely to target major circuit stops and VIP cash games.</div>
                  </div>
                  <button class="btn btn-sm" id="btn-advance-day">Advance 1 Day</button>
                </div>
              </div>`
            }

            <div class="panel">
              <div class="panel-header" style="margin-bottom:10px;">
                <h2 class="panel-title">Performance by Format</h2>
                <span class="mono text-muted" style="font-size:11px;">${st.handsPlayed} Hands • VPIP ${heroVpip}% / PFR ${heroPfr}%</span>
              </div>
              <div class="format-stats-grid">
                <div class="format-stat-box">
                  <span class="format-stat-title text-green">Casual</span>
                  <span class="format-stat-val mono ${casualNet >= 0 ? 'text-green' : 'text-red'}">${formatMoney(casualNet, { showSign: true })}</span>
                  <span class="format-stat-sub">${st.casual.played} played • ${st.casual.wins} wins</span>
                  <span class="format-stat-sub">ROI: ${casualRoi >= 0 ? '+' : ''}${casualRoi}%</span>
                </div>
                <div class="format-stat-box">
                  <span class="format-stat-title text-gold">MTTs</span>
                  <span class="format-stat-val mono ${mttNet >= 0 ? 'text-green' : 'text-red'}">${formatMoney(mttNet, { showSign: true })}</span>
                  <span class="format-stat-sub">${st.mtt.played} played • ${st.mtt.cashed} ITM</span>
                  <span class="format-stat-sub">Best: ${st.mtt.bestFinish ? `#${st.mtt.bestFinish}` : '—'} (${mttRoi >= 0 ? '+' : ''}${mttRoi}%)</span>
                </div>
                <div class="format-stat-box">
                  <span class="format-stat-title text-cyan">Cash</span>
                  <span class="format-stat-val mono ${cashNet >= 0 ? 'text-green' : 'text-red'}">${formatMoney(cashNet, { showSign: true })}</span>
                  <span class="format-stat-sub">${st.cash.sessions} sess • ${st.cash.hands}h</span>
                  <span class="format-stat-sub">${Number(cashBB100) >= 0 ? '+' : ''}${cashBB100} BB/100</span>
                </div>
              </div>
            </div>

            <div class="panel">
              <div class="panel-header" style="margin-bottom:10px;">
                <h2 class="panel-title">Bankroll Ledger</h2>
                <span class="text-muted" style="font-size:11px;">Recent ${Math.min(20, state.ledger.length)} entries</span>
              </div>
              <div class="ledger-list">
                ${state.ledger
                  .slice(0, 20)
                  .map((entry) => {
                    const netText =
                      entry.type === 'deposit'
                        ? `+${formatMoney(entry.cashOut)} Dep`
                        : entry.type === 'milestone'
                          ? '★ PRO'
                          : formatMoney(entry.net, { showSign: true });
                    const netClass =
                      entry.type === 'deposit' || entry.type === 'milestone'
                        ? 'text-gold'
                        : entry.net >= 0
                          ? 'text-green'
                          : 'text-red';
                    return `
                      <div class="ledger-item">
                        <div>
                          <div class="ledger-title">${escapeHTML(entry.title)}</div>
                          <div class="ledger-sub">${escapeHTML(entry.dateLabel)} • ${escapeHTML(entry.details)}</div>
                        </div>
                        <div class="ledger-right">
                          <div class="ledger-net mono ${netClass}">${netText}</div>
                          <div class="ledger-br mono">BR ${formatMoney(entry.bankrollAfter)}</div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          </aside>
        </main>
      </div>
    `;

    this.bindEvents();
  }

  renderFilterPill(id, label) {
    const active = this.formatFilter === id ? 'active' : '';
    return `<button class="btn btn-sm btn-toggle ${active}" data-filter="${id}">${label}</button>`;
  }

  renderCalendarDays(state) {
    const cells = [];
    for (let i = 0; i < 14; i++) {
      const d = this.gridStartDay + i;
      const info = getDateInfo(d);
      const isPast = d < state.dayIndex;
      const isToday = d === state.dayIndex;
      const isSelected = d === this.selectedDay;
      const events = getScheduleForDay(d).filter(
        (ev) => this.formatFilter === 'all' || ev.format === this.formatFilter
      );

      const classes = [
        'cal-day',
        isPast ? 'cal-past' : '',
        isToday ? 'cal-today' : '',
        isSelected ? 'cal-selected' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const previewHTML = events
        .slice(0, 3)
        .map((ev) => {
          const done = state.completedInstanceKeys.includes(ev.instanceKey);
          const price = ev.format === 'cash' ? `${formatMoney(ev.smallBlind)}/${formatMoney(ev.bigBlind)}` : formatMoney(ev.buyIn);
          const shortTitle = ev.name
            .replace(/^\$[\d.,]+\s*\/\s*\$[\d.,]+\s*/, '')
            .replace(/\s+(Home Game|Low Stakes|Mid-Stakes|Cash Table|Main Event|Series|Invitational|Table)$/i, '');
          return `<div class="cal-event-mini fmt-${ev.format} ${done ? 'is-done' : ''}" title="${escapeHTML(ev.name)}">${price} ${escapeHTML(shortTitle)}</div>`;
        })
        .join('');

      const moreCount = events.length > 3 ? `<div class="text-muted" style="font-size:10px;">+${events.length - 3} more</div>` : '';

      cells.push(`
        <button class="${classes}" data-day="${d}" ${isPast ? 'disabled' : ''}>
          <div class="cal-day-head">
            <span>${info.monthName} ${info.dayOfMonth}</span>
            ${isToday ? '<span class="cal-today-tag">Today</span>' : info.isPayday && !state.hasTurnedPro ? '<span class="cal-payday-tag">Payday</span>' : ''}
          </div>
          <div class="cal-dots">
            ${previewHTML}
            ${moreCount}
          </div>
        </button>
      `);
    }
    return cells.join('');
  }

  renderSelectedDayEvents(state) {
    const events = getScheduleForDay(this.selectedDay).filter(
      (ev) => this.formatFilter === 'all' || ev.format === this.formatFilter
    );

    if (events.length === 0) {
      return `<div class="text-muted" style="padding:16px;">No matching events on this date. Try selecting "All Formats" or another calendar day.</div>`;
    }

    const daysAhead = this.selectedDay - state.dayIndex;

    return events
      .map((ev) => {
        const meta = FORMAT_META[ev.format];
        const done = state.completedInstanceKeys.includes(ev.instanceKey);
        const minRequired = ev.format === 'cash' ? ev.minBuyIn : ev.buyIn;
        const risk = assessBankrollRisk(minRequired, state.bankroll);
        const needsPto = !state.hasTurnedPro && ev.ptoCost > 0;
        const hasPto = !needsPto || state.ptoDays >= ev.ptoCost;
        const canAfford = state.bankroll >= minRequired;

        // Top 3 dominant archetypes in this event
        const topArchetypes = Object.entries(ev.archetypeWeights)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([archId]) => ARCHETYPES[archId]?.shortTag)
          .filter(Boolean);

        let specsHTML = '';
        if (ev.format === 'cash') {
          specsHTML = `
            <div class="spec-cell">
              <span class="spec-k">Blinds</span>
              <span class="spec-v mono">${formatMoney(ev.smallBlind)}/${formatMoney(ev.bigBlind)}</span>
            </div>
            <div class="spec-cell">
              <span class="spec-k">Buy-In</span>
              <span class="spec-v mono">${formatMoney(ev.minBuyIn)}–${formatMoney(ev.maxBuyIn)}</span>
            </div>
            <div class="spec-cell">
              <span class="spec-k">Table / Rake</span>
              <span class="spec-v">${ev.seatsPerTable}-Max • ${ev.rakePercent > 0 ? `${Math.round(ev.rakePercent * 100)}%` : 'None'}</span>
            </div>
          `;
        } else {
          const payouts = computePayoutSchedule(ev);
          const firstPrize = payouts[0];
          specsHTML = `
            <div class="spec-cell">
              <span class="spec-k">Buy-In</span>
              <span class="spec-v mono">${formatMoney(ev.buyIn)}</span>
            </div>
            <div class="spec-cell">
              <span class="spec-k">Field / Pays</span>
              <span class="spec-v">${ev.totalPlayers}p • Top ${payouts.length}</span>
            </div>
            <div class="spec-cell">
              <span class="spec-k">1st Prize</span>
              <span class="spec-v mono text-gold">${formatMoney(firstPrize)}</span>
            </div>
          `;
        }

        const ctaLabel = done
          ? 'Completed'
          : !canAfford
            ? `Need ${formatMoney(minRequired)}`
            : !hasPto
              ? `Need ${ev.ptoCost} PTO`
              : daysAhead > 0
                ? `Jump +${daysAhead}d & ${ev.format === 'cash' ? 'Sit In' : 'Register'}`
                : ev.format === 'cash'
                  ? 'Sit In Table'
                  : 'Register & Play';

        return `
          <article class="event-card ${done ? 'event-done' : ''}">
            <div class="event-card-top">
              <div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span class="badge badge-${ev.format}">${meta.shortLabel}</span>
                  <span class="text-muted" style="font-size:11px;">${escapeHTML(ev.timeSlot)}</span>
                  ${needsPto ? `<span class="pto-pill">Uses ${ev.ptoCost} PTO</span>` : ''}
                </div>
                <h3 class="event-name">${escapeHTML(ev.name)}</h3>
                <div class="event-venue">${escapeHTML(ev.venue)}</div>
              </div>
              ${renderDifficultyStars(ev.difficulty, ev.difficultyLabel)}
            </div>

            <div class="event-specs">${specsHTML}</div>

            <p class="event-field-summary">
              ${escapeHTML(ev.fieldSummary)}
              <span style="display:block;margin-top:4px;color:#cbd5e1;font-size:11px;">
                Common Styles: <strong>${topArchetypes.join(' • ')}</strong>
              </span>
            </p>

            <div class="event-meta-row">
              <span class="risk-pill" style="color:${risk.color}">${risk.label}</span>
              <button
                class="btn btn-sm ${ev.format === 'mtt' && ev.difficulty >= 4 ? 'btn-gold' : 'btn-primary'}"
                data-play-event="${ev.id}"
                ${done || !canAfford || !hasPto ? 'disabled' : ''}
              >
                ${ctaLabel}
              </button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  findDaysToNextPayday(dayIndex) {
    for (let offset = 1; offset <= 21; offset++) {
      if (getDateInfo(dayIndex + offset).isPayday) return offset;
    }
    return 14;
  }

  bindEvents() {
    const state = this.getState();

    // Calendar navigation
    document.getElementById('cal-prev')?.addEventListener('click', () => {
      const minStart = Math.floor(state.dayIndex / 7) * 7;
      this.gridStartDay = Math.max(minStart, this.gridStartDay - 14);
      this.render();
    });
    document.getElementById('cal-today')?.addEventListener('click', () => {
      this.syncToToday();
      this.render();
    });
    document.getElementById('cal-next')?.addEventListener('click', () => {
      this.gridStartDay += 14;
      this.render();
    });

    // Format filters
    this.rootEl.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.formatFilter = btn.dataset.filter;
        this.render();
      });
    });

    // Day selection
    this.rootEl.querySelectorAll('[data-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedDay = Number(btn.dataset.day);
        this.render();
      });
    });

    // Play / Register event
    this.rootEl.querySelectorAll('[data-play-event]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eventId = btn.dataset.playEvent;
        const ev = getScheduleForDay(this.selectedDay).find((e) => e.id === eventId);
        if (!ev) return;
        this.openRegistrationConfirm(ev);
      });
    });

    // Savings transfers
    document.getElementById('btn-xfer-100')?.addEventListener('click', () => {
      if (transferFromSavings(state, 10000)) {
        saveCareerState(state);
        showToast('Transferred $100 from Day-Job Savings into your Poker Bankroll.', 'info');
        this.render();
      }
    });
    document.getElementById('btn-xfer-all')?.addEventListener('click', () => {
      const amt = state.personalSavings;
      if (transferFromSavings(state, amt)) {
        saveCareerState(state);
        showToast(`Transferred ${formatMoney(amt)} from Day-Job Savings into your Poker Bankroll.`, 'info');
        this.render();
      }
    });
    document.getElementById('btn-emergency-reload')?.addEventListener('click', () => {
      const amt = Math.min(25000, state.personalSavings);
      if (transferFromSavings(state, amt)) {
        saveCareerState(state);
        showToast(`Reloaded ${formatMoney(amt)} from Day-Job Savings. Play tight & rebuild!`, 'info');
        this.render();
      }
    });

    // Advance calendar
    document.getElementById('btn-advance-day')?.addEventListener('click', () => {
      const res = advanceCalendarToDay(state, state.dayIndex + 1);
      saveCareerState(state);
      this.syncToToday();
      if (res.paydaysCollected > 0) {
        showToast(`Payday! +${formatMoney(DAY_JOB.biweeklySpareCash)} added to Day-Job Savings.`, 'success');
      }
      this.render();
    });

    const handleSkipPayday = () => {
      const delta = this.findDaysToNextPayday(state.dayIndex);
      const res = advanceCalendarToDay(state, state.dayIndex + delta);
      saveCareerState(state);
      this.syncToToday();
      if (res.paydaysCollected > 0) {
        showToast(
          `Worked ${delta} days to Payday! +${formatMoney(res.paydaysCollected * DAY_JOB.biweeklySpareCash)} saved.`,
          'success'
        );
      }
      this.render();
    };
    document.getElementById('btn-skip-payday')?.addEventListener('click', handleSkipPayday);
    document.getElementById('btn-skip-payday-banner')?.addEventListener('click', handleSkipPayday);

    // Turn Pro!
    document.getElementById('btn-turn-pro')?.addEventListener('click', () => {
      this.openTurnProModal();
    });

    // Play Styles Guide
    document.getElementById('btn-styles-guide')?.addEventListener('click', () => {
      this.openPlayStylesGuide();
    });

    // Export Save JSON
    document.getElementById('btn-export-save')?.addEventListener('click', () => {
      this.handleExportSave();
    });

    // Import Save JSON
    const fileInput = document.getElementById('import-save-input');
    document.getElementById('btn-import-save')?.addEventListener('click', () => {
      if (fileInput) {
        fileInput.value = '';
        fileInput.click();
      }
    });
    fileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const imported = parseImportedSave(text);
        this.openImportConfirmModal(imported, file.name);
      } catch (err) {
        showToast(err.message || 'Could not import save file.', 'danger', 4500);
      }
    });

    // New Career reset
    document.getElementById('btn-new-career')?.addEventListener('click', () => {
      showModal({
        title: 'Start a Fresh Career?',
        subtitle: 'This will reset your bankroll, calendar progress, and ledger back to Day 1 ($500 bankroll).',
        bodyHTML: `<p class="text-muted">Are you sure you want to start over from scratch?</p>`,
        footerHTML: `
          <button class="btn" id="cancel-reset">Cancel</button>
          <button class="btn btn-danger" id="confirm-reset">Reset Career</button>
        `,
        onMount: () => {
          document.getElementById('cancel-reset')?.addEventListener('click', closeModal);
          document.getElementById('confirm-reset')?.addEventListener('click', () => {
            closeModal();
            this.onResetCareer();
          });
        },
      });
    });
  }

  openRegistrationConfirm(ev) {
    const state = this.getState();
    const daysAhead = ev.dayIndex - state.dayIndex;
    const isCash = ev.format === 'cash';

    let previewPaydays = 0;
    if (!state.hasTurnedPro && daysAhead > 0) {
      for (let d = state.dayIndex + 1; d <= ev.dayIndex; d++) {
        if (getDateInfo(d).isPayday) previewPaydays++;
      }
    }

    if (isCash) {
      const maxAffordable = Math.min(ev.maxBuyIn, state.bankroll);
      const defaultAmt = Math.max(
        ev.minBuyIn,
        Math.min(maxAffordable, ev.defaultBuyIn)
      );
      const step = Math.max(ev.bigBlind, 100);

      showModal({
        title: `Sit In — ${escapeHTML(ev.name)}`,
        subtitle: `${escapeHTML(ev.venue)} • ${formatMoney(ev.smallBlind)}/${formatMoney(ev.bigBlind)} No-Limit Hold'em`,
        bodyHTML: `
          <div style="display:flex;flex-direction:column;gap:14px;">
            ${
              daysAhead > 0
                ? `<div class="badge badge-gold">Advances calendar +${daysAhead} day${daysAhead > 1 ? 's' : ''}${previewPaydays > 0 ? ` • Collects ${previewPaydays} Payday (+${formatMoney(previewPaydays * DAY_JOB.biweeklySpareCash)} savings)` : ''}</div>`
                : ''
            }
            <p class="text-muted" style="margin:0;">${escapeHTML(ev.fieldSummary)}</p>
            <div style="background:rgba(0,0,0,0.28);padding:14px;border-radius:10px;border:1px solid var(--border-subtle);">
              <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;">
                <span class="text-muted">Choose Buy-In Stack</span>
                <span class="mono text-gold" style="font-size:20px;font-weight:800;" id="cash-buyin-val">${formatMoney(defaultAmt)}</span>
              </div>
              <input type="range" id="cash-buyin-slider" style="width:100%;"
                min="${ev.minBuyIn}" max="${maxAffordable}" step="${step}" value="${defaultAmt}" />
              <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary);margin-top:6px;">
                <span>Min ${formatMoney(ev.minBuyIn)} (${Math.round(ev.minBuyIn / ev.bigBlind)} BB)</span>
                <span id="cash-buyin-bb" class="mono">${Math.round(defaultAmt / ev.bigBlind)} BB • ${assessBankrollRisk(defaultAmt, state.bankroll).label}</span>
                <span>Max ${formatMoney(maxAffordable)}</span>
              </div>
            </div>
            <div class="text-muted" style="font-size:12px;">
              Rake: ${ev.rakePercent > 0 ? `${Math.round(ev.rakePercent * 100)}% (capped at ${formatMoney(ev.rakeCap)}, no flop no drop)` : 'Rake-Free Home Table'}.
              You can top up or cash out at any time between hands.
            </div>
          </div>
        `,
        footerHTML: `
          <button class="btn" id="cancel-reg">Cancel</button>
          <button class="btn btn-primary" id="confirm-reg">Sit In & Deal</button>
        `,
        onMount: () => {
          const slider = document.getElementById('cash-buyin-slider');
          const valEl = document.getElementById('cash-buyin-val');
          const bbEl = document.getElementById('cash-buyin-bb');
          slider?.addEventListener('input', () => {
            const v = Number(slider.value);
            valEl.textContent = formatMoney(v);
            bbEl.textContent = `${Math.round(v / ev.bigBlind)} BB • ${assessBankrollRisk(v, state.bankroll).label}`;
          });
          document.getElementById('cancel-reg')?.addEventListener('click', closeModal);
          document.getElementById('confirm-reg')?.addEventListener('click', () => {
            const buyIn = Number(slider.value);
            closeModal();
            this.launchEvent(ev, buyIn);
          });
        },
      });
      return;
    }

    // Casual SNG or MTT registration confirmation modal
    const payouts = computePayoutSchedule(ev);
    const risk = assessBankrollRisk(ev.buyIn, state.bankroll);
    const payoutListHTML = payouts
      .slice(0, 6)
      .map(
        (amt, i) => `
        <div class="payout-row">
          <span>#${i + 1} Place</span>
          <strong class="mono ${i === 0 ? 'text-gold' : ''}">${formatMoney(amt)}</strong>
        </div>`
      )
      .join('');

    showModal({
      title: `Register — ${escapeHTML(ev.name)}`,
      subtitle: `${escapeHTML(ev.venue)} • ${FORMAT_META[ev.format].label}`,
      gold: ev.difficulty >= 4,
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${
            daysAhead > 0
              ? `<div class="badge badge-gold">Advances calendar +${daysAhead} day${daysAhead > 1 ? 's' : ''}${previewPaydays > 0 ? ` • Collects ${previewPaydays} Payday (+${formatMoney(previewPaydays * DAY_JOB.biweeklySpareCash)} savings)` : ''}</div>`
              : ''
          }
          <div class="event-specs">
            <div class="spec-cell"><span class="spec-k">Buy-In</span><span class="spec-v mono">${formatMoney(ev.buyIn)}</span></div>
            <div class="spec-cell"><span class="spec-k">Starting Stack</span><span class="spec-v mono">${ev.startingStack.toLocaleString()}</span></div>
            <div class="spec-cell"><span class="spec-k">Prize Pool</span><span class="spec-v mono text-gold">${formatMoney(ev.buyIn * ev.totalPlayers)}</span></div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span class="risk-pill" style="color:${risk.color}">Bankroll Impact: ${risk.label}</span>
            ${!state.hasTurnedPro && ev.ptoCost > 0 ? `<span class="pto-pill">Deducts ${ev.ptoCost} PTO Day</span>` : ''}
          </div>
          <p class="text-muted" style="margin:0;font-size:12px;">${escapeHTML(ev.fieldSummary)}</p>
          <div>
            <div class="text-muted" style="font-size:11px;text-transform:uppercase;margin-bottom:6px;">
              Payout Structure (Top ${payouts.length} of ${ev.totalPlayers} Paid)
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;">
              ${payoutListHTML}
              ${payouts.length > 6 ? `<div class="text-muted" style="font-size:11px;text-align:center;">… down to #${payouts.length} (${formatMoney(payouts[payouts.length - 1])})</div>` : ''}
            </div>
          </div>
        </div>
      `,
      footerHTML: `
        <button class="btn" id="cancel-reg">Cancel</button>
        <button class="btn btn-gold" id="confirm-reg">Pay ${formatMoney(ev.buyIn)} & Take Your Seat</button>
      `,
      onMount: () => {
        document.getElementById('cancel-reg')?.addEventListener('click', closeModal);
        document.getElementById('confirm-reg')?.addEventListener('click', () => {
          closeModal();
          this.launchEvent(ev, ev.buyIn);
        });
      },
    });
  }

  launchEvent(ev, buyInCents) {
    const state = this.getState();
    if (ev.dayIndex > state.dayIndex) {
      const res = advanceCalendarToDay(state, ev.dayIndex);
      if (res.paydaysCollected > 0) {
        showToast(
          `Collected ${res.paydaysCollected} Day-Job Payday${res.paydaysCollected > 1 ? 's' : ''} (+${formatMoney(res.paydaysCollected * DAY_JOB.biweeklySpareCash)} savings)!`,
          'info'
        );
      }
    }
    if (!state.hasTurnedPro && ev.ptoCost > 0) {
      state.ptoDays = Math.max(0, state.ptoDays - ev.ptoCost);
    }
    state.bankroll -= buyInCents;
    saveCareerState(state);
    this.onStartEvent(ev, buyInCents);
  }

  openTurnProModal() {
    const state = this.getState();
    showModal({
      title: 'Quit Your Day Job & Turn Pro!',
      subtitle: 'You built the bankroll and proved your edge at the tables.',
      gold: true,
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:14px;">
          <p style="margin:0;">
            After grinding weeknights and weekends from a humble <strong>$500</strong> sideline stake,
            you’ve amassed a <strong>${formatMoney(state.bankroll)}</strong> bankroll with
            <strong class="text-green">${formatMoney(state.netPokerProfit, { showSign: true })}</strong> in verified poker profit across
            <strong>${state.stats.eventsPlayed}</strong> events and <strong>${state.stats.handsPlayed.toLocaleString()}</strong> hands!
          </p>
          <div class="event-specs">
            <div class="spec-cell"><span class="spec-k">Bankroll</span><span class="spec-v mono text-gold">${formatMoney(state.bankroll)}</span></div>
            <div class="spec-cell"><span class="spec-k">Poker Profit</span><span class="spec-v mono text-green">${formatMoney(state.netPokerProfit, { showSign: true })}</span></div>
            <div class="spec-cell"><span class="spec-k">Biggest Score</span><span class="spec-v mono">${formatMoney(state.stats.biggestCashout)}</span></div>
          </div>
          <p class="text-muted" style="margin:0;font-size:12px;">
            Once you turn pro, you’ll never need PTO days again—every championship series and nosebleed table on the calendar is wide open.
          </p>
        </div>
      `,
      footerHTML: `
        <button class="btn" id="cancel-pro">Not Yet</button>
        <button class="btn btn-gold" id="confirm-pro">★ Hand In Your Notice & Go Pro!</button>
      `,
      onMount: () => {
        document.getElementById('cancel-pro')?.addEventListener('click', closeModal);
        document.getElementById('confirm-pro')?.addEventListener('click', () => {
          executeTurnPro(state);
          saveCareerState(state);
          closeModal();
          showToast('CONGRATULATIONS! You quit your day job and turned Pro!', 'success', 6000);
          this.render();
        });
      },
    });
  }

  handleExportSave() {
    const state = this.getState();
    const activeSession = loadActiveSession();
    downloadSaveFile(state, activeSession);
  }

  openImportConfirmModal(imported, filename) {
    const cs = imported.careerState;
    const dateInfo = getDateInfo(cs.dayIndex);
    const active = imported.activeSession;

    showModal({
      title: 'Import Career Save?',
      subtitle: escapeHTML(filename),
      bodyHTML: `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <p class="text-muted" style="margin:0;">
            Importing this save will replace your current career progress in this browser.
          </p>
          <div class="event-specs">
            <div class="spec-cell">
              <span class="spec-k">Bankroll</span>
              <span class="spec-v mono text-gold">${formatMoney(cs.bankroll)}</span>
            </div>
            <div class="spec-cell">
              <span class="spec-k">Poker Profit</span>
              <span class="spec-v mono ${cs.netPokerProfit >= 0 ? 'text-green' : 'text-red'}">${formatMoney(cs.netPokerProfit, { showSign: true })}</span>
            </div>
            <div class="spec-cell">
              <span class="spec-k">Date / Events</span>
              <span class="spec-v">${escapeHTML(dateInfo.shortLabel)} • ${cs.stats.eventsPlayed} ev</span>
            </div>
          </div>
          ${
            active
              ? `<div class="badge badge-gold" style="width:fit-content;">Includes active table: ${escapeHTML(active.event.name)} (Hand #${active.table.handNumber || 1})</div>`
              : ''
          }
        </div>
      `,
      footerHTML: `
        <button class="btn" id="cancel-import">Cancel</button>
        <button class="btn btn-primary" id="confirm-import">Load Save</button>
      `,
      onMount: () => {
        document.getElementById('cancel-import')?.addEventListener('click', closeModal);
        document.getElementById('confirm-import')?.addEventListener('click', () => {
          closeModal();
          this.onImportSave(imported);
        });
      },
    });
  }

  openPlayStylesGuide() {
    const cardsHTML = Object.values(ARCHETYPES)
      .map(
        (a) => `
        <div class="read-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="color:${a.color}">${escapeHTML(a.name)}</strong>
            <span class="badge" style="color:${a.color};border:1px solid ${a.color}55;background:${a.color}18;">${escapeHTML(a.category)}</span>
          </div>
          <div style="font-size:12px;color:#cbd5e1;">${escapeHTML(a.description)}</div>
          <div style="font-size:11px;color:var(--gold);">Counter-Strategy: ${escapeHTML(a.exploitTip)}</div>
        </div>
      `
      )
      .join('');

    showModal({
      title: 'Poker Play Styles Field Guide',
      subtitle: 'Different calendar events attract vastly different player pools — adjust your strategy accordingly!',
      bodyHTML: `<div style="display:flex;flex-direction:column;gap:8px;">${cardsHTML}</div>`,
      footerHTML: `<button class="btn btn-primary" id="close-guide">Got It</button>`,
      onMount: () => {
        document.getElementById('close-guide')?.addEventListener('click', closeModal);
      },
    });
  }
}
