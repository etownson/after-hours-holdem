import { ARCHETYPES } from './archetypes.js';
import { formatCard } from '../engine/cards.js';
import { analyzePostflopHand, preflopStrength } from '../engine/equity.js';

export const ANALYST_SETTINGS_KEY = 'after_hours_holdem_analyst_v1';

export const ANALYST_PRESETS = [
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.1:8b',
    requiresKey: false,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (Local)',
    baseUrl: 'http://localhost:1234/v1',
    model: 'local-model',
    requiresKey: false,
  },
  {
    id: 'lan',
    label: 'LAN Server',
    baseUrl: 'http://192.168.1.100:11434/v1',
    model: 'llama3.1:8b',
    requiresKey: false,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    requiresKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    requiresKey: true,
  },
  {
    id: 'offline',
    label: 'Offline Coach',
    baseUrl: '',
    model: '',
    requiresKey: false,
  },
];

export const DEFAULT_ANALYST_SETTINGS = {
  mode: 'openai', // 'openai' | 'offline'
  baseUrl: 'http://localhost:11434/v1',
  model: 'llama3.1:8b',
  apiKey: '',
  maxTokens: 450,
};

/**
 * Normalize a configured maxTokens setting.
 * Preserves `0` (Unlimited / provider default) instead of treating it as falsy.
 */
export function resolveMaxTokens(value) {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_ANALYST_SETTINGS.maxTokens;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return DEFAULT_ANALYST_SETTINGS.maxTokens;
  }
  return Math.round(num);
}

/**
 * Build an OpenAI-compatible /chat/completions request body.
 * Omits `max_tokens` when maxTokens is 0 (Unlimited) so reasoning models are not truncated.
 */
export function buildChatRequestPayload({ model, messages, temperature = 0.35, maxTokens, stream = true }) {
  const payload = {
    model,
    messages,
    temperature,
    stream: Boolean(stream),
  };
  const resolvedMaxTokens = resolveMaxTokens(maxTokens);
  if (resolvedMaxTokens > 0) {
    payload.max_tokens = resolvedMaxTokens;
  }
  return payload;
}

export function loadAnalystSettings() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_ANALYST_SETTINGS };
    const raw = localStorage.getItem(ANALYST_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_ANALYST_SETTINGS };
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULT_ANALYST_SETTINGS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
    return {
      ...merged,
      maxTokens: resolveMaxTokens(merged.maxTokens),
    };
  } catch {
    return { ...DEFAULT_ANALYST_SETTINGS };
  }
}

export function saveAnalystSettings(settings) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ANALYST_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Compute standard Hold'em position labels (BTN, SB, BB, UTG, HJ, CO, etc.)
 * clockwise starting from the dealer button for all players dealt into the hand.
 */
export function computeSeatPositions(snapshot) {
  const maxSeats = snapshot.maxSeats || snapshot.seats.length;
  const dealerSeat = snapshot.dealerSeat;
  const dealtSeats = [];

  if (dealerSeat >= 0) {
    for (let offset = 0; offset < maxSeats; offset++) {
      const idx = (dealerSeat + offset) % maxSeats;
      const p = snapshot.seats[idx];
      if (p && p.inCurrentHand) {
        dealtSeats.push(idx);
      }
    }
  }

  const posMap = new Map();
  const n = dealtSeats.length;
  if (n === 0) return posMap;

  if (n === 2) {
    // Heads-up: dealer is BTN/SB, other player is BB
    posMap.set(dealtSeats[0], 'BTN/SB');
    posMap.set(dealtSeats[1], 'BB');
    return posMap;
  }

  // dealtSeats[0] is BTN, [1] is SB, [2] is BB, rest are UTG..CO
  const labelsByCount = {
    3: ['BTN', 'SB', 'BB'],
    4: ['BTN', 'SB', 'BB', 'UTG'],
    5: ['BTN', 'SB', 'BB', 'UTG', 'CO'],
    6: ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'],
    7: ['BTN', 'SB', 'BB', 'UTG', 'MP', 'HJ', 'CO'],
    8: ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'MP', 'HJ', 'CO'],
    9: ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'MP', 'LJ', 'HJ', 'CO'],
  };

  const labels = labelsByCount[n];
  for (let i = 0; i < n; i++) {
    if (labels) {
      posMap.set(dealtSeats[i], labels[i]);
    } else if (i === 0) {
      posMap.set(dealtSeats[i], 'BTN');
    } else if (i === 1) {
      posMap.set(dealtSeats[i], 'SB');
    } else if (i === 2) {
      posMap.set(dealtSeats[i], 'BB');
    } else if (i === n - 1) {
      posMap.set(dealtSeats[i], 'CO');
    } else {
      posMap.set(dealtSeats[i], `MP${i - 2}`);
    }
  }

  return posMap;
}

