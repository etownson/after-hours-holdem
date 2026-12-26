import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_CATALOG,
  assessBankrollRisk,
  getDateInfo,
  getScheduleForDay,
} from '../src/career/events.js';
import { TournamentManager, computePayoutSchedule } from '../src/career/mtt.js';
import { PokerTable } from '../src/engine/table.js';
import { decideAIAction } from '../src/ai/decision.js';
import {
  DAY_JOB,
  PRO_REQUIREMENTS,
  advanceCalendarToDay,
  createInitialCareerState,
  executeTurnPro,
  exportSaveBundle,
  getProProgress,
  parseImportedSave,
  recordEventResult,
  transferFromSavings,
} from '../src/career/state.js';
import { TableHUD } from '../src/ai/hud.js';

function makeSeededRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('Calendar generates all 3 event formats across stakes & difficulties over 30 days', () => {
  const seenFormats = new Set();
  const seenEvents = new Set();
  let paydays = 0;

  for (let d = 0; d < 60; d++) {
    const info = getDateInfo(d);
    if (info.isPayday) paydays++;
    const events = getScheduleForDay(d);
    assert.ok(events.length >= 3, `Day ${d} should have at least 3 events`);
    for (const ev of events) {
      seenFormats.add(ev.format);
      seenEvents.add(ev.id);
    }
  }

  assert.deepEqual([...seenFormats].sort(), ['cash', 'casual_sng', 'mtt']);
  assert.ok(seenEvents.size >= 12, `Expected broad event variety, got ${seenEvents.size}`);
  assert.ok(paydays >= 4, `Expected biweekly paydays across 60 days, got ${paydays}`);
});

test('Payout schedules sum EXACTLY to prize pool for every casual SNG and MTT event', () => {
  for (const ev of Object.values(EVENT_CATALOG)) {
    if (ev.format === 'cash') continue;
    const payouts = computePayoutSchedule(ev);
    const totalPool = ev.buyIn * ev.totalPlayers;
    const sum = payouts.reduce((a, b) => a + b, 0);
    assert.equal(sum, totalPool, `Payout mismatch for ${ev.id}: ${sum} !== ${totalPool}`);
    for (let i = 0; i < payouts.length - 1; i++) {
      assert.ok(
        payouts[i] >= payouts[i + 1],
        `Payouts must be monotonically non-increasing for ${ev.id}`
      );
    }
  }
});

test('Full 90-player Multi-Table Tournament simulates to completion with exact chip conservation', () => {
  const rng = makeSeededRng(5555);
  const event = { ...EVENT_CATALOG.sunday_regional_mtt, instanceKey: '6:sunday_regional_mtt', dayIndex: 6 };
  const tm = new TournamentManager(event, rng);
  const blinds = tm.getCurrentBlinds();

  const table = new PokerTable({
    maxSeats: event.seatsPerTable,
    smallBlind: blinds.sb,
    bigBlind: blinds.bb,
    ante: blinds.ante,
    chipUnit: 1,
    rng,
  });

  const roster = tm.initializeField('Hero');
  roster.forEach((p, idx) => table.seatPlayer(p, idx));
  // Let Hero play as a TAG AI for automated full-tournament stress test
  table.getPlayer('hero').archetypeId = 'tag';

  const expectedTotalChips = event.totalPlayers * event.startingStack;
  let outcome = null;
  let hands = 0;

  while (!outcome?.finished && hands < 600) {
    hands++;
    table.startHand();
    let guard = 0;
    while (table.inHand && guard < 200) {
      guard++;
      const snap = table.getSnapshot();
      const actor = snap.seats[snap.actionSeat];
      const tState = tm.getTelemetry(table);
      table.act(actor.id, decideAIAction(snap, actor.id, { tournamentState: tState, chipUnit: 1, rng }));
    }
    outcome = tm.onHandComplete(table);

    // Total chips across Hero's table + virtual field MUST be conserved!
    const tableChips = table.getSeatedPlayers().reduce((s, p) => s + p.stack, 0);
    const virtualChips = tm.virtualPlayers.reduce((s, p) => s + p.stack, 0);
    assert.equal(
      tableChips + virtualChips,
      expectedTotalChips,
      `MTT chip leak on hand ${hands}`
    );
  }

  assert.ok(outcome && outcome.finished, '90-player MTT should finish within 600 hands');
  assert.ok(outcome.place >= 1 && outcome.place <= 90, `Valid place expected, got ${outcome.place}`);
  assert.equal(outcome.payout, tm.getPayoutForPlace(outcome.place));
});

