const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const {
  getPacksForLang,
  getPackSummariesForLang,
  normalizeLang,
} = require('./data/words/index');
const { generatePromptPayPayload } = require('./services/promptpay');
const {
  BOT_PERSONAS,
  getBotDisplayName,
  isAiConfigured,
  getAiStatus,
  generateBotClue,
  generateBotVote,
  generateMrWhiteGuess,
  generateThemeWordPairs,
  generateGmCommentary,
  generateBotChatReply,
  generatePrivateHint,
} = require('./services/ai');
const {
  evaluateWinCondition,
  buildMrWhiteGuessWin,
  applyWinnerPoints,
} = require('./game/scoring');
const { computePartyAwards } = require('./game/awards');
const { mergeDeviceSeenKeys, pickWordPair } = require('./game/wordPicker');
const {
  AVATARS,
  shuffle,
  createRoomObject,
  computeSafeRoleCounts,
  pickSpeakingOrder,
  addOneBotToRoom,
  buildStateForPlayer,
} = require('./game/roomManager');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const PORT = process.env.PORT || 3000;

// Serve static assets with no-cache on HTML/JS/CSS so PWA users always get latest updates
app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
      if (/\.(html|js|css)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
    },
  })
);
app.get('/favicon.ico', (_req, res) => res.status(204).end());

// ==========================================
// REST API Endpoints & Live Game Stats
// ==========================================
const rooms = new Map();
const globalStats = {
  totalRoomsCreated: 0,
  totalRoundsPlayed: 0,
  totalPlayersJoined: 0,
  startedAt: Date.now(),
};

function getLiveStats() {
  let onlineHumans = 0;
  for (const room of rooms.values()) {
    onlineHumans += room.players.filter((p) => !p.isBot && p.connected).length;
  }
  return {
    onlinePlayers: onlineHumans,
    activeRooms: rooms.size,
    totalRoomsCreated: globalStats.totalRoomsCreated,
    totalRoundsPlayed: globalStats.totalRoundsPlayed,
    totalPlayersJoined: globalStats.totalPlayersJoined,
  };
}

app.get('/api/packs', (req, res) => {
  const lang = normalizeLang(req.query.lang);
  res.json(getPackSummariesForLang(lang));
});

app.get('/api/donate-config', (_req, res) => {
  const promptPayId = (process.env.DONATE_PROMPTPAY_ID || '').trim();
  const promptPayName = (process.env.DONATE_PROMPTPAY_NAME || 'Thai Imposter Dev').trim();
  const kofiUrl = (process.env.DONATE_KOFI_URL || '').trim();
  const bmcUrl = (process.env.DONATE_BMC_URL || '').trim();
  res.json({
    promptPayConfigured: Boolean(generatePromptPayPayload(promptPayId)),
    promptPayName,
    kofiUrl: kofiUrl || null,
    bmcUrl: bmcUrl || null,
  });
});

app.get('/api/donate-qr', async (req, res) => {
  const promptPayId = (process.env.DONATE_PROMPTPAY_ID || '').trim();
  const amount = Number(req.query.amount || 0);
  const payload = generatePromptPayPayload(promptPayId, amount);
  if (!payload) {
    return res.status(404).json({ error: 'PromptPay not configured' });
  }
  try {
    const dataUrl = await QRCode.toDataURL(payload, {
      width: 240,
      margin: 2,
      color: { dark: '#1a163a', light: '#ffffff' },
    });
    res.json({ dataUrl, amount: amount > 0 ? amount : null });
  } catch (_) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

app.get('/api/stats', (_req, res) => res.json(getLiveStats()));

app.get('/api/public-rooms', (_req, res) => {
  const list = [];
  for (const room of rooms.values()) {
    if (
      room.settings?.isPublic &&
      room.phase === 'lobby' &&
      room.players.length < 16 &&
      room.players.some((p) => !p.isBot && p.connected)
    ) {
      list.push({
        code: room.code,
        lang: room.settings.lang,
        playerCount: room.players.length,
        mode: room.settings.mode,
      });
    }
  }
  res.json({ count: list.length, rooms: list });
});

app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: isAiConfigured(),
    aiStatus: getAiStatus(),
    ...getLiveStats(),
  });
});

app.get('/api/qr', async (req, res) => {
  const url = String(req.query.url || '');
  if (!url || url.length > 500) return res.status(400).json({ error: 'Invalid URL' });
  try {
    const dataUrl = await QRCode.toDataURL(url, {
      width: 240,
      margin: 2,
      color: { dark: '#1e1b4b', light: '#ffffff' },
    });
    res.json({ dataUrl });
  } catch (_) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

app.get('/api/network-info', (_req, res) => {
  const nets = os.networkInterfaces();
  const lanIps = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) lanIps.push(net.address);
    }
  }
  res.json({ port: PORT, lanIps });
});

// ==========================================
// Room Broadcast & Helpers
// ==========================================
function broadcastRoom(room) {
  for (const p of room.players) {
    if (p.socketId) {
      io.to(p.socketId).emit('room_state', buildStateForPlayer(room, p.id));
    }
  }
}

function pushChat(room, entry) {
  const msg = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    ...entry,
  };
  room.chat.push(msg);
  if (room.chat.length > 60) room.chat = room.chat.slice(-60);
  for (const p of room.players) {
    if (p.socketId) io.to(p.socketId).emit('chat_event', msg);
  }
}

function clearTurnTimer(room) {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.turnEndsAt = null;
}

function findPlayerRoom(socketId) {
  for (const room of rooms.values()) {
    const player = room.players.find((p) => p.socketId === socketId);
    if (player) return { room, player };
  }
  return null;
}

async function triggerGmCommentary(room, eventType, context) {
  const line = await generateGmCommentary({ eventType, context, lang: room.settings.lang });
  if (!rooms.has(room.code)) return;
  pushChat(room, {
    type: 'gm',
    playerId: 'gm',
    name: '🎙️ AI GM',
    avatar: '🎙️',
    isBot: true,
    text: line,
  });
}

