import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from '../src/engine/table.js';
import { ARCHETYPE_IDS } from '../src/ai/archetypes.js';
import { decideAIAction } from '../src/ai/decision.js';
import { TableHUD } from '../src/ai/hud.js';

function makeSeededRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('All 10 archetypes exist and produce clearly differentiated VPIP/PFR play styles over 300 hands', () => {
  assert.equal(ARCHETYPE_IDS.length, 10);

  const rng = makeSeededRng(9001);
  const hud = new TableHUD();
  const table = new PokerTable({
    maxSeats: 6,
    smallBlind: 10,
    bigBlind: 20,
    chipUnit: 1,
    rng,
  });

  const lineup = [
    { id: 'station', name: 'Station', archetypeId: 'calling_station' },
    { id: 'nit', name: 'Nit', archetypeId: 'nit' },
    { id: 'tag', name: 'TAG', archetypeId: 'tag' },
    { id: 'lag', name: 'LAG', archetypeId: 'lag' },
    { id: 'maniac', name: 'Maniac', archetypeId: 'maniac' },
    { id: 'whale', name: 'Whale', archetypeId: 'vip_whale' },
  ];

  lineup.forEach((p, idx) => table.seatPlayer({ ...p, stack: 4000 }, idx));

  for (let h = 0; h < 300; h++) {
    // Reset stacks each hand to isolate pure archetype frequencies without short-stack distortion
    for (const s of table.seats) {
      if (s) s.stack = 4000;
    }
    table.startHand();
    let guard = 0;
    while (table.inHand && guard < 200) {
      guard++;
      const snap = table.getSnapshot();
      const actor = snap.seats[snap.actionSeat];
      table.act(actor.id, decideAIAction(snap, actor.id, { chipUnit: 1, rng }));
    }
    hud.recordHand(table.getSnapshot());
  }

  const rStation = hud.getPlayerRead('station');
  const rNit = hud.getPlayerRead('nit');
  const rTag = hud.getPlayerRead('tag');
  const rLag = hud.getPlayerRead('lag');
  const rManiac = hud.getPlayerRead('maniac');
  const rWhale = hud.getPlayerRead('whale');

  // Verify strong behavioral separation across play styles!
  assert.ok(
    rStation.vpip > rNit.vpip + 20,
    `Expected Station VPIP (${rStation.vpip}%) >> Nit VPIP (${rNit.vpip}%)`
  );
  assert.ok(
    rWhale.vpip > rTag.vpip + 15,
    `Expected Whale VPIP (${rWhale.vpip}%) >> TAG VPIP (${rTag.vpip}%)`
  );
  assert.ok(
    rManiac.pfr > rStation.pfr + 15,
    `Expected Maniac PFR (${rManiac.pfr}%) >> Station PFR (${rStation.pfr}%)`
  );
  assert.ok(
    rLag.pfr > rNit.pfr + 8,
    `Expected LAG PFR (${rLag.pfr}%) > Nit PFR (${rNit.pfr}%)`
  );
  assert.ok(
    rStation.pfr < rStation.vpip * 0.55,
    `Expected Calling Station to be passive (PFR ${rStation.pfr}% < 55% of VPIP ${rStation.vpip}%)`
  );
});