/**
 * Determine Hero's postflop acting order relative to all other active (non-folded)
 * opponents. Postflop action always starts at the first active seat left of BTN
 * and ends with BTN (who acts last = In Position).
 */
export function computePostflopPosition(snapshot, heroSeatIndex) {
  const maxSeats = snapshot.maxSeats || snapshot.seats.length;
  const dealerSeat = snapshot.dealerSeat;
  if (dealerSeat < 0 || heroSeatIndex < 0) {
    return {
      status: 'unknown',
      label: 'Unknown',
      actingOrder: [],
      heroActsIndex: -1,
      inPositionOver: [],
      outOfPositionTo: [],
    };
  }

  const order = [];
  for (let offset = 1; offset <= maxSeats; offset++) {
    const idx = (dealerSeat + offset) % maxSeats;
    const p = snapshot.seats[idx];
    if (p && p.inCurrentHand && !p.folded) {
      order.push({ seatIndex: idx, id: p.id, name: p.name, isHuman: p.isHuman });
    }
  }

  const heroOrderIdx = order.findIndex((o) => o.seatIndex === heroSeatIndex);
  if (heroOrderIdx === -1) {
    return {
      status: 'folded',
      label: 'Folded',
      actingOrder: order.map((o) => o.name),
      heroActsIndex: -1,
      inPositionOver: [],
      outOfPositionTo: [],
    };
  }

  const inPositionOver = order.slice(0, heroOrderIdx).map((o) => o.name);
  const outOfPositionTo = order.slice(heroOrderIdx + 1).map((o) => o.name);

  let status = 'IP';
  let label = 'In Position (acts last postflop)';
  if (order.length <= 1) {
    status = 'uncontested';
    label = 'Uncontested';
  } else if (inPositionOver.length === 0) {
    status = 'OOP';
    label = `Out of Position (acts first postflop before ${outOfPositionTo.join(', ')})`;
  } else if (outOfPositionTo.length > 0) {
    status = 'MIXED';
    label = `Sandwiched (IP vs ${inPositionOver.join(', ')}; OOP vs ${outOfPositionTo.join(', ')})`;
  } else {
    status = 'IP';
    label = `In Position (acts last postflop after ${inPositionOver.join(', ')})`;
  }

  return {
    status,
    label,
    actingOrder: order.map((o) => o.name),
    heroActsIndex: heroOrderIdx,
    inPositionOver,
    outOfPositionTo,
  };
}

/**
 * Build a spoiler-free structured poker context object from the live table state.
 * Never includes hidden opponent hole cards while a hand is still in progress.
 */
