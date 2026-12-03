/**
 * Pure, deterministic win-condition & scoring engine for "ใครเนียน?" (Thai Imposter).
 *
 * Scoring rules:
 * - Each player's decisive vote is their LATEST vote in the round (so changing your mind
 *   from right -> wrong in a later sub-round does NOT award points).
 * - Speed rank is computed by elapsed ms since that sub-round's voting started (`elapsedMs`),
 *   NOT raw Unix timestamp, so sub-round 1 vs sub-round 2 votes are compared fairly.
 * - Civilians Win (all Imposters & Mr. Whites eliminated):
 *     - Anyone (Civilian OR self-voting Imposter/Mr.White) whose decisive vote targeted
 *       a real Imposter/Mr.White earns speed-ranked points: 1st = +3, 2nd = +2, 3rd+ = +1.
 *     - Anyone whose decisive vote targeted a Civilian (or didn't vote) earns 0.
 * - Imposter / Mr. White Win (aliveCivilians <= 1 or aliveBad >= aliveCivilians):
 *     - Surviving Imposter/Mr.White: +3.
 *     - Eliminated Imposter/Mr.White teammate: max(1, speedPoints if self-voted).
 *     - Civilians whose decisive vote targeted a real Imposter/Mr.White: +2 (fastest) or +1 (others).
 *     - Civilians who voted wrong: 0.
 * - Mr. White Comeback Win (exact guess of Civilian word):
 *     - Mr. White guesser: +4.
 *     - Civilians who voted for Mr. White: +1; everyone else: 0.
 */

function getDecisiveCorrectVotes(voteHistory) {
  // Keep only each voter's LATEST vote in the round
  const latestByVoter = new Map();
  for (const v of voteHistory || []) {
    latestByVoter.set(v.voterId, v);
  }

  // Filter to players whose latest vote targeted an Imposter or Mr. White
  // (includes Imposter/Mr. White self-voting!)
  const correctList = [];
  for (const [voterId, v] of latestByVoter.entries()) {
    if (v.targetRole === 'imposter' || v.targetRole === 'mrwhite') {
      correctList.push({
        voterId,
        elapsedMs: typeof v.elapsedMs === 'number' ? v.elapsedMs : 999999,
      });
    }
  }

  // Sort fastest first
  correctList.sort((a, b) => a.elapsedMs - b.elapsedMs);
  return correctList.map((item) => item.voterId);
}

function speedPointsForRank(rankIdx) {
  if (rankIdx === -1) return 0;
  if (rankIdx === 0) return 3;
  if (rankIdx === 1) return 2;
  return 1;
}

