import { DurableObject } from 'cloudflare:workers';
import { getPacksForLang, normalizeLang } from '../data/words/index.js';
import {
  BOT_PERSONAS,
  getBotDisplayName,
  setAiRuntimeEnv,
  generateBotClue,
  generateBotVote,
  generateMrWhiteGuess,
  generateThemeWordPairs,
  generateGmCommentary,
  generateBotChatReply,
  generatePrivateHint,
} from '../services/ai.js';
import {
  evaluateWinCondition,
  buildMrWhiteGuessWin,
  applyWinnerPoints,
} from '../game/scoring.js';
import { computePartyAwards } from '../game/awards.js';
import { mergeDeviceSeenKeys, pickWordPair } from '../game/wordPicker.js';
import {
  AVATARS,
  shuffle,
  createRoomObject,
  computeSafeRoleCounts,
  pickSpeakingOrder,
  addOneBotToRoom,
  buildStateForPlayer,
} from '../game/roomManager.js';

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

function serializeRoom(room) {
  return {
    ...room,
    usedPairKeys: Array.from(room.usedPairKeys || []),
    deviceSeenOrder: Array.from((room.deviceSeenOrder || new Map()).entries()),
    hintsUsed: Array.from(room.hintsUsed || []),
    turnTimer: null,
  };
}

function deserializeRoom(raw) {
  if (!raw) return null;
  return {
    ...raw,
    usedPairKeys: new Set(raw.usedPairKeys || []),
    deviceSeenOrder: new Map(raw.deviceSeenOrder || []),
    hintsUsed: new Set(raw.hintsUsed || []),
    turnTimer: null,
  };
}

