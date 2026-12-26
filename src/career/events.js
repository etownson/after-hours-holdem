/**
 * Event definitions and deterministic Calendar Schedule Generator.
 *
 * All monetary figures are stored in integer CENTS ($1 = 100 cents)
 * so micro-stakes ($0.25/$0.50) and high-stakes ($10/$25) operate with
 * exact integer arithmetic.
 *
 * Three core event types:
 * 1. casual_sng  - Friendly single-table casual games with fixed buy-in & place-based payouts
 * 2. mtt         - Multi-seat / multi-table tournaments with escalating blinds, balancing & final tables
 * 3. cash        - Sit-in No-Limit cash games (choose buy-in, top-up, leave anytime)
 */

export const FORMAT_META = {
  casual_sng: {
    id: 'casual_sng',
    label: 'Friendly Casual Game',
    shortLabel: 'Casual',
    color: '#10b981',
    description: 'Single-table fixed buy-in game paying out by finishing position.',
  },
  mtt: {
    id: 'mtt',
    label: 'Multi-Table Tournament',
    shortLabel: 'MTT',
    color: '#f59e0b',
    description: 'Multi-table tournament with rising blinds, antes, bubble pressure, and huge top prizes.',
  },
  cash: {
    id: 'cash',
    label: 'Sit-In Cash Game',
    shortLabel: 'Cash',
    color: '#38bdf8',
    description: 'Flexible No-Limit cash table. Pick your stack, top up, or cash out whenever you want.',
  },
};

export const BLIND_STRUCTURES = {
  casual: [
    { sb: 10, bb: 20, ante: 0 },
    { sb: 15, bb: 30, ante: 0 },
    { sb: 25, bb: 50, ante: 0 },
    { sb: 40, bb: 80, ante: 10 },
    { sb: 60, bb: 120, ante: 15 },
    { sb: 100, bb: 200, ante: 25 },
    { sb: 150, bb: 300, ante: 40 },
    { sb: 250, bb: 500, ante: 50 },
    { sb: 400, bb: 800, ante: 100 },
    { sb: 600, bb: 1200, ante: 150 },
    { sb: 1000, bb: 2000, ante: 250 },
  ],
  standard: [
    { sb: 25, bb: 50, ante: 0 },
    { sb: 50, bb: 100, ante: 0 },
    { sb: 75, bb: 150, ante: 15 },
    { sb: 100, bb: 200, ante: 25 },
    { sb: 150, bb: 300, ante: 40 },
    { sb: 200, bb: 400, ante: 50 },
    { sb: 300, bb: 600, ante: 75 },
    { sb: 500, bb: 1000, ante: 125 },
    { sb: 750, bb: 1500, ante: 200 },
    { sb: 1000, bb: 2000, ante: 250 },
    { sb: 1500, bb: 3000, ante: 400 },
    { sb: 2500, bb: 5000, ante: 600 },
    { sb: 4000, bb: 8000, ante: 1000 },
    { sb: 6000, bb: 12000, ante: 1500 },
  ],
  deep: [
    { sb: 25, bb: 50, ante: 0 },
    { sb: 50, bb: 100, ante: 0 },
    { sb: 75, bb: 150, ante: 0 },
    { sb: 100, bb: 200, ante: 25 },
    { sb: 150, bb: 300, ante: 40 },
    { sb: 200, bb: 400, ante: 50 },
    { sb: 300, bb: 600, ante: 75 },
    { sb: 400, bb: 800, ante: 100 },
    { sb: 600, bb: 1200, ante: 150 },
    { sb: 800, bb: 1600, ante: 200 },
    { sb: 1200, bb: 2400, ante: 300 },
    { sb: 2000, bb: 4000, ante: 500 },
    { sb: 3000, bb: 6000, ante: 750 },
    { sb: 5000, bb: 10000, ante: 1250 },
    { sb: 8000, bb: 16000, ante: 2000 },
  ],
};

