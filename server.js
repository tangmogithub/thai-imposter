const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { WORD_PACKS, getPackSummaries } = require('./data/words');
const {
  BOT_PERSONAS,
  isAiConfigured,
  getAiStatus,
  generateBotClue,
  generateBotVote,
  generateMrWhiteGuess,
  generateThemeWordPairs,
  generateGmCommentary,
  generateBotChatReply,
} = require('./services/ai');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

const PORT = process.env.PORT || 3000;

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

// Avoid 404 console noise for default favicon requests
app.get('/favicon.ico', (_req, res) => res.status(204).end());

// API: get word packs metadata + AI status
app.get('/api/packs', (_req, res) => {
  res.json(getPackSummaries());
});

app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: isAiConfigured(),
    aiStatus: getAiStatus(),
    activeRooms: rooms.size,
  });
});

// API: generate QR code data URL for a room link
app.get('/api/qr', async (req, res) => {
  const url = String(req.query.url || '');
  if (!url || url.length > 500) {
    return res.status(400).json({ error: 'Invalid URL' });
  }
  try {
    const dataUrl = await QRCode.toDataURL(url, {
      width: 240,
      margin: 2,
      color: { dark: '#1e1b4b', light: '#ffffff' },
    });
    res.json({ dataUrl });
  } catch (err) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

// API: local LAN IP hint
app.get('/api/network-info', (_req, res) => {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  res.json({ port: PORT, lanIps: addresses });
});

// ==========================================
// In-Memory Room Store
// ==========================================
const rooms = new Map();
const AVATARS = ['🐱', '🐶', '🦊', '🐼', '🐸', '🐵', '🐯', '🦁', '🐮', '🐷', '🐰', '🐻', '🐙', '🦄', '🐤', '🦖'];

function generateRoomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function createRoom(hostPlayer) {
  const code = generateRoomCode();
  const room = {
    code,
    hostId: hostPlayer.id,
    createdAt: Date.now(),
    phase: 'lobby', // lobby | simple_play | simple_reveal | full_speaking | full_voting | full_vote_result | full_mrwhite_guess | full_gameover
    roundNumber: 0,
    subRound: 0,
    players: [hostPlayer],
    settings: {
      mode: 'simple', // simple | full
      selectedPacks: Object.keys(WORD_PACKS),
      useCustomOnly: false,
      imposterCount: 1,
      mrWhiteCount: 0,
      turnSeconds: 45,
      allowImposterFirst: false,
    },
    customPairs: [], // { id, wordA, wordB, addedBy }
    usedPairKeys: new Set(),
    deviceSeenOrder: new Map(), // pairKey -> recency score (higher = more recently seen across devices in room)
    currentPair: null,
    starterPlayerId: null,
    speakingOrder: [],
    currentSpeakerIndex: 0,
    turnEndsAt: null,
    turnTimer: null,
    votes: {}, // voterId -> targetPlayerId
    voteTimestamps: {}, // voterId -> ms timestamp when vote was cast
    pendingBotVoteChats: [], // buffered bot vote comments released only AFTER everyone votes
    voteHistory: [], // { voterId, targetId, targetRole, votedAt } across sub-rounds in this round
    clues: [], // { id, subRound, playerId, name, avatar, isBot, text, timestamp }
    chat: [], // { id, type: 'chat'|'clue'|'gm'|'vote', playerId, name, avatar, isBot, text, timestamp }
    botThinkingId: null,
    lastEliminated: null,
    mrWhiteGuessTarget: null,
    winner: null,
  };
  rooms.set(code, room);
  return room;
}

function pushChat(room, entry) {
  const msg = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    ...entry,
  };
  room.chat.push(msg);
  if (room.chat.length > 60) {
    room.chat = room.chat.slice(-60);
  }
  // Emit dedicated event for instant TTS / sound cues on clients
  for (const p of room.players) {
    if (p.socketId) {
      io.to(p.socketId).emit('chat_event', msg);
    }
  }
}

function clearTurnTimer(room) {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.turnEndsAt = null;
}

function mergeDeviceSeenKeys(room, seenPairKeys) {
  if (!Array.isArray(seenPairKeys)) return;
  const list = seenPairKeys.slice(-250);
  const base = Date.now() - list.length * 1000;
  list.forEach((key, idx) => {
    const cleanKey = String(key || '').trim().slice(0, 120);
    if (!cleanKey) return;
    const score = base + idx * 1000;
    const prev = room.deviceSeenOrder.get(cleanKey) || 0;
    if (score > prev) room.deviceSeenOrder.set(cleanKey, score);
  });
}

function pickWordPair(room) {
  let pool = [];

  if (!room.settings.useCustomOnly) {
    const packIds = room.settings.selectedPacks.length
      ? room.settings.selectedPacks
      : Object.keys(WORD_PACKS);
    for (const packId of packIds) {
      const pack = WORD_PACKS[packId];
      if (!pack) continue;
      for (const [wA, wB] of pack.pairs) {
        pool.push({
          key: `${packId}:${wA}|${wB}`,
          wordA: wA,
          wordB: wB,
          packName: pack.name,
          packEmoji: pack.emoji,
        });
      }
    }
  }

  for (const cp of room.customPairs) {
    pool.push({
      key: `custom:${cp.id}`,
      wordA: cp.wordA,
      wordB: cp.wordB,
      packName: cp.theme ? `AI ธีม: ${cp.theme}` : 'คำศัพท์ Custom ในห้อง',
      packEmoji: '✨',
    });
  }

  if (pool.length === 0) {
    const food = WORD_PACKS.food;
    pool = food.pairs.map(([wA, wB]) => ({
      key: `food:${wA}|${wB}`,
      wordA: wA,
      wordB: wB,
      packName: food.name,
      packEmoji: food.emoji,
    }));
  }

  // Priority 1: Never used in this room AND never seen on any player's device!
  let candidates = pool.filter(
    (item) => !room.usedPairKeys.has(item.key) && !room.deviceSeenOrder.has(item.key)
  );

  // Priority 2: Not used in this room yet -> pick randomly from the least-recently-seen 35%
  if (candidates.length === 0) {
    let notUsedThisRoom = pool.filter((item) => !room.usedPairKeys.has(item.key));
    if (notUsedThisRoom.length === 0) {
      room.usedPairKeys.clear();
      notUsedThisRoom = [...pool];
    }
    notUsedThisRoom.sort(
      (a, b) => (room.deviceSeenOrder.get(a.key) || 0) - (room.deviceSeenOrder.get(b.key) || 0)
    );
    const oldestCount = Math.max(1, Math.ceil(notUsedThisRoom.length * 0.35));
    candidates = notUsedThisRoom.slice(0, oldestCount);
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  room.usedPairKeys.add(chosen.key);
  room.deviceSeenOrder.set(chosen.key, Date.now());

  const flip = Math.random() < 0.5;
  return {
    pairKey: chosen.key,
    civilianWord: flip ? chosen.wordA : chosen.wordB,
    imposterWord: flip ? chosen.wordB : chosen.wordA,
    packName: chosen.packName,
    packEmoji: chosen.packEmoji,
  };
}

function computeSafeRoleCounts(playerCount, requestedImposters, requestedMrWhites) {
  const maxBadGuys = Math.max(1, Math.floor((playerCount - 1) / 2));
  let imp = Math.max(0, Math.min(requestedImposters, maxBadGuys));
  let mrw = Math.max(0, Math.min(requestedMrWhites, maxBadGuys - imp));
  if (imp === 0 && mrw === 0) {
    imp = 1;
  }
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

// ==========================================
// AI Bot Automated Turn Runners
// ==========================================
async function runBotSpeakingTurn(room, bot, roundSnapshot, subRoundSnapshot, idxSnapshot) {
  room.botThinkingId = bot.id;
  broadcastRoom(room);

  // Natural delay before bot starts speaking (longer if previous speaker was also a bot / GM just spoke)
  await new Promise((r) => setTimeout(r, 2200));

  // Verify room/turn hasn't changed while waiting
  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_speaking' ||
    room.roundNumber !== roundSnapshot ||
    room.subRound !== subRoundSnapshot ||
    room.currentSpeakerIndex !== idxSnapshot
  ) {
    if (room.botThinkingId === bot.id) room.botThinkingId = null;
    return;
  }

  const clueText = await generateBotClue({
    bot,
    word: bot.word,
    isMrWhite: bot.role === 'mrwhite',
    isImposter: bot.role === 'imposter',
    packName: room.currentPair?.packName || 'ทั่วไป',
    cluesSoFar: room.clues,
  });

  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_speaking' ||
    room.roundNumber !== roundSnapshot ||
    room.subRound !== subRoundSnapshot ||
    room.currentSpeakerIndex !== idxSnapshot
  ) {
    if (room.botThinkingId === bot.id) room.botThinkingId = null;
    return;
  }

  room.botThinkingId = null;
  const clueEntry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    subRound: room.subRound,
    playerId: bot.id,
    name: bot.name,
    avatar: bot.avatar,
    isBot: true,
    text: clueText,
    timestamp: Date.now(),
  };
  room.clues.push(clueEntry);
  pushChat(room, {
    type: 'clue',
    playerId: bot.id,
    name: bot.name,
    avatar: bot.avatar,
    isBot: true,
    text: clueText,
  });
  broadcastRoom(room);

  // Give TTS voice enough time to finish reading this bot's clue before moving to the next turn
  const readDelayMs = Math.min(5000, Math.max(2800, clueText.length * 80));
  await new Promise((r) => setTimeout(r, readDelayMs));

  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_speaking' ||
    room.roundNumber !== roundSnapshot ||
    room.subRound !== subRoundSnapshot ||
    room.currentSpeakerIndex !== idxSnapshot
  ) {
    return;
  }

  advanceSpeaker(room);
}