// ==========================================
// AI Bot Turn Orchestrators
// ==========================================
async function runBotSpeakingTurn(room, bot, roundSnap, subRoundSnap, idxSnap) {
  const isStillValid = () =>
    rooms.has(room.code) &&
    room.phase === 'full_speaking' &&
    room.roundNumber === roundSnap &&
    room.subRound === subRoundSnap &&
    room.currentSpeakerIndex === idxSnap;

  room.botThinkingId = bot.id;
  broadcastRoom(room);

  await new Promise((r) => setTimeout(r, 2000));
  if (!isStillValid()) {
    if (room.botThinkingId === bot.id) room.botThinkingId = null;
    return;
  }

  const clueText = await generateBotClue({
    bot,
    word: bot.word,
    isMrWhite: bot.role === 'mrwhite',
    isImposter: bot.role === 'imposter',
    packName: room.currentPair?.packName || 'General',
    cluesSoFar: room.clues,
    lang: room.settings.lang,
  });
  if (!isStillValid()) {
    if (room.botThinkingId === bot.id) room.botThinkingId = null;
    return;
  }

  room.botThinkingId = null;
  const entry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    subRound: room.subRound,
    playerId: bot.id,
    name: bot.name,
    avatar: bot.avatar,
    isBot: true,
    text: clueText,
    timestamp: Date.now(),
  };
  room.clues.push(entry);
  pushChat(room, { type: 'clue', ...entry });
  broadcastRoom(room);

  // Give TTS voice enough time to finish reading before next speaker
  const readDelayMs = Math.min(4500, Math.max(2500, clueText.length * 80));
  await new Promise((r) => setTimeout(r, readDelayMs));
  if (isStillValid()) advanceSpeaker(room);
}

async function runSimpleModeBotClues(room, roundSnap) {
  const bots = room.players.filter((p) => p.isBot);
  for (const bot of bots) {
    await new Promise((r) => setTimeout(r, 3400));
    if (!rooms.has(room.code) || room.phase !== 'simple_play' || room.roundNumber !== roundSnap) return;
    room.botThinkingId = bot.id;
    broadcastRoom(room);

    const clueText = await generateBotClue({
      bot,
      word: bot.word,
      isMrWhite: bot.role === 'mrwhite',
      isImposter: bot.role === 'imposter',
      packName: room.currentPair?.packName || 'General',
      cluesSoFar: room.clues,
      lang: room.settings.lang,
    });
    if (!rooms.has(room.code) || room.phase !== 'simple_play' || room.roundNumber !== roundSnap) return;

    room.botThinkingId = null;
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      subRound: 1,
      playerId: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      isBot: true,
      text: clueText,
      timestamp: Date.now(),
    };
    room.clues.push(entry);
    pushChat(room, { type: 'clue', ...entry });
    broadcastRoom(room);
  }
}

async function runBotsVoting(room, roundSnap, subRoundSnap) {
  const aliveBots = room.players.filter((p) => p.isBot && !p.eliminated);
  const alivePlayers = room.players.filter((p) => !p.eliminated);
  const isValid = () =>
    rooms.has(room.code) &&
    room.phase === 'full_voting' &&
    room.roundNumber === roundSnap &&
    room.subRound === subRoundSnap;

  for (const bot of aliveBots) {
    await new Promise((r) => setTimeout(r, 800 + Math.floor(Math.random() * 600)));
    if (!isValid() || room.votes[bot.id]) continue;

    const decision = await generateBotVote({
      bot,
      word: bot.word,
      isMrWhite: bot.role === 'mrwhite',
      alivePlayers,
      cluesSoFar: room.clues,
      lang: room.settings.lang,
    });
    if (!decision || !isValid()) return;

    room.votes[bot.id] = decision.targetId;
    room.voteElapsedMs[bot.id] = Math.max(1, Date.now() - (room.votingStartedAt || Date.now()));
    // Buffer bot teasing until everyone finishes voting (zero spoilers!)
    room.pendingBotVoteChats.push({
      type: 'vote',
      playerId: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      isBot: true,
      text: decision.reason,
    });

    const aliveConnected = room.players.filter((p) => !p.eliminated && p.connected);
    if (aliveConnected.length > 0 && aliveConnected.every((p) => Boolean(room.votes[p.id]))) {
      resolveVotes(room);
      return;
    }
    broadcastRoom(room);
  }
}

async function runBotMrWhiteGuess(room, bot, roundSnap) {
  await new Promise((r) => setTimeout(r, 3400));
  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_mrwhite_guess' ||
    room.roundNumber !== roundSnap ||
    room.mrWhiteGuessTarget !== bot.id
  ) {
    return;
  }
  const guess = await generateMrWhiteGuess({
    bot,
    packName: room.currentPair?.packName || 'General',
    cluesSoFar: room.clues,
    lang: room.settings.lang,
  });
  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_mrwhite_guess' ||
    room.roundNumber !== roundSnap ||
    room.mrWhiteGuessTarget !== bot.id
  ) {
    return;
  }
  handleMrWhiteGuessSubmit(room, bot, guess);
}

// ==========================================
// Core Game State Transitions
// ==========================================
function startSpeakingTurn(room) {
  clearTurnTimer(room);
  room.botThinkingId = null;
  if (room.phase !== 'full_speaking') return;

  const speakerId = room.speakingOrder[room.currentSpeakerIndex];
  const speaker = room.players.find((p) => p.id === speakerId);
  if (speaker && speaker.isBot) {
    runBotSpeakingTurn(room, speaker, room.roundNumber, room.subRound, room.currentSpeakerIndex);
    return;
  }

  const seconds = Number(room.settings.turnSeconds) || 0;
  if (seconds > 0) {
    room.turnEndsAt = Date.now() + seconds * 1000;
    broadcastRoom(room);
    room.turnTimer = setTimeout(() => advanceSpeaker(room), seconds * 1000);
  }
}