/**
 * Master catalog of events across all stakes, formats, and difficulty levels.
 */
export const EVENT_CATALOG = {
  // =========================================================================
  // 1. FRIENDLY SINGLE-SEAT CASUAL GAMES (Fixed Buy-In, Finish-Based Payout)
  // =========================================================================
  kitchen_table: {
    id: 'kitchen_table',
    name: 'Kitchen Table Home Game',
    venue: 'Dave’s Dining Room',
    format: 'casual_sng',
    buyIn: 2000, // $20
    seatsPerTable: 6,
    totalPlayers: 6,
    startingStack: 1500,
    handsPerLevel: 8,
    blindStructure: 'casual',
    payoutSplits: [0.65, 0.35],
    difficulty: 1,
    difficultyLabel: 'Casual',
    nameTier: 'casual',
    feltTheme: 'home',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Friendly calling stations, limpers & occasional wild gamblers.',
    archetypeWeights: {
      calling_station: 38,
      trappy_limper: 22,
      nit: 18,
      maniac: 14,
      abc_reg: 8,
    },
  },

  basement_sng: {
    id: 'basement_sng',
    name: 'Neighborhood Basement SNG',
    venue: 'Maple Street Rec Room',
    format: 'casual_sng',
    buyIn: 5000, // $50
    seatsPerTable: 8,
    totalPlayers: 8,
    startingStack: 2000,
    handsPerLevel: 9,
    blindStructure: 'casual',
    payoutSplits: [0.50, 0.30, 0.20],
    difficulty: 2,
    difficultyLabel: 'Soft-Mixed',
    nameTier: 'casual',
    feltTheme: 'home',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Neighborhood regulars: mix of calling stations, trappers & ABC players.',
    archetypeWeights: {
      calling_station: 30,
      abc_reg: 24,
      trappy_limper: 20,
      nit: 14,
      maniac: 12,
    },
  },

  pub_league_table: {
    id: 'pub_league_table',
    name: 'Local Pub League Table',
    venue: 'The Brass Rail Tavern',
    format: 'casual_sng',
    buyIn: 10000, // $100
    seatsPerTable: 9,
    totalPlayers: 9,
    startingStack: 3000,
    handsPerLevel: 10,
    blindStructure: 'standard',
    payoutSplits: [0.50, 0.30, 0.20],
    difficulty: 3,
    difficultyLabel: 'Moderate',
    nameTier: 'cardroom',
    feltTheme: 'emerald',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Competitive league regulars with solid TAGs, trappers & some loose locals.',
    archetypeWeights: {
      abc_reg: 28,
      calling_station: 18,
      trappy_limper: 18,
      tag: 16,
      nit: 10,
      lag: 10,
    },
  },

  private_lounge_sng: {
    id: 'private_lounge_sng',
    name: 'Private Lounge Invitational',
    venue: 'Velvet Room Upstairs',
    format: 'casual_sng',
    buyIn: 25000, // $250
    seatsPerTable: 6,
    totalPlayers: 6,
    startingStack: 4000,
    handsPerLevel: 10,
    blindStructure: 'standard',
    payoutSplits: [0.65, 0.35],
    difficulty: 4,
    difficultyLabel: 'Tough',
    nameTier: 'pro',
    feltTheme: 'vip',
    ptoCost: 0,
    timeSlot: 'Late Night',
    fieldSummary: 'High-action private table: wealthy VIP whales hunted by sharp TAGs & LAGs.',
    archetypeWeights: {
      vip_whale: 22,
      tag: 24,
      lag: 22,
      trappy_limper: 16,
      icm_shark: 16,
    },
  },

  // =========================================================================
  // 2. MULTI-SEAT / MULTI-TABLE TOURNAMENTS (MTTs)
  // =========================================================================
  bar_league_mtt: {
    id: 'bar_league_mtt',
    name: 'Bar League Freezeout',
    venue: 'Downtown Social Club',
    format: 'mtt',
    buyIn: 4000, // $40
    seatsPerTable: 9,
    totalPlayers: 27, // 3 tables
    paidPlaces: 5,
    startingStack: 3000,
    handsPerLevel: 9,
    blindStructure: 'standard',
    difficulty: 2,
    difficultyLabel: 'Soft Field',
    nameTier: 'casual',
    feltTheme: 'emerald',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: '3-table recreational freezeout loaded with limpers, stations & nits.',
    archetypeWeights: {
      calling_station: 32,
      nit: 20,
      trappy_limper: 18,
      abc_reg: 18,
      maniac: 12,
    },
  },

  turbo_mini_mtt: {
    id: 'turbo_mini_mtt',
    name: 'Cardroom 6-Max Turbo',
    venue: 'Riverside Poker Club',
    format: 'mtt',
    buyIn: 8000, // $80
    seatsPerTable: 6,
    totalPlayers: 36, // 6 tables
    paidPlaces: 6,
    startingStack: 2500,
    handsPerLevel: 6,
    blindStructure: 'standard',
    difficulty: 3,
    difficultyLabel: 'Fast / Push-Fold',
    nameTier: 'cardroom',
    feltTheme: 'emerald',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Rapid blind escalations reward sharp short-stack push/fold discipline.',
    archetypeWeights: {
      short_stack_ninja: 28,
      abc_reg: 22,
      lag: 18,
      calling_station: 16,
      tag: 16,
    },
  },

  weekend_deepstack_mtt: {
    id: 'weekend_deepstack_mtt',
    name: 'Casino Weekend Deepstack',
    venue: 'Grand Harbor Casino',
    format: 'mtt',
    buyIn: 15000, // $150
    seatsPerTable: 9,
    totalPlayers: 54, // 6 tables
    paidPlaces: 9,
    startingStack: 5000,
    handsPerLevel: 11,
    blindStructure: 'deep',
    difficulty: 3,
    difficultyLabel: 'Moderate',
    nameTier: 'cardroom',
    feltTheme: 'championship',
    ptoCost: 0,
    timeSlot: 'Weekend',
    fieldSummary: 'Deep starting stacks with balanced weekend grinders and casino regulars.',
    archetypeWeights: {
      abc_reg: 24,
      tag: 22,
      nit: 15,
      short_stack_ninja: 15,
      lag: 12,
      calling_station: 12,
    },
  },

  sunday_regional_mtt: {
    id: 'sunday_regional_mtt',
    name: 'Sunday Regional Classic',
    venue: 'Grand Harbor Ballroom',
    format: 'mtt',
    buyIn: 35000, // $350
    seatsPerTable: 9,
    totalPlayers: 90, // 10 tables
    paidPlaces: 12,
    startingStack: 6000,
    handsPerLevel: 11,
    blindStructure: 'deep',
    difficulty: 4,
    difficultyLabel: 'Tough',
    nameTier: 'pro',
    feltTheme: 'championship',
    ptoCost: 0,
    timeSlot: 'Sunday',
    fieldSummary: '10-table regional showdown packed with TAGs, LAGs, ninjas & rising sharks.',
    archetypeWeights: {
      tag: 28,
      lag: 22,
      short_stack_ninja: 18,
      icm_shark: 14,
      abc_reg: 12,
      vip_whale: 6,
    },
  },

  state_championship_mtt: {
    id: 'state_championship_mtt',
    name: 'State Championship Series',
    venue: 'Metropolis Convention Poker Arena',
    format: 'mtt',
    buyIn: 80000, // $800
    seatsPerTable: 9,
    totalPlayers: 180, // 20 tables
    paidPlaces: 20,
    startingStack: 8000,
    handsPerLevel: 12,
    blindStructure: 'deep',
    difficulty: 5,
    difficultyLabel: 'Very Tough',
    nameTier: 'pro',
    feltTheme: 'championship',
    ptoCost: 1, // Uses 1 PTO day on weekday starts (0 on weekend)
    timeSlot: 'Multi-Day',
    fieldSummary: '20-table flagship event. Fierce ICM sharks, disciplined TAGs & fearless LAGs.',
    archetypeWeights: {
      icm_shark: 28,
      tag: 26,
      lag: 22,
      short_stack_ninja: 16,
      vip_whale: 8,
    },
  },

  high_roller_circuit_mtt: {
    id: 'high_roller_circuit_mtt',
    name: 'High Roller Circuit Main Event',
    venue: 'Crown Royal Poker Theater',
    format: 'mtt',
    buyIn: 250000, // $2,500
    seatsPerTable: 9,
    totalPlayers: 270, // 30 tables
    paidPlaces: 27,
    startingStack: 10000,
    handsPerLevel: 13,
    blindStructure: 'deep',
    difficulty: 5,
    difficultyLabel: 'Pro Circuit',
    nameTier: 'pro',
    feltTheme: 'vip',
    ptoCost: 1,
    timeSlot: 'Championship',
    fieldSummary: '30-table tour event with life-changing top payouts. Dominated by touring sharks.',
    archetypeWeights: {
      icm_shark: 38,
      lag: 24,
      tag: 20,
      short_stack_ninja: 10,
      vip_whale: 8,
    },
  },

  // =========================================================================
  // 3. SIT-IN GAMES (No-Limit Cash Games)
  // =========================================================================
  cash_micro_home: {
    id: 'cash_micro_home',
    name: '$0.25 / $0.50 Micro Home Cash',
    venue: 'Garage Poker Den',
    format: 'cash',
    smallBlind: 25,
    bigBlind: 50,
    chipUnit: 25,
    minBuyIn: 2000, // $20 (40 BB)
    maxBuyIn: 5000, // $50 (100 BB)
    defaultBuyIn: 4000, // $40
    seatsPerTable: 6,
    rakePercent: 0,
    rakeCap: 0,
    difficulty: 1,
    difficultyLabel: 'Soft',
    nameTier: 'casual',
    feltTheme: 'home',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Rake-free friendly micro table. Loose callers and splashy action.',
    archetypeWeights: {
      calling_station: 40,
      trappy_limper: 22,
      maniac: 18,
      nit: 12,
      abc_reg: 8,
    },
  },

  cash_1_2_cardroom: {
    id: 'cash_1_2_cardroom',
    name: '$1 / $2 Cardroom Low Stakes',
    venue: 'Riverside Poker Club',
    format: 'cash',
    smallBlind: 100,
    bigBlind: 200,
    chipUnit: 100,
    minBuyIn: 8000, // $80 (40 BB)
    maxBuyIn: 20000, // $200 (100 BB)
    defaultBuyIn: 15000, // $150
    seatsPerTable: 9,
    rakePercent: 0.05,
    rakeCap: 400, // $4 cap
    difficulty: 2,
    difficultyLabel: 'Recreational',
    nameTier: 'cardroom',
    feltTheme: 'emerald',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Classic 9-handed cardroom grind: limpers, stations, nits & ABC regs.',
    archetypeWeights: {
      calling_station: 26,
      abc_reg: 26,
      nit: 20,
      trappy_limper: 16,
      maniac: 12,
    },
  },

  cash_2_5_casino: {
    id: 'cash_2_5_casino',
    name: '$2 / $5 Casino Mid-Stakes',
    venue: 'Grand Harbor Poker Room',
    format: 'cash',
    smallBlind: 200,
    bigBlind: 500,
    chipUnit: 100,
    minBuyIn: 20000, // $200 (40 BB)
    maxBuyIn: 50000, // $500 (100 BB)
    defaultBuyIn: 40000, // $400
    seatsPerTable: 6,
    rakePercent: 0.05,
    rakeCap: 500, // $5 cap
    difficulty: 3,
    difficultyLabel: 'Grinders',
    nameTier: 'cardroom',
    feltTheme: 'emerald',
    ptoCost: 0,
    timeSlot: 'Evening',
    fieldSummary: 'Serious 6-max mid-stakes action: strong TAGs/LAGs plus an occasional whale.',
    archetypeWeights: {
      tag: 30,
      abc_reg: 22,
      lag: 20,
      nit: 12,
      vip_whale: 10,
      trappy_limper: 6,
    },
  },

  cash_5_10_executive: {
    id: 'cash_5_10_executive',
    name: '$5 / $10 Executive Cash Table',
    venue: 'Grand Harbor High Limit',
    format: 'cash',
    smallBlind: 500,
    bigBlind: 1000,
    chipUnit: 500,
    minBuyIn: 50000, // $500 (50 BB)
    maxBuyIn: 150000, // $1,500 (150 BB)
    defaultBuyIn: 100000, // $1,000
    seatsPerTable: 6,
    rakePercent: 0.05,
    rakeCap: 600, // $6 cap
    difficulty: 4,
    difficultyLabel: 'Tough + Whales',
    nameTier: 'pro',
    feltTheme: 'vip',
    ptoCost: 0,
    timeSlot: 'Weekend Night',
    fieldSummary: 'Deep-stacked sharks and LAGs competing for lucrative seats beside VIP whales.',
    archetypeWeights: {
      icm_shark: 24,
      lag: 26,
      tag: 22,
      vip_whale: 18,
      maniac: 10,
    },
  },

  cash_10_25_nosebleed: {
    id: 'cash_10_25_nosebleed',
    name: '$10 / $25 VIP Nosebleed Room',
    venue: 'Crown Royal Salon Privé',
    format: 'cash',
    smallBlind: 1000,
    bigBlind: 2500,
    chipUnit: 500,
    minBuyIn: 150000, // $1,500 (60 BB)
    maxBuyIn: 300000, // $3,000 (120 BB)
    defaultBuyIn: 250000, // $2,500
    seatsPerTable: 6,
    rakePercent: 0.05,
    rakeCap: 800, // $8 cap
    difficulty: 5,
    difficultyLabel: 'Elite VIP',
    nameTier: 'pro',
    feltTheme: 'vip',
    ptoCost: 0,
    timeSlot: 'Special Night',
    fieldSummary: 'Massive swings! Touring pros and high-rolling VIP whales battling for stacks.',
    archetypeWeights: {
      icm_shark: 34,
      lag: 26,
      vip_whale: 22,
      maniac: 10,
      tag: 8,
    },
  },
};

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

