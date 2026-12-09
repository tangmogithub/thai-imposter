/**
 * Post-round Party Awards / Funny Titles generator (th, en, ja, ko, zh).
 * Deterministic from round players, voteHistory, and winner.
 */
const AWARDS_I18N = {
  th: {
    mvp: '🏆 MVP ประจำรอบ',
    bluffer: '🎭 เนียนระดับออสการ์',
    detective: '⚡ มือไวใจถึง',
    chaos: '🤡 ตัวโดนประจำห้อง',
  },
  en: {
    mvp: '🏆 Party MVP',
    bluffer: '🎭 Master Bluffer',
    detective: '⚡ Fastest Detective',
    chaos: '🤡 Sus Magnet',
  },
  ja: {
    mvp: '🏆 今夜のMVP',
    bluffer: '🎭 名優ウルフ',
    detective: '⚡ 最速名探偵',
    chaos: '🤡 疑惑の的',
  },
  ko: {
    mvp: '🏆 이번 판 MVP',
    bluffer: '🎭 연기 대상',
    detective: '⚡ 번개 명탐정',
    chaos: '🤡 억울한 의심왕',
  },
  zh: {
    mvp: '🏆 本局 MVP',
    bluffer: '🎭 奧斯卡影帝',
    detective: '⚡ 神速名偵探',
    chaos: '🤡 背鍋吸票王',
  },
};

function computePartyAwards(players, voteHistory, winner, lang = 'en') {
  if (!Array.isArray(players) || players.length === 0 || !winner) return [];
  const L = AWARDS_I18N[lang] || AWARDS_I18N.en;
  const awards = [];
  const used = new Set();

  // 1. Party MVP (highest score overall; tie-break by pointsAwarded)
  const ptsMap = winner.pointsAwarded || {};
  const mvp = [...players].sort((a, b) => (b.score - a.score) || ((ptsMap[b.id] || 0) - (ptsMap[a.id] || 0)))[0];
  if (mvp && mvp.score > 0) {
    awards.push({ playerId: mvp.id, name: mvp.name, avatar: mvp.avatar, badge: L.mvp });
    used.add(mvp.id);
  }

  // 2. Master Bluffer (surviving or winning Imposter/Mr.White)
  if (winner.team === 'imposter' || winner.team === 'mrwhite') {
    const bluffer = players.find((p) => (p.role === 'imposter' || p.role === 'mrwhite') && (!p.eliminated || (ptsMap[p.id] || 0) >= 3));
    if (bluffer) {
      awards.push({ playerId: bluffer.id, name: bluffer.name, avatar: bluffer.avatar, badge: L.bluffer });
      used.add(bluffer.id);
    }
  }

  // 3. Fastest Detective (fastest accurate vote on a bad guy)
  const accurateVotes = (voteHistory || [])
    .filter((v) => v.targetRole === 'imposter' || v.targetRole === 'mrwhite')
    .sort((a, b) => (a.elapsedMs ?? 999999) - (b.elapsedMs ?? 999999));
  const fastestVote = accurateVotes.find((v) => !used.has(v.voterId)) || accurateVotes[0];
  if (fastestVote) {
    const det = players.find((p) => p.id === fastestVote.voterId);
    if (det && !used.has(det.id)) {
      awards.push({ playerId: det.id, name: det.name, avatar: det.avatar, badge: L.detective });
      used.add(det.id);
    }
  }

  // 4. Sus Magnet (civilian who got the most votes or voted wrong)
  const voteTargets = {};
  for (const v of voteHistory || []) {
    if (v.targetId) voteTargets[v.targetId] = (voteTargets[v.targetId] || 0) + 1;
  }
  const susCiv = players
    .filter((p) => p.role === 'civilian' && !used.has(p.id) && (voteTargets[p.id] || 0) > 0)
    .sort((a, b) => (voteTargets[b.id] || 0) - (voteTargets[a.id] || 0))[0];
  if (susCiv) {
    awards.push({ playerId: susCiv.id, name: susCiv.name, avatar: susCiv.avatar, badge: L.chaos });
  }

  return awards.slice(0, 3);
}

module.exports = { computePartyAwards };
