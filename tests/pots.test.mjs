import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPots, distributePots } from '../src/engine/pots.js';

test('Builds main pot, multiple side pots, dead money, and uncalled bet refund accurately', () => {
  // P1 all-in for 100
  // P2 folded after putting in 150 (dead money)
  // P3 all-in for 300
  // P4 put in 500 (200 uncalled excess!)
  const { pots, refunds } = buildPots([
    { id: 'p1', totalContributed: 100, folded: false },
    { id: 'p2', totalContributed: 150, folded: true },
    { id: 'p3', totalContributed: 300, folded: false },
    { id: 'p4', totalContributed: 500, folded: false },
  ]);

  // Refund of 200 back to p4
  assert.deepEqual(refunds, [{ id: 'p4', amount: 200 }]);

  // Main pot = 100 * 4 = 400 (eligible: p1, p3, p4)
  // Side pot 1 = (150-100)*3 + (300-150)*2 = 150 + 300 = 450 (eligible: p3, p4)
  assert.equal(pots.length, 2);
  assert.equal(pots[0].amount, 400);
  assert.deepEqual(pots[0].eligibleIds.sort(), ['p1', 'p3', 'p4']);
  assert.equal(pots[1].amount, 450);
  assert.deepEqual(pots[1].eligibleIds.sort(), ['p3', 'p4']);

  // Verify exact conservation: 400 + 450 + 200 refund === 100 + 150 + 300 + 500 = 1050
  const totalIn = 100 + 150 + 300 + 500;
  const totalOut = pots.reduce((s, p) => s + p.amount, 0) + refunds.reduce((s, r) => s + r.amount, 0);
  assert.equal(totalOut, totalIn);
});

test('Distributes split pots with odd chip awarded clockwise from left of Dealer Button', () => {
  const pots = [{ name: 'Main Pot', amount: 101, eligibleIds: ['p1', 'p2'] }];
  const handResults = new Map([
    ['p1', { score: 5000, label: 'Straight', cards: [] }],
    ['p2', { score: 5000, label: 'Straight', cards: [] }],
  ]);

  // p2 is immediately left of button -> p2 gets odd chip (51), p1 gets 50
  const res = distributePots(pots, handResults, ['p2', 'p1'], { chipUnit: 1 });
  assert.equal(res.payoutsByPlayer.get('p2'), 51);
  assert.equal(res.payoutsByPlayer.get('p1'), 50);

  // With chipUnit = 25 (e.g. $0.25 micro cash), pot 175 -> 100 to p2, 75 to p1
  const micro = distributePots(
    [{ name: 'Main Pot', amount: 175, eligibleIds: ['p1', 'p2'] }],
    handResults,
    ['p2', 'p1'],
    { chipUnit: 25 }
  );
  assert.equal(micro.payoutsByPlayer.get('p2'), 100);
  assert.equal(micro.payoutsByPlayer.get('p1'), 75);
});