// Calendar starts on Monday, Jan 5, 2026
const BASE_DATE_UTC = Date.UTC(2026, 0, 5);

/**
 * Convert a 0-based career dayIndex into human-friendly calendar date info.
 */
export function getDateInfo(dayIndex) {
  const d = new Date(BASE_DATE_UTC + dayIndex * 86400000);
  const dow = dayIndex % 7; // 0=Mon .. 6=Sun
  const weekNum = Math.floor(dayIndex / 7) + 1;
  const isWeekend = dow >= 5;
  const isPayday = dow === 4 && weekNum % 2 === 1; // Every other Friday (Week 1, 3, 5...)

  return {
    dayIndex,
    weekNum,
    dow,
    dayName: DAY_NAMES[dow],
    monthName: MONTH_NAMES[d.getUTCMonth()],
    dayOfMonth: d.getUTCDate(),
    year: d.getUTCFullYear(),
    label: `${DAY_NAMES[dow]}, ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`,
    shortLabel: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`,
    isWeekend,
    isPayday,
  };
}

/**
 * Generate the deterministic schedule of available events for a given dayIndex.
 * Every day offers a thoughtful menu of events appropriate to a hobbyist's weeknight/weekend calendar.
 */
export function getScheduleForDay(dayIndex) {
  const info = getDateInfo(dayIndex);
  const { dow, weekNum } = info;
  const eventIds = [];

  if (dow === 0) {
    // Monday: Chill weeknight micro/low options
    eventIds.push('cash_micro_home', 'cash_1_2_cardroom', 'kitchen_table');
    if (weekNum % 2 === 0) eventIds.push('bar_league_mtt');
  } else if (dow === 1) {
    // Tuesday: Basement SNG + Cardroom cash + Turbo
    eventIds.push('basement_sng', 'cash_1_2_cardroom', 'turbo_mini_mtt');
    if (weekNum % 2 === 1) eventIds.push('cash_2_5_casino');
  } else if (dow === 2) {
    // Wednesday: Mid-week cash & Bar League
    eventIds.push('cash_micro_home', 'bar_league_mtt', 'cash_2_5_casino');
    if (weekNum % 3 === 0) eventIds.push('private_lounge_sng');
  } else if (dow === 3) {
    // Thursday: Pub League night + Turbo + Cash
    eventIds.push('pub_league_table', 'cash_1_2_cardroom', 'cash_2_5_casino');
    if (weekNum % 2 === 0) eventIds.push('turbo_mini_mtt');
  } else if (dow === 4) {
    // Friday: Payday vibes! Home games, Mid/High cash, occasional State Championship Day 1 (PTO)
    eventIds.push('kitchen_table', 'basement_sng', 'cash_2_5_casino', 'cash_5_10_executive');
    if (weekNum % 4 === 2) {
      eventIds.push('state_championship_mtt');
    }
    if (weekNum % 6 === 4) {
      eventIds.push('high_roller_circuit_mtt');
    }
  } else if (dow === 5) {
    // Saturday: Big poker night — Weekend Deepstack, Executive/VIP Cash, Private Lounge
    eventIds.push('kitchen_table', 'weekend_deepstack_mtt', 'cash_1_2_cardroom', 'cash_5_10_executive');
    if (weekNum % 2 === 0) eventIds.push('private_lounge_sng');
    if (weekNum % 3 === 0) eventIds.push('cash_10_25_nosebleed');
  } else if (dow === 6) {
    // Sunday: Tournament Day! Sunday Regional Classic, Pub League, Bar League, Cash
    eventIds.push('pub_league_table', 'bar_league_mtt', 'sunday_regional_mtt', 'cash_2_5_casino');
    if (weekNum % 4 === 0) {
      // Weekend start for State Championship (no PTO required on Sunday!)
      eventIds.push('state_championship_mtt');
    }
    if (weekNum % 8 === 0) {
      eventIds.push('high_roller_circuit_mtt');
    }
  }

  return eventIds.map((id) => {
    const base = EVENT_CATALOG[id];
    // PTO only needed for Multi-Day/Championship events starting on a weekday (Mon-Fri)
    const ptoCost = info.isWeekend ? 0 : base.ptoCost || 0;
    return {
      ...base,
      instanceKey: `${dayIndex}:${id}`,
      dayIndex,
      ptoCost,
      dateLabel: info.label,
    };
  });
}

/**
 * Compute Bankroll Management Risk assessment for a buy-in relative to current bankroll.
 */
export function assessBankrollRisk(buyInCents, bankrollCents) {
  if (bankrollCents < buyInCents) {
    return {
      level: 'unaffordable',
      label: 'Insufficient BR',
      color: '#64748b',
      pct: 100,
    };
  }
  const pct = (buyInCents / Math.max(1, bankrollCents)) * 100;
  if (pct <= 5) {
    return { level: 'safe', label: `Safe (${pct.toFixed(1)}% BR)`, color: '#10b981', pct };
  }
  if (pct <= 15) {
    return { level: 'moderate', label: `Shot-Take (${pct.toFixed(0)}% BR)`, color: '#f59e0b', pct };
  }
  if (pct <= 35) {
    return { level: 'risky', label: `High Risk (${pct.toFixed(0)}% BR)`, color: '#fb923c', pct };
  }
  return { level: 'danger', label: `Aggressive (${pct.toFixed(0)}% BR)`, color: '#ef4444', pct };
}
