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

const SCORING_I18N = {
  th: {
    selfFast: '⚡ รู้ตัวว่าเป็นสายลับ (ไวสุด!)',
    selfVote: '🎯 รู้ตัวว่าเป็นสายลับ!',
    voteFast: '⚡ โหวตถูกไวสุด!',
    vote2nd: '🎯 โหวตถูก (อันดับ 2)',
    voteHit: '🎯 โหวตถูก',
    caught: 'โดนจับได้',
    voteMiss: '❌ โหวตพลาด',
    civTitle: 'ฝ่ายชาวบ้านชนะ! 🎉',
    civReason: 'จับสายลับได้ครบแล้ว! (โหวตถูกไวสุด +3, อันดับสอง +2, อื่นๆ +1)',
    badTeamWin: '😈 ทีมสายลับชนะ',
    badSurvived: '😈 เนียนจนรอด!',
    spotFast: '⚡ จับพิรุธถูกไวสุด!',
    spotHit: '🎯 จับพิรุธถูก',
    mrwWinTitle: 'Mr. White เนียนจนชนะ! 🕵️‍♂️',
    impWinTitle: 'ฝ่าย Imposter ชนะ! 😈',
    badWinReason: 'สายลับอยู่รอดจนชาวบ้านเหลือจำนวนไม่พอจับแล้ว!',
    mrwGuessHit: '🤯 เดาคำลับถูก!',
    mrwCaught: '🎯 จับ Mr. White ถูก',
    mrwGuessTitle: (n) => `Mr. White (${n}) เดาคำถูก! 🤯`,
    mrwGuessReason: (w) => `เดาคำลับ "${w}" ได้เป๊ะๆ พลิกกลับมาชนะทันที!`,
  },
  en: {
    selfFast: '⚡ Self-vote Imposter (Fastest!)',
    selfVote: '🎯 Self-vote Imposter!',
    voteFast: '⚡ Fastest Accurate Vote!',
    vote2nd: '🎯 Accurate Vote (#2)',
    voteHit: '🎯 Accurate Vote',
    caught: 'Caught!',
    voteMiss: '❌ Wrong Vote',
    civTitle: 'Civilians Win! 🎉',
    civReason: 'All Imposters caught! (Fastest +3, #2 +2, Others +1)',
    badTeamWin: '😈 Imposter Team Wins',
    badSurvived: '😈 Survived Undetected!',
    spotFast: '⚡ Fastest Suspect Spot!',
    spotHit: '🎯 Spotted Suspect',
    mrwWinTitle: 'Mr. White Outsmarted Everyone! 🕵️‍♂️',
    impWinTitle: 'Imposters Win! 😈',
    badWinReason: 'The bluffers survived until Civilians were outnumbered!',
    mrwGuessHit: '🤯 Nailed the Secret Word!',
    mrwCaught: '🎯 Caught Mr. White',
    mrwGuessTitle: (n) => `Mr. White (${n}) Guessed It! 🤯`,
    mrwGuessReason: (w) => `Guessed "${w}" spot-on and stole the win!`,
  },
  ja: {
    selfFast: '⚡ ウルフ自首投票（最速！）',
    selfVote: '🎯 ウルフ自首投票！',
    voteFast: '⚡ 最速正解投票！',
    vote2nd: '🎯 正解投票（2位）',
    voteHit: '🎯 正解投票',
    caught: '追放された',
    voteMiss: '❌ 投票ミス',
    civTitle: '市民チームの勝利！🎉',
    civReason: 'ウルフを全員見破った！（最速 +3点、2位 +2点、他 +1点）',
    badTeamWin: '😈 ウルフ陣営の勝利',
    badSurvived: '😈 最後まで生き残った！',
    spotFast: '⚡ 最速で怪しいと看破！',
    spotHit: '🎯 怪しい人を見抜いた',
    mrwWinTitle: 'Mr. White の完全勝利！🕵️‍♂️',
    impWinTitle: 'ウルフの勝利！😈',
    badWinReason: 'ウルフが市民を上回るまで生き残りました！',
    mrwGuessHit: '🤯 お題を的中させた！',
    mrwCaught: '🎯 Mr. White を確保',
    mrwGuessTitle: (n) => `Mr. White (${n}) が逆転正解！🤯`,
    mrwGuessReason: (w) => `お題「${w}」をズバリ当てて大逆転勝利！`,
  },
  ko: {
    selfFast: '⚡ 스파이 자수 투표 (최고 속도!)',
    selfVote: '🎯 스파이 자수 투표!',
    voteFast: '⚡ 최고 속도 적중!',
    vote2nd: '🎯 투표 적중 (2등)',
    voteHit: '🎯 투표 적중',
    caught: '검거됨',
    voteMiss: '❌ 오답 투표',
    civTitle: '시민 팀 승리! 🎉',
    civReason: '스파이를 모두 찾았습니다! (1등 +3점, 2등 +2점, 그 외 +1점)',
    badTeamWin: '😈 스파이 팀 승리',
    badSurvived: '😈 끝까지 생존!',
    spotFast: '⚡ 가장 빠른 눈치!',
    spotHit: '🎯 스파이 의심 적중',
    mrwWinTitle: 'Mr. White 완승! 🕵️‍♂️',
    impWinTitle: '스파이 승리! 😈',
    badWinReason: '스파이가 끝까지 살아남아 승리했습니다!',
    mrwGuessHit: '🤯 제시어 정답 적중!',
    mrwCaught: '🎯 Mr. White 검거',
    mrwGuessTitle: (n) => `Mr. White (${n}) 역전 정답! 🤯`,
    mrwGuessReason: (w) => `제시어 "${w}"를 정확히 맞춰 역전승했습니다!`,
  },
  zh: {
    selfFast: '⚡ 臥底自投（最快！）',
    selfVote: '🎯 臥底自投！',
    voteFast: '⚡ 最快投中臥底！',
    vote2nd: '🎯 投中臥底（第2名）',
    voteHit: '🎯 投中臥底',
    caught: '被抓包了',
    voteMiss: '❌ 投錯人',
    civTitle: '平民陣營獲勝！🎉',
    civReason: '成功揪出所有臥底！（最快 +3分、第2名 +2分、其餘 +1分）',
    badTeamWin: '😈 臥底陣營獲勝',
    badSurvived: '😈 完美隱藏撐到最後！',
    spotFast: '⚡ 最快看穿臥底！',
    spotHit: '🎯 看穿臥底',
    mrwWinTitle: 'Mr. White 騙過全場獲勝！🕵️‍♂️',
    impWinTitle: '臥底獲勝！😈',
    badWinReason: '臥底成功撐到平民人數不足以投票！',
    mrwGuessHit: '🤯 猜中秘密詞彙！',
    mrwCaught: '🎯 抓到 Mr. White',
    mrwGuessTitle: (n) => `Mr. White (${n}) 逆轉猜中！🤯`,
    mrwGuessReason: (w) => `精準猜出平民詞彙「${w}」，直接大逆轉獲勝！`,
  },
};