test('Career bankroll management, day-job paydays, and Quit Job / Turn Pro victory progression', () => {
  const state = createInitialCareerState('Alex');
  assert.equal(state.bankroll, DAY_JOB.startingBankroll);
  assert.equal(getProProgress(state).canTurnPro, false);

  // Risk assessment check
  assert.equal(assessBankrollRisk(2000, 50000).level, 'safe'); // $20 on $500 = 4%
  assert.equal(assessBankrollRisk(5000, 50000).level, 'moderate'); // $50 on $500 = 10%
  assert.equal(assessBankrollRisk(60000, 50000).level, 'unaffordable');

  // Advance 15 days -> should collect at least 1 payday into Day-Job Savings
  const adv = advanceCalendarToDay(state, 15);
  assert.ok(adv.paydaysCollected >= 1);
  assert.ok(state.personalSavings > DAY_JOB.startingSavings);

  // Transfer savings to bankroll does NOT count as netPokerProfit
  const profitBefore = state.netPokerProfit;
  assert.equal(transferFromSavings(state, 10000), true);
  assert.equal(state.netPokerProfit, profitBefore);

  // Simulate winning 8 events totaling > $50,000 bankroll and > $25,000 poker profit
  const ev = { ...EVENT_CATALOG.high_roller_circuit_mtt, instanceKey: '15:hr', dayIndex: 15 };
  for (let i = 0; i < 8; i++) {
    state.bankroll -= 100000;
    recordEventResult(state, {
      event: { ...ev, instanceKey: `${15 + i}:hr` },
      totalBuyIn: 100000,
      cashOut: 800000, // +$7,000 net per event -> +$56,000 total!
      handsPlayed: 45,
      vpipHands: 12,
      pfrHands: 9,
      place: 1,
      totalEntrants: 270,
      isFinalTable: true,
    });
  }

  assert.ok(state.bankroll >= PRO_REQUIREMENTS.targetBankroll);
  assert.ok(state.netPokerProfit >= PRO_REQUIREMENTS.minPokerProfit);
  assert.equal(getProProgress(state).canTurnPro, true);

  assert.equal(executeTurnPro(state), true);
  assert.equal(state.hasTurnedPro, true);
});

test('Mid-session serialization & save file export/import round-trips PokerTable, MTT, and HUD cleanly', () => {
  const rng = makeSeededRng(4242);
  const career = createInitialCareerState('Hero');
  const event = { ...EVENT_CATALOG.bar_league_mtt, instanceKey: '2:bar_league_mtt', dayIndex: 2 };
  const tm = new TournamentManager(event, rng);
  const b = tm.getCurrentBlinds();
  const table = new PokerTable({
    maxSeats: event.seatsPerTable,
    smallBlind: b.sb,
    bigBlind: b.bb,
    ante: b.ante,
    rng,
  });
  tm.initializeField('Hero').forEach((p, idx) => table.seatPlayer(p, idx));
  const hud = new TableHUD();

  // Play 1 full hand so HUD has stats, then start hand #2 and pause mid-hand
  table.startHand();
  while (table.inHand) {
    const snap = table.getSnapshot();
    const actor = snap.seats[snap.actionSeat];
    table.act(actor.id, decideAIAction(snap, actor.id, { chipUnit: 1, rng }));
  }
  hud.recordHand(table.getSnapshot());
  tm.onHandComplete(table);

  table.startHand();
  const beforeSnap = table.getSnapshot();

  // Bundle into JSON save file and re-parse
  const activeSession = {
    version: 1,
    event,
    totalBuyInCents: event.buyIn,
    sessionHands: 1,
    table: table.serialize(),
    tm: tm.serialize(),
    hud: hud.serialize(),
  };
  const jsonText = exportSaveBundle(career, activeSession);
  const imported = parseImportedSave(jsonText);

  assert.equal(imported.careerState.bankroll, career.bankroll);
  assert.ok(imported.activeSession);

  // Restore table, MTT, HUD and verify exact mid-hand fidelity
  const restoredTable = PokerTable.deserialize(imported.activeSession.table, { rng });
  const restoredTM = TournamentManager.deserialize(imported.activeSession.tm, rng);
  const restoredHUD = TableHUD.deserialize(imported.activeSession.hud);

  const afterSnap = restoredTable.getSnapshot();
  assert.equal(afterSnap.handNumber, beforeSnap.handNumber);
  assert.equal(afterSnap.actionSeat, beforeSnap.actionSeat);
  assert.equal(afterSnap.totalPot, beforeSnap.totalPot);
  assert.deepEqual(afterSnap.seats[0].holeCards, beforeSnap.seats[0].holeCards);
  assert.equal(restoredTM.virtualPlayers.length, tm.virtualPlayers.length);
  assert.equal(restoredHUD.getPlayerRead('hero').hands, 1);

  // Finish the restored hand cleanly with zero errors
  while (restoredTable.inHand) {
    const s = restoredTable.getSnapshot();
    const a = s.seats[s.actionSeat];
    restoredTable.act(a.id, decideAIAction(s, a.id, { chipUnit: 1, rng }));
  }
  assert.equal(restoredTable.inHand, false);

  // Invalid JSON should throw a friendly error
  assert.throws(() => parseImportedSave('{bad json'), /not valid JSON/i);
  assert.throws(() => parseImportedSave('{"hello":"world"}'), /Not a valid/i);
});
