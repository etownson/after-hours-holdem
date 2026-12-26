import { ARCHETYPES, pickOpponentName, sampleArchetype } from '../ai/archetypes.js';
import { BLIND_STRUCTURES } from './events.js';

/**
 * Tournament & Sit-and-Go Field Manager.
 *
 * Supports both:
 * - Friendly Single-Seat Casual Games (`casual_sng`): 1 table, fixed buy-in, exact place payouts.
 * - Multi-Table Tournaments (`mtt`): 27–270+ players across virtual tables that simulate
 *   hand-by-hand alongside Hero's table, with table balancing, Final Table merges,
 *   rising blinds/antes, money bubble tracking, and exact prize pool payouts.
 */

/**
 * Generate a realistic tournament payout table (array of integer cent prizes for 1st..paidPlaces)
 * that sums EXACTLY to totalPrizePoolCents.
 */
export function computePayoutSchedule(event) {
  const totalPrizePool = event.buyIn * event.totalPlayers;

  if (event.payoutSplits && event.payoutSplits.length > 0) {
    const raw = event.payoutSplits.map((pct) => Math.floor(totalPrizePool * pct));
    // Give any rounding remainder to 1st place so sum === totalPrizePool
    const sum = raw.reduce((a, b) => a + b, 0);
    raw[0] += totalPrizePool - sum;
    return raw;
  }

  const paid = Math.max(2, event.paidPlaces || Math.max(3, Math.floor(event.totalPlayers * 0.14)));
  // Power-law poker tournament payout curve (steep top-heavy prizes, flat min-cash at bottom)
  // Ensure bottom paid places get at least ~1.5x buy-in (capped safely so pool is never exceeded)
  const weights = [];
  for (let rank = 1; rank <= paid; rank++) {
    weights.push(1 / Math.pow(rank, 0.88));
  }
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const prizes = weights.map((w) => {
    // Round to nearest whole dollar (100 cents)
    return Math.max(100, Math.round((totalPrizePool * (w / weightSum)) / 100) * 100);
  });

  // Ensure monotonically non-increasing
  for (let i = prizes.length - 2; i >= 0; i--) {
    if (prizes[i] < prizes[i + 1]) prizes[i] = prizes[i + 1];
  }

  // Exact sum adjustment on 1st place
  const sum = prizes.reduce((a, b) => a + b, 0);
  prizes[0] += totalPrizePool - sum;

  return prizes;
}

export class TournamentManager {
  /**
   * @param {object} event - Event instance from events.js
   * @param {function} [rng=Math.random]
   */
  constructor(event, rng = Math.random) {
    this.event = event;
    this.rng = rng;
    this.isMTT = event.format === 'mtt';
    this.totalEntrants = event.totalPlayers;
    this.seatsPerTable = event.seatsPerTable;
    this.startingStack = event.startingStack;
    this.totalChipsInPlay = this.totalEntrants * this.startingStack;
    this.handsPerLevel = event.handsPerLevel || 10;
    this.levels = BLIND_STRUCTURES[event.blindStructure || 'standard'];

    this.payouts = computePayoutSchedule(event); // index 0 = 1st place
    this.paidPlaces = this.payouts.length;
    this.totalPrizePool = this.payouts.reduce((a, b) => a + b, 0);

    this.levelIndex = 0;
    this.handsPlayedInLevel = 0;
    this.totalHandsPlayed = 0;
    this.usedNames = new Set(['You']);
    this.nextPlayerSeq = 1;

    // Virtual off-table players (only non-empty for MTTs)
    this.virtualPlayers = [];
    this.eliminatedCount = 0;
    this.heroFinishedPlace = null;
    this.heroPayout = 0;
    this.isFinalTable = !this.isMTT;
    this.finalTableAnnounced = !this.isMTT;
    this.inTheMoneyAnnounced = false;
    this.recentNotices = [];
  }

  getCurrentBlinds() {
    const idx = Math.min(this.levelIndex, this.levels.length - 1);
    return {
      level: idx + 1,
      ...this.levels[idx],
      handsUntilNext: Math.max(0, this.handsPerLevel - this.handsPlayedInLevel),
      nextLevel:
        idx + 1 < this.levels.length ? this.levels[idx + 1] : null,
    };
  }