async function runSimpleModeBotClues(room, roundSnapshot) {
  const bots = room.players.filter((p) => p.isBot);
  if (bots.length === 0) return;

  for (const bot of bots) {
    await new Promise((r) => setTimeout(r, 3800));
    if (!rooms.has(room.code) || room.phase !== 'simple_play' || room.roundNumber !== roundSnapshot) {
      return;
    }
    room.botThinkingId = bot.id;
    broadcastRoom(room);

    const clueText = await generateBotClue({
      bot,
      word: bot.word,
      isMrWhite: bot.role === 'mrwhite',
      isImposter: bot.role === 'imposter',
      packName: room.currentPair?.packName || 'ทั่วไป',
      cluesSoFar: room.clues,
    });

    if (!rooms.has(room.code) || room.phase !== 'simple_play' || room.roundNumber !== roundSnapshot) {
      return;
    }
    room.botThinkingId = null;
    room.clues.push({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      subRound: 1,
      playerId: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      isBot: true,
      text: clueText,
      timestamp: Date.now(),
    });
    pushChat(room, {
      type: 'clue',
      playerId: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      isBot: true,
      text: clueText,
    });
    broadcastRoom(room);
  }
}

async function runBotsVoting(room, roundSnapshot, subRoundSnapshot) {
  const aliveBots = room.players.filter((p) => p.isBot && !p.eliminated);
  const alivePlayers = room.players.filter((p) => !p.eliminated);

  // Bots vote quickly (~0.8-1.4s) since their comments are hidden until everyone finishes voting
  for (const bot of aliveBots) {
    await new Promise((r) => setTimeout(r, 800 + Math.floor(Math.random() * 600)));
    if (
      !rooms.has(room.code) ||
      room.phase !== 'full_voting' ||
      room.roundNumber !== roundSnapshot ||
      room.subRound !== subRoundSnapshot
    ) {
      return;
    }
    if (room.votes[bot.id]) continue;

    const decision = await generateBotVote({
      bot,
      word: bot.word,
      isMrWhite: bot.role === 'mrwhite',
      alivePlayers,
      cluesSoFar: room.clues,
    });

    if (
      !decision ||
      !rooms.has(room.code) ||
      room.phase !== 'full_voting' ||
      room.roundNumber !== roundSnapshot ||
      room.subRound !== subRoundSnapshot
    ) {
      return;
    }

    room.votes[bot.id] = decision.targetId;
    room.voteTimestamps[bot.id] = Date.now();
    // Buffer bot's teasing/accusation comment until everyone has voted (no spoilers!)
    room.pendingBotVoteChats.push({
      type: 'vote',
      playerId: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      isBot: true,
      text: decision.reason,
    });

    const aliveConnected = room.players.filter((p) => !p.eliminated && p.connected);
    const allVoted = aliveConnected.every((p) => Boolean(room.votes[p.id]));
    if (allVoted && aliveConnected.length > 0) {
      resolveVotes(room);
      return;
    } else {
      broadcastRoom(room);
    }
  }
}

