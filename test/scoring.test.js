const assert = require('assert');
const {
  evaluateWinCondition,
  buildMrWhiteGuessWin,
  applyWinnerPoints,
} = require('../game/scoring');
const { pickSpeakingOrder } = require('../game/roomManager');

function mkPlayers(defs) {
  return defs.map(([id, role, eliminated = false]) => ({
    id,
    name: id,
    role,
    eliminated,
    score: 0,
  }));
}

console.log('\n🧮 Running Exhaustive Scoring Unit Tests...\n');

// 1. Civilians Win: Fastest right (+3), 2nd right (+2), 3rd right (+1), Wrong voter (0), Imposter who didn't self-vote (0)
{
  const players = mkPlayers([
    ['c1', 'civilian', false],
    ['c2', 'civilian', false],
    ['c3', 'civilian', false],
    ['c4', 'civilian', false],
    ['imp', 'imposter', true],
  ]);
  const votes = [
    { subRound: 1, voterId: 'c2', targetId: 'imp', targetRole: 'imposter', elapsedMs: 1200 },
    { subRound: 1, voterId: 'c1', targetId: 'imp', targetRole: 'imposter', elapsedMs: 2500 },
    { subRound: 1, voterId: 'c3', targetId: 'imp', targetRole: 'imposter', elapsedMs: 4000 },
    { subRound: 1, voterId: 'c4', targetId: 'c1', targetRole: 'civilian', elapsedMs: 900 }, // fast but WRONG!
    { subRound: 1, voterId: 'imp', targetId: 'c1', targetRole: 'civilian', elapsedMs: 800 },
  ];
  const w = evaluateWinCondition(players, votes);
  assert.strictEqual(w.team, 'civilian');
  assert.strictEqual(w.pointsAwarded.c2, 3);
  assert.strictEqual(w.pointsAwarded.c1, 2);
  assert.strictEqual(w.pointsAwarded.c3, 1);
  assert.strictEqual(w.pointsAwarded.c4, 0, 'Fast wrong voter MUST get 0');
  assert.strictEqual(w.pointsAwarded.imp, 0);
  console.log('✅ T1: Civilians Win — Speed rank (+3/+2/+1) & fast wrong voter = 0');
}

// 2. Multi-sub-round mind change: Voter voted RIGHT in subRound 1, changed to WRONG in subRound 2 -> MUST get 0!
{
  const players = mkPlayers([
    ['c1', 'civilian', false],
    ['c2', 'civilian', false],
    ['imp', 'imposter', true],
  ]);
  const votes = [
    // Sub-round 1 (tie)
    { subRound: 1, voterId: 'c1', targetId: 'imp', targetRole: 'imposter', elapsedMs: 500 },
    { subRound: 1, voterId: 'c2', targetId: 'c1', targetRole: 'civilian', elapsedMs: 600 },
    // Sub-round 2 (decisive): c1 changed mind to WRONG, c2 voted RIGHT fast!
    { subRound: 2, voterId: 'c1', targetId: 'c2', targetRole: 'civilian', elapsedMs: 1000 },
    { subRound: 2, voterId: 'c2', targetId: 'imp', targetRole: 'imposter', elapsedMs: 1100 },
    { subRound: 2, voterId: 'imp', targetId: 'imp', targetRole: 'imposter', elapsedMs: 1500 }, // Imposter self-voted!
  ];
  const w = evaluateWinCondition(players, votes);
  assert.strictEqual(w.pointsAwarded.c1, 0, 'Changed mind to wrong in final vote -> 0');
  assert.strictEqual(w.pointsAwarded.c2, 3, 'Fastest decisive right vote -> +3');
  assert.strictEqual(w.pointsAwarded.imp, 2, 'Imposter self-vote 2nd fastest -> +2');
  console.log('✅ T2: Multi-SubRound Mind Change (Right->Wrong = 0) + Imposter Self-Vote (+2)');
}

// 3. Imposter Wins by Survival: Surviving imposter (+3), Civilian who voted right (+2/+1), wrong Civilian (0)
{
  const players = mkPlayers([
    ['c1', 'civilian', false],
    ['c2', 'civilian', true],
    ['imp', 'imposter', false],
  ]);
  const votes = [
    { subRound: 1, voterId: 'c1', targetId: 'imp', targetRole: 'imposter', elapsedMs: 1800 },
    { subRound: 1, voterId: 'c2', targetId: 'c1', targetRole: 'civilian', elapsedMs: 900 },
    { subRound: 1, voterId: 'imp', targetId: 'c2', targetRole: 'civilian', elapsedMs: 1000 },
  ];
  const w = evaluateWinCondition(players, votes);
  assert.strictEqual(w.team, 'imposter');
  assert.strictEqual(w.pointsAwarded.imp, 3);
  assert.strictEqual(w.pointsAwarded.c1, 2);
  assert.strictEqual(w.pointsAwarded.c2, 0);
  console.log('✅ T3: Imposter Wins by Survival (+3), Right Civilian (+2), Wrong Civilian (0)');
}

// 4. Mr. White Guess Win: Mr. White (+4), Civilians who voted Mr. White (+1), Wrong Civilian (0)
{
  const players = mkPlayers([
    ['c1', 'civilian', false],
    ['c2', 'civilian', false],
    ['mrw', 'mrwhite', true],
  ]);
  const votes = [
    { subRound: 1, voterId: 'c1', targetId: 'mrw', targetRole: 'mrwhite', elapsedMs: 1200 },
    { subRound: 1, voterId: 'c2', targetId: 'c1', targetRole: 'civilian', elapsedMs: 1000 },
  ];
  const w = buildMrWhiteGuessWin(players, players[2], 'ขนมจีน', votes);
  applyWinnerPoints(players, w);
  assert.strictEqual(players[2].score, 4);
  assert.strictEqual(players[0].score, 1);
  assert.strictEqual(players[1].score, 0);
  console.log('✅ T4: Mr. White Guess Comeback (+4), Catching Civilian (+1), Wrong Civilian (0)');
}

// 5. Game NOT over yet (2 Civilians + 1 Imposter alive) -> returns null
{
  const players = mkPlayers([
    ['c1', 'civilian', false],
    ['c2', 'civilian', false],
    ['c3', 'civilian', true],
    ['imp', 'imposter', false],
  ]);
  const w = evaluateWinCondition(players, []);
  assert.strictEqual(w, null);
  console.log('✅ T5: Game Continues (2 Civilians vs 1 Imposter) -> returns null');
}

// 6. pickSpeakingOrder returns string IDs (never null/undefined)
{
  const room = { settings: { allowImposterFirst: false } };
  const players = mkPlayers([
    ['p1', 'imposter', false],
    ['p2', 'civilian', false],
    ['p3', 'civilian', false],
    ['p4', 'civilian', false],
  ]);
  const order = pickSpeakingOrder(room, players);
  assert.strictEqual(order.length, 4);
  assert(order.every((id) => typeof id === 'string' && id.length > 0), 'speakingOrder must contain string IDs');
  assert.notStrictEqual(order[0], 'p1', 'imposter should not speak first when allowImposterFirst is false');
  console.log('✅ T6: pickSpeakingOrder returns valid string IDs and respects allowImposterFirst');
}

console.log('\n🎉 ALL 6 UNIT TEST SUITES PASSED!\n');