export function buildAnalystContext({
  snapshot,
  hud,
  event,
  tournamentInfo = null,
  legalActions = null,
  isCash = false,
  showArchetypeHints = false,
  formatAmount = (n) => String(Math.round(n)),
}) {
  const posMap = computeSeatPositions(snapshot);
  const heroSeatIdx = snapshot.seats.findIndex((s) => s && s.isHuman);
  const hero = heroSeatIdx >= 0 ? snapshot.seats[heroSeatIdx] : null;
  const postflopPos = computePostflopPosition(snapshot, heroSeatIdx);

  const heroCards = hero?.holeCards?.length ? hero.holeCards.map(formatCard) : [];
  const boardCards = (snapshot.board || []).map(formatCard);

  // Hand strength / draws (Hero-only, no peeking)
  let handAnalysis = null;
  if (hero && hero.holeCards?.length === 2) {
    if (snapshot.board.length >= 3) {
      const pf = analyzePostflopHand(hero.holeCards, snapshot.board);
      const draws = [];
      if (pf.draws?.nutFlushDraw) draws.push('Nut Flush Draw');
      else if (pf.draws?.flushDraw) draws.push('Flush Draw');
      if (pf.draws?.oesd) draws.push('Open-Ended Straight Draw');
      else if (pf.draws?.gutshot) draws.push('Gutshot Straight Draw');
      if (pf.draws?.overcards >= 2) draws.push('Two Overcards');
      else if (pf.draws?.overcards === 1) draws.push('One Overcard');
      handAnalysis = {
        street: snapshot.street,
        madeHand: pf.evaluated.label || pf.evaluated.shortLabel,
        tier: pf.pairTier || pf.evaluated.categoryName,
        strengthScore: Number((pf.effectiveStrength ?? pf.madeStrength ?? 0.5).toFixed(2)),
        draws,
        boardTexture: {
          wetness: Number(pf.texture.wetness.toFixed(2)),
          isPaired: pf.texture.isPaired,
          isMonotone: pf.texture.isMonotone,
          flushDrawPossible: pf.texture.flushDrawPossible,
          straightPossible: pf.texture.straightPossible,
        },
      };
    } else {
      const score = preflopStrength(hero.holeCards);
      handAnalysis = {
        street: 'preflop',
        strengthScore: Number(score.toFixed(2)),
      };
    }
  }

  // Active opponents & effective stack
  const activeOpponents = [];
  const allOpponents = [];
  for (let i = 0; i < snapshot.seats.length; i++) {
    const p = snapshot.seats[i];
    if (!p || p.isHuman || !p.inCurrentHand) continue;
    const read = hud ? hud.getPlayerRead(p.id) : null;
    const arch = showArchetypeHints && p.archetypeId ? ARCHETYPES[p.archetypeId] : null;
    const opp = {
      name: p.name,
      seatIndex: i,
      position: posMap.get(i) || '?',
      stack: p.stack,
      stackFormatted: formatAmount(p.stack),
      streetBet: p.streetBet,
      streetBetFormatted: formatAmount(p.streetBet),
      folded: p.folded,
      allIn: p.allIn,
      status: p.folded ? 'folded' : p.allIn ? 'all-in' : 'active',
      hud: read
        ? {
            hands: read.hands,
            vpip: read.vpip,
            pfr: read.pfr,
            threeBet: read.threeBet,
            af: read.af,
            readLabel: read.readLabel,
          }
        : null,
      archetypeHint: arch ? `${arch.name} (${arch.shortTag})` : null,
    };
    allOpponents.push(opp);
    if (!p.folded) activeOpponents.push(opp);
  }

  const maxVillainStackBehind = activeOpponents.length
    ? Math.max(...activeOpponents.map((o) => o.stack))
    : 0;
  const effectiveStack = hero ? Math.min(hero.stack, maxVillainStackBehind) : 0;
  const pot = snapshot.totalPot || 0;
  const toCall = legalActions?.callAmount || 0;
  const potAfterCall = pot + toCall;
  const potOddsPct = toCall > 0 && potAfterCall > 0 ? Number(((toCall / potAfterCall) * 100).toFixed(1)) : 0;
  const spr = pot > 0 ? Number((effectiveStack / pot).toFixed(2)) : null;
  const impliedOddsRatio = toCall > 0 ? Number((effectiveStack / toCall).toFixed(1)) : null;

  // Post-hand review data (ONLY populated once hand is over)
  let postHandReview = null;
  if (!snapshot.inHand && snapshot.handSummary) {
    const summary = snapshot.handSummary;
    const revealed = Object.entries(summary.revealedCards || {}).map(([id, info]) => {
      const seat = snapshot.seats.find((s) => s && s.id === id);
      return {
        name: seat ? seat.name : id,
        cards: (info.holeCards || []).map(formatCard),
        hand: info.evaluation?.shortLabel || '',
      };
    });
    const payouts = Object.entries(summary.payouts || {}).map(([id, amt]) => {
      const seat = snapshot.seats.find((s) => s && s.id === id);
      return { name: seat ? seat.name : id, amount: formatAmount(amt) };
    });
    postHandReview = {
      showdown: summary.showdown,
      revealed,
      payouts,
    };
  }

  return {
    handNumber: snapshot.handNumber,
    inHand: snapshot.inHand,
    street: snapshot.street,
    format: isCash ? 'Cash Game' : 'Tournament',
    eventName: event?.name || "No-Limit Hold'em",
    blinds: `${formatAmount(snapshot.smallBlind)} / ${formatAmount(snapshot.bigBlind)}${snapshot.ante ? ` (ante ${formatAmount(snapshot.ante)})` : ''}`,
    bigBlind: snapshot.bigBlind,
    tournament: tournamentInfo
      ? {
          level: tournamentInfo.level,
          playersRemaining: tournamentInfo.remaining,
          totalEntrants: tournamentInfo.totalEntrants,
          heroRank: tournamentInfo.heroRank,
          placesPaid: tournamentInfo.payouts?.length || 0,
        }
      : null,
    board: boardCards,
    pot,
    potFormatted: formatAmount(pot),
    hero: hero
      ? {
          name: hero.name,
          position: posMap.get(heroSeatIdx) || '?',
          cards: heroCards,
          stack: hero.stack,
          stackFormatted: formatAmount(hero.stack),
          stackBB: snapshot.bigBlind > 0 ? Number((hero.stack / snapshot.bigBlind).toFixed(1)) : 0,
          streetBet: hero.streetBet,
          streetBetFormatted: formatAmount(hero.streetBet),
          folded: hero.folded,
          allIn: hero.allIn,
          isHeroTurn: Boolean(legalActions),
          postflopPosition: postflopPos,
          handAnalysis,
        }
      : null,
    math: {
      toCall,
      toCallFormatted: formatAmount(toCall),
      potAfterCall,
      potAfterCallFormatted: formatAmount(potAfterCall),
      potOddsPct,
      effectiveStack,
      effectiveStackFormatted: formatAmount(effectiveStack),
      spr,
      impliedOddsRatio,
      legalOptions: legalActions
        ? {
            canFold: legalActions.canFold,
            canCheck: legalActions.canCheck,
            canCall: !legalActions.canCheck && legalActions.callAmount > 0,
            canBet: legalActions.canBet,
            canRaise: legalActions.canRaise,
            minRaiseToFormatted: formatAmount(legalActions.minRaiseTo),
            maxRaiseToFormatted: formatAmount(legalActions.maxRaiseTo),
          }
        : null,
    },
    activeOpponents,
    foldedOpponents: allOpponents.filter((o) => o.folded).map((o) => `${o.name} (${o.position})`),
    actionLog: (snapshot.actionLog || []).map((ev) => ev.text),
    postHandReview,
  };
}

