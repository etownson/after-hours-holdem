import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from '../src/engine/table.js';
import { decideAIAction } from '../src/ai/decision.js';

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('Heads-Up rules: Dealer posts Small Blind, acts first preflop and last postflop', () => {
  const table = new PokerTable({
    maxSeats: 6,
    smallBlind: 10,
    bigBlind: 20,
    rng: makeSeededRng(101),
  });
  table.seatPlayer({ id: 'p1', name: 'Alice', stack: 1000 }, 0);
  table.seatPlayer({ id: 'p2', name: 'Bob', stack: 1000 }, 3);

  const snap = table.startHand();
  assert.equal(snap.dealerSeat, 0);
  assert.equal(snap.sbSeat, 0, 'In heads-up, Dealer must post Small Blind');
  assert.equal(snap.bbSeat, 3, 'Other player must post Big Blind');
  assert.equal(snap.actionSeat, 0, 'In heads-up, Dealer/SB must act first preflop');

  // SB calls BB, BB checks -> Flop dealt, BB must act FIRST postflop!
  table.act('p1', { type: 'call' });
  const postFlop = table.act('p2', { type: 'check' });
  assert.equal(postFlop.street, 'flop');
  assert.equal(postFlop.actionSeat, 3, 'In heads-up, BB must act first postflop');
});

test('Short all-in raise does NOT reopen betting for players who already acted at lastFullBet', () => {
  const table = new PokerTable({
    maxSeats: 6,
    smallBlind: 10,
    bigBlind: 20,
    rng: makeSeededRng(202),
  });
  // Seat 0: Dealer (stack 1000), Seat 1: SB (stack 1000), Seat 2: BB (stack 130)
  table.seatPlayer({ id: 'btn', name: 'BTN', stack: 1000 }, 0);
  table.seatPlayer({ id: 'sb', name: 'SB', stack: 1000 }, 1);
  table.seatPlayer({ id: 'bb', name: 'BB', stack: 130 }, 2);

  table.startHand();
  // First to act preflop is BTN (seat 0). BTN raises to 100 (+80 increment, so next full raise would be 180)
  table.act('btn', { type: 'raise', amount: 100 });
  // SB calls 100
  table.act('sb', { type: 'call' });
  // BB goes all-in for 130 (only +30 raise, strictly less than minRaiseIncrement 80!)
  const afterShortAllIn = table.act('bb', { type: 'allin' });

  // Action returns to BTN who already acted at lastFullBet=100 -> BTN can call 30 or fold, NOT re-raise!
  assert.equal(afterShortAllIn.actionSeat, 0);
  const btnLegal = table.getLegalActions('btn');
  assert.equal(btnLegal.canCall, true);
  assert.equal(btnLegal.callAmount, 30);
  assert.equal(btnLegal.canRaise, false, 'Short all-in must NOT reopen betting for BTN');

  // BTN calls 30 -> SB also already acted at 100, so SB cannot re-raise either!
  table.act('btn', { type: 'call' });
  const sbLegal = table.getLegalActions('sb');
  assert.equal(sbLegal.canCall, true);
  assert.equal(sbLegal.canRaise, false, 'Short all-in must NOT reopen betting for SB');
});

test('Strictly No-Limit: allows arbitrary raises up to entire stack and rejects under-min raises', () => {
  const table = new PokerTable({
    maxSeats: 6,
    smallBlind: 5,
    bigBlind: 10,
    rng: makeSeededRng(303),
  });
  table.seatPlayer({ id: 'p1', name: 'P1', stack: 2500 }, 0);
  table.seatPlayer({ id: 'p2', name: 'P2', stack: 2500 }, 1);
  table.seatPlayer({ id: 'p3', name: 'P3', stack: 2500 }, 2);

  table.startHand();
  const legal = table.getLegalActions('p1');
  assert.equal(legal.minRaiseTo, 20);
  assert.equal(legal.maxRaiseTo, 2500); // Full No-Limit!

  assert.throws(() => table.act('p1', { type: 'raise', amount: 15 }), /Illegal raise/);
  // Valid huge No-Limit overbet raise to 777
  const after = table.act('p1', { type: 'raise', amount: 777 });
  assert.equal(after.currentBet, 777);
  // Next min-raise increment is 767 -> minRaiseTo = 777 + 767 = 1544
  assert.equal(table.getLegalActions('p2').minRaiseTo, 1544);
});

test('Exact chip conservation across 250 simulated 6-max AI hands (both unraked and raked)', () => {
  const rng = makeSeededRng(777);
  const table = new PokerTable({
    maxSeats: 6,
    smallBlind: 25,
    bigBlind: 50,
    ante: 5,
    chipUnit: 1,
    rng,
  });

  const archetypes = ['calling_station', 'nit', 'abc_reg', 'tag', 'lag', 'maniac'];
  archetypes.forEach((arch, idx) => {
    table.seatPlayer({ id: `ai_${idx}`, name: `AI_${idx}`, archetypeId: arch, stack: 5000 }, idx);
  });

  const initialTotalChips = 6 * 5000;

  for (let h = 0; h < 250; h++) {
    // Re-top busted AI players by tracking total injections
    const alive = table.getEligibleForNextHand();
    if (alive.length < 2) break;

    table.startHand();
    let safety = 0;
    while (table.inHand && safety < 200) {
      safety++;
      const snap = table.getSnapshot();
      const actor = snap.seats[snap.actionSeat];
      const action = decideAIAction(snap, actor.id, { chipUnit: 1, rng });
      table.act(actor.id, action);
    }
    assert.equal(table.inHand, false, `Hand ${h + 1} should terminate cleanly`);

    const sumStacks = table.getSeatedPlayers().reduce((s, p) => s + p.stack, 0);
    assert.equal(sumStacks, initialTotalChips, `Chip conservation broken on hand ${h + 1}`);
  }

  // Also test raked cash table conservation: sum(stacks) + cumulativeRake === initial
  const cashRng = makeSeededRng(888);
  const cashTable = new PokerTable({
    maxSeats: 6,
    smallBlind: 100,
    bigBlind: 200,
    chipUnit: 100,
    rakePercent: 0.05,
    rakeCap: 400,
    rng: cashRng,
  });
  for (let i = 0; i < 6; i++) {
    cashTable.seatPlayer({ id: `c_${i}`, name: `C_${i}`, archetypeId: archetypes[i], stack: 20000 }, i);
  }
  let totalRake = 0;
  for (let h = 0; h < 100; h++) {
    if (cashTable.getEligibleForNextHand().length < 2) break;
    cashTable.startHand();
    let guard = 0;
    while (cashTable.inHand && guard < 200) {
      guard++;
      const snap = cashTable.getSnapshot();
      const actor = snap.seats[snap.actionSeat];
      cashTable.act(actor.id, decideAIAction(snap, actor.id, { chipUnit: 100, rng: cashRng }));
    }
    totalRake += cashTable.handSummary.totalRakeTaken;
    const sumStacks = cashTable.getSeatedPlayers().reduce((s, p) => s + p.stack, 0);
    assert.equal(sumStacks + totalRake, 6 * 20000, `Raked cash conservation broken on hand ${h + 1}`);
  }
});
