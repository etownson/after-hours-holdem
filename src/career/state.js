import { getDateInfo } from './events.js';

/**
 * Career State, Bankroll Accounting, Day-Job Stipend & PTO Economy,
 * Statistics, and "Quit Your Job & Turn Pro" Victory Progression.
 *
 * All money values are integer CENTS ($1.00 = 100).
 */

export const STORAGE_KEY = 'after_hours_holdem_career_v1';
export const ACTIVE_SESSION_KEY = 'after_hours_holdem_active_session_v1';

export const PRO_REQUIREMENTS = {
  targetBankroll: 5000000, // $50,000 bankroll runway
  minPokerProfit: 2500000, // +$25,000 proven profit strictly from poker
  minEventsCompleted: 8,   // Proven consistency across at least 8 events
};

export const DAY_JOB = {
  title: 'Data Operations Analyst',
  biweeklySpareCash: 25000, // $250 disposable hobby money every 2nd Friday
  startingBankroll: 50000,  // $500 initial poker bankroll
  startingSavings: 25000,   // $250 separate personal reserve
  startingPtoDays: 10,      // 10 PTO days available for weekday championship starts
};

/**
 * Format integer cents cleanly into USD, e.g. $1,250 or $42.50.
 */
export function formatMoney(cents, { showSign = false, forceDecimals = false } = {}) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = abs / 100;
  const hasCents = abs % 100 !== 0;
  const formatted = dollars.toLocaleString('en-US', {
    minimumFractionDigits: forceDecimals || hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  });
  if (neg) return `-$${formatted}`;
  if (showSign && abs > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

/**
 * Format chips or cash amounts for the table UI.
 */
export function formatTableAmount(amount, { isCash = false, showBB = false, bigBlind = 1 } = {}) {
  if (showBB && bigBlind > 0) {
    const bbs = amount / bigBlind;
    const text = bbs >= 100 ? Math.round(bbs).toString() : bbs.toFixed(1).replace(/\.0$/, '');
    return `${text} BB`;
  }
  if (isCash) {
    return formatMoney(amount);
  }
  return Math.round(amount).toLocaleString('en-US');
}

export function createInitialCareerState(playerName = 'You') {
  return {
    version: 1,
    playerName,
    dayIndex: 0,
    bankroll: DAY_JOB.startingBankroll,
    personalSavings: DAY_JOB.startingSavings,
    personalDepositsTotal: DAY_JOB.startingBankroll,
    netPokerProfit: 0,
    ptoDays: DAY_JOB.startingPtoDays,
    lastPtoAccrualDay: 0,
    hasTurnedPro: false,
    turnedProOnDay: null,
    completedInstanceKeys: [],
    ledger: [
      {
        id: 'init',
        dayIndex: 0,
        dateLabel: getDateInfo(0).label,
        type: 'deposit',
        title: 'Initial Hobby Poker Bankroll',
        format: 'bankroll',
        buyIn: 0,
        cashOut: DAY_JOB.startingBankroll,
        net: 0,
        bankrollAfter: DAY_JOB.startingBankroll,
        details: 'Set aside from day-job savings to start the sideline grind.',
      },
    ],
    bankrollHistory: [
      {
        dayIndex: 0,
        label: getDateInfo(0).shortLabel,
        bankroll: DAY_JOB.startingBankroll,
        pokerProfit: 0,
      },
    ],
    stats: {
      eventsPlayed: 0,
      handsPlayed: 0,
      vpipHands: 0,
      pfrHands: 0,
      biggestSingleProfit: 0,
      biggestCashout: 0,
      casual: { played: 0, cashed: 0, wins: 0, buyIns: 0, cashOuts: 0 },
      mtt: { played: 0, cashed: 0, wins: 0, finalTables: 0, bestFinish: null, buyIns: 0, cashOuts: 0 },
      cash: { sessions: 0, hands: 0, buyIns: 0, cashOuts: 0, netBB: 0 },
    },
    settings: {
      fourColorDeck: false,
      showBB: false,
      speed: 'normal', // normal | fast | turbo
      soundEnabled: true,
      showArchetypeHints: false,
    },
  };
}

/**
 * Evaluate progress toward quitting the day job and turning pro.
 */
export function getProProgress(state) {
  const bankrollPct = Math.min(100, Math.max(0, (state.bankroll / PRO_REQUIREMENTS.targetBankroll) * 100));
  const profitPct = Math.min(100, Math.max(0, (state.netPokerProfit / PRO_REQUIREMENTS.minPokerProfit) * 100));
  const eventsPct = Math.min(100, Math.max(0, (state.stats.eventsPlayed / PRO_REQUIREMENTS.minEventsCompleted) * 100));

  const meetsBankroll = state.bankroll >= PRO_REQUIREMENTS.targetBankroll;
  const meetsProfit = state.netPokerProfit >= PRO_REQUIREMENTS.minPokerProfit;
  const meetsEvents = state.stats.eventsPlayed >= PRO_REQUIREMENTS.minEventsCompleted;
  const canTurnPro = meetsBankroll && meetsProfit && meetsEvents && !state.hasTurnedPro;

  return {
    bankrollPct,
    profitPct,
    eventsPct,
    meetsBankroll,
    meetsProfit,
    meetsEvents,
    canTurnPro,
  };
}

/**
 * Advance the calendar to `targetDayIndex`, collecting any Day Job paydays
 * and accruing PTO days along the way (unless player already turned pro!).
 */
export function advanceCalendarToDay(state, targetDayIndex) {
  if (targetDayIndex <= state.dayIndex) return { paydaysCollected: 0, ptoEarned: 0 };

  let paydaysCollected = 0;
  let ptoEarned = 0;

  for (let d = state.dayIndex + 1; d <= targetDayIndex; d++) {
    const info = getDateInfo(d);
    if (!state.hasTurnedPro && info.isPayday) {
      state.personalSavings += DAY_JOB.biweeklySpareCash;
      paydaysCollected++;
    }
    if (!state.hasTurnedPro && d - state.lastPtoAccrualDay >= 30) {
      state.ptoDays = Math.min(20, state.ptoDays + 1);
      state.lastPtoAccrualDay = d;
      ptoEarned++;
    }
  }

  state.dayIndex = targetDayIndex;
  return { paydaysCollected, ptoEarned };
}

/**
 * Transfer money from Day Job Personal Savings into Poker Bankroll (or withdraw back).
 */
export function transferFromSavings(state, amountCents) {
  const amt = Math.min(state.personalSavings, Math.max(0, Math.round(amountCents)));
  if (amt <= 0) return false;

  state.personalSavings -= amt;
  state.bankroll += amt;
  state.personalDepositsTotal += amt;

  const info = getDateInfo(state.dayIndex);
  state.ledger.unshift({
    id: `dep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    dayIndex: state.dayIndex,
    dateLabel: info.label,
    type: 'deposit',
    title: 'Day-Job Savings Reload',
    format: 'bankroll',
    buyIn: 0,
    cashOut: amt,
    net: 0,
    bankrollAfter: state.bankroll,
    details: 'Transferred hobby funds from day-job savings into bankroll.',
  });

  state.bankrollHistory.push({
    dayIndex: state.dayIndex,
    label: info.shortLabel,
    bankroll: state.bankroll,
    pokerProfit: state.netPokerProfit,
  });

  return true;
}

/**
 * Record completion of a poker event / cash session and update bankroll, stats & ledger.
 */
export function recordEventResult(state, result) {
  // result: { event, totalBuyIn, cashOut, handsPlayed, vpipHands, pfrHands, place, totalEntrants, isFinalTable, netBB }
  const {
    event,
    totalBuyIn,
    cashOut,
    handsPlayed = 0,
    vpipHands = 0,
    pfrHands = 0,
    place = null,
    totalEntrants = null,
    isFinalTable = false,
    netBB = 0,
  } = result;

  const net = cashOut - totalBuyIn;
  state.bankroll += cashOut;
  state.netPokerProfit += net;

  if (event.instanceKey && !state.completedInstanceKeys.includes(event.instanceKey)) {
    state.completedInstanceKeys.push(event.instanceKey);
  }

  const st = state.stats;
  st.eventsPlayed += 1;
  st.handsPlayed += handsPlayed;
  st.vpipHands += vpipHands;
  st.pfrHands += pfrHands;
  if (net > st.biggestSingleProfit) st.biggestSingleProfit = net;
  if (cashOut > st.biggestCashout) st.biggestCashout = cashOut;

  let details = '';
  if (event.format === 'casual_sng') {
    st.casual.played += 1;
    st.casual.buyIns += totalBuyIn;
    st.casual.cashOuts += cashOut;
    if (cashOut > 0) st.casual.cashed += 1;
    if (place === 1) st.casual.wins += 1;
    details = `Finished #${place} of ${totalEntrants} (${handsPlayed} hands)`;
  } else if (event.format === 'mtt') {
    st.mtt.played += 1;
    st.mtt.buyIns += totalBuyIn;
    st.mtt.cashOuts += cashOut;
    if (cashOut > 0) st.mtt.cashed += 1;
    if (place === 1) st.mtt.wins += 1;
    if (isFinalTable || (place && place <= event.seatsPerTable)) st.mtt.finalTables += 1;
    if (place && (st.mtt.bestFinish === null || place < st.mtt.bestFinish)) {
      st.mtt.bestFinish = place;
    }
    details = `Finished #${place} of ${totalEntrants} (${handsPlayed} hands)`;
  } else {
    st.cash.sessions += 1;
    st.cash.hands += handsPlayed;
    st.cash.buyIns += totalBuyIn;
    st.cash.cashOuts += cashOut;
    st.cash.netBB += netBB;
    details = `${handsPlayed} hands (${netBB >= 0 ? '+' : ''}${netBB.toFixed(1)} BB)`;
  }

  const info = getDateInfo(state.dayIndex);
  state.ledger.unshift({
    id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    dayIndex: state.dayIndex,
    dateLabel: info.label,
    type: 'event',
    title: event.name,
    format: event.format,
    buyIn: totalBuyIn,
    cashOut,
    net,
    place,
    totalEntrants,
    bankrollAfter: state.bankroll,
    details,
  });

  state.bankrollHistory.push({
    dayIndex: state.dayIndex,
    label: info.shortLabel,
    bankroll: state.bankroll,
    pokerProfit: state.netPokerProfit,
  });
}

/**
 * Quit the day job and turn pro!
 */
export function executeTurnPro(state) {
  const prog = getProProgress(state);
  if (!prog.canTurnPro) return false;
  state.hasTurnedPro = true;
  state.turnedProOnDay = state.dayIndex;
  const info = getDateInfo(state.dayIndex);
  state.ledger.unshift({
    id: 'turn_pro',
    dayIndex: state.dayIndex,
    dateLabel: info.label,
    type: 'milestone',
    title: 'Quit Day Job — Turned Pro!',
    format: 'milestone',
    buyIn: 0,
    cashOut: 0,
    net: 0,
    bankrollAfter: state.bankroll,
    details: `Retired from ${DAY_JOB.title} with ${formatMoney(state.bankroll)} bankroll & ${formatMoney(state.netPokerProfit, { showSign: true })} poker profit!`,
  });
  return true;
}

export function saveCareerState(state) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function loadCareerState() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && typeof parsed.bankroll === 'number') {
          return parsed;
        }
      }
    }
  } catch {
    // Fallback to fresh career
  }
  return createInitialCareerState();
}