/**
 * Render the structured context into a crisp system briefing for the LLM.
 */
export function formatContextBriefing(ctx) {
  const lines = [];
  lines.push(`# Hand #${ctx.handNumber} — ${ctx.eventName} (${ctx.format})`);
  lines.push(`- Status: ${ctx.inHand ? `LIVE (${ctx.street.toUpperCase()})` : 'HAND COMPLETE (Post-Hand Review)'}`);
  lines.push(`- Blinds: ${ctx.blinds}`);
  if (ctx.tournament) {
    lines.push(
      `- Tournament: Level ${ctx.tournament.level}, ${ctx.tournament.playersRemaining}/${ctx.tournament.totalEntrants} left, Hero Rank #${ctx.tournament.heroRank}, Pays Top ${ctx.tournament.placesPaid}`
    );
  }
  lines.push(`- Pot: ${ctx.potFormatted}`);
  lines.push(`- Board: ${ctx.board.length ? ctx.board.join(' ') : '(Preflop — no board yet)'}`);

  if (ctx.hero) {
    lines.push('');
    lines.push('## Hero');
    lines.push(
      `- Cards: ${ctx.hero.cards.length ? ctx.hero.cards.join(' ') : 'None'} | Seat Position: ${ctx.hero.position}`
    );
    lines.push(
      `- Stack: ${ctx.hero.stackFormatted} (${ctx.hero.stackBB} BB) | Current Street Bet: ${ctx.hero.streetBetFormatted}`
    );
    lines.push(`- Postflop Position: ${ctx.hero.postflopPosition.label}`);
    if (ctx.hero.postflopPosition.actingOrder.length > 1) {
      lines.push(`- Postflop Acting Order (first → last): ${ctx.hero.postflopPosition.actingOrder.join(' → ')}`);
    }
    if (ctx.hero.handAnalysis) {
      const ha = ctx.hero.handAnalysis;
      if (ha.madeHand) {
        lines.push(
          `- Made Hand: ${ha.madeHand}${ha.draws?.length ? ` | Draws: ${ha.draws.join(', ')}` : ''}`
        );
      }
    }
  }

  if (ctx.inHand && ctx.math) {
    lines.push('');
    lines.push('## Exact Pre-Computed Math (Trust these exact numbers)');
    if (ctx.math.toCall > 0) {
      lines.push(
        `- To Call: ${ctx.math.toCallFormatted} to win ${ctx.math.potAfterCallFormatted} → Direct Pot Odds: ${ctx.math.potOddsPct}%`
      );
      lines.push(
        `- Effective Stack Behind: ${ctx.math.effectiveStackFormatted} (Implied-Odds Ratio: ${ctx.math.impliedOddsRatio}× the call${ctx.math.spr != null ? `, SPR: ${ctx.math.spr}` : ''})`
      );
    } else {
      lines.push(
        `- Facing Check / Unopened | Effective Stack Behind: ${ctx.math.effectiveStackFormatted}${ctx.math.spr != null ? ` (SPR: ${ctx.math.spr})` : ''}`
      );
    }
    if (ctx.math.legalOptions) {
      const lo = ctx.math.legalOptions;
      const opts = [];
      if (lo.canFold) opts.push('Fold');
      if (lo.canCheck) opts.push('Check');
      if (lo.canCall) opts.push(`Call ${ctx.math.toCallFormatted}`);
      if (lo.canBet) opts.push(`Bet (${lo.minRaiseToFormatted} – ${lo.maxRaiseToFormatted})`);
      if (lo.canRaise) opts.push(`Raise (${lo.minRaiseToFormatted} – ${lo.maxRaiseToFormatted})`);
      lines.push(`- Legal Hero Actions: ${opts.join(' | ')}`);
    }
  }

  lines.push('');
  lines.push('## Active Opponents Still In Hand');
  if (ctx.activeOpponents.length === 0) {
    lines.push('- None');
  } else {
    for (const o of ctx.activeOpponents) {
      const hudStr =
        o.hud && o.hud.hands > 0
          ? `HUD (${o.hud.hands}h): VPIP ${o.hud.vpip}% / PFR ${o.hud.pfr}% / 3B ${o.hud.threeBet}% / AF ${o.hud.af} (${o.hud.readLabel})`
          : 'HUD: 0 hands observed';
      const hintStr = o.archetypeHint ? ` | Style Hint: ${o.archetypeHint}` : '';
      lines.push(
        `- ${o.name} [${o.position}] — Stack ${o.stackFormatted}, Street Bet ${o.streetBetFormatted}, ${o.status} | ${hudStr}${hintStr}`
      );
    }
  }
  if (ctx.foldedOpponents.length) {
    lines.push(`- Folded: ${ctx.foldedOpponents.join(', ')}`);
  }

  lines.push('');
  lines.push('## Action Log');
  for (const entry of ctx.actionLog) {
    lines.push(`- ${entry}`);
  }

  if (ctx.postHandReview) {
    lines.push('');
    lines.push('## Showdown / Result');
    if (ctx.postHandReview.revealed.length) {
      for (const r of ctx.postHandReview.revealed) {
        lines.push(`- ${r.name} showed ${r.cards.join(' ')} (${r.hand})`);
      }
    }
    if (ctx.postHandReview.payouts.length) {
      lines.push(
        `- Payouts: ${ctx.postHandReview.payouts.map((p) => `${p.name} won ${p.amount}`).join(', ')}`
      );
    }
  }

  return lines.join('\n');
}