function evaluateWinCondition(players, voteHistory, lang = 'th') {
  const L = SCORING_I18N[lang] || SCORING_I18N.en;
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
          scoreReasons[p.id] = rankIdx === 0 ? L.selfFast : L.selfVote;
        } else {
          scoreReasons[p.id] =
            rankIdx === 0 ? L.voteFast : rankIdx === 1 ? L.vote2nd : L.voteHit;
        }
      } else {
        pointsAwarded[p.id] = 0;
        scoreReasons[p.id] = isBad ? L.caught : L.voteMiss;
      }
    }

    return {
      team: 'civilian',
      title: L.civTitle,
      reason: L.civReason,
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
            ? L.selfVote
            : L.badTeamWin
          : L.badSurvived;
      } else if (rankIdx !== -1) {
        const pts = rankIdx === 0 ? 2 : 1;
        pointsAwarded[p.id] = pts;
        scoreReasons[p.id] = rankIdx === 0 ? L.spotFast : L.spotHit;
      } else {
        pointsAwarded[p.id] = 0;
        scoreReasons[p.id] = L.voteMiss;
      }
    }

    const onlyMrW = aliveImps.length === 0 && aliveMrW.length > 0;
    return {
      team: onlyMrW ? 'mrwhite' : 'imposter',
      title: onlyMrW ? L.mrwWinTitle : L.impWinTitle,
      reason: L.badWinReason,
      pointsAwarded,
      scoreReasons,
    };
  }

  return null;
}

function buildMrWhiteGuessWin(players, guesser, civilianWord, voteHistory, lang = 'th') {
  const L = SCORING_I18N[lang] || SCORING_I18N.en;
  const correctRanked = getDecisiveCorrectVotes(voteHistory);
  const pointsAwarded = {};
  const scoreReasons = {};

  for (const p of players) {
    if (p.id === guesser.id) {
      pointsAwarded[p.id] = 4;
      scoreReasons[p.id] = L.mrwGuessHit;
    } else if (p.role === 'civilian' && correctRanked.includes(p.id)) {
      pointsAwarded[p.id] = 1;
      scoreReasons[p.id] = L.mrwCaught;
    } else {
      pointsAwarded[p.id] = 0;
      scoreReasons[p.id] = p.role === 'civilian' ? L.voteMiss : '';
    }
  }

  return {
    team: 'mrwhite',
    title: L.mrwGuessTitle(guesser.name),
    reason: L.mrwGuessReason(civilianWord),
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
