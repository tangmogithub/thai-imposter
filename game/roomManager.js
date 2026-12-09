/**
 * Room state model, role distribution, speaking order, and player-scoped state projection.
 */
const { getPacksForLang, normalizeLang } = require('../data/words/index');
const { BOT_PERSONAS, getBotDisplayName, isAiConfigured, getAiStatus } = require('../services/ai');

const AVATARS = ['🐱', '🐶', '🦊', '🐼', '🐸', '🐵', '🐯', '🦁', '🐮', '🐷', '🐰', '🐻', '🐙', '🦄', '🐤', '🦖'];

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generateRoomCode(existingRooms) {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return existingRooms.has(code) ? generateRoomCode(existingRooms) : code;
}

function createRoomObject(existingRooms, hostPlayer, initialLang = 'en') {
  const code = generateRoomCode(existingRooms);
  const lang = normalizeLang(initialLang);
  const packs = getPacksForLang(lang);
  return {
    code,
    hostId: hostPlayer.id,
    createdAt: Date.now(),
    phase: 'lobby',
    roundNumber: 0,
    subRound: 0,
    players: [hostPlayer],
    settings: {
      lang,
      isPublic: false,
      mode: 'simple',
      selectedPacks: Object.keys(packs),
      useCustomOnly: false,
      imposterCount: 1,
      mrWhiteCount: 0,
      turnSeconds: 45,
      allowImposterFirst: false,
    },
    customPairs: [],
    usedPairKeys: new Set(),
    deviceSeenOrder: new Map(),
    currentPair: null,
    starterPlayerId: null,
    speakingOrder: [],
    currentSpeakerIndex: 0,
    turnEndsAt: null,
    turnTimer: null,
    votingStartedAt: null,
    votes: {},
    voteElapsedMs: {},
    pendingBotVoteChats: [],
    voteHistory: [],
    clues: [],
    chat: [],
    botThinkingId: null,
    lastBotChatReplyAt: 0,
    lastEliminated: null,
    mrWhiteGuessTarget: null,
    winner: null,
  };
}

function computeSafeRoleCounts(playerCount, requestedImposters, requestedMrWhites) {
  const maxBadGuys = Math.max(1, Math.floor((playerCount - 1) / 2));
  let imp = Math.max(0, Math.min(requestedImposters, maxBadGuys));
  let mrw = Math.max(0, Math.min(requestedMrWhites, maxBadGuys - imp));
  if (imp === 0 && mrw === 0) imp = 1;
  return { imposterCount: imp, mrWhiteCount: mrw };
}

function pickSpeakingOrder(room, alivePlayers) {
  let ordered = shuffle(alivePlayers);
  if (!room.settings.allowImposterFirst && ordered.length > 1) {
    const firstIsBad = ordered[0].role === 'imposter' || ordered[0].role === 'mrwhite';
    if (firstIsBad) {
      const civIdx = ordered.findIndex((p) => p.role === 'civilian');
      if (civIdx > 0) {
        [ordered[0], ordered[civIdx]] = [ordered[civIdx], ordered[0]];
      }
    }
  }
  return ordered.map((p) => p.id);
}

const MAX_BOTS_PER_ROOM = 5;

function addOneBotToRoom(room) {
  const botCount = room.players.filter((p) => p.isBot).length;
  if (botCount >= MAX_BOTS_PER_ROOM) return { error: `เพิ่มบอทได้สูงสุด ${MAX_BOTS_PER_ROOM} ตัวครับ` };
  if (room.players.length >= 16) return { error: 'ห้องเต็มแล้วครับ' };

  const usedIds = new Set(room.players.map((p) => p.id));
  const available = BOT_PERSONAS.filter((b) => !usedIds.has(b.id));
  if (available.length === 0) return { error: 'ไม่มีบอทว่างแล้วครับ' };

  // Randomly pick from the 20-character AI roster, localized to room language!
  const persona = available[Math.floor(Math.random() * available.length)];
  const lang = normalizeLang(room.settings?.lang);
  const displayName = getBotDisplayName(persona, lang);

  room.players.push({
    id: persona.id,
    socketId: null,
    name: displayName,
    avatar: persona.avatar,
    style: persona.style,
    isBot: true,
    connected: true,
    score: 0,
    role: null,
    word: null,
    eliminated: false,
  });
  return { ok: true, botName: displayName };
}

function buildStateForPlayer(room, viewerId) {
  const revealAll = room.phase === 'simple_reveal' || room.phase === 'full_gameover';
  const me = room.players.find((p) => p.id === viewerId) || null;

  const publicPlayers = room.players.map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    isBot: Boolean(p.isBot),
    connected: p.connected,
    score: p.score,
    eliminated: p.eliminated,
    isHost: p.id === room.hostId,
    hasVoted: Boolean(room.votes[p.id]),
    role: revealAll ? p.role : p.eliminated ? p.role : null,
    word: revealAll ? p.word : null,
  }));

  const currentSpeakerId =
    room.phase === 'full_speaking' ? room.speakingOrder[room.currentSpeakerIndex] || null : null;

  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    roundNumber: room.roundNumber,
    subRound: room.subRound,
    aiConfigured: isAiConfigured(),
    aiStatus: getAiStatus(),
    settings: room.settings,
    customPairCount: room.customPairs.length,
    customPairs: room.customPairs.map((cp) => ({
      id: cp.id,
      addedBy: cp.addedBy,
      preview: `คู่คำโดย ${cp.addedBy}`,
    })),
    players: publicPlayers,
    me: me
      ? {
          id: me.id,
          name: me.name,
          avatar: me.avatar,
          isHost: me.id === room.hostId,
          eliminated: me.eliminated,
          isMrWhite: me.role === 'mrwhite',
          word: me.word,
          role: revealAll ? me.role : null,
          myVote: room.votes[me.id] || null,
        }
      : null,
    packInfo: room.currentPair
      ? {
          pairKey: room.currentPair.pairKey,
          packName: room.currentPair.packName,
          packEmoji: room.currentPair.packEmoji,
          civilianWord: revealAll ? room.currentPair.civilianWord : null,
          imposterWord: revealAll ? room.currentPair.imposterWord : null,
        }
      : null,
    starterPlayerId: room.starterPlayerId,
    speakingOrder: room.speakingOrder,
    currentSpeakerIndex: room.currentSpeakerIndex,
    currentSpeakerId,
    turnEndsAt: room.turnEndsAt,
    botThinkingId: room.botThinkingId,
    clues: room.clues,
    chat: room.chat,
    lastEliminated: room.lastEliminated,
    mrWhiteGuessTarget: room.mrWhiteGuessTarget,
    winner: room.winner,
    roleCounts: computeSafeRoleCounts(
      Math.max(3, room.players.length),
      room.settings.imposterCount,
      room.settings.mrWhiteCount
    ),
  };
}

module.exports = {
  AVATARS,
  shuffle,
  createRoomObject,
  computeSafeRoleCounts,
  pickSpeakingOrder,
  addOneBotToRoom,
  buildStateForPlayer,
};