function evaluateWinCondition(players, voteHistory) {
  const alive = players.filter((p) => !p.eliminated);
  const aliveCivs = alive.filter((p) => p.role === 'civilian');
  const aliveImps = alive.filter((p) => p.role === 'imposter');
  const aliveMrW = alive.filter((p) => p.role === 'mrwhite');
  const aliveBad = aliveImps.length + aliveMrW.length;

  const correctRanked = getDecisiveCorrectVotes(voteHistory);

  // Outcome A: Civilians Win
  if (aliveBad === 0) {
    const pointsAwarded = {};
    const scoreReasons = {};

    for (const p of players) {
      const rankIdx = correctRanked.indexOf(p.id);
      const pts = speedPointsForRank(rankIdx);
      const isBad = p.role === 'imposter' || p.role === 'mrwhite';

      if (pts > 0) {
        pointsAwarded[p.id] = pts;
        if (isBad) {
          scoreReasons[p.id] = rankIdx === 0 ? '⚡ รู้ตัวว่าเป็นสายลับ (ไวสุด!)' : '🎯 รู้ตัวว่าเป็นสายลับ!';
        } else {
          scoreReasons[p.id] =
            rankIdx === 0 ? '⚡ โหวตถูกไวสุด!' : rankIdx === 1 ? '🎯 โหวตถูก (อันดับ 2)' : '🎯 โหวตถูก';
        }
      } else {
        pointsAwarded[p.id] = 0;
        scoreReasons[p.id] = isBad ? 'โดนจับได้' : '❌ โหวตพลาด';
      }
    }

    return {
      team: 'civilian',
      title: 'ฝ่ายชาวบ้านชนะ! 🎉',
      reason: 'จับสายลับได้ครบแล้ว! (โหวตถูกไวสุด +3, อันดับสอง +2, อื่นๆ +1)',
      pointsAwarded,
      scoreReasons,
    };
  }

  // Outcome B: Imposter / Mr. White Win by Survival
  if (aliveCivs.length <= 1 || aliveBad >= aliveCivs.length) {
    const pointsAwarded = {};
    const scoreReasons = {};

    for (const p of players) {
      const rankIdx = correctRanked.indexOf(p.id);
      const isBad = p.role === 'imposter' || p.role === 'mrwhite';

      if (isBad) {
        const pts = p.eliminated ? Math.max(1, speedPointsForRank(rankIdx)) : 3;
        pointsAwarded[p.id] = pts;
        scoreReasons[p.id] = p.eliminated
          ? rankIdx !== -1
            ? '🎯 รู้ตัวว่าเป็นสายลับ!'
            : '😈 ทีมสายลับชนะ'
          : '😈 เนียนจนรอด!';
      } else if (rankIdx !== -1) {
        const pts = rankIdx === 0 ? 2 : 1;
        pointsAwarded[p.id] = pts;
        scoreReasons[p.id] = rankIdx === 0 ? '⚡ จับพิรุธถูกไวสุด!' : '🎯 จับพิรุธถูก';
      } else {
        pointsAwarded[p.id] = 0;
        scoreReasons[p.id] = '❌ โหวตพลาด';
      }
    }

    const onlyMrW = aliveImps.length === 0 && aliveMrW.length > 0;
    return {
      team: onlyMrW ? 'mrwhite' : 'imposter',
      title: onlyMrW ? 'Mr. White เนียนจนชนะ! 🕵️‍♂️' : 'ฝ่าย Imposter ชนะ! 😈',
      reason: 'สายลับอยู่รอดจนชาวบ้านเหลือจำนวนไม่พอจับแล้ว!',
      pointsAwarded,
      scoreReasons,
    };
  }

  return null;
}

function buildMrWhiteGuessWin(players, guesser, civilianWord, voteHistory) {
  const correctRanked = getDecisiveCorrectVotes(voteHistory);
  const pointsAwarded = {};
  const scoreReasons = {};

  for (const p of players) {
    if (p.id === guesser.id) {
      pointsAwarded[p.id] = 4;
      scoreReasons[p.id] = '🤯 เดาคำลับถูก!';
    } else if (p.role === 'civilian' && correctRanked.includes(p.id)) {
      pointsAwarded[p.id] = 1;
      scoreReasons[p.id] = '🎯 จับ Mr. White ถูก';
    } else {
      pointsAwarded[p.id] = 0;
      scoreReasons[p.id] = p.role === 'civilian' ? '❌ โหวตพลาด' : '';
    }
  }

  return {
    team: 'mrwhite',
    title: `Mr. White (${guesser.name}) เดาคำถูก! 🤯`,
    reason: `เดาคำลับ "${civilianWord}" ได้เป๊ะๆ พลิกกลับมาชนะทันที!`,
    pointsAwarded,
    scoreReasons,
  };
}

function applyWinnerPoints(players, winner) {
  if (!winner || !winner.pointsAwarded) return;
  for (const p of players) {
    const pts = winner.pointsAwarded[p.id] || 0;
    if (pts > 0) p.score += pts;
  }
}

module.exports = {
  getDecisiveCorrectVotes,
  evaluateWinCondition,
  buildMrWhiteGuessWin,
  applyWinnerPoints,
};
