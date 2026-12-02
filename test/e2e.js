const { io } = require('socket.io-client');
const assert = require('assert');

const TARGET_URL = process.env.TARGET_URL || 'https://thai-imposter-web-production.up.railway.app';

class BotPlayer {
  constructor(name, avatar) {
    this.name = name;
    this.avatar = avatar;
    this.sessionId = `bot_${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.state = null;
    this.kicked = false;
    this.socket = io(TARGET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: false,
    });
    this.socket.on('room_state', (s) => {
      this.state = s;
    });
    this.socket.on('kicked', () => {
      this.kicked = true;
    });
  }

  waitConnect() {
    return new Promise((resolve, reject) => {
      if (this.socket.connected) return resolve();
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
      setTimeout(() => reject(new Error(`${this.name} connect timeout`)), 10000);
    });
  }

  emit(event, payload = {}) {
    return new Promise((resolve) => {
      this.socket.emit(event, payload, (res) => resolve(res || {}));
    });
  }

  waitForPhase(phase, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (this.state && this.state.phase === phase) return resolve(this.state);
      const timer = setTimeout(() => {
        this.socket.off('room_state', onState);
        reject(new Error(`${this.name} timed out waiting for phase=${phase}, current=${this.state?.phase}`));
      }, timeoutMs);
      const onState = (s) => {
        if (s.phase === phase) {
          clearTimeout(timer);
          this.socket.off('room_state', onState);
          resolve(s);
        }
      };
      this.socket.on('room_state', onState);
    });
  }

  disconnect() {
    this.socket.disconnect();
  }
}

const results = [];
function record(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? '✅ PASS' : '❌ FAIL'} | ${name}${detail ? ' — ' + detail : ''}`);
}

