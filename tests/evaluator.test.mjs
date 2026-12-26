import test from 'node:test';
import assert from 'node:assert/strict';
import { compareEvaluatedHands, evaluateHand, HAND_CATEGORIES } from '../src/engine/evaluator.js';
import { analyzePostflopHand, preflopStrength } from '../src/engine/equity.js';

test('Evaluates all 10 Texas Holdem hand ranks in strict ascending order', () => {
  const hands = [
    evaluateHand(['As', 'Kd', '9c', '6h', '2s', '3d', '4c']), // High Card
    evaluateHand(['As', 'Ad', '9c', '6h', '2s', '3d', '4c']), // One Pair
    evaluateHand(['As', 'Ad', 'Kc', 'Kh', '2s', '3d', '4c']), // Two Pair
    evaluateHand(['Qs', 'Qd', 'Qc', '9h', '2s', '3d', '4c']), // Three of a Kind
    evaluateHand(['As', '2d', '3c', '4h', '5s', 'Kd', '9c']), // Wheel Straight (5 high)
    evaluateHand(['6s', '2d', '3c', '4h', '5s', 'Kd', '9c']), // 6-High Straight
    evaluateHand(['As', 'Js', '8s', '4s', '2s', 'Kd', '9c']), // Flush
    evaluateHand(['Ks', 'Kd', 'Kc', '4h', '4s', '2d', '9c']), // Full House
    evaluateHand(['Ts', 'Td', 'Tc', 'Th', 'As', '2d', '9c']), // Four of a Kind
    evaluateHand(['As', '2s', '3s', '4s', '5s', 'Kd', '9c']), // Steel Wheel Straight Flush
    evaluateHand(['As', 'Ks', 'Qs', 'Js', 'Ts', '2d', '9c']), // Royal Flush
  ];

  assert.equal(hands[0].category, HAND_CATEGORIES.HIGH_CARD);
  assert.equal(hands[4].category, HAND_CATEGORIES.STRAIGHT);
  assert.equal(hands[4].tiebreakers[0], 5);
  assert.equal(hands[10].label, 'Royal Flush');

  for (let i = 0; i < hands.length - 1; i++) {
    assert.ok(
      compareEvaluatedHands(hands[i + 1], hands[i]) > 0,
      `Expected ${hands[i + 1].label} to beat ${hands[i].label}`
    );
  }
});

test('Breaks ties accurately on kickers and detects exact split pots', () => {
  const board = ['Ah', 'Kd', '9s', '5c', '2h'];
  const p1 = evaluateHand(['Ac', 'Qd', ...board]); // Pair of Aces, K-Q-9 kickers
  const p2 = evaluateHand(['As', 'Jd', ...board]); // Pair of Aces, K-J-9 kickers
  assert.ok(compareEvaluatedHands(p1, p2) > 0);

  // Playing the board (identical straight on board)
  const straightBoard = ['Ts', '9d', '8c', '7h', '6s'];
  const s1 = evaluateHand(['2c', '3d', ...straightBoard]);
  const s2 = evaluateHand(['Ah', 'Kh', ...straightBoard]);
  assert.equal(compareEvaluatedHands(s1, s2), 0);

  // Higher straight beats board straight
  const s3 = evaluateHand(['Jh', '2d', ...straightBoard]);
  assert.ok(compareEvaluatedHands(s3, s2) > 0);
});

test('Postflop analyzer detects flush draw, OESD, gutshot, and combo draws accurately', () => {
  const combo = analyzePostflopHand(['Ah', 'Kh'], ['Qh', 'Jh', '2c']);
  assert.equal(combo.draws.nutFlushDraw, true);
  assert.equal(combo.draws.flushDraw, true);
  assert.equal(combo.draws.gutshot, true); // Only Ten makes Broadway straight!

  const oesd = analyzePostflopHand(['9s', '8d'], ['7c', '6h', 'Kd']);
  assert.equal(oesd.draws.oesd, true);
  assert.equal(oesd.draws.flushDraw, false);

  assert.ok(preflopStrength(['As', 'Ah']) > preflopStrength(['As', 'Ks']));
  assert.ok(preflopStrength(['As', 'Ks']) > preflopStrength(['7c', '2d']));
});