async function runBotMrWhiteGuess(room, bot, roundSnapshot) {
  await new Promise((r) => setTimeout(r, 3800));
  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_mrwhite_guess' ||
    room.roundNumber !== roundSnapshot ||
    room.mrWhiteGuessTarget !== bot.id
  ) {
    return;
  }

  const guess = await generateMrWhiteGuess({
    bot,
    packName: room.currentPair?.packName || 'ทั่วไป',
    cluesSoFar: room.clues,
  });

  if (
    !rooms.has(room.code) ||
    room.phase !== 'full_mrwhite_guess' ||
    room.roundNumber !== roundSnapshot ||
    room.mrWhiteGuessTarget !== bot.id
  ) {
    return;
  }

  handleMrWhiteGuessSubmit(room, bot, guess);
}

async function triggerGmCommentary(room, eventType, context) {
  const line = await generateGmCommentary({ eventType, context });
  if (!rooms.has(room.code)) return;
  pushChat(room, {
    type: 'gm',
    playerId: 'gm',
    name: '🎙️ พิธีกร AI',
    avatar: '🎙️',
    isBot: true,
    text: line,
  });
}

// ==========================================
// Speaking & Voting Flow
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
    room.turnTimer = setTimeout(() => {
      advanceSpeaker(room);
    }, seconds * 1000);
  }
}