async function runTests() {
  console.log(`\n🚀 Running Multiplayer E2E Suite against: ${TARGET_URL}\n`);
  const bots = [
    new BotPlayer('ปาล์ม', '🐱'),
    new BotPlayer('มายด์', '🦊'),
    new BotPlayer('บิ๊ก', '🐼'),
    new BotPlayer('น้ำหวาน', '🐰'),
    new BotPlayer('ก้อง', '🦁'),
  ];

  try {
    // 1. Connect all 5 players
    await Promise.all(bots.map((b) => b.waitConnect()));
    record('1. WebSocket Connection (5 concurrent players)', true, 'Connected via WSS');

    // 2. Host creates room & 4 players join
    const [host, p2, p3, p4, p5] = bots;
    const createRes = await host.emit('create_room', {
      sessionId: host.sessionId,
      name: host.name,
      avatar: host.avatar,
    });
    assert(createRes.ok && createRes.code.length === 4, 'Room creation failed');
    const code = createRes.code;

    // Try starting with 1 player -> should fail
    const tooFewRes = await host.emit('start_game');
    assert(tooFewRes.error, 'Should not allow starting with < 3 players');

    for (const p of [p2, p3, p4, p5]) {
      const jr = await p.emit('join_room', {
        code,
        sessionId: p.sessionId,
        name: p.name,
        avatar: p.avatar,
      });
      assert(jr.ok, `${p.name} join failed: ${jr.error}`);
    }
    await new Promise((r) => setTimeout(r, 250));
    assert.strictEqual(host.state.players.length, 5, 'Expected 5 players in lobby');
    record('2. Room Creation, Min-Player Guard & 5-Player Join', true, `Room ${code}`);

    // 3. Custom word pair (spoiler-free check)
    const cpRes = await p2.emit('add_custom_pair', { wordA: 'ขนมจีน', wordB: 'น้ำเงี้ยว' });
    assert(cpRes.ok, 'Add custom pair failed');
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(host.state.customPairCount, 1);
    const leaked = JSON.stringify(host.state.customPairs).includes('ขนมจีน');
    assert(!leaked, 'Custom words leaked in lobby state!');
    record('3. Custom Word Pair (Spoiler-Free)', true, 'Added by non-host, hidden from lobby state');

    // 4. Simple Mode Play -> Secret Word Privacy -> Reroll -> Reveal -> Next Round
    await host.emit('update_settings', { mode: 'simple', imposterCount: 1, mrWhiteCount: 0, useCustomOnly: true });
    const startSimple = await host.emit('start_game');
    assert(startSimple.ok, `Start simple failed: ${startSimple.error}`);
    await Promise.all(bots.map((b) => b.waitForPhase('simple_play')));

    const words = bots.map((b) => b.state.me.word);
    const uniqueWords = [...new Set(words)];
    assert.strictEqual(uniqueWords.length, 2, `Expected 2 distinct words, got ${uniqueWords}`);
    // Verify role is hidden from players during play
    assert(bots.every((b) => b.state.me.role === null), 'Role leaked before reveal!');
    assert(bots.every((b) => b.state.packInfo.civilianWord === null), 'Civilian word leaked before reveal!');
    // Verify starter is NOT imposter (allowImposterFirst=false)
    const wordCounts = words.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {});
    const impWord = Object.keys(wordCounts).find((w) => wordCounts[w] === 1);
    const impBotSimple = bots.find((b) => b.state.me.word === impWord);
    assert.notStrictEqual(host.state.starterPlayerId, impBotSimple.sessionId, 'Imposter should not start first');

    const prevStarter = host.state.starterPlayerId;
    await host.emit('reroll_starter');
    await new Promise((r) => setTimeout(r, 200));
    assert.notStrictEqual(host.state.starterPlayerId, prevStarter, 'Starter did not change on reroll');

    await host.emit('simple_reveal');
    await Promise.all(bots.map((b) => b.waitForPhase('simple_reveal')));
    assert(host.state.packInfo.civilianWord && host.state.packInfo.imposterWord, 'Words missing on reveal');
    assert(host.state.players.some((p) => p.role === 'imposter'), 'Imposter role missing on reveal');
    record('4. Simple Mode (Deal, Privacy, No-Imposter-First, Reroll, Reveal)', true, `Words: ${host.state.packInfo.civilianWord} vs ${host.state.packInfo.imposterWord}`);

    // 5. Full Mode (3 Civilians, 1 Imposter, 1 Mr. White)
    await host.emit('back_to_lobby');
    await host.waitForPhase('lobby');
    await host.emit('update_settings', {
      mode: 'full',
      useCustomOnly: false,
      imposterCount: 1,
      mrWhiteCount: 1,
      turnSeconds: 45,
    });
    const startFull = await host.emit('start_game');
    assert(startFull.ok, `Start full failed: ${startFull.error}`);
    await Promise.all(bots.map((b) => b.waitForPhase('full_speaking')));

    const mrwBot = bots.find((b) => b.state.me.isMrWhite);
    assert(mrwBot && mrwBot.state.me.word === null, 'Mr. White not assigned properly');

    // Non-speaker non-host tries to skip -> should be rejected
    const curSpeakerId = host.state.currentSpeakerId;
    const randomNonSpeaker = bots.find((b) => b.sessionId !== host.sessionId && b.sessionId !== curSpeakerId);
    const badSkip = await randomNonSpeaker.emit('next_speaker');
    assert(badSkip.error, 'Non-speaker should not be able to advance turn');

    // Advance through all 5 speakers -> auto transition to full_voting
    for (let i = 0; i < 5; i++) {
      const spkId = host.state.currentSpeakerId;
      const spkBot = bots.find((b) => b.sessionId === spkId);
      const adv = await spkBot.emit('next_speaker');
      assert(adv.ok, `Speaker ${i + 1} advance failed: ${adv.error}`);
      await new Promise((r) => setTimeout(r, 120));
    }
    await Promise.all(bots.map((b) => b.waitForPhase('full_voting')));
    record('5. Full Mode Speaking Queue & Turn Permissions', true, '5 turns completed -> auto voting');

    // 6. Voting Edge Cases: Self-vote blocked + Tie vote -> subRound 2
    const selfVote = await p2.emit('cast_vote', { targetId: p2.sessionId });
    assert(selfVote.error, 'Self-vote should be rejected');

    // Create a tie: 2 votes for p2, 2 votes for p3, 1 vote for p4
    await host.emit('cast_vote', { targetId: p2.sessionId });
    await p3.emit('cast_vote', { targetId: p2.sessionId });
    await p2.emit('cast_vote', { targetId: p3.sessionId });
    await p4.emit('cast_vote', { targetId: p3.sessionId });
    await p5.emit('cast_vote', { targetId: p4.sessionId });

    await host.waitForPhase('full_vote_result');
    assert.strictEqual(host.state.lastEliminated.wasTie, true, 'Expected tie vote result');
    await host.emit('continue_game');
    await host.waitForPhase('full_speaking');
    assert.strictEqual(host.state.subRound, 2, 'Expected subRound 2 after tie');
    record('6. Full Mode Voting (Self-Vote Guard & Tie Handling)', true, 'Tie -> subRound 2');

    // 7. Vote out Mr. White -> Wrong Guess -> Game Continues -> Vote out Imposter -> Civilians Win
    await host.emit('start_voting');
    await host.waitForPhase('full_voting');
    for (const b of bots) {
      if (b.sessionId !== mrwBot.sessionId) {
        await b.emit('cast_vote', { targetId: mrwBot.sessionId });
      } else {
        await b.emit('cast_vote', { targetId: bots.find((x) => x.sessionId !== mrwBot.sessionId).sessionId });
      }
    }
    await host.waitForPhase('full_mrwhite_guess');
    const wrongGuess = await mrwBot.emit('mrwhite_guess', { guess: 'เดามั่วๆแน่นอน' });
    assert(wrongGuess.ok && wrongGuess.correct === false, 'Wrong guess should return correct=false');
    await host.waitForPhase('full_vote_result');
    assert.strictEqual(host.state.lastEliminated.mrWhiteCorrect, false);

    // Continue -> identify imposter via words -> vote out imposter
    await host.emit('continue_game');
    await host.waitForPhase('full_speaking');
    await host.emit('start_voting');
    await host.waitForPhase('full_voting');

    const aliveBots = bots.filter((b) => !b.state.me.eliminated);
    const aliveWords = aliveBots.map((b) => b.state.me.word);
    const aliveCounts = aliveWords.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {});
    const impWordFull = Object.keys(aliveCounts).find((w) => aliveCounts[w] === 1);
    const impBotFull = aliveBots.find((b) => b.state.me.word === impWordFull);

    for (const b of aliveBots) {
      const target = b.sessionId === impBotFull.sessionId
        ? aliveBots.find((x) => x.sessionId !== impBotFull.sessionId).sessionId
        : impBotFull.sessionId;
      await b.emit('cast_vote', { targetId: target });
    }
    await host.waitForPhase('full_gameover');
    assert.strictEqual(host.state.winner.team, 'civilian', 'Civilians should win');
    record('7. Mr. White Wrong Guess + Eliminate Imposter -> Civilians Win', true, `Winner: ${host.state.winner.title}`);

    // 8. Round 2: Mr. White Correct Guess -> Instant Win (+4 pts)
    await host.emit('start_game');
    await Promise.all(bots.map((b) => b.waitForPhase('full_speaking')));
    const mrwBot2 = bots.find((b) => b.state.me.isMrWhite);
    const civWords2 = bots.filter((b) => !b.state.me.isMrWhite).map((b) => b.state.me.word);
    const counts2 = civWords2.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {});
    const trueCivWord = Object.keys(counts2).find((w) => counts2[w] >= 2);

    await host.emit('start_voting');
    await host.waitForPhase('full_voting');
    for (const b of bots) {
      const target = b.sessionId === mrwBot2.sessionId
        ? bots.find((x) => x.sessionId !== mrwBot2.sessionId).sessionId
        : mrwBot2.sessionId;
      await b.emit('cast_vote', { targetId: target });
    }
    await host.waitForPhase('full_mrwhite_guess');
    const rightGuess = await mrwBot2.emit('mrwhite_guess', { guess: trueCivWord });
    assert(rightGuess.ok && rightGuess.correct === true, 'Exact guess should win');
    await host.waitForPhase('full_gameover');
    assert.strictEqual(host.state.winner.team, 'mrwhite');
    record('8. Mr. White Correct Guess -> Instant Comeback Win', true, `Guessed "${trueCivWord}" (+4 pts)`);

    // 9. Reconnect Mid-Game & Host Migration + Kick in Lobby
    await host.emit('back_to_lobby');
    await host.waitForPhase('lobby');

    // Kick p5
    const kickRes = await host.emit('kick_player', { targetId: p5.sessionId });
    assert(kickRes.ok, 'Kick failed');
    await new Promise((r) => setTimeout(r, 200));
    assert(p5.kicked, 'Kicked player did not receive kicked event');
    assert.strictEqual(host.state.players.length, 4);

    // Host disconnects -> host migrates to p2
    host.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    assert.strictEqual(p2.state.hostId, p2.sessionId, 'Host did not migrate on disconnect');

    // Reconnect original host -> keeps score & seat!
    const hostRejoin = new BotPlayer(host.name, host.avatar);
    hostRejoin.sessionId = host.sessionId;
    await hostRejoin.waitConnect();
    const rejRes = await hostRejoin.emit('join_room', {
      code,
      sessionId: hostRejoin.sessionId,
      name: hostRejoin.name,
      avatar: hostRejoin.avatar,
    });
    assert(rejRes.ok && rejRes.reconnected === true, 'Reconnect failed');
    record('9. Kick, Host Migration & Mobile Reconnect', true, 'Host migrated & reconnected cleanly');

    // 10. Offline ghost player in lobby gets pruned on start_game
    p4.disconnect();
    await new Promise((r) => setTimeout(r, 250));
    const startAfterGhost = await p2.emit('start_game');
    assert(startAfterGhost.ok, `Start after ghost failed: ${startAfterGhost.error}`);
    await p2.waitForPhase('full_speaking');
    assert.strictEqual(p2.state.players.length, 3, `Expected 3 online players after pruning ghost, got ${p2.state.players.length}`);
    assert(p2.state.players.every((p) => p.connected), 'Offline player should have been pruned');
    record('10. Offline Ghost Pruning Before Dealing Roles', true, 'Pruned offline player -> 3 online players dealt cleanly');

    hostRejoin.disconnect();
    [p2, p3, p4, p5].forEach((b) => b.disconnect());
  } catch (err) {
    record('UNEXPECTED ERROR', false, err.message);
    console.error(err);
    bots.forEach((b) => b.disconnect());
    process.exitCode = 1;
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n📊 Summary: ${passed}/${results.length} test suites passed.\n`);
}

runTests();
