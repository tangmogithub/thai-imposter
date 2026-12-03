const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { WORD_PACKS, getPackSummaries } = require('./data/words');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// Avoid 404 console noise for default favicon requests
app.get('/favicon.ico', (_req, res) => res.status(204).end());

// API: get word packs metadata
app.get('/api/packs', (_req, res) => {
  res.json(getPackSummaries());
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

// API: local LAN IP hint (helpful when testing on phone over same Wi-Fi)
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
    currentPair: null, // { civilianWord, imposterWord, packName, packEmoji }
    starterPlayerId: null,
    speakingOrder: [], // array of playerIds
    currentSpeakerIndex: 0,
    turnEndsAt: null,
    turnTimer: null,
    votes: {}, // voterId -> targetPlayerId
    lastEliminated: null, // { playerId, name, avatar, role, word, voteTally, wasTie }
    mrWhiteGuessTarget: null, // playerId
    winner: null, // { team: 'civilian' | 'imposter' | 'mrwhite', reason, pointsAwarded }
  };
  rooms.set(code, room);
  return room;
}

function clearTurnTimer(room) {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.turnEndsAt = null;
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
      packName: 'คำศัพท์ Custom ในห้อง',
      packEmoji: '✨',
    });
  }

  if (pool.length === 0) {
    // Fallback to food pack if nothing selected
    const food = WORD_PACKS.food;
    pool = food.pairs.map(([wA, wB]) => ({
      key: `food:${wA}|${wB}`,
      wordA: wA,
      wordB: wB,
      packName: food.name,
      packEmoji: food.emoji,
    }));
  }

  let available = pool.filter((item) => !room.usedPairKeys.has(item.key));
  if (available.length === 0) {
    room.usedPairKeys.clear();
    available = pool;
  }

  const chosen = available[Math.floor(Math.random() * available.length)];
  room.usedPairKeys.add(chosen.key);

  const flip = Math.random() < 0.5;
  return {
    civilianWord: flip ? chosen.wordA : chosen.wordB,
    imposterWord: flip ? chosen.wordB : chosen.wordA,
    packName: chosen.packName,
    packEmoji: chosen.packEmoji,
  };
}