function enterVotingPhase(room) {
  clearTurnTimer(room);
  room.botThinkingId = null;
  room.phase = 'full_voting';
  room.votingStartedAt = Date.now();
  room.votes = {};
  room.voteElapsedMs = {};
  room.pendingBotVoteChats = [];
  broadcastRoom(room);
  runBotsVoting(room, room.roundNumber, room.subRound);
}

function advanceSpeaker(room) {
  if (room.phase !== 'full_speaking') return;
  clearTurnTimer(room);
  room.botThinkingId = null;
  if (room.currentSpeakerIndex + 1 < room.speakingOrder.length) {
    room.currentSpeakerIndex += 1;
    broadcastRoom(room);
    startSpeakingTurn(room);
  } else {
    enterVotingPhase(room);
  }
}

function finalizeIfWon(room) {
  const winner = evaluateWinCondition(room.players, room.voteHistory, room.settings?.lang || 'en');
  if (!winner) return false;
  applyWinnerPoints(room.players, winner);
  winner.awards = computePartyAwards(room.players, room.voteHistory, winner, room.settings?.lang || 'en');
  room.winner = winner;
  room.phase = 'full_gameover';
  // Only release bot teasing comments ONCE the game is actually over & revealed!
  if (room.pendingBotVoteChats.length > 0) {
    for (const msg of room.pendingBotVoteChats) pushChat(room, msg);
    room.pendingBotVoteChats = [];
  }
  triggerGmCommentary(room, 'gameover', { winnerTitle: winner.title });
  return true;
}

function handleMrWhiteGuessSubmit(room, player, guess) {
  const cleanGuess = String(guess || '').trim().toLowerCase();
  const targetWord = String(room.currentPair.civilianWord || '').trim().toLowerCase();

  if (cleanGuess && cleanGuess === targetWord) {
    const winner = buildMrWhiteGuessWin(room.players, player, room.currentPair.civilianWord, room.voteHistory, room.settings?.lang || 'en');
    applyWinnerPoints(room.players, winner);
    winner.awards = computePartyAwards(room.players, room.voteHistory, winner, room.settings?.lang || 'en');
    room.winner = winner;
    room.phase = 'full_gameover';
    broadcastRoom(room);
    triggerGmCommentary(room, 'gameover', { winnerTitle: winner.title });
    return { ok: true, correct: true };
  }

  room.lastEliminated = {
    ...room.lastEliminated,
    mrWhiteGuessed: cleanGuess || '(ไม่ตอบ)',
    mrWhiteCorrect: false,
  };
  room.mrWhiteGuessTarget = null;
  if (!finalizeIfWon(room)) {
    // Game continues -> discard buffered bot teasing so bots don't spoil mid-game!
    room.pendingBotVoteChats = [];
    room.phase = 'full_vote_result';
  }
  broadcastRoom(room);
  return { ok: true, correct: false };
}

function resolveVotes(room) {
  const alivePlayers = room.players.filter((p) => !p.eliminated);
  const tally = {};
  const votersByTarget = {};
  for (const p of alivePlayers) {
    tally[p.id] = 0;
    votersByTarget[p.id] = [];
  }

  for (const [voterId, targetId] of Object.entries(room.votes)) {
    const voter = room.players.find((p) => p.id === voterId);
    const target = room.players.find((p) => p.id === targetId);
    if (!voter || voter.eliminated || tally[targetId] === undefined) continue;
    tally[targetId] += 1;
    votersByTarget[targetId].push(voter.name);
    room.voteHistory.push({
      subRound: room.subRound,
      voterId,
      targetId,
      targetRole: target?.role || null,
      elapsedMs: room.voteElapsedMs[voterId] || 999999,
    });
  }

  let maxVotes = 0;
  for (const count of Object.values(tally)) {
    if (count > maxVotes) maxVotes = count;
  }
  const topTargets = Object.keys(tally).filter((id) => tally[id] === maxVotes && maxVotes > 0);

  if (topTargets.length !== 1) {
    // Discard buffered bot teasing on tie (game is not over yet!)
    room.pendingBotVoteChats = [];
    room.lastEliminated = { wasTie: true, maxVotes, voteTally: tally, votersByTarget };
    room.phase = 'full_vote_result';
    broadcastRoom(room);
    triggerGmCommentary(room, 'tie', {});
    return;
  }

  const elimPlayer = room.players.find((p) => p.id === topTargets[0]);
  elimPlayer.eliminated = true;
  room.lastEliminated = {
    wasTie: false,
    playerId: elimPlayer.id,
    name: elimPlayer.name,
    avatar: elimPlayer.avatar,
    role: elimPlayer.role,
    word: elimPlayer.word,
    maxVotes,
    voteTally: tally,
    votersByTarget,
  };

  if (elimPlayer.role === 'mrwhite') {
    room.mrWhiteGuessTarget = elimPlayer.id;
    room.phase = 'full_mrwhite_guess';
    broadcastRoom(room);
    triggerGmCommentary(room, 'eliminated_mrwhite', { name: elimPlayer.name });
    if (elimPlayer.isBot) runBotMrWhiteGuess(room, elimPlayer, room.roundNumber);
    return;
  }

  if (!finalizeIfWon(room)) {
    // Game continues -> discard buffered bot teasing so bots don't spoil mid-game!
    room.pendingBotVoteChats = [];
    room.phase = 'full_vote_result';
    triggerGmCommentary(
      room,
      elimPlayer.role === 'imposter' ? 'eliminated_imposter' : 'eliminated_civilian',
      { name: elimPlayer.name }
    );
  }
  broadcastRoom(room);
}

