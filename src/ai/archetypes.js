/**
 * 10 distinct No-Limit Texas Hold'em play styles (archetypes).
 * Each archetype defines strategic parameters that shape preflop ranges,
 * positional awareness, 3-betting, c-betting, bluff frequency, slowplaying,
 * sizing habits, tilt susceptibility, short-stack push/fold skill, and ICM pressure.
 */

export const ARCHETYPES = {
  calling_station: {
    id: 'calling_station',
    name: 'Calling Station',
    shortTag: 'Station',
    category: 'Loose-Passive',
    color: '#38bdf8',
    skillRating: 0.32,
    description: 'Plays way too many hands and hates folding any pair or draw. Rarely raises without a monster.',
    exploitTip: 'Value bet relentlessly with top/middle pair; avoid bluffing.',
    // Strategic parameters (0..1 scale unless noted)
    preflopLooseness: 0.80,   // higher = plays more hands (lower strength threshold)
    preflopAggression: 0.16,  // probability of raising vs limping/calling playable hands
    threeBetFreq: 0.04,
    limpFreq: 0.72,
    positionAware: 0.15,
    postflopAggression: 0.18,
    cbetFreq: 0.28,
    bluffFreq: 0.05,
    callDownStickiness: 0.88, // how wide they call postflop bets
    slowplayFreq: 0.15,
    trapCheckRaiseFreq: 0.04,
    sizingStyle: 'small',     // small | standard | large | erratic | polarized
    tiltSensitivity: 0.35,
    icmAwareness: 0.10,
    pushFoldSkill: 0.25,
    quips: {
      win: ['Had to see the river!', 'Never fold a pair!', 'I knew it was coming!'],
      call: ['Gotta keep you honest.', 'Too cheap to fold.', 'Let’s see one more.'],
      bigPot: ['I have a feeling about this one.', 'You might be bluffing!'],
      bust: ['Ugh, missed my gutshot.', 'Good game folks, next time!'],
    },
  },

  nit: {
    id: 'nit',
    name: 'Table Nit',
    shortTag: 'Nit',
    category: 'Tight-Passive',
    color: '#94a3b8',
    skillRating: 0.45,
    description: 'Waits patiently for premium hands. Folds blinds easily and shuts down quickly facing aggression.',
    exploitTip: 'Steal their blinds relentlessly; respect their big raises.',
    preflopLooseness: 0.28,
    preflopAggression: 0.58,
    threeBetFreq: 0.10,
    limpFreq: 0.22,
    positionAware: 0.45,
    postflopAggression: 0.36,
    cbetFreq: 0.52,
    bluffFreq: 0.04,
    callDownStickiness: 0.24,
    slowplayFreq: 0.12,
    trapCheckRaiseFreq: 0.05,
    sizingStyle: 'standard',
    tiltSensitivity: 0.10,
    icmAwareness: 0.55,
    pushFoldSkill: 0.40,
    quips: {
      win: ['Patience pays.', 'Can’t beat the nuts.', 'Solid hand.'],
      fold: ['Too rich for my blood.', 'Not worth the variance.', 'You can have it.'],
      bigPot: ['I only play the good ones.', 'Finally caught a hand.'],
      bust: ['Unbelievable cooler.', 'Aces cracked again...'],
    },
  },

  abc_reg: {
    id: 'abc_reg',
    name: 'ABC Regular',
    shortTag: 'ABC Reg',
    category: 'Fit-or-Fold',
    color: '#2dd4bf',
    skillRating: 0.58,
    description: 'Textbooks preflop opens and frequent flop c-bets, but slows down honestly without a strong hand.',
    exploitTip: 'Float their flop c-bets in position and attack checked turns.',
    preflopLooseness: 0.40,
    preflopAggression: 0.72,
    threeBetFreq: 0.16,
    limpFreq: 0.08,
    positionAware: 0.62,
    postflopAggression: 0.52,
    cbetFreq: 0.76,
    bluffFreq: 0.14,
    callDownStickiness: 0.42,
    slowplayFreq: 0.10,
    trapCheckRaiseFreq: 0.08,
    sizingStyle: 'standard',
    tiltSensitivity: 0.25,
    icmAwareness: 0.50,
    pushFoldSkill: 0.58,
    quips: {
      win: ['Standard line.', 'Nice hand.', 'Just playing the odds.'],
      bigPot: ['Put you on a draw.', 'Had to protect my hand.'],
      bust: ['Variance got me tonight.', 'GG everyone.'],
    },
  },

  tag: {
    id: 'tag',
    name: 'TAG Grinder',
    shortTag: 'TAG',
    category: 'Tight-Aggressive',
    color: '#22c55e',
    skillRating: 0.76,
    description: 'Disciplined hand selection combined with sharp aggression in position and balanced value bets.',
    exploitTip: 'Apply pressure when their range is capped; avoid paying off big rivers.',
    preflopLooseness: 0.45,
    preflopAggression: 0.90,
    threeBetFreq: 0.34,
    limpFreq: 0.03,
    positionAware: 0.84,
    postflopAggression: 0.68,
    cbetFreq: 0.68,
    bluffFreq: 0.24,
    callDownStickiness: 0.50,
    slowplayFreq: 0.16,
    trapCheckRaiseFreq: 0.14,
    sizingStyle: 'standard',
    tiltSensitivity: 0.15,
    icmAwareness: 0.75,
    pushFoldSkill: 0.78,
    quips: {
      win: ['Good spot.', 'Nice pot.', 'Right on schedule.'],
      bigPot: ['Let’s put it to the test.', 'Tough spot for you.'],
      bust: ['Got it in good, can’t complain.', 'Well played.'],
    },
  },

  lag: {
    id: 'lag',
    name: 'LAG Crusher',
    shortTag: 'LAG',
    category: 'Loose-Aggressive',
    color: '#f59e0b',
    skillRating: 0.82,
    description: 'Opens wide, 3-bets relentlessly in position, barrels draws and scary runouts to force tough folds.',
    exploitTip: 'Trap with top-of-range hands and call down lighter on bricked boards.',
    preflopLooseness: 0.56,
    preflopAggression: 0.90,
    threeBetFreq: 0.44,
    limpFreq: 0.03,
    positionAware: 0.90,
    postflopAggression: 0.82,
    cbetFreq: 0.78,
    bluffFreq: 0.42,
    callDownStickiness: 0.54,
    slowplayFreq: 0.14,
    trapCheckRaiseFreq: 0.24,
    sizingStyle: 'large',
    tiltSensitivity: 0.28,
    icmAwareness: 0.80,
    pushFoldSkill: 0.82,
    quips: {
      win: ['Pressure bursts pipes.', 'Can’t call me down with that!', 'Ship the chips!'],
      bigPot: ['All the heat right here.', 'How much do you like your pair?'],
      bust: ['Live by the sword...', 'Respect the call.'],
    },
  },

  maniac: {
    id: 'maniac',
    name: 'Action Maniac',
    shortTag: 'Maniac',
    category: 'Hyper-Aggressive',
    color: '#ef4444',
    skillRating: 0.42,
    description: 'Thrives on chaos. Overbets pots, blasts air and gutshots, 4-bets wide, and creates massive swings.',
    exploitTip: 'Tighten your value range, let them bluff off their stack, and call down.',
    preflopLooseness: 0.86,
    preflopAggression: 0.82,
    threeBetFreq: 0.56,
    limpFreq: 0.10,
    positionAware: 0.20,
    postflopAggression: 0.92,
    cbetFreq: 0.88,
    bluffFreq: 0.62,
    callDownStickiness: 0.70,
    slowplayFreq: 0.05,
    trapCheckRaiseFreq: 0.28,
    sizingStyle: 'large',
    tiltSensitivity: 0.75,
    icmAwareness: 0.08,
    pushFoldSkill: 0.40,
    quips: {
      win: ['Gamble!!', 'No guts, no glory!', 'Didn’t even look at my cards!'],
      bigPot: ['Let’s play for stacks!', 'Put ’em in the middle!'],
      bust: ['Reload! Where’s the ATM?', 'Worth a shot!'],
    },
  },

  vip_whale: {
    id: 'vip_whale',
    name: 'VIP Whale',
    shortTag: 'Whale',
    category: 'Splashy Rec',
    color: '#c084fc',
    skillRating: 0.28,
    description: 'Deep pockets, huge heart for action. Plays nearly any two suited or connected cards with erratic sizing.',
    exploitTip: 'Isolate them in position with strong hands and size up hugely for value.',
    preflopLooseness: 0.90,
    preflopAggression: 0.42,
    threeBetFreq: 0.24,
    limpFreq: 0.52,
    positionAware: 0.12,
    postflopAggression: 0.54,
    cbetFreq: 0.58,
    bluffFreq: 0.34,
    callDownStickiness: 0.82,
    slowplayFreq: 0.12,
    trapCheckRaiseFreq: 0.12,
    sizingStyle: 'erratic',
    tiltSensitivity: 0.82,
    icmAwareness: 0.05,
    pushFoldSkill: 0.20,
    quips: {
      win: ['Drinks on me!', 'My lucky hand never misses!', 'Love this game!'],
      bigPot: ['It’s only money, let’s spin it!', 'Two suited, can’t fold!'],
      bust: ['Dealer, another stack please!', 'Haha, nice catch!'],
    },
  },

  short_stack_ninja: {
    id: 'short_stack_ninja',
    name: 'Short-Stack Ninja',
    shortTag: 'Ninja',
    category: 'Push/Fold Pro',
    color: '#fb923c',
    skillRating: 0.74,
    description: 'Tournament specialist. Conserves chips deep, then shoves and re-shoves fearlessly under 18 BB.',
    exploitTip: 'Respect early-position shoves; widen your calls vs Button/SB jams.',
    preflopLooseness: 0.42,
    preflopAggression: 0.88,
    threeBetFreq: 0.34,
    limpFreq: 0.02,
    positionAware: 0.86,
    postflopAggression: 0.64,
    cbetFreq: 0.65,
    bluffFreq: 0.20,
    callDownStickiness: 0.46,
    slowplayFreq: 0.10,
    trapCheckRaiseFreq: 0.12,
    sizingStyle: 'standard',
    tiltSensitivity: 0.12,
    icmAwareness: 0.85,
    pushFoldSkill: 0.96,
    quips: {
      win: ['Math checks out.', 'Double up time!', 'Gotta win your flips.'],
      bigPot: ['All-in, your move.', 'Spot is too good to pass up.'],
      bust: ['Lost the flip, GG.', 'Standard jam, unlucky runout.'],
    },
  },

  icm_shark: {
    id: 'icm_shark',
    name: 'Pro Shark',
    shortTag: 'Shark',
    category: 'Balanced / ICM',
    color: '#eab308',
    skillRating: 0.94,
    description: 'Elite grinder. Uses polarized river sizing with blockers, crushes tournament bubbles, and traps aggressively.',
    exploitTip: 'Avoid marginal out-of-position pots; hunt softer seats at the table.',
    preflopLooseness: 0.54,
    preflopAggression: 0.92,
    threeBetFreq: 0.42,
    limpFreq: 0.02,
    positionAware: 0.96,
    postflopAggression: 0.78,
    cbetFreq: 0.66,
    bluffFreq: 0.32,
    callDownStickiness: 0.58,
    slowplayFreq: 0.24,
    trapCheckRaiseFreq: 0.26,
    sizingStyle: 'polarized',
    tiltSensitivity: 0.05,
    icmAwareness: 0.96,
    pushFoldSkill: 0.94,
    quips: {
      win: ['Clean runout.', 'Nice hand.', 'Got max value there.'],
      bigPot: ['Put you in the blender.', 'Tough river decision.'],
      bust: ['GG, see you at the next stop.', 'Well played.'],
    },
  },

  trappy_limper: {
    id: 'trappy_limper',
    name: 'Trappy Slowplayer',
    shortTag: 'Trapper',
    category: 'Sneaky Passive',
    color: '#ec4899',
    skillRating: 0.54,
    description: 'Loves limping big hands preflop and checking monsters on dry boards before unleashing huge late-street raises.',
    exploitTip: 'Take free cards with draws and beware sudden turn/river check-raises.',
    preflopLooseness: 0.56,
    preflopAggression: 0.30,
    threeBetFreq: 0.14,
    limpFreq: 0.64,
    positionAware: 0.42,
    postflopAggression: 0.46,
    cbetFreq: 0.36,
    bluffFreq: 0.12,
    callDownStickiness: 0.60,
    slowplayFreq: 0.68,
    trapCheckRaiseFreq: 0.52,
    sizingStyle: 'polarized',
    tiltSensitivity: 0.30,
    icmAwareness: 0.40,
    pushFoldSkill: 0.45,
    quips: {
      win: ['Walked right into it!', 'Slow and steady.', 'Springing the trap!'],
      bigPot: ['Gotcha!', 'Surprise!'],
      bust: ['Slowplayed myself to death...', 'Should’ve bet the flop.'],
    },
  },
};