export class RoomDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    setAiRuntimeEnv(env);
  }

  async _loadRoom() {
    setAiRuntimeEnv(this.env);
    if (!this.room) {
      const raw = await this.ctx.storage.get('room');
      this.room = deserializeRoom(raw);
    }
    return this.room;
  }

  async _saveRoom() {
    if (!this.room) return;
    await this.ctx.storage.put('room', serializeRoom(this.room));
  }

  async _syncLobby() {
    const room = this.room;
    if (!room) return;
    try {
      const lobby = this.env.LOBBY_DO.getByName('global');
      const connectedHumans = room.players.filter((p) => !p.isBot && p.connected).length;
      if (connectedHumans === 0) {
        await lobby.removeRoom(room.code);
      } else {
        await lobby.upsertRoom({
          code: room.code,
          lang: room.settings.lang,
          isPublic: room.settings.isPublic,
          phase: room.phase,
          playerCount: room.players.length,
          mode: room.settings.mode,
        });
      }
    } catch (_) {}
  }

  _sendToPlayer(playerId, event, payload) {
    const data = JSON.stringify({ type: 'event', event, payload });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const meta = ws.deserializeAttachment();
        if (meta?.playerId === playerId) {
          ws.send(data);
        }
      } catch (_) {}
    }
  }

  _broadcastRoom() {
    const room = this.room;
    if (!room) return;
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      try {
        const meta = ws.deserializeAttachment();
        if (meta?.playerId) {
          ws.send(
            JSON.stringify({
              type: 'event',
              event: 'room_state',
              payload: buildStateForPlayer(room, meta.playerId),
            })
          );
        }
      } catch (_) {}
    }
  }

  _pushChat(entry) {
    const room = this.room;
    if (!room) return;
    const msg = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      ...entry,
    };
    room.chat.push(msg);
    if (room.chat.length > 60) room.chat = room.chat.slice(-60);
    const frame = JSON.stringify({ type: 'event', event: 'chat_event', payload: msg });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(frame);
      } catch (_) {}
    }
  }

  async _broadcastAndSave() {
    await this._saveRoom();
    this._broadcastRoom();
    this.ctx.waitUntil(this._syncLobby());
  }

  // ==========================================
  // RPC Methods called from Worker HTTP API
  // ==========================================
  async initRoom({ code, hostPlayer, lang, isPublic = false, seenPairKeys = [] }) {
    setAiRuntimeEnv(this.env);
    const dummy = new Map();
    const room = createRoomObject(dummy, hostPlayer, lang || 'en');
    room.code = code;
    room.aiPackCount = 0;
    room.lastAiPackAt = 0;
    if (isPublic) {
      room.settings.isPublic = true;
      room.settings.mode = 'full';
    }
    mergeDeviceSeenKeys(room, seenPairKeys);
    this.room = room;
    await this._saveRoom();
    await this._syncLobby();
    return { ok: true, code: room.code, authToken: hostPlayer.authToken };
  }

  async joinPlayer({ sessionId, authToken = null, name, avatar, seenPairKeys = [] }) {
    const room = await this._loadRoom();
    if (!room) return { error: 'Room not found — check the room code!' };

    mergeDeviceSeenKeys(room, seenPairKeys);

    const existing = room.players.find((p) => p.id === sessionId && !p.isBot);
    if (existing) {
      if (existing.authToken && authToken !== existing.authToken) {
        return { error: 'Session impersonation rejected (invalid token)' };
      }
      existing.connected = true;
      if (name && String(name).trim()) existing.name = String(name).trim().slice(0, 18);
      if (avatar) existing.avatar = avatar;
      await this._saveRoom();
      await this._syncLobby();
      this._broadcastRoom();
      return { ok: true, code: room.code, authToken: existing.authToken, reconnected: true };
    }

    if (room.phase !== 'lobby') {
      return { error: 'This room is currently in a match — wait for the next round!' };
    }
    const cleanName = String(name || '').trim().slice(0, 18);
    if (!cleanName) return { error: 'Please enter a nickname!' };
    if (room.players.length >= 16) return { error: 'Room is full (max 16 players)!' };

    const newToken = crypto.randomUUID();
    room.players.push({
      id: sessionId,
      authToken: newToken,
      socketId: null,
      name: cleanName,
      avatar: avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
      isBot: false,
      connected: true,
      score: 0,
      role: null,
      word: null,
      eliminated: false,
    });

    await this._saveRoom();
    await this._syncLobby();
    this._broadcastRoom();
    return { ok: true, code: room.code, authToken: newToken };
  }

  // ==========================================
  // WebSocket Upgrade & Hibernation Handlers
  // ==========================================
  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    const sessionId = url.searchParams.get('sessionId') || '';
    const token = url.searchParams.get('token') || '';
    const room = await this._loadRoom();
    if (!room) {
      return new Response('Room not found', { status: 404 });
    }
    const player = room.players.find((p) => p.id === sessionId && !p.isBot);
    if (!player || (player.authToken && token !== player.authToken)) {
      return new Response('Forbidden: invalid player token', { status: 403 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: sessionId });

    player.connected = true;
    await this._saveRoom();
    this.ctx.waitUntil(this._syncLobby());
    server.send(
      JSON.stringify({
        type: 'event',
        event: 'room_state',
        payload: buildStateForPlayer(room, sessionId),
      })
    );
    this._broadcastRoom();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, rawMsg) {
    let data;
    try {
      data = JSON.parse(rawMsg);
    } catch (_) {
      return;
    }
    if (data.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }
    if (data.type !== 'event' || !data.event) return;

    const meta = ws.deserializeAttachment() || {};
    const playerId = meta.playerId;
    const room = await this._loadRoom();
    const reply = (payload) => {
      if (data.ackId) {
        try {
          ws.send(JSON.stringify({ type: 'ack', ackId: data.ackId, payload: payload || {} }));
        } catch (_) {}
      }
    };

    if (!room) {
      reply({ error: 'Room not found' });
      return;
    }
    const player = room.players.find((p) => p.id === playerId);
    if (!player) {
      reply({ error: 'Player not in room' });
      return;
    }

    try {
      await this._handleEvent(room, player, data.event, data.payload || {}, reply, ws);
    } catch (err) {
      console.error('[RoomDO event error]', data.event, err);
      reply({ error: 'Server error' });
    }
  }

  async webSocketClose(ws) {
    const meta = ws.deserializeAttachment() || {};
    const playerId = meta.playerId;
    const room = await this._loadRoom();
    if (!room || !playerId) return;

    // Only mark disconnected if no other socket for this playerId is open
    const stillOpen = this.ctx.getWebSockets().some((s) => {
      if (s === ws) return false;
      try {
        return s.deserializeAttachment()?.playerId === playerId;
      } catch (_) {
        return false;
      }
    });
    if (stillOpen) return;

    const player = room.players.find((p) => p.id === playerId);
    if (player) {
      player.connected = false;
      const connectedHumans = room.players.filter((p) => !p.isBot && p.connected);
      if (room.hostId === player.id && connectedHumans.length > 0) {
        room.hostId = connectedHumans[0].id;
      }
      await this._broadcastAndSave();
    }
  }

  // Alarm handles full_speaking turn timeouts cleanly across DO hibernation!
  async alarm() {
    const room = await this._loadRoom();
    if (!room || room.phase !== 'full_speaking') return;
    if (room.turnEndsAt && Date.now() >= room.turnEndsAt - 300) {
      await this._advanceSpeaker();
    }
  }

  // ==========================================
  // Game Logic Helpers
  // ==========================================
  async _startSpeakingTurn() {
    const room = this.room;
    if (!room || room.phase !== 'full_speaking') return;
    await this.ctx.storage.deleteAlarm();
    room.turnEndsAt = null;
    room.botThinkingId = null;

    const speakerId = room.speakingOrder[room.currentSpeakerIndex];
    const speaker = room.players.find((p) => p.id === speakerId);
    if (!speaker) return;

    if (speaker.isBot) {
      room.botThinkingId = speaker.id;
      await this._broadcastAndSave();
      const roundSnap = room.roundNumber;
      const subSnap = room.subRound;
      const idxSnap = room.currentSpeakerIndex;
      this.ctx.waitUntil(this._runBotSpeakingTurn(speaker, roundSnap, subSnap, idxSnap));
      return;
    }

    const sec = Number(room.settings.turnSeconds) || 0;
    if (sec > 0) {
      room.turnEndsAt = Date.now() + sec * 1000;
      await this.ctx.storage.setAlarm(room.turnEndsAt);
    }
    await this._broadcastAndSave();
  }

  async _runBotSpeakingTurn(bot, roundSnap, subSnap, idxSnap) {
    await new Promise((r) => setTimeout(r, 900 + Math.floor(Math.random() * 900)));
    const room = await this._loadRoom();
    const isStillValid = () =>
      room &&
      room.phase === 'full_speaking' &&
      room.roundNumber === roundSnap &&
      room.subRound === subSnap &&
      room.currentSpeakerIndex === idxSnap;
    if (!isStillValid()) {
      if (room && room.botThinkingId === bot.id) room.botThinkingId = null;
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
    this._pushChat({ type: 'clue', ...entry });
    await this._broadcastAndSave();

    const readDelayMs = Math.min(3500, Math.max(1800, clueText.length * 70));
    await new Promise((r) => setTimeout(r, readDelayMs));
    if (isStillValid()) await this._advanceSpeaker();
  }

  async _runSimpleModeBotClues(roundSnap) {
    const room = await this._loadRoom();
    if (!room) return;
    const bots = room.players.filter((p) => p.isBot);
    for (const bot of bots) {
      await new Promise((r) => setTimeout(r, 2400));
      if (!this.room || this.room.phase !== 'simple_play' || this.room.roundNumber !== roundSnap) return;
      this.room.botThinkingId = bot.id;
      await this._broadcastAndSave();

      const clueText = await generateBotClue({
        bot,
        word: bot.word,
        isMrWhite: bot.role === 'mrwhite',
        isImposter: bot.role === 'imposter',
        packName: this.room.currentPair?.packName || 'General',
        cluesSoFar: this.room.clues,
        lang: this.room.settings.lang,
      });
      if (!this.room || this.room.phase !== 'simple_play' || this.room.roundNumber !== roundSnap) return;

      this.room.botThinkingId = null;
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
      this.room.clues.push(entry);
      this._pushChat({ type: 'clue', ...entry });
      await this._broadcastAndSave();
    }
  }

  async _enterVotingPhase() {
    const room = this.room;
    if (!room) return;
    await this.ctx.storage.deleteAlarm();
    room.botThinkingId = null;
    room.phase = 'full_voting';
    room.votingStartedAt = Date.now();
    room.votes = {};
    room.voteElapsedMs = {};
    room.pendingBotVoteChats = [];
    await this._broadcastAndSave();
    this.ctx.waitUntil(this._runBotsVoting(room.roundNumber, room.subRound));
  }

  async _runBotsVoting(roundSnap, subRoundSnap) {
    const room = this.room;
    if (!room) return;
    const aliveBots = room.players.filter((p) => p.isBot && !p.eliminated);
    const alivePlayers = room.players.filter((p) => !p.eliminated);
    const isValid = () =>
      this.room &&
      this.room.phase === 'full_voting' &&
      this.room.roundNumber === roundSnap &&
      this.room.subRound === subRoundSnap;

    for (const bot of aliveBots) {
      await new Promise((r) => setTimeout(r, 700 + Math.floor(Math.random() * 500)));
      if (!isValid()) return;

      const decision = await generateBotVote({
        bot,
        word: bot.word,
        isMrWhite: bot.role === 'mrwhite',
        alivePlayers,
        cluesSoFar: this.room.clues,
        lang: this.room.settings.lang,
      });
      if (!isValid() || !decision) return;

      this.room.votes[bot.id] = decision.targetId;
      this.room.voteElapsedMs[bot.id] = Date.now() - (this.room.votingStartedAt || Date.now());
      this.room.pendingBotVoteChats.push({
        type: 'vote',
        playerId: bot.id,
        name: bot.name,
        avatar: bot.avatar,
        isBot: true,
        text: decision.reason,
      });
      await this._broadcastAndSave();
    }

    if (isValid()) {
      const allVoted = alivePlayers.every((p) => Boolean(this.room.votes[p.id]));
      if (allVoted) {
        await new Promise((r) => setTimeout(r, 600));
        if (isValid()) await this._tallyVotes();
      }
    }
  }

  async _advanceSpeaker() {
    const room = this.room;
    if (!room || room.phase !== 'full_speaking') return;
    await this.ctx.storage.deleteAlarm();
    room.botThinkingId = null;
    if (room.currentSpeakerIndex + 1 < room.speakingOrder.length) {
      room.currentSpeakerIndex += 1;
      await this._broadcastAndSave();
      await this._startSpeakingTurn();
    } else {
      await this._enterVotingPhase();
    }
  }

  async _finalizeIfWon() {
    const room = this.room;
    const winner = evaluateWinCondition(room.players, room.voteHistory, room.settings?.lang || 'en');
    if (!winner) return false;
    applyWinnerPoints(room.players, winner);
    winner.awards = computePartyAwards(room.players, room.voteHistory, winner, room.settings?.lang || 'en');
    room.winner = winner;
    room.phase = 'full_gameover';
    if (room.pendingBotVoteChats.length > 0) {
      for (const msg of room.pendingBotVoteChats) this._pushChat(msg);
      room.pendingBotVoteChats = [];
    }
    this.ctx.waitUntil(this._triggerGmCommentary('gameover', { winnerTitle: winner.title }));
    return true;
  }

  async _triggerGmCommentary(eventType, context) {
    const room = this.room;
    if (!room) return;
    const lang = room.settings?.lang || 'en';
    const text = await generateGmCommentary({ eventType, context, lang });
    if (!this.room || !text) return;
    const gmNames = { th: '🎙️ พิธีกร AI', en: '🎙️ AI Host', ja: '🎙️ AI司会', ko: '🎙️ AI MC', zh: '🎙️ AI 主持人' };
    this._pushChat({
      type: 'gm',
      playerId: 'gm',
      name: gmNames[lang] || gmNames.en,
      avatar: '🎙️',
      isBot: true,
      text,
    });
    await this._saveRoom();
  }

  async _handleMrWhiteGuessSubmit(player, guess) {
    const room = this.room;
    const cleanGuess = String(guess || '').trim().toLowerCase();
    const targetWord = String(room.currentPair.civilianWord || '').trim().toLowerCase();

    if (cleanGuess && cleanGuess === targetWord) {
      const winner = buildMrWhiteGuessWin(room.players, player, room.currentPair.civilianWord, room.voteHistory, room.settings?.lang || 'en');
      applyWinnerPoints(room.players, winner);
      winner.awards = computePartyAwards(room.players, room.voteHistory, winner, room.settings?.lang || 'en');
      room.winner = winner;
      room.phase = 'full_gameover';
      await this._broadcastAndSave();
      this.ctx.waitUntil(this._triggerGmCommentary('gameover', { winnerTitle: winner.title }));
      return { ok: true, correct: true };
    }

    room.lastEliminated = {
      ...room.lastEliminated,
      mrWhiteGuessed: cleanGuess || '(no guess)',
    };
    const won = await this._finalizeIfWon();
    if (!won) {
      room.phase = 'full_vote_result';
    }
    await this._broadcastAndSave();
    return { ok: true, correct: false };
  }

  async _tallyVotes() {
    const room = this.room;
    const alive = room.players.filter((p) => !p.eliminated);
    const counts = {};
    const votersByTarget = {};
    for (const p of alive) {
      counts[p.id] = 0;
      votersByTarget[p.id] = [];
    }

    for (const p of alive) {
      const targetId = room.votes[p.id];
      if (targetId && counts[targetId] !== undefined) {
        counts[targetId] += 1;
        votersByTarget[targetId].push(p.name);
        const targetPlayer = room.players.find((x) => x.id === targetId);
        if (targetPlayer) {
          room.voteHistory.push({
            subRound: room.subRound,
            voterId: p.id,
            targetId,
            targetRole: targetPlayer.role,
            elapsedMs: room.voteElapsedMs[p.id] ?? 999999,
          });
        }
      }
    }

    let maxVotes = 0;
    let topIds = [];
    for (const [pid, c] of Object.entries(counts)) {
      if (c > maxVotes) {
        maxVotes = c;
        topIds = [pid];
      } else if (c === maxVotes && c > 0) {
        topIds.push(pid);
      }
    }

    if (maxVotes === 0 || topIds.length > 1) {
      room.lastEliminated = {
        wasTie: true,
        counts,
        votersByTarget,
      };
      room.phase = 'full_vote_result';
      await this._broadcastAndSave();
      this.ctx.waitUntil(this._triggerGmCommentary('tie', {}));
      return;
    }

    const victim = room.players.find((p) => p.id === topIds[0]);
    victim.eliminated = true;
    room.lastEliminated = {
      wasTie: false,
      playerId: victim.id,
      name: victim.name,
      avatar: victim.avatar,
      role: victim.role,
      counts,
      votersByTarget,
    };

    if (victim.role === 'mrwhite') {
      room.mrWhiteGuessTarget = victim.id;
      room.phase = 'full_mrwhite_guess';
      await this._broadcastAndSave();
      this.ctx.waitUntil(this._triggerGmCommentary('eliminated_mrwhite', { name: victim.name }));
      if (victim.isBot) {
        this.ctx.waitUntil(
          (async () => {
            await new Promise((r) => setTimeout(r, 1800));
            if (!this.room || this.room.phase !== 'full_mrwhite_guess') return;
            const guess = await generateMrWhiteGuess({
              packName: this.room.currentPair?.packName || 'General',
              cluesSoFar: this.room.clues,
              lang: this.room.settings.lang,
            });
            if (this.room && this.room.phase === 'full_mrwhite_guess') {
              await this._handleMrWhiteGuessSubmit(victim, guess);
            }
          })()
        );
      }
      return;
    }

    const won = await this._finalizeIfWon();
    if (!won) {
      room.phase = 'full_vote_result';
      const evType = victim.role === 'imposter' ? 'eliminated_imposter' : 'eliminated_civilian';
      this.ctx.waitUntil(this._triggerGmCommentary(evType, { name: victim.name }));
    }
    await this._broadcastAndSave();
  }

  async _startRound() {
    const room = this.room;
    const activePlayers = room.players.filter((p) => p.connected);
    if (activePlayers.length < 3) {
      return { error: 'Need at least 3 players (including AI bots) to start!' };
    }

    const pair = pickWordPair(room);
    if (!pair) {
      return { error: 'No word pairs available in selected packs!' };
    }

    room.roundNumber += 1;
    this.ctx.waitUntil(this.env.LOBBY_DO.getByName('global').incStat('totalRoundsPlayed', 1).catch(() => {}));
    room.subRound = 1;
    room.currentPair = pair;
    room.winner = null;
    room.lastEliminated = null;
    room.mrWhiteGuessTarget = null;
    room.clues = [];
    room.votes = {};
    room.voteElapsedMs = {};
    room.pendingBotVoteChats = [];
    room.voteHistory = [];
    room.hintsUsed = new Set();
    room.botThinkingId = null;

    const { imposterCount, mrWhiteCount } = computeSafeRoleCounts(
      activePlayers.length,
      room.settings.imposterCount,
      room.settings.mrWhiteCount
    );

    const shuffled = shuffle(activePlayers);
    for (let i = 0; i < shuffled.length; i++) {
      const p = shuffled[i];
      p.eliminated = false;
      if (i < imposterCount) {
        p.role = 'imposter';
        p.word = pair.imposterWord;
      } else if (i < imposterCount + mrWhiteCount) {
        p.role = 'mrwhite';
        p.word = null;
      } else {
        p.role = 'civilian';
        p.word = pair.civilianWord;
      }
    }

    room.speakingOrder = pickSpeakingOrder(room, activePlayers).map((p) => p.id);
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
    this._pushChat({
      type: 'gm',
      playerId: 'gm',
      name: gmNames[gmLang] || gmNames.en,
      avatar: '🎙️',
      isBot: true,
      text: gmStarts[gmLang] || gmStarts.en,
    });

    if (room.settings.mode === 'simple') {
      room.phase = 'simple_play';
      await this._broadcastAndSave();
      this.ctx.waitUntil(this._runSimpleModeBotClues(room.roundNumber));
    } else {
      room.phase = 'full_speaking';
      await this._broadcastAndSave();
      await this._startSpeakingTurn();
    }
    return { ok: true };
  }

  // ==========================================
  // In-Room Event Router
  // ==========================================
  async _handleEvent(room, player, event, payload, reply, ws) {
    const isHost = player.id === room.hostId;

    switch (event) {
      case 'set_bot_count': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'lobby') return reply({ error: 'Lobby only' });
        const target = Math.max(0, Math.min(5, Math.floor(Number(payload.count) || 0)));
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
            if (addOneBotToRoom(room).error) break;
            toAdd -= 1;
          }
        }
        reply({ ok: true, botCount: room.players.filter((p) => p.isBot).length });
        await this._broadcastAndSave();
        return;
      }

      case 'fill_bots': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'lobby') return reply({ error: 'Lobby only' });
        let added = 0;
        while (room.players.length < 4) {
          if (addOneBotToRoom(room).error) break;
          added += 1;
        }
        room.settings.mode = 'full';
        reply({ ok: true, added });
        await this._broadcastAndSave();
        return;
      }

      case 'update_settings': {
        if (!isHost) return reply({ error: 'Host only' });
        const s = room.settings;
        if (payload.lang) {
          const nextLang = normalizeLang(payload.lang);
          if (nextLang !== s.lang) {
            s.lang = nextLang;
            const langPacks = getPacksForLang(nextLang);
            s.selectedPacks = Object.keys(langPacks);
            for (const p of room.players) {
              if (p.isBot) {
                const persona = BOT_PERSONAS.find((b) => b.id === p.id);
                if (persona) p.name = getBotDisplayName(persona, nextLang);
              }
            }
          }
        }
        const activeLangPacks = getPacksForLang(s.lang);
        if (payload.mode === 'simple' || payload.mode === 'full') s.mode = payload.mode;
        if (Array.isArray(payload.selectedPacks)) s.selectedPacks = payload.selectedPacks.filter((id) => Boolean(activeLangPacks[id]));
        if (typeof payload.useCustomOnly === 'boolean') s.useCustomOnly = payload.useCustomOnly;
        if (typeof payload.imposterCount === 'number') s.imposterCount = Math.max(0, Math.min(4, Math.floor(payload.imposterCount)));
        if (typeof payload.mrWhiteCount === 'number') s.mrWhiteCount = Math.max(0, Math.min(3, Math.floor(payload.mrWhiteCount)));
        if (typeof payload.turnSeconds === 'number') s.turnSeconds = Math.max(0, Math.min(180, Math.floor(payload.turnSeconds)));
        if (typeof payload.allowImposterFirst === 'boolean') s.allowImposterFirst = payload.allowImposterFirst;
        if (typeof payload.isPublic === 'boolean') s.isPublic = payload.isPublic;
        reply({ ok: true });
        await this._broadcastAndSave();
        return;
      }

      case 'add_custom_pair': {
        const a = String(payload.wordA || '').trim().slice(0, 40);
        const b = String(payload.wordB || '').trim().slice(0, 40);
        if (!a || !b) return reply({ error: 'Enter both words!' });
        if (a.toLowerCase() === b.toLowerCase()) return reply({ error: 'The two words must be different!' });
        room.customPairs.push([a, b]);
        reply({ ok: true, count: room.customPairs.length });
        await this._broadcastAndSave();
        return;
      }

      case 'clear_custom_pairs': {
        if (!isHost) return reply({ error: 'Host only' });
        room.customPairs = [];
        room.settings.useCustomOnly = false;
        reply({ ok: true });
        await this._broadcastAndSave();
        return;
      }

      case 'generate_ai_pack': {
        if (!isHost) return reply({ error: 'Host only' });
        const now = Date.now();
        if ((room.aiPackCount || 0) >= 5) {
          return reply({ error: 'AI pack limit reached for this room (max 5)' });
        }
        if (now - (room.lastAiPackAt || 0) < 15000) {
          return reply({ error: 'Please wait 15 seconds between AI pack generations' });
        }
        const cleanTheme = String(payload.theme || '').trim().slice(0, 50);
        if (!cleanTheme) return reply({ error: 'Enter a theme first!' });
        room.aiPackCount = (room.aiPackCount || 0) + 1;
        room.lastAiPackAt = now;
        const pairs = await generateThemeWordPairs(cleanTheme, 8, room.settings.lang);
        for (const [wA, wB] of pairs) room.customPairs.push([wA, wB]);
        room.settings.useCustomOnly = true;
        reply({ ok: true, count: pairs.length, theme: cleanTheme });
        await this._broadcastAndSave();
        return;
      }

      case 'start_game': {
        if (!isHost) return reply({ error: 'Host only' });
        const result = await this._startRound();
        if (result.error) return reply({ error: result.error });
        reply({ ok: true });
        return;
      }

      case 'submit_clue': {
        const cleanText = String(payload.text || '').trim().slice(0, 80);
        if (!cleanText) return reply({ error: 'Enter a clue first!' });
        if (player.eliminated) return reply({ error: 'You are eliminated' });

        if (room.phase === 'full_speaking') {
          const speakerId = room.speakingOrder[room.currentSpeakerIndex];
          if (speakerId !== player.id) return reply({ error: 'Not your turn yet' });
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
          this._pushChat({ type: 'clue', ...entry });
          reply({ ok: true });
          await this._advanceSpeaker();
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
          this._pushChat({ type: 'clue', ...entry });
          reply({ ok: true });
          await this._broadcastAndSave();
          return;
        }
        return reply({ error: 'Not in speaking phase' });
      }

      case 'send_chat': {
        const cleanText = String(payload.text || '').trim().slice(0, 140);
        if (!cleanText) return reply({ error: 'Empty message' });
        let replyObj = null;
        if (payload.replyTo && payload.replyTo.text) {
          replyObj = {
            id: String(payload.replyTo.id || ''),
            playerId: String(payload.replyTo.playerId || ''),
            name: String(payload.replyTo.name || '').slice(0, 24),
            text: String(payload.replyTo.text || '').slice(0, 80),
          };
        }
        this._pushChat({
          type: 'chat',
          playerId: player.id,
          name: player.name,
          avatar: player.avatar,
          isBot: false,
          replyTo: replyObj,
          text: cleanText,
        });
        await this._saveRoom();
        reply({ ok: true });

        const bots = room.players.filter((p) => p.isBot && !p.eliminated);
        const now = Date.now();
        if (bots.length > 0 && now - (room.lastBotChatReplyAt || 0) > 2500) {
          let targetBot = replyObj?.playerId ? bots.find((b) => b.id === replyObj.playerId) : null;
          if (!targetBot) targetBot = bots.find((b) => cleanText.toLowerCase().includes(b.name.toLowerCase()));
          if (!targetBot && Math.random() < 0.75) targetBot = bots[Math.floor(Math.random() * bots.length)];
          if (targetBot) {
            room.lastBotChatReplyAt = now;
            const roundSnap = room.roundNumber;
            this.ctx.waitUntil(
              (async () => {
                await new Promise((r) => setTimeout(r, 900 + Math.floor(Math.random() * 800)));
                if (!this.room || this.room.roundNumber !== roundSnap) return;
                const botReply = await generateBotChatReply({
                  bot: targetBot,
                  senderName: player.name,
                  userMessage: cleanText,
                  word: targetBot.word,
                  isMrWhite: targetBot.role === 'mrwhite',
                  isImposter: targetBot.role === 'imposter',
                  recentChat: this.room.chat,
                  lang: this.room.settings.lang,
                });
                if (!this.room || !botReply) return;
                this._pushChat({
                  type: 'chat',
                  playerId: targetBot.id,
                  name: targetBot.name,
                  avatar: targetBot.avatar,
                  isBot: true,
                  replyTo: { id: '', playerId: player.id, name: player.name, text: cleanText.slice(0, 60) },
                  text: botReply,
                });
                await this._saveRoom();
              })()
            );
          }
        }
        return;
      }

      case 'send_reaction': {
        if (!ALLOWED_REACTIONS.has(payload.emoji)) return reply({ error: 'Invalid emoji' });
        const now = Date.now();
        if (now - (player.lastReactionAt || 0) < 900) return reply({ ok: true });
        player.lastReactionAt = now;
        const frame = JSON.stringify({
          type: 'event',
          event: 'reaction_event',
          payload: { emoji: payload.emoji, name: player.name, avatar: player.avatar },
        });
        for (const s of this.ctx.getWebSockets()) {
          try { s.send(frame); } catch (_) {}
        }
        reply({ ok: true });
        return;
      }

      case 'request_hint': {
        if (room.phase !== 'full_speaking' && room.phase !== 'simple_play') {
          return reply({ error: 'Hints only available during play' });
        }
        if (player.role === 'mrwhite' || !player.word) {
          return reply({ error: 'Mr. White has no word — bluff it!' });
        }
        if (!room.hintsUsed) room.hintsUsed = new Set();
        if (room.hintsUsed.has(player.id)) {
          return reply({ error: 'Already used hint this round' });
        }
        room.hintsUsed.add(player.id);
        const hint = await generatePrivateHint({
          word: player.word,
          packName: room.currentPair?.packName || 'General',
          cluesSoFar: room.clues,
          lang: room.settings.lang,
        });
        await this._saveRoom();
        reply({ ok: true, hint });
        return;
      }

      case 'spin_penalty': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'full_gameover' && room.phase !== 'simple_reveal') {
          return reply({ error: 'Available after reveal/game over' });
        }
        const pLang = room.settings?.lang || 'en';
        const list = PARTY_PENALTIES_BY_LANG[pLang] || PARTY_PENALTIES_BY_LANG.en;
        const text = list[Math.floor(Math.random() * list.length)];
        const frame = JSON.stringify({
          type: 'event',
          event: 'penalty_event',
          payload: { text, spunBy: player.name },
        });
        for (const s of this.ctx.getWebSockets()) {
          try { s.send(frame); } catch (_) {}
        }
        const wheelNames = { th: '🎡 วงล้อบทลงโทษ', en: '🎡 Penalty Wheel', ja: '🎡 罰ゲームルーレット', ko: '🎡 벌칙 룰렛', zh: '🎡 懲罰轉盤' };
        const wheelPrefixes = { th: 'บทลงโทษรอบนี้:', en: 'Penalty:', ja: '罰ゲーム:', ko: '벌칙:', zh: '本局懲罰：' };
        this._pushChat({
          type: 'gm',
          playerId: 'gm',
          name: wheelNames[pLang] || wheelNames.en,
          avatar: '🎡',
          isBot: true,
          text: `${wheelPrefixes[pLang] || wheelPrefixes.en} ${text}`,
        });
        await this._saveRoom();
        reply({ ok: true, text });
        return;
      }

      case 'reroll_starter': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'simple_play') return reply({ error: 'Not in simple play' });
        const alive = room.players.filter((p) => p.connected);
        const order = pickSpeakingOrder(room, alive);
        room.starterPlayerId = order[0]?.id || null;
        await this._broadcastAndSave();
        reply({ ok: true });
        return;
      }

      case 'simple_reveal': {
        if (!isHost) return reply({ error: 'Host only' });
        room.phase = 'simple_reveal';
        room.botThinkingId = null;
        await this._broadcastAndSave();
        reply({ ok: true });
        return;
      }

      case 'next_speaker': {
        if (room.phase !== 'full_speaking') return reply({ error: 'Not speaking' });
        const curId = room.speakingOrder[room.currentSpeakerIndex];
        if (!isHost && player.id !== curId) return reply({ error: 'Wait for your turn' });
        await this._advanceSpeaker();
        reply({ ok: true });
        return;
      }

      case 'start_voting': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'full_speaking') return reply({ error: 'Not speaking' });
        await this._enterVotingPhase();
        reply({ ok: true });
        return;
      }

      case 'cast_vote': {
        if (room.phase !== 'full_voting') return reply({ error: 'Not voting phase' });
        if (player.eliminated) return reply({ error: 'You are eliminated' });
        const target = room.players.find((p) => p.id === payload.targetId && !p.eliminated);
        if (!target) return reply({ error: 'Target not found' });

        room.votes[player.id] = target.id;
        room.voteElapsedMs[player.id] = Date.now() - (room.votingStartedAt || Date.now());
        await this._broadcastAndSave();

        const alive = room.players.filter((p) => !p.eliminated);
        if (alive.every((p) => Boolean(room.votes[p.id]))) {
          await this._tallyVotes();
        }
        reply({ ok: true });
        return;
      }

      case 'close_vote': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'full_voting') return reply({ error: 'Not voting phase' });
        await this._tallyVotes();
        reply({ ok: true });
        return;
      }

      case 'mrwhite_guess': {
        if (room.phase !== 'full_mrwhite_guess') return reply({ error: 'Not guessing phase' });
        if (player.id !== room.mrWhiteGuessTarget) return reply({ error: 'Only caught Mr. White can guess' });
        const result = await this._handleMrWhiteGuessSubmit(player, payload.guess);
        reply(result);
        return;
      }

      case 'continue_game': {
        if (!isHost) return reply({ error: 'Host only' });
        if (room.phase !== 'full_vote_result') return reply({ error: 'Cannot continue' });
        const alive = room.players.filter((p) => !p.eliminated && p.connected);
        room.subRound += 1;
        room.speakingOrder = pickSpeakingOrder(room, alive).map((p) => p.id);
        room.currentSpeakerIndex = 0;
        room.phase = 'full_speaking';
        await this._broadcastAndSave();
        await this._startSpeakingTurn();
        reply({ ok: true });
        return;
      }

      case 'back_to_lobby': {
        if (!isHost) return reply({ error: 'Host only' });
        await this.ctx.storage.deleteAlarm();
        room.phase = 'lobby';
        room.currentPair = null;
        room.clues = [];
        room.chat = [];
        room.votes = {};
        room.botThinkingId = null;
        for (const p of room.players) {
          p.role = null;
          p.word = null;
          p.eliminated = false;
        }
        await this._broadcastAndSave();
        reply({ ok: true });
        return;
      }

      case 'kick_player': {
        if (!isHost) return reply({ error: 'Host only' });
        if (payload.targetId === room.hostId) return reply({ error: 'Cannot kick host' });
        const idx = room.players.findIndex((p) => p.id === payload.targetId);
        if (idx === -1) return reply({ error: 'Player not found' });
        const [kicked] = room.players.splice(idx, 1);
        this._sendToPlayer(kicked.id, 'kicked', { message: 'You were removed from the room by the host' });
        await this._broadcastAndSave();
        reply({ ok: true });
        return;
      }

      case 'leave_room': {
        player.connected = false;
        const connectedHumans = room.players.filter((p) => !p.isBot && p.connected);
        if (room.hostId === player.id && connectedHumans.length > 0) {
          room.hostId = connectedHumans[0].id;
        }
        await this._broadcastAndSave();
        try { ws.close(); } catch (_) {}
        return;
      }
    }
  }
}