function startNewRound(room) {
  clearTurnTimer(room);
  const activePlayers = room.players.filter((p) => p.connected);
  if (activePlayers.length < 3) {
    return { error: 'ต้องมีผู้เล่น (รวมบอท AI) อย่างน้อย 3 คนขึ้นไปครับ' };
  }

  room.players = activePlayers;
  if (!room.players.some((p) => p.id === room.hostId && !p.isBot)) {
    const firstHuman = room.players.find((p) => !p.isBot);
    if (firstHuman) room.hostId = firstHuman.id;
  }

  room.roundNumber += 1;
  globalStats.totalRoundsPlayed += 1;
  room.subRound = 1;
  room.votes = {};
  room.voteElapsedMs = {};
  room.pendingBotVoteChats = [];
  room.voteHistory = [];
  room.clues = [];
  room.hintsUsed = new Set();
  room.botThinkingId = null;
  room.lastEliminated = null;
  room.mrWhiteGuessTarget = null;
  room.winner = null;

  const pair = pickWordPair(room);
  room.currentPair = pair;

  const { imposterCount, mrWhiteCount } = computeSafeRoleCounts(
    room.players.length,
    room.settings.imposterCount,
    room.settings.mrWhiteCount
  );

  shuffle(room.players).forEach((p, idx) => {
    p.eliminated = false;
    if (idx < imposterCount) {
      p.role = 'imposter';
      p.word = pair.imposterWord;
    } else if (idx < imposterCount + mrWhiteCount) {
      p.role = 'mrwhite';
      p.word = null;
    } else {
      p.role = 'civilian';
      p.word = pair.civilianWord;
    }
  });

  room.speakingOrder = pickSpeakingOrder(room, room.players);
  room.starterPlayerId = room.speakingOrder[0];
  room.currentSpeakerIndex = 0;

  const gmLang = room.settings?.lang || 'en';
  const gmNames = { th: '🎙️ พิธีกร AI', en: '🎙️ AI Host', ja: '🎙️ AI司会', ko: '🎙️ AI MC', zh: '🎙️ AI 主持人' };
  const gmStarts = {
    th: `เริ่มรอบที่ ${room.roundNumber}! หมวด ${pair.packEmoji} ${pair.packName} — กดดูคำลับแล้วใบ้ให้เนียนเลย!`,
    en: `Round ${room.roundNumber} started! Pack: ${pair.packEmoji} ${pair.packName} — Peek your word and drop a sneaky clue!`,
    ja: `第${room.roundNumber}ラウンド開始！お題 ${pair.packEmoji} ${pair.packName} — バレないようにヒントを出そう！`,
    ko: `${room.roundNumber}라운드 시작! 주제: ${pair.packEmoji} ${pair.packName} — 들키지 않게 힌트를 주세요!`,
    zh: `第 ${room.roundNumber} 局開始！主題：${pair.packEmoji} ${pair.packName} — 偷看題目並給出高明線索吧！`,
  };
  pushChat(room, {
    type: 'gm',
    playerId: 'gm',
    name: gmNames[gmLang] || gmNames.en,
    avatar: '🎙️',
    isBot: true,
    text: gmStarts[gmLang] || gmStarts.en,
  });

  if (room.settings.mode === 'simple') {
    room.phase = 'simple_play';
    broadcastRoom(room);
    runSimpleModeBotClues(room, room.roundNumber);
  } else {
    room.phase = 'full_speaking';
    broadcastRoom(room);
    startSpeakingTurn(room);
  }
  return { ok: true };
}