export const ARCHETYPE_IDS = Object.keys(ARCHETYPES);

/**
 * Pool of colorful, realistic opponent names categorized gently by venue vibe.
 */
const NAME_POOL = {
  casual: [
    'Uncle Dave', 'Brenda K.', 'Mikey B.', 'Coach Ray', 'Tessa', 'Big Sal',
    'Raj Patel', 'Jenna', 'Smooth Ed', 'Lori M.', 'Carlos', 'Greg "G-Man"',
    'Sammy', 'Nadia', 'Patty', 'Devin', 'Artie', 'Hannah W.',
  ],
  cardroom: [
    'Marcus V.', 'Elena R.', 'Vinnie', 'Derek T.', 'Chloe S.', 'Omar',
    'Phil "Check"', 'Sonia', 'Benny L.', 'Kendra', 'Trevor', 'Yuki',
    'Garrett', 'Dante', 'Maya Lin', 'Rico', 'Shane', 'Tanya',
  ],
  pro: [
    'Viktor K.', 'Sienna Park', 'Julian Vance', 'Mikhail', 'Aria Chen',
    'Liam O’Connor', 'Nora Lindqvist', 'Devon Brooks', 'Mateo Cruz',
    'Claire Beaumont', 'Hector Silva', 'Zane Mercer', 'Kira Sato', 'Dominic Fox',
    'Bram Vermeer', 'Ronan Hale', 'Isabel Vega', 'Owen Sterling',
  ],
};