export function resetCareerState(playerName = 'You') {
  const fresh = createInitialCareerState(playerName);
  saveCareerState(fresh);
  clearActiveSession();
  return fresh;
}

export function saveActiveSession(sessionData) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(sessionData));
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function loadActiveSession() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.event && parsed.table) {
          return parsed;
        }
      }
    }
  } catch {
    // Ignore corrupted active session
  }
  return null;
}

export function clearActiveSession() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
    }
  } catch {
    // Ignore
  }
}

/**
 * Create a portable JSON save file containing career progress and any active table session.
 */
export function exportSaveBundle(careerState, activeSession = null) {
  const payload = {
    app: 'after-hours-holdem',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    careerState,
    activeSession: activeSession || null,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Validate and normalize an imported JSON save file.
 * Returns { careerState, activeSession }.
 */
export function parseImportedSave(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('File is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Save file has an invalid format.');
  }

  let careerRaw = null;
  let activeSession = null;

  if (parsed.app === 'after-hours-holdem' && parsed.careerState) {
    careerRaw = parsed.careerState;
    activeSession = parsed.activeSession || null;
  } else if (parsed.version === 1 && typeof parsed.bankroll === 'number') {
    // Also accept raw careerState JSON
    careerRaw = parsed;
  } else {
    throw new Error('Not a valid After-Hours Hold’em save file.');
  }

  if (
    typeof careerRaw.bankroll !== 'number' ||
    !Number.isFinite(careerRaw.bankroll) ||
    typeof careerRaw.dayIndex !== 'number' ||
    careerRaw.dayIndex < 0
  ) {
    throw new Error('Save file is missing required bankroll or calendar fields.');
  }

  const defaults = createInitialCareerState(careerRaw.playerName || 'You');
  const careerState = {
    ...defaults,
    ...careerRaw,
    version: 1,
    stats: {
      ...defaults.stats,
      ...(careerRaw.stats || {}),
      casual: { ...defaults.stats.casual, ...(careerRaw.stats?.casual || {}) },
      mtt: { ...defaults.stats.mtt, ...(careerRaw.stats?.mtt || {}) },
      cash: { ...defaults.stats.cash, ...(careerRaw.stats?.cash || {}) },
    },
    settings: {
      ...defaults.settings,
      ...(careerRaw.settings || {}),
    },
    ledger: Array.isArray(careerRaw.ledger) ? careerRaw.ledger : defaults.ledger,
    bankrollHistory: Array.isArray(careerRaw.bankrollHistory)
      ? careerRaw.bankrollHistory
      : defaults.bankrollHistory,
    completedInstanceKeys: Array.isArray(careerRaw.completedInstanceKeys)
      ? careerRaw.completedInstanceKeys
      : [],
  };

  if (activeSession) {
    if (
      typeof activeSession !== 'object' ||
      activeSession.version !== 1 ||
      !activeSession.event ||
      !activeSession.table ||
      !Array.isArray(activeSession.table.seats)
    ) {
      throw new Error('Save file contains a corrupted active table session.');
    }
  }

  return { careerState, activeSession };
}