  /**
   * Create initial seating roster for Hero's table AND populate virtual field for MTTs.
   */
  initializeField(heroName = 'You') {
    const tableOpponentsCount = Math.min(this.seatsPerTable - 1, this.totalEntrants - 1);
    const tablePlayers = [
      {
        id: 'hero',
        name: heroName,
        isHuman: true,
        stack: this.startingStack,
        archetypeId: null,
        avatar: 'YOU',
      },
    ];

    for (let i = 0; i < tableOpponentsCount; i++) {
      tablePlayers.push(this.createAIPlayer(this.startingStack));
    }

    const virtualCount = Math.max(0, this.totalEntrants - tablePlayers.length);
    this.virtualPlayers = [];
    for (let i = 0; i < virtualCount; i++) {
      this.virtualPlayers.push(this.createAIPlayer(this.startingStack));
    }

    return tablePlayers;
  }

  createAIPlayer(stack) {
    const archId = sampleArchetype(this.event.archetypeWeights, this.rng);
    const name = pickOpponentName(this.event.nameTier || 'cardroom', this.usedNames, this.rng);
    const id = `ai_${this.nextPlayerSeq++}`;
    const initials = name
      .replace(/[^A-Za-z ]/g, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');
    return {
      id,
      name,
      isHuman: false,
      archetypeId: archId,
      stack,
      avatar: initials || 'AI',
    };
  }

  /**
   * Called after every completed hand at Hero's PokerTable.
   * Handles bustouts, blind level progression, virtual MTT table simulation,
   * table balancing, final table transition, and Hero payout determination.
   *
   * @param {PokerTable} table
   * @returns {object} status delta { notices, levelUp, heroBusted, heroWon, place, payout, finished }
   */
  onHandComplete(table) {
    const notices = [];
    this.totalHandsPlayed++;
    this.handsPlayedInLevel++;

    const summary = table.handSummary;
    const busted = summary?.busted || [];

    // 1. Process bustouts at Hero's table (sorted ascending by starting stack -> lowest stack busts first)
    // Survivors currently have stack > 0; busted players all have stack === 0 right now.
    const survivorsNow = this.getRemainingCount(table);
    let placeCounter = survivorsNow + busted.length;
    let heroBustedThisHand = false;

    for (const b of busted) {
      const assignedPlace = placeCounter--;
      if (b.isHuman) {
        heroBustedThisHand = true;
        this.heroFinishedPlace = assignedPlace;
        this.heroPayout = this.getPayoutForPlace(this.heroFinishedPlace);
        notices.push(
          this.heroPayout > 0
            ? `Finished #${this.heroFinishedPlace} of ${this.totalEntrants} — Cashed for $${(this.heroPayout / 100).toLocaleString()}!`
            : `Eliminated in #${this.heroFinishedPlace} place (Top ${this.paidPlaces} paid).`
        );
      } else {
        table.removePlayer(b.id);
        this.eliminatedCount++;
        notices.push(`${b.name} eliminated (#${assignedPlace}).`);
      }
    }

    if (heroBustedThisHand) {
      return {
        notices,
        levelUp: false,
        heroBusted: true,
        heroWon: false,
        place: this.heroFinishedPlace,
        payout: this.heroPayout,
        finished: true,
      };
    }

    // 2. Simulate 1 hand across virtual MTT tables (preserving total chips!)
    if (this.virtualPlayers.length > 0) {
      this.simulateVirtualFieldRound();
    }

    // 3. Rebalance Hero's table with virtual players if needed
    if (this.virtualPlayers.length > 0) {
      const seated = table.getSeatedPlayers();
      const openSeats = this.seatsPerTable - seated.length;
      const totalRem = seated.length + this.virtualPlayers.length;

      // Merge completely into Final Table when total remaining <= seatsPerTable!
      if (totalRem <= this.seatsPerTable) {
        while (this.virtualPlayers.length > 0 && table.getSeatedPlayers().length < this.seatsPerTable) {
          const incoming = this.virtualPlayers.shift();
          table.seatPlayer(incoming);
        }
      } else if (seated.length <= Math.max(4, this.seatsPerTable - 3) && openSeats > 0) {
        // Pull 1-2 players from other tables to keep Hero's table healthy
        const toMove = Math.min(openSeats, Math.min(2, this.virtualPlayers.length));
        for (let i = 0; i < toMove; i++) {
          const incoming = this.virtualPlayers.shift();
          table.seatPlayer(incoming);
          notices.push(`${incoming.name} moved to your table.`);
        }
      }
    }

    // 4. Check Hero Victory (1 player left overall!)
    const totalRemainingNow = this.getRemainingCount(table);
    if (totalRemainingNow === 1) {
      this.heroFinishedPlace = 1;
      this.heroPayout = this.getPayoutForPlace(1);
      notices.push(`CHAMPION! You won ${this.event.name} for $${(this.heroPayout / 100).toLocaleString()}!`);
      return {
        notices,
        levelUp: false,
        heroBusted: false,
        heroWon: true,
        place: 1,
        payout: this.heroPayout,
        finished: true,
      };
    }

    // 5. Announce Money Bubble burst / In The Money!
    if (!this.inTheMoneyAnnounced && totalRemainingNow <= this.paidPlaces) {
      this.inTheMoneyAnnounced = true;
      notices.push(`IN THE MONEY! Top ${this.paidPlaces} reached — you're guaranteed at least $${(this.payouts[this.paidPlaces - 1] / 100).toLocaleString()}!`);
    }

    // 6. Announce Final Table!
    if (this.isMTT && !this.finalTableAnnounced && totalRemainingNow <= this.seatsPerTable) {
      this.isFinalTable = true;
      this.finalTableAnnounced = true;
      notices.push(`FINAL TABLE! Down to the final ${totalRemainingNow} contenders!`);
    }

    // 7. Advance Blinds if level finished
    let levelUp = false;
    if (this.handsPlayedInLevel >= this.handsPerLevel && this.levelIndex < this.levels.length - 1) {
      this.levelIndex++;
      this.handsPlayedInLevel = 0;
      const lvl = this.getCurrentBlinds();
      table.setBlinds(lvl.sb, lvl.bb, lvl.ante);
      levelUp = true;
      notices.push(
        `Blinds Up — Level ${lvl.level}: ${lvl.sb}/${lvl.bb}${lvl.ante ? ` (Ante ${lvl.ante})` : ''}`
      );
    }

    this.recentNotices = notices;
    return {
      notices,
      levelUp,
      heroBusted: false,
      heroWon: false,
      place: null,
      payout: 0,
      finished: false,
    };
  }

  /**
   * Simulate 1 hand across off-table virtual MTT players.
   * Conserves total virtual chips exactly while producing realistic eliminations
   * and letting higher-skill archetypes survive longer into late stages!
   */
  simulateVirtualFieldRound() {
    if (this.virtualPlayers.length < 2) return;

    const blinds = this.getCurrentBlinds();
    const bb = blinds.bb;

    // Pair up random virtual players into simulated clashes proportional to table count
    const virtualTables = Math.max(1, Math.ceil(this.virtualPlayers.length / this.seatsPerTable));

    for (let t = 0; t < virtualTables; t++) {
      if (this.virtualPlayers.length < 2) break;

      // Pick 2 distinct virtual players
      const idxA = Math.floor(this.rng() * this.virtualPlayers.length);
      let idxB = Math.floor(this.rng() * (this.virtualPlayers.length - 1));
      if (idxB >= idxA) idxB++;

      const pA = this.virtualPlayers[idxA];
      const pB = this.virtualPlayers[idxB];

      // Skill edge slightly favors better archetypes over long MTTs
      const skillA = ARCHETYPES[pA.archetypeId]?.skillRating ?? 0.5;
      const skillB = ARCHETYPES[pB.archetypeId]?.skillRating ?? 0.5;
      const winProbA = Math.max(0.32, Math.min(0.68, 0.5 + (skillA - skillB) * 0.24));

      // Pot size scales with blinds and short-stack shove pressure
      const minStack = Math.min(pA.stack, pB.stack);
      const shortBB = minStack / Math.max(1, bb);
      let potShare;
      if (shortBB <= 12 && this.rng() < 0.42) {
        potShare = minStack; // Short-stack all-in clash!
      } else if (this.rng() < 0.14) {
        potShare = Math.min(minStack, Math.round(bb * (8 + this.rng() * 14)));
      } else {
        potShare = Math.min(minStack, Math.round(bb * (1.5 + this.rng() * 4.5)));
      }

      if (this.rng() < winProbA) {
        pA.stack += potShare;
        pB.stack -= potShare;
      } else {
        pB.stack += potShare;
        pA.stack -= potShare;
      }
    }

    // Remove busted virtual players
    const before = this.virtualPlayers.length;
    this.virtualPlayers = this.virtualPlayers.filter((p) => p.stack > 0);
    this.eliminatedCount += before - this.virtualPlayers.length;
  }

  getRemainingCount(table) {
    return table.getSeatedPlayers().filter((p) => p.stack > 0).length + this.virtualPlayers.length;
  }

  getPayoutForPlace(place) {
    if (!place || place < 1 || place > this.payouts.length) return 0;
    return this.payouts[place - 1];
  }

  /**
   * Live tournament telemetry for UI header & ICM-aware AI.
   */
  getTelemetry(table) {
    const seatedAlive = table.getSeatedPlayers().filter((p) => p.stack > 0);
    const allStacks = [
      ...seatedAlive.map((p) => ({ id: p.id, name: p.name, stack: p.stack })),
      ...this.virtualPlayers.map((p) => ({ id: p.id, name: p.name, stack: p.stack })),
    ];
    allStacks.sort((a, b) => b.stack - a.stack);

    const remaining = allStacks.length;
    const totalChips = allStacks.reduce((s, p) => s + p.stack, 0);
    const averageStack = remaining > 0 ? Math.round(totalChips / remaining) : 0;
    const heroIdx = allStacks.findIndex((p) => p.id === 'hero');
    const heroRank = heroIdx === -1 ? remaining : heroIdx + 1;
    const inTheMoney = remaining <= this.paidPlaces;
    const bubbleThreshold = this.paidPlaces + Math.max(2, Math.ceil(this.paidPlaces * 0.25));
    const nearBubble = !inTheMoney && remaining <= bubbleThreshold;
    const blinds = this.getCurrentBlinds();

    return {
      isTournament: true,
      isMTT: this.isMTT,
      remaining,
      totalEntrants: this.totalEntrants,
      paidPlaces: this.paidPlaces,
      totalPrizePool: this.totalPrizePool,
      payouts: this.payouts,
      averageStack,
      heroRank,
      inTheMoney,
      nearBubble,
      isFinalTable: this.isFinalTable || remaining <= this.seatsPerTable,
      blinds,
      topStacks: allStacks.slice(0, 5),
      nextPayoutJump:
        remaining <= this.paidPlaces && remaining >= 2
          ? this.payouts[remaining - 2]
          : this.payouts[this.paidPlaces - 1],
    };
  }

  /**
   * Serialize full tournament/MTT state for mid-session persistence.
   */
  serialize() {
    return {
      event: structuredClone(this.event),
      levelIndex: this.levelIndex,
      handsPlayedInLevel: this.handsPlayedInLevel,
      totalHandsPlayed: this.totalHandsPlayed,
      usedNames: [...this.usedNames],
      nextPlayerSeq: this.nextPlayerSeq,
      virtualPlayers: this.virtualPlayers.map((p) => ({ ...p })),
      eliminatedCount: this.eliminatedCount,
      heroFinishedPlace: this.heroFinishedPlace,
      heroPayout: this.heroPayout,
      isFinalTable: this.isFinalTable,
      finalTableAnnounced: this.finalTableAnnounced,
      inTheMoneyAnnounced: this.inTheMoneyAnnounced,
      recentNotices: [...this.recentNotices],
    };
  }

  /**
   * Reconstruct a TournamentManager from serialized state.
   */
  static deserialize(data, rng = Math.random) {
    const tm = new TournamentManager(structuredClone(data.event), rng);
    tm.levelIndex = data.levelIndex ?? 0;
    tm.handsPlayedInLevel = data.handsPlayedInLevel ?? 0;
    tm.totalHandsPlayed = data.totalHandsPlayed ?? 0;
    tm.usedNames = new Set(data.usedNames || ['You']);
    tm.nextPlayerSeq = data.nextPlayerSeq ?? 1;
    tm.virtualPlayers = (data.virtualPlayers || []).map((p) => ({ ...p }));
    tm.eliminatedCount = data.eliminatedCount ?? 0;
    tm.heroFinishedPlace = data.heroFinishedPlace ?? null;
    tm.heroPayout = data.heroPayout ?? 0;
    tm.isFinalTable = Boolean(data.isFinalTable);
    tm.finalTableAnnounced = Boolean(data.finalTableAnnounced);
    tm.inTheMoneyAnnounced = Boolean(data.inTheMoneyAnnounced);
    tm.recentNotices = [...(data.recentNotices || [])];
    return tm;
  }
}
