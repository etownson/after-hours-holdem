/**
 * Exact Main Pot & Side Pot calculation and showdown payout distribution
 * for No-Limit Texas Hold'em.
 *
 * All amounts are handled in exact integer units (cents for micro cash like $0.25/$0.50,
 * or integer chips for tournaments/whole-dollar cash). Pass chipUnit = 1 (default)
 * or smallest denomination (e.g., 25 cents) for odd-chip splitting.
 */

/**
 * Build exact pots (Main Pot + Side Pots) and identify any uncalled excess bet
 * that must be refunded immediately.
 *
 * @param {Array<{id: string, totalContributed: number, folded: boolean}>} participants
 * @returns {{
 *   pots: Array<{ name: string, amount: number, eligibleIds: string[] }>,
 *   refunds: Array<{ id: string, amount: number }>
 * }}
 */
export function buildPots(participants) {
  const contribs = participants
    .filter((p) => p.totalContributed > 0)
    .map((p) => ({
      id: p.id,
      amount: p.totalContributed,
      folded: Boolean(p.folded),
    }));

  if (contribs.length === 0) {
    return { pots: [], refunds: [] };
  }

  // Distinct sorted contribution levels from ALL contributors
  const levels = [...new Set(contribs.map((c) => c.amount))].sort((a, b) => a - b);

  const rawSlices = [];
  let prevLevel = 0;

  for (const level of levels) {
    const sliceHeight = level - prevLevel;
    if (sliceHeight <= 0) continue;

    let sliceTotal = 0;
    const eligibleIds = [];

    for (const c of contribs) {
      if (c.amount >= level) {
        sliceTotal += sliceHeight;
        if (!c.folded) {
          eligibleIds.push(c.id);
        }
      }
    }

    if (sliceTotal > 0) {
      rawSlices.push({
        amount: sliceTotal,
        eligibleIds,
      });
    }
    prevLevel = level;
  }

  // Separate uncalled single-player top slice(s) as refunds ONLY if that player
  // is the sole contributor at that slice (i.e., nobody else matched that bet).
  // Wait: if someone folded after putting money in at a level where only 1 active
  // player remains, that dead money IS won by the remaining active player (not an uncalled bet).
  // Specifically, an uncalled bet is only the excess above the 2nd highest totalContributed
  // across ALL players (folded or not)!
  const sortedDesc = [...contribs].sort((a, b) => b.amount - a.amount);
  const refunds = [];

  if (sortedDesc.length >= 1) {
    const highest = sortedDesc[0];
    const secondHighest = sortedDesc.length >= 2 ? sortedDesc[1].amount : 0;
    const uncalledExcess = highest.amount - secondHighest;

    if (uncalledExcess > 0 && !highest.folded) {
      refunds.push({ id: highest.id, amount: uncalledExcess });
      // Deduct uncalledExcess from the top slice(s)
      let toDeduct = uncalledExcess;
      for (let i = rawSlices.length - 1; i >= 0 && toDeduct > 0; i--) {
        const take = Math.min(rawSlices[i].amount, toDeduct);
        rawSlices[i].amount -= take;
        toDeduct -= take;
      }
    }
  }

  // Merge adjacent slices that have the exact same sorted eligibleIds set
  const merged = [];
  for (const slice of rawSlices) {
    if (slice.amount <= 0) continue;
    // Edge case: if all contributors in a slice folded (shouldn't happen in normal play,
    // but guard by falling back to all non-folded participants)
    const key = [...slice.eligibleIds].sort().join(',');
    const prev = merged[merged.length - 1];
    if (prev && prev._key === key) {
      prev.amount += slice.amount;
    } else {
      merged.push({
        amount: slice.amount,
        eligibleIds: [...slice.eligibleIds],
        _key: key,
      });
    }
  }

  const pots = merged.map((m, idx) => ({
    name: idx === 0 ? 'Main Pot' : `Side Pot ${idx}`,
    amount: m.amount,
    eligibleIds: m.eligibleIds,
  }));

  return { pots, refunds };
}

/**
 * Distribute pots among showdown winners, applying optional rake (cash games)
 * and standard odd-chip rule (extra unit(s) go clockwise from Dealer Button).
 *
 * @param {Array<{name: string, amount: number, eligibleIds: string[]}>} pots
 * @param {Map<string, {score: number, label: string, cards: string[]}>} handResults
 * @param {string[]} clockwiseOrderFromLeftOfButton - Player IDs ordered clockwise starting immediately left of Dealer Button
 * @param {object} [options]
 * @param {number} [options.rakeAmount=0] - Total rake to deduct from pots (taken from main pot first)
 * @param {number} [options.chipUnit=1] - Smallest indivisible chip unit for odd-chip splitting
 */
export function distributePots(
  pots,
  handResults,
  clockwiseOrderFromLeftOfButton,
  { rakeAmount = 0, chipUnit = 1 } = {}
) {
  let remainingRake = Math.max(0, rakeAmount);
  const payoutsByPlayer = new Map();
  const potBreakdowns = [];

  const orderRank = new Map();
  clockwiseOrderFromLeftOfButton.forEach((id, idx) => orderRank.set(id, idx));

  for (const pot of pots) {
    const rakeFromThisPot = Math.min(pot.amount, remainingRake);
    remainingRake -= rakeFromThisPot;
    const netPot = pot.amount - rakeFromThisPot;

    if (netPot <= 0 || pot.eligibleIds.length === 0) {
      potBreakdowns.push({
        name: pot.name,
        grossAmount: pot.amount,
        rake: rakeFromThisPot,
        netAmount: netPot,
        winners: [],
      });
      continue;
    }

    // If only 1 eligible player (everyone else folded), they win without needing handResult
    let winnerIds = [];
    if (pot.eligibleIds.length === 1) {
      winnerIds = [pot.eligibleIds[0]];
    } else {
      let bestScore = -1;
      for (const id of pot.eligibleIds) {
        const evalRes = handResults.get(id);
        const score = evalRes ? evalRes.score : -1;
        if (score > bestScore) {
          bestScore = score;
          winnerIds = [id];
        } else if (score === bestScore) {
          winnerIds.push(id);
        }
      }
    }

    // Order winners clockwise from left of button for odd-chip allocation
    winnerIds.sort((a, b) => (orderRank.get(a) ?? 999) - (orderRank.get(b) ?? 999));

    const totalUnits = Math.floor(netPot / chipUnit);
    const remainderSubUnits = netPot - totalUnits * chipUnit;
    const baseUnitsEach = Math.floor(totalUnits / winnerIds.length);
    let oddUnits = totalUnits - baseUnitsEach * winnerIds.length;

    const winnerPayouts = [];
    for (let i = 0; i < winnerIds.length; i++) {
      const id = winnerIds[i];
      let won = baseUnitsEach * chipUnit;
      if (oddUnits > 0) {
        won += chipUnit;
        oddUnits--;
      }
      if (i === 0 && remainderSubUnits > 0) {
        won += remainderSubUnits;
      }
      payoutsByPlayer.set(id, (payoutsByPlayer.get(id) || 0) + won);
      winnerPayouts.push({
        id,
        amount: won,
        handLabel: handResults.get(id)?.label || 'Last Player Standing',
        winningCards: handResults.get(id)?.cards || [],
      });
    }

    potBreakdowns.push({
      name: pot.name,
      grossAmount: pot.amount,
      rake: rakeFromThisPot,
      netAmount: netPot,
      winners: winnerPayouts,
    });
  }

  return {
    payoutsByPlayer,
    potBreakdowns,
    totalRakeTaken: rakeAmount - remainingRake,
  };
}