/**
 * Pick a unique opponent name suitable for venue tier.
 */
export function pickOpponentName(tier = 'cardroom', usedNames = new Set(), rng = Math.random) {
  const primary = NAME_POOL[tier] || NAME_POOL.cardroom;
  const fallback = [...NAME_POOL.cardroom, ...NAME_POOL.casual, ...NAME_POOL.pro];
  const candidates = primary.filter((n) => !usedNames.has(n));
  const pool = candidates.length > 0 ? candidates : fallback.filter((n) => !usedNames.has(n));
  if (pool.length === 0) {
    return `Player ${Math.floor(100 + rng() * 899)}`;
  }
  const chosen = pool[Math.floor(rng() * pool.length)];
  usedNames.add(chosen);
  return chosen;
}

/**
 * Sample an archetype ID from a weighted distribution object, e.g. { calling_station: 40, nit: 30, ... }.
 */
export function sampleArchetype(weights, rng = Math.random) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let r = rng() * total;
  for (const [id, weight] of entries) {
    r -= weight;
    if (r <= 0) return id;
  }
  return entries[entries.length - 1][0];
}

/**
 * Pick a contextual flavor quip for an archetype (occasionally returns null so table chat stays classy).
 */
export function maybePickQuip(archetypeId, situation, probability = 0.28, rng = Math.random) {
  if (rng() > probability) return null;
  const arch = ARCHETYPES[archetypeId];
  if (!arch || !arch.quips) return null;
  const list = arch.quips[situation];
  if (!list || list.length === 0) return null;
  return list[Math.floor(rng() * list.length)];
}