export const ANALYST_SYSTEM_PROMPT = `You are a concise, expert No-Limit Texas Hold'em poker coach embedded in a live poker table app.
You receive a structured snapshot of the current hand with exact pre-computed poker math, seat positions, postflop acting order (IP/OOP), opponent HUD stats, and the action log.

Guidelines:
- Trust the pre-computed math, seat positions, and postflop acting order — never recalculate or contradict them.
- Be fast and scannable: aim for 3–5 short bullets and ~100–160 words unless the user asks for a deep dive.
- Lead with a clear bold recommendation (**Call**, **Fold**, **Raise**, or **Check**) when Hero has a live decision, then briefly explain *why* (position, villain tendencies, pot/implied odds, board texture).
- For follow-up concept questions (e.g. "explain how I'm out of position"), answer directly using the exact players and seats in this hand.`;

/**
 * Strip inline <think>...</think> or <thought>...</thought> blocks emitted by
 * local reasoning models (e.g. Gemma 4, DeepSeek, Qwen) and detect if the model
 * is currently inside an unclosed thinking block while streaming.
 */
export function parseStreamingContent(rawText) {
  let text = String(rawText || '');
  // Remove completed thought/think blocks
  text = text.replace(/<(think|thought)>[\s\S]*?<\/\1>/gi, '');
  // Check if an unclosed opening tag is currently streaming
  const openMatch = text.match(/<(think|thought)>[\s\S]*$/i);
  if (openMatch) {
    return {
      visible: text.slice(0, openMatch.index).trim(),
      isThinking: true,
    };
  }
  return {
    visible: text.trimStart(),
    isThinking: false,
  };
}