// ==========================================
// Socket.IO Event Handlers
// ==========================================
io.on('connection', (socket) => {
  socket.on('create_room', ({ sessionId, name, avatar, seenPairKeys, lang }, cb = () => {}) => {
    const cleanName = String(name || '').trim().slice(0, 18);
    if (!cleanName) return cb({ error: 'กรุณาใส่ชื่อเล่นก่อนนะครับ' });

    const player = {
      id: sessionId || socket.id,
      socketId: socket.id,
      name: cleanName,
      avatar: avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
      isBot: false,
      connected: true,
      score: 0,
      role: null,
      word: null,
      eliminated: false,
    };
    const room = createRoomObject(rooms, player, lang || 'en');
    rooms.set(room.code, room);
    globalStats.totalRoomsCreated += 1;
    globalStats.totalPlayersJoined += 1;
    mergeDeviceSeenKeys(room, seenPairKeys);
    socket.join(room.code);
    cb({ ok: true, code: room.code });
    broadcastRoom(room);
  });

  socket.on('join_room', ({ code, sessionId, name, avatar, seenPairKeys }, cb = () => {}) => {
    const cleanCode = String(code || '').trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb({ error: 'ไม่พบห้องนี้ครับ ลองเช็กรหัสห้องอีกครั้งนะ' });

    mergeDeviceSeenKeys(room, seenPairKeys);

    const existing = room.players.find((p) => p.id === sessionId && !p.isBot);
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
      if (name && String(name).trim()) existing.name = String(name).trim().slice(0, 18);
      if (avatar) existing.avatar = avatar;
      socket.join(room.code);
      cb({ ok: true, code: room.code, reconnected: true });
      broadcastRoom(room);
      return;
    }

    if (room.phase !== 'lobby') return cb({ error: 'ห้องนี้กำลังเล่นอยู่ครับ รอจบตานี้ก่อนค่อยเข้านะ' });
    const cleanName = String(name || '').trim().slice(0, 18);
    if (!cleanName) return cb({ error: 'กรุณาใส่ชื่อเล่นก่อนนะครับ' });
    if (room.players.length >= 16) return cb({ error: 'ห้องเต็มแล้วครับ (สูงสุด 16 คน)' });

    room.players.push({
      id: sessionId || socket.id,
      socketId: socket.id,
      name: cleanName,
      avatar: avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
      isBot: false,
      connected: true,
      score: 0,
      role: null,
      word: null,
      eliminated: false,
    });
    globalStats.totalPlayersJoined += 1;
    socket.join(room.code);
    cb({ ok: true, code: room.code });
    broadcastRoom(room);
  });

  socket.on('quick_match', ({ sessionId, name, avatar, seenPairKeys, lang }, cb = () => {}) => {
    const cleanName = String(name || '').trim().slice(0, 18) || 'Player';
    const targetLang = normalizeLang(lang || 'en');
    const pid = sessionId || socket.id;

    const candidates = [];
    for (const r of rooms.values()) {
      if (
        r.settings?.isPublic &&
        r.phase === 'lobby' &&
        r.players.length < 16 &&
        r.players.some((p) => !p.isBot && p.connected)
      ) {
        candidates.push(r);
      }
    }
    // Prefer matching language, then fuller rooms
    candidates.sort((a, b) => {
      const aMatch = a.settings.lang === targetLang ? 1 : 0;
      const bMatch = b.settings.lang === targetLang ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      return b.players.length - a.players.length;
    });

    const match = candidates[0];
    if (match) {
      mergeDeviceSeenKeys(match, seenPairKeys);
      const existing = match.players.find((p) => p.id === pid && !p.isBot);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        existing.name = cleanName;
        if (avatar) existing.avatar = avatar;
      } else {
        match.players.push({
          id: pid,
          socketId: socket.id,
          name: cleanName,
          avatar: avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
          isBot: false,
          connected: true,
          score: 0,
          role: null,
          word: null,
          eliminated: false,
        });
        globalStats.totalPlayersJoined += 1;
      }
      socket.join(match.code);
      cb({ ok: true, code: match.code, matchedExisting: true });
      broadcastRoom(match);
      return;
    }

    // No open public room yet -> create one
    const player = {
      id: pid,
      socketId: socket.id,
      name: cleanName,
      avatar: avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
      isBot: false,
      connected: true,
      score: 0,
      role: null,
      word: null,
      eliminated: false,
    };
    const room = createRoomObject(rooms, player, targetLang);
    room.settings.isPublic = true;
    room.settings.mode = 'full';
    rooms.set(room.code, room);
    globalStats.totalRoomsCreated += 1;
    globalStats.totalPlayersJoined += 1;
    mergeDeviceSeenKeys(room, seenPairKeys);
    socket.join(room.code);
    cb({ ok: true, code: room.code, matchedExisting: false });
    broadcastRoom(room);
  });

  socket.on('set_bot_count', ({ count }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'lobby') return cb({ error: 'ปรับจำนวนบอทได้เฉพาะในห้องรอเล่นครับ' });

    const target = Math.max(0, Math.min(5, Math.floor(Number(count) || 0)));
    const currentBots = room.players.filter((p) => p.isBot);
    if (target < currentBots.length) {
      let toRemove = currentBots.length - target;
      for (let i = room.players.length - 1; i >= 0 && toRemove > 0; i--) {
        if (room.players[i].isBot) {
          room.players.splice(i, 1);
          toRemove -= 1;
        }
      }
    } else {
      let toAdd = target - currentBots.length;
      while (toAdd > 0) {
        if (addOneBotToRoom(room).error) break;
        toAdd -= 1;
      }
    }
    cb({ ok: true, botCount: room.players.filter((p) => p.isBot).length });
    broadcastRoom(room);
  });

  socket.on('add_bot', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (found.room.phase !== 'lobby') return cb({ error: 'เพิ่มบอทได้เฉพาะในห้องรอเล่นครับ' });
    const res = addOneBotToRoom(found.room);
    cb(res);
    if (res.ok) broadcastRoom(found.room);
  });

  socket.on('fill_bots', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (found.room.phase !== 'lobby') return cb({ error: 'เพิ่มบอทได้เฉพาะในห้องรอเล่นครับ' });
    let added = 0;
    while (found.room.players.length < 4) {
      if (addOneBotToRoom(found.room).error) break;
      added += 1;
    }
    found.room.settings.mode = 'full';
    cb({ ok: true, added });
    broadcastRoom(found.room);
  });

  socket.on('update_settings', (patch, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้นที่ตั้งค่าได้' });
    const s = found.room.settings;
    if (patch.lang) {
      const nextLang = normalizeLang(patch.lang);
      if (nextLang !== s.lang) {
        s.lang = nextLang;
        const langPacks = getPacksForLang(nextLang);
        s.selectedPacks = Object.keys(langPacks);
        // Update existing AI bot display names to match room language
        for (const p of found.room.players) {
          if (p.isBot) {
            const persona = BOT_PERSONAS.find((b) => b.id === p.id);
            if (persona) p.name = getBotDisplayName(persona, nextLang);
          }
        }
      }
    }
    const activeLangPacks = getPacksForLang(s.lang);
    if (patch.mode === 'simple' || patch.mode === 'full') s.mode = patch.mode;
    if (Array.isArray(patch.selectedPacks)) s.selectedPacks = patch.selectedPacks.filter((id) => Boolean(activeLangPacks[id]));
    if (typeof patch.useCustomOnly === 'boolean') s.useCustomOnly = patch.useCustomOnly;
    if (typeof patch.imposterCount === 'number') s.imposterCount = Math.max(0, Math.min(4, Math.floor(patch.imposterCount)));
    if (typeof patch.mrWhiteCount === 'number') s.mrWhiteCount = Math.max(0, Math.min(3, Math.floor(patch.mrWhiteCount)));
    if (typeof patch.turnSeconds === 'number') s.turnSeconds = Math.max(0, Math.min(180, Math.floor(patch.turnSeconds)));
    if (typeof patch.allowImposterFirst === 'boolean') s.allowImposterFirst = patch.allowImposterFirst;
    if (typeof patch.isPublic === 'boolean') s.isPublic = patch.isPublic;
    cb({ ok: true });
    broadcastRoom(found.room);
  });

  socket.on('add_custom_pair', ({ wordA, wordB }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const a = String(wordA || '').trim().slice(0, 40);
    const b = String(wordB || '').trim().slice(0, 40);
    if (!a || !b) return cb({ error: 'กรุณาใส่คำทั้ง 2 ช่องครับ' });
    if (a.toLowerCase() === b.toLowerCase()) return cb({ error: 'คำทั้ง 2 คำต้องไม่เหมือนกันนะครับ' });
    found.room.customPairs.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      wordA: a,
      wordB: b,
      addedBy: found.player.name,
    });
    cb({ ok: true });
    broadcastRoom(found.room);
  });

  socket.on('generate_ai_pack', async ({ theme }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const result = await generateThemeWordPairs({ theme, count: 5, lang: found.room.settings.lang });
    if (result.error) return cb(result);
    for (const pair of result.pairs) {
      found.room.customPairs.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        wordA: pair.wordA,
        wordB: pair.wordB,
        addedBy: `AI (${found.player.name})`,
        theme: String(theme || '').trim().slice(0, 40),
      });
    }
    found.room.settings.useCustomOnly = true;
    cb({ ok: true, count: result.pairs.length });
    broadcastRoom(found.room);
  });

  socket.on('clear_custom_pairs', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    found.room.customPairs = [];
    found.room.settings.useCustomOnly = false;
    cb({ ok: true });
    broadcastRoom(found.room);
  });

  socket.on('start_game', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้นที่เริ่มเกมได้' });
    cb(startNewRound(found.room));
  });

  socket.on('submit_clue', ({ text }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    const cleanText = String(text || '').trim().slice(0, 120);
    if (!cleanText) return cb({ error: 'กรุณาพิมพ์หรือพูดคำใบ้ก่อนส่งครับ' });
    if (player.eliminated) return cb({ error: 'คุณถูกคัดออกไปแล้วครับ' });

    if (room.phase === 'full_speaking') {
      if (player.id !== room.speakingOrder[room.currentSpeakerIndex]) {
        return cb({ error: 'ยังไม่ถึงตาคุณพูดใบ้ครับ' });
      }
      const entry = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        subRound: room.subRound,
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        isBot: false,
        text: cleanText,
        timestamp: Date.now(),
      };
      room.clues.push(entry);
      pushChat(room, { type: 'clue', ...entry });
      cb({ ok: true });
      advanceSpeaker(room);
      return;
    }

    if (room.phase === 'simple_play') {
      const entry = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        subRound: 1,
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        isBot: false,
        text: cleanText,
        timestamp: Date.now(),
      };
      room.clues.push(entry);
      pushChat(room, { type: 'clue', ...entry });
      cb({ ok: true });
      broadcastRoom(room);
      return;
    }

    cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้ครับ' });
  });

  socket.on('send_chat', ({ text, replyTo }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    const cleanText = String(text || '').trim().slice(0, 160);
    if (!cleanText) return cb({ error: 'ข้อความว่างเปล่า' });

    const cleanReply =
      replyTo && replyTo.name && replyTo.text
        ? {
            id: String(replyTo.id || '').slice(0, 40),
            playerId: String(replyTo.playerId || '').slice(0, 60),
            name: String(replyTo.name).slice(0, 24),
            text: String(replyTo.text).slice(0, 70),
          }
        : null;

    pushChat(room, {
      type: 'chat',
      playerId: player.id,
      name: player.name,
      avatar: player.avatar,
      isBot: false,
      text: cleanText,
      replyTo: cleanReply,
    });
    cb({ ok: true });
    broadcastRoom(room);

    const aliveBots = room.players.filter((p) => p.isBot && !p.eliminated);
    const now = Date.now();
    if (aliveBots.length > 0 && now - (room.lastBotChatReplyAt || 0) > 4000) {
      room.lastBotChatReplyAt = now;
      const repliedBot = cleanReply
        ? aliveBots.find((b) => b.id === cleanReply.playerId || b.name === cleanReply.name)
        : null;
      const mentioned =
        repliedBot ||
        aliveBots.find((b) => {
          const shortName = b.name.replace(/\s*AI$/i, '').trim();
          return cleanText.includes(shortName) || cleanText.includes(b.name);
        });
      const responder = mentioned || aliveBots[Math.floor(Math.random() * aliveBots.length)];
      const roomCode = room.code;

      setTimeout(async () => {
        if (!rooms.has(roomCode)) return;
        const reply = await generateBotChatReply({
          bot: responder,
          senderName: player.name,
          userMessage: cleanText,
          word: responder.word,
          isMrWhite: responder.role === 'mrwhite',
          isImposter: responder.role === 'imposter',
          recentChat: room.chat,
          lang: room.settings.lang,
        });
        if (!rooms.has(roomCode) || !reply) return;
        pushChat(room, {
          type: 'chat',
          playerId: responder.id,
          name: responder.name,
          avatar: responder.avatar,
          isBot: true,
          text: reply,
          replyTo: { playerId: player.id, name: player.name, text: cleanText.slice(0, 70) },
        });
        broadcastRoom(room);
      }, 1400);
    }
  });

  const ALLOWED_REACTIONS = new Set(['😂', '😱', '🧢', '🔥', '🤔', '👏']);
  const PARTY_PENALTIES_BY_LANG = {
    th: [
      'พูดลงท้ายว่า "เมี๊ยว~" จนจบตานี้! 🐱',
      'ห้ามพูดคำว่า "ใช่/ไม่" ตลอดรอบหน้า! 🤐',
      'ตาหน้าใบ้ได้แค่ 2 คำเท่านั้น! ⚡',
      'ดื่มน้ำ / ชนแก้ว 1 อึกใหญ่ๆ! 🍻',
      'ทำหน้าตาหล่อ/สวยที่สุดค้างไว้ 5 วินาที! 📸',
      'ชมคนข้างซ้าย 1 ประโยคแบบจริงจังสุดๆ! 💖',
      'ร้องเพลงฮุก 1 ท่อนสั้นๆ ให้เพื่อนฟัง! 🎤',
      'เล่าความลับขำๆ ของตัวเอง 1 เรื่อง! 🤫',
      'พูดเสียงสอง/เสียงหล่อ 1 รอบเต็ม! 🎭',
      'รอดตัวฟรี! เปลี่ยนเป็นสั่งเพื่อน 1 คนทำแทนได้! 👑',
    ],
    en: [
      'End every sentence with "meow~" until next round! 🐱',
      'No saying "yes" or "no" for the entire next round! 🤐',
      'Your next clue can only be 2 words max! ⚡',
      'Take a big sip of your drink / cheers! 🍻',
      'Hold your best model pose for 5 seconds! 📸',
      'Give the person on your left a super dramatic compliment! 💖',
      'Sing a quick 1-line chorus out loud! 🎤',
      'Share one funny mini-confession! 🤫',
      'Speak in a cartoon/movie-trailer voice for 1 full round! 🎭',
      'Free pass! Pick someone else to do a dare instead! 👑',
    ],
    ja: [
      '次のラウンドまで語尾に「にゃん〜」をつける！🐱',
      '次のラウンドは「はい・いいえ」禁止！🤐',
      '次のヒントは単語2つまで！⚡',
      'ドリンクを一口グイッと乾杯！🍻',
      '5秒間キメ顔をキープ！📸',
      '左隣の人を全力で褒める！💖',
      'サビを1フレーズだけ熱唱！🎤',
      'ちょっとした恥ずかしい秘密を1つ暴露！🤫',
      '1ラウンドずっとアニメ声で話す！🎭',
      '免除パス！代わりに誰か1人を指名できる！👑',
    ],
    ko: [
      '다음 판 끝날 때까지 말끝마다 "냥~" 붙이기! 🐱',
      '다음 판 동안 "네/아니오" 금지! 🤐',
      '다음 힌트는 딱 2단어만 가능! ⚡',
      '시원하게 물/음료 원샷 건배! 🍻',
      '5초 동안 제일 멋진 표정 유지하기! 📸',
      '왼쪽 사람에게 진지하게 폭풍 칭찬하기! 💖',
      '좋아하는 노래 하이라이트 한 소절 부르기! 🎤',
      '웃긴 비밀 하나만 털어놓기! 🤫',
      '한 판 내내 성우 톤으로 말하기! 🎭',
      '면제권! 다른 사람 1명 지목해서 시키기! 👑',
    ],
    zh: [
      '接下來一整局講話結尾都要加「喵～」！🐱',
      '下一局全程禁止說「對 / 不是 / 有 / 沒有」！🤐',
      '下一輪你只能給兩個字的線索！⚡',
      '乾杯大喝一口飲料！🍻',
      '定格擺出最帥/最美 Pose 5 秒！📸',
      '用超認真的語氣誇獎左邊的人一句話！💖',
      '現場清唱一段副歌！🎤',
      '分享一個自己超好笑的小秘密！🤫',
      '一整局都要用配音員/娃娃音講話！🎭',
      '免死金牌！指定現場另一個人幫你做懲罰！👑',
    ],
  };

  // Live floating emoji reactions
  socket.on('send_reaction', ({ emoji }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (!ALLOWED_REACTIONS.has(emoji)) return cb({ error: 'อีโมจิไม่ถูกต้อง' });
    const now = Date.now();
    if (now - (player.lastReactionAt || 0) < 900) return cb({ ok: true });
    player.lastReactionAt = now;
    for (const p of room.players) {
      if (p.socketId) {
        io.to(p.socketId).emit('reaction_event', {
          emoji,
          name: player.name,
          avatar: player.avatar,
        });
      }
    }
    cb({ ok: true });
  });

  // Private AI Hint Helper (1 per player per round, never broadcasts!)
  socket.on('request_hint', async (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (room.phase !== 'full_speaking' && room.phase !== 'simple_play') {
      return cb({ error: 'ขอไอเดียคำใบ้ได้เฉพาะตอนกำลังเล่นครับ' });
    }
    if (player.role === 'mrwhite' || !player.word) {
      return cb({ error: 'Mr. White ไม่มีคำลับให้ช่วยคิดครับ เนียนตามเพื่อนเอาเลย!' });
    }
    if (!room.hintsUsed) room.hintsUsed = new Set();
    if (room.hintsUsed.has(player.id)) {
      return cb({ error: 'รอบนี้ใช้ตัวช่วยไปแล้วครับ (1 ครั้ง/รอบ)' });
    }
    room.hintsUsed.add(player.id);
    const hint = await generatePrivateHint({
      word: player.word,
      packName: room.currentPair?.packName || 'General',
      cluesSoFar: room.clues,
      lang: room.settings.lang,
    });
    cb({ ok: true, hint });
  });

  // Party Penalty Wheel (host only, on reveal / gameover)
  socket.on('spin_penalty', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) {
      return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้นที่หมุนบทลงโทษได้ครับ' });
    }
    const { room, player } = found;
    if (room.phase !== 'full_gameover' && room.phase !== 'simple_reveal') {
      return cb({ error: 'สุ่มบทลงโทษได้หลังจบเกมหรือเฉลยแล้วครับ' });
    }
    const pLang = room.settings?.lang || 'en';
    const list = PARTY_PENALTIES_BY_LANG[pLang] || PARTY_PENALTIES_BY_LANG.en;
    const text = list[Math.floor(Math.random() * list.length)];
    for (const p of room.players) {
      if (p.socketId) {
        io.to(p.socketId).emit('penalty_event', { text, spunBy: player.name });
      }
    }
    const wheelNames = { th: '🎡 วงล้อบทลงโทษ', en: '🎡 Penalty Wheel', ja: '🎡 罰ゲームルーレット', ko: '🎡 벌칙 룰렛', zh: '🎡 懲罰轉盤' };
    const wheelPrefixes = { th: 'บทลงโทษรอบนี้:', en: 'Penalty:', ja: '罰ゲーム:', ko: '벌칙:', zh: '本局懲罰：' };
    pushChat(room, {
      type: 'gm',
      playerId: 'gm',
      name: wheelNames[pLang] || wheelNames.en,
      avatar: '🎡',
      isBot: true,
      text: `${wheelPrefixes[pLang] || wheelPrefixes.en} ${text}`,
    });
    cb({ ok: true, text });
  });

  socket.on('reroll_starter', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (found.room.phase !== 'simple_play') return cb({ error: 'ไม่ได้อยู่ในช่วงแจกคำ' });
    const candidates = found.room.players.filter((p) => p.id !== found.room.starterPlayerId);
    if (candidates.length > 0) {
      found.room.starterPlayerId = candidates[Math.floor(Math.random() * candidates.length)].id;
      broadcastRoom(found.room);
    }
    cb({ ok: true });
  });

  socket.on('simple_reveal', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    found.room.phase = 'simple_reveal';
    broadcastRoom(found.room);
    cb({ ok: true });
  });

  socket.on('next_speaker', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.room.phase !== 'full_speaking') return cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้' });
    const curId = found.room.speakingOrder[found.room.currentSpeakerIndex];
    if (found.player.id !== found.room.hostId && found.player.id !== curId) {
      return cb({ error: 'รอตาของคุณหรือให้หัวหน้าห้องกดข้ามครับ' });
    }
    advanceSpeaker(found.room);
    cb({ ok: true });
  });

  socket.on('start_voting', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (found.room.phase !== 'full_speaking') return cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้' });
    enterVotingPhase(found.room);
    cb({ ok: true });
  });

  socket.on('cast_vote', ({ targetId }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (room.phase !== 'full_voting') return cb({ error: 'ยังไม่ถึงช่วงโหวต' });
    if (player.eliminated) return cb({ error: 'คุณถูกคัดออกไปแล้ว ไม่สามารถโหวตได้' });
    const target = room.players.find((p) => p.id === targetId && !p.eliminated);
    if (!target) return cb({ error: 'ไม่พบผู้เล่นที่เลือก' });

    room.votes[player.id] = targetId;
    room.voteElapsedMs[player.id] = Math.max(1, Date.now() - (room.votingStartedAt || Date.now()));
    cb({ ok: true });

    const aliveConnected = room.players.filter((p) => !p.eliminated && p.connected);
    if (aliveConnected.length > 0 && aliveConnected.every((p) => Boolean(room.votes[p.id]))) {
      resolveVotes(room);
    } else {
      broadcastRoom(room);
    }
  });

  socket.on('close_voting', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (found.room.phase !== 'full_voting') return cb({ error: 'ไม่ได้อยู่ในช่วงโหวต' });
    resolveVotes(found.room);
    cb({ ok: true });
  });

  socket.on('mrwhite_guess', ({ guess }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.room.phase !== 'full_mrwhite_guess') return cb({ error: 'ไม่ได้อยู่ในช่วงเดาคำ' });
    if (found.player.id !== found.room.mrWhiteGuessTarget) {
      return cb({ error: 'เฉพาะ Mr. White ที่ถูกคัดออกเท่านั้นที่เดาได้' });
    }
    cb(handleMrWhiteGuessSubmit(found.room, found.player, guess));
  });

  socket.on('continue_game', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (found.room.phase !== 'full_vote_result') return cb({ error: 'ไม่สามารถไปต่อได้' });
    const room = found.room;
    room.subRound += 1;
    room.votes = {};
    room.speakingOrder = pickSpeakingOrder(room, room.players.filter((p) => !p.eliminated));
    room.currentSpeakerIndex = 0;
    room.phase = 'full_speaking';
    broadcastRoom(room);
    startSpeakingTurn(room);
    cb({ ok: true });
  });

  socket.on('back_to_lobby', (_d, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    const room = found.room;
    clearTurnTimer(room);
    room.phase = 'lobby';
    room.votes = {};
    room.voteHistory = [];
    room.clues = [];
    room.botThinkingId = null;
    room.lastEliminated = null;
    room.mrWhiteGuessTarget = null;
    room.winner = null;
    room.players.forEach((p) => {
      p.role = null;
      p.word = null;
      p.eliminated = false;
    });
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('kick_player', ({ targetId }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found || found.player.id !== found.room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (targetId === found.room.hostId) return cb({ error: 'เตะตัวเองไม่ได้ครับ' });
    const idx = found.room.players.findIndex((p) => p.id === targetId);
    if (idx === -1) return cb({ error: 'ไม่พบผู้เล่น' });
    const [kicked] = found.room.players.splice(idx, 1);
    if (kicked.socketId) io.to(kicked.socketId).emit('kicked', { message: 'คุณถูกนำออกจากห้องโดยหัวหน้าห้อง' });
    broadcastRoom(found.room);
    cb({ ok: true });
  });

  socket.on('leave_room', () => {
    const found = findPlayerRoom(socket.id);
    if (!found) return;
    const { room, player } = found;
    socket.leave(room.code);
    if (room.phase === 'lobby') {
      room.players = room.players.filter((p) => p.id !== player.id);
    } else {
      player.connected = false;
      player.socketId = null;
    }
    const connectedHumans = room.players.filter((p) => !p.isBot && p.connected);
    if (connectedHumans.length === 0) {
      clearTurnTimer(room);
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === player.id) room.hostId = connectedHumans[0].id;
    broadcastRoom(room);
  });

  socket.on('disconnect', () => {
    const found = findPlayerRoom(socket.id);
    if (!found) return;
    const { room, player } = found;
    player.connected = false;
    player.socketId = null;
    const connectedHumans = room.players.filter((p) => !p.isBot && p.connected);
    if (room.hostId === player.id && connectedHumans.length > 0) {
      room.hostId = connectedHumans[0].id;
    }
    broadcastRoom(room);
    if (connectedHumans.length === 0) {
      setTimeout(() => {
        const cur = rooms.get(room.code);
        if (cur && cur.players.filter((p) => !p.isBot && p.connected).length === 0) {
          clearTurnTimer(cur);
          rooms.delete(room.code);
        }
      }, 10 * 60 * 1000);
    }
  });
});

server.listen(PORT, () => {
  console.log(`🎮 Thai Imposter ("ใครเนียน?") modular server running on http://localhost:${PORT}`);
});