function enterVotingPhase(room) {
  clearTurnTimer(room);
  room.botThinkingId = null;
  room.phase = 'full_voting';
  room.votes = {};
  room.voteTimestamps = {};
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

function checkWinCondition(room) {
  const alive = room.players.filter((p) => !p.eliminated);
  const aliveCivs = alive.filter((p) => p.role === 'civilian');
  const aliveImps = alive.filter((p) => p.role === 'imposter');
  const aliveMrW = alive.filter((p) => p.role === 'mrwhite');
  const aliveBad = aliveImps.length + aliveMrW.length;

  // Map each player -> earliest timestamp of a correct vote (Civilian voting Imposter/Mr.White OR Imposter/Mr.White self-voting!)
  const earliestCorrectVote = new Map();
  for (const v of room.voteHistory || []) {
    const isCorrect = v.targetRole === 'imposter' || v.targetRole === 'mrwhite';
    if (!isCorrect) continue;
    const prev = earliestCorrectVote.get(v.voterId);
    const ts = v.votedAt || Date.now();
    if (prev === undefined || ts < prev) {
      earliestCorrectVote.set(v.voterId, ts);
    }
  }

  // Rank all players who voted correctly by speed (fastest first -> +3, 2nd -> +2, 3rd+ -> +1)
  const correctRanked = Array.from(earliestCorrectVote.entries())
    .sort((a, b) => a[1] - b[1])
    .map(([pid]) => pid);

  const speedPoints = (pid) => {
    const idx = correctRanked.indexOf(pid);
    if (idx === -1) return 0;
    if (idx === 0) return 3;
    if (idx === 1) return 2;
    return 1;
  };

  if (aliveBad === 0) {
    const pointsAwarded = {};
    const scoreReasons = {};
    for (const p of room.players) {
      const rankIdx = correctRanked.indexOf(p.id);
      const pts = speedPoints(p.id);
      const isBad = p.role === 'imposter' || p.role === 'mrwhite';
      if (pts > 0) {
        p.score += pts;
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
    room.winner = {
      team: 'civilian',
      title: 'ฝ่ายชาวบ้านชนะ! 🎉',
      reason: 'จับสายลับได้ครบแล้ว! (โหวตถูกและไวสุดรับ +3, อันดับสอง +2, อื่นๆ +1)',
      pointsAwarded,
      scoreReasons,
    };
    room.phase = 'full_gameover';
    triggerGmCommentary(room, 'gameover', { winnerTitle: room.winner.title });
    return true;
  }

  if (aliveCivs.length <= 1 || aliveBad >= aliveCivs.length) {
    const pointsAwarded = {};
    const scoreReasons = {};
    for (const p of room.players) {
      const rankIdx = correctRanked.indexOf(p.id);
      if (p.role === 'imposter' || p.role === 'mrwhite') {
        const pts = p.eliminated ? Math.max(1, speedPoints(p.id)) : 3;
        p.score += pts;
        pointsAwarded[p.id] = pts;
        scoreReasons[p.id] = p.eliminated
          ? rankIdx !== -1
            ? '🎯 รู้ตัวว่าเป็นสายลับ!'
            : '😈 ทีมสายลับชนะ'
          : '😈 เนียนจนรอด!';
      } else if (rankIdx !== -1) {
        const pts = rankIdx === 0 ? 2 : 1;
        p.score += pts;
        pointsAwarded[p.id] = pts;
        scoreReasons[p.id] = rankIdx === 0 ? '⚡ จับพิรุธถูกไวสุด!' : '🎯 จับพิรุธถูก';
      } else {
        pointsAwarded[p.id] = 0;
        scoreReasons[p.id] = '❌ โหวตพลาด';
      }
    }
    const onlyMrW = aliveImps.length === 0 && aliveMrW.length > 0;
    room.winner = {
      team: onlyMrW ? 'mrwhite' : 'imposter',
      title: onlyMrW ? 'Mr. White เนียนจนชนะ! 🕵️‍♂️' : 'ฝ่าย Imposter ชนะ! 😈',
      reason: 'สายลับอยู่รอดจนชาวบ้านเหลือจำนวนไม่พอจับแล้ว!',
      pointsAwarded,
      scoreReasons,
    };
    room.phase = 'full_gameover';
    triggerGmCommentary(room, 'gameover', { winnerTitle: room.winner.title });
    return true;
  }

  return false;
}

function handleMrWhiteGuessSubmit(room, player, guess) {
  const cleanGuess = String(guess || '').trim().toLowerCase();
  const targetWord = String(room.currentPair.civilianWord || '').trim().toLowerCase();

  if (cleanGuess && cleanGuess === targetWord) {
    player.score += 4;
    room.winner = {
      team: 'mrwhite',
      title: `Mr. White (${player.name}) เดาคำถูก! 🤯`,
      reason: `เดาคำลับ "${room.currentPair.civilianWord}" ได้เป๊ะๆ พลิกกลับมาชนะทันที!`,
      pointsAwarded: { [player.id]: 4 },
    };
    room.phase = 'full_gameover';
    broadcastRoom(room);
    triggerGmCommentary(room, 'gameover', { winnerTitle: room.winner.title });
    return { ok: true, correct: true };
  }

  room.lastEliminated = {
    ...room.lastEliminated,
    mrWhiteGuessed: cleanGuess || '(ไม่ตอบ)',
    mrWhiteCorrect: false,
  };
  room.mrWhiteGuessTarget = null;

  if (!checkWinCondition(room)) {
    room.phase = 'full_vote_result';
  }
  broadcastRoom(room);
  return { ok: true, correct: false };
}

function resolveVotes(room) {
  // Release buffered bot vote teasing comments NOW that everyone has finished voting!
  if (Array.isArray(room.pendingBotVoteChats) && room.pendingBotVoteChats.length > 0) {
    for (const msg of room.pendingBotVoteChats) {
      pushChat(room, msg);
    }
    room.pendingBotVoteChats = [];
  }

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
    if (!voter || voter.eliminated) continue;
    if (tally[targetId] !== undefined) {
      tally[targetId] += 1;
      votersByTarget[targetId].push(voter.name);
      room.voteHistory.push({
        voterId,
        targetId,
        targetRole: target?.role || null,
        votedAt: room.voteTimestamps?.[voterId] || Date.now(),
      });
    }
  }

  let maxVotes = 0;
  for (const count of Object.values(tally)) {
    if (count > maxVotes) maxVotes = count;
  }

  const topTargets = Object.keys(tally).filter((id) => tally[id] === maxVotes && maxVotes > 0);

  if (topTargets.length !== 1) {
    room.lastEliminated = {
      wasTie: true,
      maxVotes,
      voteTally: tally,
      votersByTarget,
    };
    room.phase = 'full_vote_result';
    broadcastRoom(room);
    triggerGmCommentary(room, 'tie', {});
    return;
  }

  const elimId = topTargets[0];
  const elimPlayer = room.players.find((p) => p.id === elimId);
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
    if (elimPlayer.isBot) {
      runBotMrWhiteGuess(room, elimPlayer, room.roundNumber);
    }
    return;
  }

  const gameEnded = checkWinCondition(room);
  if (!gameEnded) {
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

  // Prune disconnected ghost human players before dealing roles
  room.players = activePlayers;
  const hostStillHere = room.players.some((p) => p.id === room.hostId && !p.isBot);
  if (!hostStillHere) {
    const firstHuman = room.players.find((p) => !p.isBot);
    if (firstHuman) room.hostId = firstHuman.id;
  }

  room.roundNumber += 1;
  room.subRound = 1;
  room.votes = {};
  room.voteHistory = [];
  room.clues = [];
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

  const shuffledPlayers = shuffle(room.players);
  shuffledPlayers.forEach((p, idx) => {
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

  pushChat(room, {
    type: 'gm',
    playerId: 'gm',
    name: '🎙️ พิธีกร AI',
    avatar: '🎙️',
    isBot: true,
    text: `เริ่มรอบที่ ${room.roundNumber}! หมวด ${pair.packEmoji} ${pair.packName} — กดดูคำลับแล้วใบ้ให้เนียนเลย!`,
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

function broadcastRoom(room) {
  for (const p of room.players) {
    if (p.socketId) {
      io.to(p.socketId).emit('room_state', buildStateForPlayer(room, p.id));
    }
  }
}

function findPlayerRoom(socketId) {
  for (const room of rooms.values()) {
    const player = room.players.find((p) => p.socketId === socketId);
    if (player) return { room, player };
  }
  return null;
}

function addOneBotToRoom(room) {
  const botCount = room.players.filter((p) => p.isBot).length;
  if (botCount >= BOT_PERSONAS.length) return { error: `เพิ่มบอทได้สูงสุด ${BOT_PERSONAS.length} ตัวครับ` };
  if (room.players.length >= 16) return { error: 'ห้องเต็มแล้วครับ' };

  const usedIds = new Set(room.players.map((p) => p.id));
  const persona = BOT_PERSONAS.find((b) => !usedIds.has(b.id));
  if (!persona) return { error: 'ไม่มีบอทว่างแล้วครับ' };

  room.players.push({
    id: persona.id,
    socketId: null,
    name: persona.name,
    avatar: persona.avatar,
    style: persona.style,
    isBot: true,
    connected: true,
    score: 0,
    role: null,
    word: null,
    eliminated: false,
  });
  return { ok: true, botName: persona.name };
}

// ==========================================
// Socket.IO Event Handlers
// ==========================================
io.on('connection', (socket) => {
  socket.on('create_room', ({ sessionId, name, avatar, seenPairKeys }, cb = () => {}) => {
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

    const room = createRoom(player);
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

    if (room.phase !== 'lobby') {
      return cb({ error: 'ห้องนี้กำลังเล่นอยู่ครับ รอจบตานี้ก่อนค่อยเข้านะ' });
    }

    const cleanName = String(name || '').trim().slice(0, 18);
    if (!cleanName) return cb({ error: 'กรุณาใส่ชื่อเล่นก่อนนะครับ' });
    if (room.players.length >= 16) {
      return cb({ error: 'ห้องเต็มแล้วครับ (สูงสุด 16 คน)' });
    }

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

    room.players.push(player);
    socket.join(room.code);
    cb({ ok: true, code: room.code });
    broadcastRoom(room);
  });

  // Set exact AI bot count (0 = humans only, up to BOT_PERSONAS.length)
  socket.on('set_bot_count', ({ count }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'lobby') return cb({ error: 'ปรับจำนวนบอทได้เฉพาะในห้องรอเล่นครับ' });

    const target = Math.max(0, Math.min(BOT_PERSONAS.length, Math.floor(Number(count) || 0)));
    const currentBots = room.players.filter((p) => p.isBot);

    if (target < currentBots.length) {
      let toRemove = currentBots.length - target;
      for (let i = room.players.length - 1; i >= 0 && toRemove > 0; i--) {
        if (room.players[i].isBot) {
          room.players.splice(i, 1);
          toRemove -= 1;
        }
      }
    } else if (target > currentBots.length) {
      let toAdd = target - currentBots.length;
      while (toAdd > 0) {
        const res = addOneBotToRoom(room);
        if (res.error) break;
        toAdd -= 1;
      }
    }

    const finalBotCount = room.players.filter((p) => p.isBot).length;
    cb({ ok: true, botCount: finalBotCount });
    broadcastRoom(room);
  });

  // Add 1 AI bot (host only, lobby)
  socket.on('add_bot', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'lobby') return cb({ error: 'เพิ่มบอทได้เฉพาะในห้องรอเล่นครับ' });

    const res = addOneBotToRoom(room);
    if (res.error) return cb(res);
    cb(res);
    broadcastRoom(room);
  });

  // Quick Solo/Duo fill bots to 4 players & switch to Full Mode so bots actively speak & vote!
  socket.on('fill_bots', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'lobby') return cb({ error: 'เพิ่มบอทได้เฉพาะในห้องรอเล่นครับ' });

    let added = 0;
    while (room.players.length < 4) {
      const res = addOneBotToRoom(room);
      if (res.error) break;
      added += 1;
    }
    room.settings.mode = 'full';
    cb({ ok: true, added });
    broadcastRoom(room);
  });

  socket.on('update_settings', (patch, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้นที่ตั้งค่าได้' });

    if (patch.mode === 'simple' || patch.mode === 'full') {
      room.settings.mode = patch.mode;
    }
    if (Array.isArray(patch.selectedPacks)) {
      room.settings.selectedPacks = patch.selectedPacks.filter((id) => Boolean(WORD_PACKS[id]));
    }
    if (typeof patch.useCustomOnly === 'boolean') {
      room.settings.useCustomOnly = patch.useCustomOnly;
    }
    if (typeof patch.imposterCount === 'number') {
      room.settings.imposterCount = Math.max(0, Math.min(4, Math.floor(patch.imposterCount)));
    }
    if (typeof patch.mrWhiteCount === 'number') {
      room.settings.mrWhiteCount = Math.max(0, Math.min(3, Math.floor(patch.mrWhiteCount)));
    }
    if (typeof patch.turnSeconds === 'number') {
      room.settings.turnSeconds = Math.max(0, Math.min(180, Math.floor(patch.turnSeconds)));
    }
    if (typeof patch.allowImposterFirst === 'boolean') {
      room.settings.allowImposterFirst = patch.allowImposterFirst;
    }

    cb({ ok: true });
    broadcastRoom(room);
  });

  socket.on('add_custom_pair', ({ wordA, wordB }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;

    const a = String(wordA || '').trim().slice(0, 40);
    const b = String(wordB || '').trim().slice(0, 40);
    if (!a || !b) return cb({ error: 'กรุณาใส่คำทั้ง 2 ช่องครับ' });
    if (a.toLowerCase() === b.toLowerCase()) {
      return cb({ error: 'คำทั้ง 2 คำต้องไม่เหมือนกันนะครับ' });
    }

    room.customPairs.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      wordA: a,
      wordB: b,
      addedBy: player.name,
    });

    cb({ ok: true });
    broadcastRoom(room);
  });

  // AI Theme Word Pack Generator
  socket.on('generate_ai_pack', async ({ theme }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;

    const result = await generateThemeWordPairs({ theme, count: 5 });
    if (result.error) return cb(result);

    for (const pair of result.pairs) {
      room.customPairs.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        wordA: pair.wordA,
        wordB: pair.wordB,
        addedBy: `AI (${player.name})`,
        theme: String(theme || '').trim().slice(0, 40),
      });
    }
    room.settings.useCustomOnly = true;
    cb({ ok: true, count: result.pairs.length });
    broadcastRoom(room);
  });

  socket.on('clear_custom_pairs', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    room.customPairs = [];
    room.settings.useCustomOnly = false;
    cb({ ok: true });
    broadcastRoom(room);
  });

  socket.on('start_game', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้นที่เริ่มเกมได้' });

    const result = startNewRound(room);
    cb(result);
  });

  // Submit a typed or voice-transcribed (STT) clue!
  socket.on('submit_clue', ({ text }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;

    const cleanText = String(text || '').trim().slice(0, 120);
    if (!cleanText) return cb({ error: 'กรุณาพิมพ์หรือพูดคำใบ้ก่อนส่งครับ' });
    if (player.eliminated) return cb({ error: 'คุณถูกคัดออกไปแล้วครับ' });

    if (room.phase === 'full_speaking') {
      const currentSpeakerId = room.speakingOrder[room.currentSpeakerIndex];
      if (player.id !== currentSpeakerId) {
        return cb({ error: 'ยังไม่ถึงตาคุณพูดใบ้ครับ (ใช้ช่องแชทคุยเล่นได้นะ)' });
      }
      room.clues.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        subRound: room.subRound,
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        isBot: false,
        text: cleanText,
        timestamp: Date.now(),
      });
      pushChat(room, {
        type: 'clue',
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        isBot: false,
        text: cleanText,
      });
      cb({ ok: true });
      advanceSpeaker(room);
      return;
    }

    if (room.phase === 'simple_play') {
      room.clues.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        subRound: 1,
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        isBot: false,
        text: cleanText,
        timestamp: Date.now(),
      });
      pushChat(room, {
        type: 'clue',
        playerId: player.id,
        name: player.name,
        avatar: player.avatar,
        isBot: false,
        text: cleanText,
      });
      cb({ ok: true });
      broadcastRoom(room);
      return;
    }

    cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้ครับ' });
  });

  // Free live discussion chat (for remote players + interactive AI bot banter + Reply/Quote!)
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

    // Let an AI bot playfully reply to the human's chat message (with a 4s cooldown to avoid spam)
    const aliveBots = room.players.filter((p) => p.isBot && !p.eliminated);
    const now = Date.now();
    if (aliveBots.length > 0 && now - (room.lastBotChatReplyAt || 0) > 4000) {
      room.lastBotChatReplyAt = now;
      // Priority 1: Bot whose message was directly replied to!
      const repliedBot = cleanReply
        ? aliveBots.find((b) => b.id === cleanReply.playerId || b.name === cleanReply.name)
        : null;
      // Priority 2: Bot whose name was mentioned in the chat message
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
        });
        if (!rooms.has(roomCode) || !reply) return;
        pushChat(room, {
          type: 'chat',
          playerId: responder.id,
          name: responder.name,
          avatar: responder.avatar,
          isBot: true,
          text: reply,
          replyTo: {
            playerId: player.id,
            name: player.name,
            text: cleanText.slice(0, 70),
          },
        });
        broadcastRoom(room);
      }, 1400);
    }
  });

  socket.on('reroll_starter', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'simple_play') return cb({ error: 'ไม่ได้อยู่ในช่วงแจกคำ' });

    const candidates = room.players.filter((p) => p.id !== room.starterPlayerId);
    if (candidates.length > 0) {
      const next = candidates[Math.floor(Math.random() * candidates.length)];
      room.starterPlayerId = next.id;
      broadcastRoom(room);
    }
    cb({ ok: true });
  });

  socket.on('simple_reveal', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });

    room.phase = 'simple_reveal';
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('next_speaker', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (room.phase !== 'full_speaking') return cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้' });

    const currentSpeakerId = room.speakingOrder[room.currentSpeakerIndex];
    if (player.id !== room.hostId && player.id !== currentSpeakerId) {
      return cb({ error: 'รอตาของคุณหรือให้หัวหน้าห้องกดข้ามครับ' });
    }

    advanceSpeaker(room);
    cb({ ok: true });
  });

  socket.on('start_voting', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'full_speaking') return cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้' });

    enterVotingPhase(room);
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
    room.voteTimestamps[player.id] = Date.now();
    cb({ ok: true });

    const aliveConnected = room.players.filter((p) => !p.eliminated && p.connected);
    const allVoted = aliveConnected.every((p) => Boolean(room.votes[p.id]));
    if (allVoted && aliveConnected.length > 0) {
      resolveVotes(room);
    } else {
      broadcastRoom(room);
    }
  });

  socket.on('close_voting', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'full_voting') return cb({ error: 'ไม่ได้อยู่ในช่วงโหวต' });

    resolveVotes(room);
    cb({ ok: true });
  });

  socket.on('mrwhite_guess', ({ guess }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (room.phase !== 'full_mrwhite_guess') return cb({ error: 'ไม่ได้อยู่ในช่วงเดาคำ' });
    if (player.id !== room.mrWhiteGuessTarget) {
      return cb({ error: 'เฉพาะ Mr. White ที่ถูกคัดออกเท่านั้นที่เดาได้' });
    }

    const res = handleMrWhiteGuessSubmit(room, player, guess);
    cb(res);
  });

  socket.on('continue_game', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'full_vote_result') return cb({ error: 'ไม่สามารถไปต่อได้' });

    const alive = room.players.filter((p) => !p.eliminated);
    room.subRound += 1;
    room.votes = {};
    room.speakingOrder = pickSpeakingOrder(room, alive);
    room.currentSpeakerIndex = 0;
    room.phase = 'full_speaking';
    broadcastRoom(room);
    startSpeakingTurn(room);
    cb({ ok: true });
  });

  socket.on('back_to_lobby', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });

    clearTurnTimer(room);
    room.phase = 'lobby';
    room.votes = {};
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
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (targetId === room.hostId) return cb({ error: 'เตะตัวเองไม่ได้ครับ' });

    const idx = room.players.findIndex((p) => p.id === targetId);
    if (idx === -1) return cb({ error: 'ไม่พบผู้เล่น' });

    const [kicked] = room.players.splice(idx, 1);
    if (kicked.socketId) {
      io.to(kicked.socketId).emit('kicked', { message: 'คุณถูกนำออกจากห้องโดยหัวหน้าห้อง' });
    }
    broadcastRoom(room);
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

    if (room.hostId === player.id) {
      room.hostId = connectedHumans[0].id;
    }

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
        const current = rooms.get(room.code);
        if (current && current.players.filter((p) => !p.isBot && p.connected).length === 0) {
          clearTurnTimer(current);
          rooms.delete(room.code);
        }
      }, 10 * 60 * 1000);
    }
  });
});

server.listen(PORT, () => {
  console.log(`🎮 Thai Imposter ("ใครเนียน?") AI & Online server running on http://localhost:${PORT}`);
});