/**
 * Deterministic offline poker coach fallback when no LLM server is configured.
 */
export function generateOfflineAnalysis(ctx, userQuestion = '') {
  if (!ctx || !ctx.hero) {
    return 'No active hand data is available yet. Deal a hand to start analyzing.';
  }

  const q = (userQuestion || '').toLowerCase();
  const hero = ctx.hero;
  const math = ctx.math;
  const pos = hero.postflopPosition;

  // Targeted answer for position questions
  if (q.includes('position') || q.includes('oop') || q.includes('in position')) {
    const orderStr = pos.actingOrder.length ? pos.actingOrder.join(' → ') : 'N/A';
    return [
      `**Your Position:** You are in the **${hero.position}** — **${pos.label}**.`,
      `- **Postflop acting order (first → last):** ${orderStr}.`,
      pos.status === 'OOP'
        ? `- Acting first on the flop, turn, and river gives your opponent(s) an information advantage, so prefer tighter calls and clearer value/fold lines.`
        : pos.status === 'IP'
          ? `- Acting last on every remaining street lets you see your opponent's action first, control pot size, and realize equity more easily.`
          : `- Being sandwiched means you have position on ${pos.inPositionOver.join(', ') || 'early actors'} but must still respect ${pos.outOfPositionTo.join(', ') || 'late actors'} behind you.`,
    ].join('\n');
  }

  // Targeted answer for pot odds questions
  if (q.includes('odd') || q.includes('math') || q.includes('spr')) {
    if (math.toCall > 0) {
      return [
        `**Pot & Implied Odds:**`,
        `- **To Call:** ${math.toCallFormatted} to win a final pot of **${math.potAfterCallFormatted}** → **${math.potOddsPct}%** direct pot odds.`,
        `- **Effective Stack Behind:** ${math.effectiveStackFormatted} (**${math.impliedOddsRatio}×** the call amount${math.spr != null ? `, SPR **${math.spr}**` : ''}).`,
        math.impliedOddsRatio >= 12
          ? `- Deep implied odds (${math.impliedOddsRatio}×) make speculative hands like pocket pairs and suited connectors attractive to call if villain has a strong range that will pay you off.`
          : `- Shallower stacks behind (${math.impliedOddsRatio}×) mean you need closer to your direct **${math.potOddsPct}%** equity to continue.`,
      ].join('\n');
    }
    return `You are not facing a bet right now (you can check for free). Effective stack behind is **${math.effectiveStackFormatted}**${math.spr != null ? ` (SPR **${math.spr}**)` : ''}.`;
  }

  // Post-hand review
  if (!ctx.inHand) {
    const parts = [
      `**Post-Hand Summary (Hand #${ctx.handNumber}):**`,
      `- Your hand: **${hero.cards.join(' ')}** from **${hero.position}** on board **${ctx.board.length ? ctx.board.join(' ') : 'Preflop'}**.`,
    ];
    if (ctx.postHandReview?.revealed?.length) {
      parts.push(
        `- **Showdown:** ${ctx.postHandReview.revealed.map((r) => `${r.name} (${r.cards.join(' ')} — ${r.hand})`).join('; ')}.`
      );
    }
    if (ctx.postHandReview?.payouts?.length) {
      parts.push(
        `- **Result:** ${ctx.postHandReview.payouts.map((p) => `${p.name} won ${p.amount}`).join(', ')}.`
      );
    }
    parts.push(
      `\n*Tip: Connect a local OpenAI-compatible server (Ollama / LM Studio) or OpenRouter in Coach Settings (⚙️) for full street-by-street AI coaching.*`
    );
    return parts.join('\n');
  }

  // General live spot analysis
  const lines = [];
  lines.push(
    `**Spot Overview (${ctx.street.toUpperCase()}):** **${hero.cards.join(' ')}** from **${hero.position}** — **${pos.status}** (${pos.label}).`
  );

  if (hero.handAnalysis?.madeHand) {
    const drawText = hero.handAnalysis.draws?.length
      ? ` with **${hero.handAnalysis.draws.join(' + ')}**`
      : '';
    lines.push(`- **Hand:** ${hero.handAnalysis.madeHand}${drawText}.`);
  }

  if (math.toCall > 0) {
    lines.push(
      `- **Price:** Call **${math.toCallFormatted}** to win **${math.potAfterCallFormatted}** (**${math.potOddsPct}%** pot odds, **${math.impliedOddsRatio}×** effective stack behind).`
    );
  } else {
    lines.push(`- **Pot:** ${ctx.potFormatted} (checked to you; SPR ${math.spr ?? '—'}).`);
  }

  if (ctx.activeOpponents.length > 0) {
    const oppSummaries = ctx.activeOpponents.map((o) => {
      const read = o.archetypeHint || (o.hud?.hands ? `${o.hud.readLabel} (${o.hud.vpip}/${o.hud.pfr})` : 'Unknown');
      return `${o.name} [${o.position}, ${read}]`;
    });
    lines.push(`- **Villain(s):** ${oppSummaries.join(', ')}.`);
  }

  const strength = hero.handAnalysis?.strengthScore ?? 0.5;
  let rec = '**Check / Call** cautiously and re-evaluate on the next street.';
  if (math.toCall > 0) {
    if (strength >= 0.72) {
      rec = '**Raise for value** (or call to trap if villain is very aggressive).';
    } else if (strength >= 0.45 || (math.potOddsPct <= 26 && strength >= 0.32)) {
      rec = `**Call ${math.toCallFormatted}** — your hand and price justify continuing.`;
    } else if (ctx.street === 'preflop' && math.impliedOddsRatio >= 12 && strength >= 0.35) {
      rec = `**Call ${math.toCallFormatted}** for implied odds (${math.impliedOddsRatio}× behind), and play fit-or-fold on the flop.`;
    } else {
      rec = `**Fold** — facing ${math.potOddsPct}% pot odds ${pos.status === 'OOP' ? 'out of position ' : ''}with a marginal holding.`;
    }
  } else {
    if (strength >= 0.68) {
      rec = '**Bet for value** (around 50%–66% pot) to build the pot and charge draws.';
    } else if (strength >= 0.42) {
      rec = '**Check** to control the pot (or make a small probe bet in position).';
    } else {
      rec = '**Check** and realize your equity for free.';
    }
  }

  lines.push(`- **Offline Lean:** ${rec}`);
  return lines.join('\n');
}