function computeSafeRoleCounts(playerCount, requestedImposters, requestedMrWhites) {
  // Always keep at least 2 civilians when possible (or 1 if 3 players with 1 imposter)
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

function startSpeakingTurn(room) {
  clearTurnTimer(room);
  const seconds = Number(room.settings.turnSeconds) || 0;
  if (seconds > 0 && room.phase === 'full_speaking') {
    room.turnEndsAt = Date.now() + seconds * 1000;
    room.turnTimer = setTimeout(() => {
      advanceSpeaker(room);
    }, seconds * 1000);
  }
}

function advanceSpeaker(room) {
  if (room.phase !== 'full_speaking') return;
  clearTurnTimer(room);
  if (room.currentSpeakerIndex + 1 < room.speakingOrder.length) {
    room.currentSpeakerIndex += 1;
    startSpeakingTurn(room);
  } else {
    room.phase = 'full_voting';
    room.votes = {};
  }
  broadcastRoom(room);
}

function checkWinCondition(room) {
  const alive = room.players.filter((p) => !p.eliminated);
  const aliveCivs = alive.filter((p) => p.role === 'civilian');
  const aliveImps = alive.filter((p) => p.role === 'imposter');
  const aliveMrW = alive.filter((p) => p.role === 'mrwhite');
  const aliveBad = aliveImps.length + aliveMrW.length;

  if (aliveBad === 0) {
    // Civilians win!
    const pointsAwarded = {};
    for (const p of room.players) {
      if (p.role === 'civilian') {
        const pts = p.eliminated ? 1 : 2;
        p.score += pts;
        pointsAwarded[p.id] = pts;
      }
    }
    room.winner = {
      team: 'civilian',
      title: 'ฝ่ายชาวบ้านชนะ! 🎉',
      reason: 'จับสายลับและผู้แฝงตัวได้ครบทุกคนแล้ว!',
      pointsAwarded,
    };
    room.phase = 'full_gameover';
    return true;
  }

  if (aliveCivs.length <= 1 || aliveBad >= aliveCivs.length) {
    // Imposters / Mr. White win!
    const pointsAwarded = {};
    for (const p of room.players) {
      if (p.role === 'imposter' || p.role === 'mrwhite') {
        const pts = p.eliminated ? 1 : 3;
        p.score += pts;
        pointsAwarded[p.id] = pts;
      }
    }
    const onlyMrW = aliveImps.length === 0 && aliveMrW.length > 0;
    room.winner = {
      team: onlyMrW ? 'mrwhite' : 'imposter',
      title: onlyMrW ? 'Mr. White เนียนจนชนะ! 🕵️‍♂️' : 'ฝ่าย Imposter ชนะ! 😈',
      reason: 'สายลับอยู่รอดจนชาวบ้านเหลือจำนวนไม่พอจับแล้ว!',
      pointsAwarded,
    };
    room.phase = 'full_gameover';
    return true;
  }

  return false;
}

function resolveVotes(room) {
  const alivePlayers = room.players.filter((p) => !p.eliminated);
  const tally = {}; // targetId -> count
  const votersByTarget = {}; // targetId -> [voterName]

  for (const p of alivePlayers) {
    tally[p.id] = 0;
    votersByTarget[p.id] = [];
  }

  for (const [voterId, targetId] of Object.entries(room.votes)) {
    const voter = room.players.find((p) => p.id === voterId);
    if (!voter || voter.eliminated) continue;
    if (tally[targetId] !== undefined) {
      tally[targetId] += 1;
      votersByTarget[targetId].push(voter.name);
    }
  }

  let maxVotes = 0;
  for (const count of Object.values(tally)) {
    if (count > maxVotes) maxVotes = count;
  }

  const topTargets = Object.keys(tally).filter((id) => tally[id] === maxVotes && maxVotes > 0);

  if (topTargets.length !== 1) {
    // Tie or no votes
    room.lastEliminated = {
      wasTie: true,
      maxVotes,
      voteTally: tally,
      votersByTarget,
    };
    room.phase = 'full_vote_result';
    broadcastRoom(room);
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
    return;
  }

  if (!checkWinCondition(room)) {
    room.phase = 'full_vote_result';
  }
  broadcastRoom(room);
}

function startNewRound(room) {
  clearTurnTimer(room);
  const activePlayers = room.players.filter((p) => p.connected);
  if (activePlayers.length < 3) {
    return { error: 'ต้องมีผู้เล่นออนไลน์อย่างน้อย 3 คนขึ้นไปครับ' };
  }

  // Prune disconnected ghost players before dealing roles so nobody offline becomes Imposter
  room.players = activePlayers;
  if (!room.players.some((p) => p.id === room.hostId)) {
    room.hostId = room.players[0].id;
  }

  room.roundNumber += 1;
  room.subRound = 1;
  room.votes = {};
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

  // Assign roles randomly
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

  if (room.settings.mode === 'simple') {
    room.phase = 'simple_play';
  } else {
    room.phase = 'full_speaking';
    startSpeakingTurn(room);
  }

  broadcastRoom(room);
  return { ok: true };
}

function buildStateForPlayer(room, viewerId) {
  const revealAll = room.phase === 'simple_reveal' || room.phase === 'full_gameover';
  const me = room.players.find((p) => p.id === viewerId) || null;

  const publicPlayers = room.players.map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    connected: p.connected,
    score: p.score,
    eliminated: p.eliminated,
    isHost: p.id === room.hostId,
    hasVoted: Boolean(room.votes[p.id]),
    // Only reveal role/word if game is revealed, OR player was eliminated in full mode (role only)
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
    settings: room.settings,
    customPairCount: room.customPairs.length,
    customPairs: room.customPairs.map((cp) => ({
      id: cp.id,
      addedBy: cp.addedBy,
      // Only show words in lobby to the creator or host? Actually hide words in lobby so nobody gets spoiled!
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
          // In Undercover/Imposter, players don't know if they are civilian or imposter!
          // Only Mr. White knows they have no word.
          isMrWhite: me.role === 'mrwhite',
          word: me.word,
          role: revealAll ? me.role : null,
          myVote: room.votes[me.id] || null,
        }
      : null,
    packInfo: room.currentPair
      ? {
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

// ==========================================
// Socket.IO Event Handlers
// ==========================================
io.on('connection', (socket) => {
  // Create a new room
  socket.on('create_room', ({ sessionId, name, avatar }, cb = () => {}) => {
    const cleanName = String(name || '').trim().slice(0, 18);
    if (!cleanName) return cb({ error: 'กรุณาใส่ชื่อเล่นก่อนนะครับ' });

    const player = {
      id: sessionId || socket.id,
      socketId: socket.id,
      name: cleanName,
      avatar: avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
      connected: true,
      score: 0,
      role: null,
      word: null,
      eliminated: false,
    };

    const room = createRoom(player);
    socket.join(room.code);
    cb({ ok: true, code: room.code });
    broadcastRoom(room);
  });

  // Join an existing room (or reconnect)
  socket.on('join_room', ({ code, sessionId, name, avatar }, cb = () => {}) => {
    const cleanCode = String(code || '').trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb({ error: 'ไม่พบห้องนี้ครับ ลองเช็กรหัสห้องอีกครั้งนะ' });

    const existing = room.players.find((p) => p.id === sessionId);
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

  // Update room settings (host only)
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

  // Add custom word pair (anyone in lobby can contribute!)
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

  // Clear custom pairs (host only)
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

  // Start game / Next round (host only)
  socket.on('start_game', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้นที่เริ่มเกมได้' });

    const result = startNewRound(room);
    cb(result);
  });

  // Simple mode: reroll starter player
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

  // Simple mode: reveal all roles & words
  socket.on('simple_reveal', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });

    room.phase = 'simple_reveal';
    broadcastRoom(room);
    cb({ ok: true });
  });

  // Full mode: next speaker (host or current speaker)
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

  // Full mode: jump straight to voting (host only)
  socket.on('start_voting', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'full_speaking') return cb({ error: 'ไม่ได้อยู่ในช่วงพูดใบ้' });

    clearTurnTimer(room);
    room.phase = 'full_voting';
    room.votes = {};
    broadcastRoom(room);
    cb({ ok: true });
  });

  // Full mode: cast vote
  socket.on('cast_vote', ({ targetId }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (room.phase !== 'full_voting') return cb({ error: 'ยังไม่ถึงช่วงโหวต' });
    if (player.eliminated) return cb({ error: 'คุณถูกคัดออกไปแล้ว ไม่สามารถโหวตได้' });
    if (targetId === player.id) return cb({ error: 'โหวตตัวเองไม่ได้นะ!' });

    const target = room.players.find((p) => p.id === targetId && !p.eliminated);
    if (!target) return cb({ error: 'ไม่พบผู้เล่นที่เลือก' });

    room.votes[player.id] = targetId;
    cb({ ok: true });

    const aliveConnected = room.players.filter((p) => !p.eliminated && p.connected);
    const allVoted = aliveConnected.every((p) => Boolean(room.votes[p.id]));
    if (allVoted && aliveConnected.length > 0) {
      resolveVotes(room);
    } else {
      broadcastRoom(room);
    }
  });

  // Full mode: force close voting (host only)
  socket.on('close_voting', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });
    if (room.phase !== 'full_voting') return cb({ error: 'ไม่ได้อยู่ในช่วงโหวต' });

    resolveVotes(room);
    cb({ ok: true });
  });

  // Full mode: Mr. White last-chance guess
  socket.on('mrwhite_guess', ({ guess }, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (room.phase !== 'full_mrwhite_guess') return cb({ error: 'ไม่ได้อยู่ในช่วงเดาคำ' });
    if (player.id !== room.mrWhiteGuessTarget) {
      return cb({ error: 'เฉพาะ Mr. White ที่ถูกคัดออกเท่านั้นที่เดาได้' });
    }

    const cleanGuess = String(guess || '').trim().toLowerCase();
    const targetWord = String(room.currentPair.civilianWord || '').trim().toLowerCase();

    if (cleanGuess && cleanGuess === targetWord) {
      // Mr. White wins immediately!
      player.score += 4;
      room.winner = {
        team: 'mrwhite',
        title: `Mr. White (${player.name}) เดาคำถูก! 🤯`,
        reason: `เดาคำลับ "${room.currentPair.civilianWord}" ได้เป๊ะๆ พลิกกลับมาชนะทันที!`,
        pointsAwarded: { [player.id]: 4 },
      };
      room.phase = 'full_gameover';
      broadcastRoom(room);
      return cb({ ok: true, correct: true });
    }

    // Wrong guess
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
    cb({ ok: true, correct: false });
  });

  // Full mode: continue to next speaking sub-round after vote result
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
    startSpeakingTurn(room);
    broadcastRoom(room);
    cb({ ok: true });
  });

  // Back to lobby (host only)
  socket.on('back_to_lobby', (_data, cb = () => {}) => {
    const found = findPlayerRoom(socket.id);
    if (!found) return cb({ error: 'ไม่พบห้อง' });
    const { room, player } = found;
    if (player.id !== room.hostId) return cb({ error: 'เฉพาะหัวหน้าห้องเท่านั้น' });

    clearTurnTimer(room);
    room.phase = 'lobby';
    room.votes = {};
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

  // Kick player (host only, lobby)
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

  // Leave room explicitly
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

    if (room.players.length === 0 || room.players.every((p) => !p.connected)) {
      clearTurnTimer(room);
      rooms.delete(room.code);
      return;
    }

    if (room.hostId === player.id) {
      const nextHost = room.players.find((p) => p.connected) || room.players[0];
      if (nextHost) room.hostId = nextHost.id;
    }

    broadcastRoom(room);
  });

  // Handle disconnect (keep player slot for seamless mobile reconnect!)
  socket.on('disconnect', () => {
    const found = findPlayerRoom(socket.id);
    if (!found) return;
    const { room, player } = found;

    player.connected = false;
    player.socketId = null;

    // Transfer host if current host disconnects and someone else is connected
    if (room.hostId === player.id) {
      const nextHost = room.players.find((p) => p.connected);
      if (nextHost) {
        room.hostId = nextHost.id;
      }
    }

    broadcastRoom(room);

    // Clean up completely empty/abandoned rooms after 10 minutes
    if (room.players.every((p) => !p.connected)) {
      setTimeout(() => {
        const current = rooms.get(room.code);
        if (current && current.players.every((p) => !p.connected)) {
          clearTurnTimer(current);
          rooms.delete(room.code);
        }
      }, 10 * 60 * 1000);
    }
  });
});

server.listen(PORT, () => {
  console.log(`🎮 Thai Imposter ("ใครเนียน?") server running on http://localhost:${PORT}`);
});
