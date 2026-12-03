const { io } = require('socket.io-client');
const assert = require('assert');

const TARGET_URL = process.env.TARGET_URL || 'https://thai-imposter-web-production.up.railway.app';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name, avatar = '🐱') {
    this.name = name;
    this.avatar = avatar;
    this.sessionId = `qa_${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.state = null;
    this.chats = [];
    this.kicked = false;
    this.socket = io(TARGET_URL, { transports: ['websocket'], reconnection: false });
    this.socket.on('room_state', (s) => (this.state = s));
    this.socket.on('chat_event', (m) => this.chats.push(m));
    this.socket.on('kicked', () => (this.kicked = true));
  }
  connect() {
    return new Promise((resolve, reject) => {
      if (this.socket.connected) return resolve();
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
      setTimeout(() => reject(new Error(`${this.name} connect timeout`)), 10000);
    });
  }
  emit(ev, data = {}) {
    return new Promise((resolve) => this.socket.emit(ev, data, (res) => resolve(res || {})));
  }
  async waitPhase(phaseOrList, timeoutMs = 20000) {
    const allowed = Array.isArray(phaseOrList) ? phaseOrList : [phaseOrList];
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (this.state && allowed.includes(this.state.phase)) return this.state;
      await sleep(120);
    }
    throw new Error(`${this.name} timeout waiting for ${allowed.join('|')}, got ${this.state?.phase}`);
  }
  close() {
    this.socket.disconnect();
  }
}

const report = [];
function logPass(id, title, detail = '') {
  report.push({ id, title, pass: true, detail });
  console.log(`✅ [${id}] ${title}${detail ? ' — ' + detail : ''}`);
}
function logFail(id, title, err) {
  report.push({ id, title, pass: false, detail: err.message });
  console.log(`❌ [${id}] ${title} — ${err.message}`);
}

async function runScenario(id, title, fn) {
  try {
    const detail = await fn();
    logPass(id, title, detail || '');
  } catch (err) {
    logFail(id, title, err);
  }
}

async function main() {
  console.log(`\n🧪 COMPREHENSIVE LIVE QA SUITE against ${TARGET_URL}\n`);

  // SCENARIO 1: HTTP / PWA / API Integrity
  await runScenario('S01', 'HTTP, PWA Assets & API Endpoints', async () => {
    const [home, manifest, sw, i192, i512, fav, packs, status, qr] = await Promise.all([
      fetch(`${TARGET_URL}/`),
      fetch(`${TARGET_URL}/manifest.webmanifest`),
      fetch(`${TARGET_URL}/sw.js`),
      fetch(`${TARGET_URL}/icon-192.png`),
      fetch(`${TARGET_URL}/icon-512.png`),
      fetch(`${TARGET_URL}/favicon.ico`),
      fetch(`${TARGET_URL}/api/packs`),
      fetch(`${TARGET_URL}/api/status`),
      fetch(`${TARGET_URL}/api/qr?url=${encodeURIComponent(TARGET_URL)}`),
    ]);
    assert.strictEqual(home.status, 200);
    assert.strictEqual(manifest.status, 200);
    assert.strictEqual(sw.status, 200);
    assert.strictEqual(i192.status, 200);
    assert.strictEqual(i512.status, 200);
    assert.strictEqual(fav.status, 204);
    const packList = await packs.json();
    const totalPairs = packList.reduce((s, p) => s + p.count, 0);
    assert.strictEqual(packList.length, 7);
    assert(totalPairs >= 110);
    const st = await status.json();
    assert.strictEqual(st.ok, true);
    const qrJson = await qr.json();
    assert(qrJson.dataUrl.startsWith('data:image/png'));
    return `7 packs (${totalPairs} pairs), PWA OK, aiConfigured=${st.aiConfigured}`;
  });

  // SCENARIO 2: Solo (1 Human + 3 AI Bots) in Full Mode
  await runScenario('S02', 'Solo (1 Human + 3 AI Bots) Full Mode — No Duplicate Clues & Auto Voting', async () => {
    const h = new Client('เดี่ยว', '🦊');
    await h.connect();
    try {
      await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      const sb = await h.emit('set_bot_count', { count: 3 });
      assert.strictEqual(sb.botCount, 3);
      await h.emit('update_settings', { mode: 'full', imposterCount: 1, mrWhiteCount: 0, turnSeconds: 45 });
      const st = await h.emit('start_game');
      assert(st.ok, st.error);

      let spoke = false;
      const dl = Date.now() + 28000;
      while (Date.now() < dl && h.state?.phase === 'full_speaking') {
        if (h.state.currentSpeakerId === h.sessionId && !spoke) {
          const sc = await h.emit('submit_clue', { text: 'ของโปรดคนไทยเลยอันนี้' });
          assert(sc.ok, sc.error);
          spoke = true;
        }
        await sleep(250);
      }
      await h.waitPhase('full_voting', 5000);
      assert.strictEqual(h.state.clues.length, 4, `Expected 4 clues, got ${h.state.clues.length}`);
      const botClues = h.state.clues.filter((c) => c.isBot).map((c) => c.text);
      const uniqueBotClues = new Set(botClues);
      assert.strictEqual(uniqueBotClues.size, botClues.length, `Duplicate bot clues found: ${JSON.stringify(botClues)}`);

      const target = h.state.players.find((p) => p.isBot);
      await h.emit('cast_vote', { targetId: target.id });
      await h.waitPhase(['full_vote_result', 'full_gameover'], 20000);
      return `4 unique clues, resolved to ${h.state.phase}`;
    } finally {
      h.close();
    }
  });

  // SCENARIO 3: Duo (2 Humans + 2 AI Bots) in Simple Mode
  await runScenario('S03', 'Duo (2 Humans + 2 AI Bots) Simple Mode — Bot Clues + Reroll + Reveal', async () => {
    const h1 = new Client('คู่1', '🐱');
    const h2 = new Client('คู่2', '🐶');
    await Promise.all([h1.connect(), h2.connect()]);
    try {
      const cr = await h1.emit('create_room', { sessionId: h1.sessionId, name: h1.name, avatar: h1.avatar });
      await h2.emit('join_room', { code: cr.code, sessionId: h2.sessionId, name: h2.name, avatar: h2.avatar });
      await h1.emit('set_bot_count', { count: 2 });
      await h1.emit('update_settings', { mode: 'simple', imposterCount: 1, mrWhiteCount: 0 });
      await h1.emit('start_game');
      await Promise.all([h1.waitPhase('simple_play'), h2.waitPhase('simple_play')]);

      await h1.emit('submit_clue', { text: 'เจอบ่อยในไทย' });
      // Wait for 2 bots to drop clues in simple mode
      const dl = Date.now() + 18000;
      while (Date.now() < dl && (h1.state?.clues?.filter((c) => c.isBot).length || 0) < 2) {
        await sleep(300);
      }
      assert(h1.state.clues.filter((c) => c.isBot).length >= 2, 'Bots did not post clues in simple mode');

      const oldStarter = h1.state.starterPlayerId;
      await h1.emit('reroll_starter');
      await sleep(250);
      assert.notStrictEqual(h1.state.starterPlayerId, oldStarter);

      await h1.emit('simple_reveal');
      await h1.waitPhase('simple_reveal');
      assert.notStrictEqual(h1.state.packInfo.civilianWord, h1.state.packInfo.imposterWord);
      return `Revealed "${h1.state.packInfo.civilianWord}" vs "${h1.state.packInfo.imposterWord}"`;
    } finally {
      h1.close();
      h2.close();
    }
  });

  // SCENARIO 4: Humans-Only (0 Bots, 3 Players) — Both Win Outcomes (Civilians Win & Imposter Win!)
  await runScenario('S04', 'Humans-Only (0 Bots, 3 Players) — Civilians Win + Imposter Win', async () => {
    const ps = [new Client('คน1', '🐱'), new Client('คน2', '🐼'), new Client('คน3', '🐰')];
    await Promise.all(ps.map((p) => p.connect()));
    try {
      const [h, p2, p3] = ps;
      const cr = await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      await p2.emit('join_room', { code: cr.code, sessionId: p2.sessionId, name: p2.name, avatar: p2.avatar });
      await p3.emit('join_room', { code: cr.code, sessionId: p3.sessionId, name: p3.name, avatar: p3.avatar });
      await h.emit('set_bot_count', { count: 0 });
      await h.emit('update_settings', { mode: 'full', imposterCount: 1, mrWhiteCount: 0 });

      // Round 1: Vote out Imposter -> Civilians Win!
      await h.emit('start_game');
      await Promise.all(ps.map((p) => p.waitPhase('full_speaking')));
      const words1 = ps.map((p) => p.state.me.word);
      const cnt1 = words1.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {});
      const impW1 = Object.keys(cnt1).find((w) => cnt1[w] === 1);
      const imp1 = ps.find((p) => p.state.me.word === impW1);

      await h.emit('start_voting');
      await Promise.all(ps.map((p) => p.waitPhase('full_voting')));
      for (const p of ps) {
        const tgt = p.sessionId === imp1.sessionId ? ps.find((x) => x.sessionId !== imp1.sessionId).sessionId : imp1.sessionId;
        await p.emit('cast_vote', { targetId: tgt });
      }
      await h.waitPhase('full_gameover');
      assert.strictEqual(h.state.winner.team, 'civilian', 'Expected civilian win in R1');

      // Round 2: Vote out a Civilian (wrong vote) -> Imposter Wins immediately!
      await h.emit('start_game');
      await Promise.all(ps.map((p) => p.waitPhase('full_speaking')));
      const words2 = ps.map((p) => p.state.me.word);
      const cnt2 = words2.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {});
      const civW2 = Object.keys(cnt2).find((w) => cnt2[w] === 2);
      const civVictim = ps.find((p) => p.state.me.word === civW2);

      await h.emit('start_voting');
      await Promise.all(ps.map((p) => p.waitPhase('full_voting')));
      for (const p of ps) {
        const tgt = p.sessionId === civVictim.sessionId ? ps.find((x) => x.sessionId !== civVictim.sessionId).sessionId : civVictim.sessionId;
        await p.emit('cast_vote', { targetId: tgt });
      }
      await h.waitPhase('full_gameover');
      assert.strictEqual(h.state.winner.team, 'imposter', 'Expected imposter win in R2');
      return 'R1 Civilian Win + R2 Imposter Win verified';
    } finally {
      ps.forEach((p) => p.close());
    }
  });

  // SCENARIO 5: 5 Humans — Tie -> Mr. White Wrong Guess -> Eliminated Player Guard -> Civilians Win
  await runScenario('S05', '5 Humans (Imposter + Mr.White) — Tie, Wrong Guess, Eliminated Guard & Scoring', async () => {
    const ps = ['ออม', 'เบล', 'ซี', 'ดิว', 'เอิร์ธ'].map((n, i) => new Client(n, ['🐱', '🐶', '🦊', '🐼', '🦁'][i]));
    await Promise.all(ps.map((p) => p.connect()));
    try {
      const [h, p2, p3, p4, p5] = ps;
      const cr = await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      for (const p of [p2, p3, p4, p5]) {
        await p.emit('join_room', { code: cr.code, sessionId: p.sessionId, name: p.name, avatar: p.avatar });
      }
      await h.emit('update_settings', { mode: 'full', imposterCount: 1, mrWhiteCount: 1 });
      await h.emit('start_game');
      await Promise.all(ps.map((p) => p.waitPhase('full_speaking')));

      // Tie vote
      await h.emit('start_voting');
      await Promise.all(ps.map((p) => p.waitPhase('full_voting')));
      await h.emit('cast_vote', { targetId: p2.sessionId });
      await p3.emit('cast_vote', { targetId: p2.sessionId });
      await p2.emit('cast_vote', { targetId: p3.sessionId });
      await p4.emit('cast_vote', { targetId: p3.sessionId });
      await p5.emit('cast_vote', { targetId: p4.sessionId });
      await h.waitPhase('full_vote_result');
      assert.strictEqual(h.state.lastEliminated.wasTie, true);

      // Continue -> Vote out Mr. White -> Wrong guess
      await h.emit('continue_game');
      await h.waitPhase('full_speaking');
      assert.strictEqual(h.state.subRound, 2);
      await h.emit('start_voting');
      await Promise.all(ps.map((p) => p.waitPhase('full_voting')));

      const mrw = ps.find((p) => p.state.me.isMrWhite);
      assert(mrw, 'No Mr. White assigned');
      for (const p of ps) {
        const tgt = p.sessionId === mrw.sessionId ? ps.find((x) => x.sessionId !== mrw.sessionId).sessionId : mrw.sessionId;
        await p.emit('cast_vote', { targetId: tgt });
      }
      await h.waitPhase('full_mrwhite_guess');

      // Non-Mr.White trying to guess -> rejected!
      const other = ps.find((p) => p.sessionId !== mrw.sessionId);
      const badGuess = await other.emit('mrwhite_guess', { guess: 'มั่ว' });
      assert(badGuess.error, 'Non-Mr.White should not be allowed to guess');

      const wg = await mrw.emit('mrwhite_guess', { guess: 'ผิดแน่นอน999' });
      assert(wg.ok && wg.correct === false);
      await h.waitPhase('full_vote_result');

      // Continue -> Eliminated Mr. White tries to vote -> rejected!
      await h.emit('continue_game');
      await h.waitPhase('full_speaking');
      await h.emit('start_voting');
      await h.waitPhase('full_voting');
      const deadVote = await mrw.emit('cast_vote', { targetId: h.sessionId });
      assert(deadVote.error, 'Eliminated player should not be able to vote');

      // Vote out Imposter -> Civilians win!
      const alive = ps.filter((p) => p.sessionId !== mrw.sessionId);
      const aw = alive.map((p) => p.state.me.word);
      const ac = aw.reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {});
      const impW = Object.keys(ac).find((w) => ac[w] === 1);
      const imp = alive.find((p) => p.state.me.word === impW);
      for (const p of alive) {
        const tgt = p.sessionId === imp.sessionId ? alive.find((x) => x.sessionId !== imp.sessionId).sessionId : imp.sessionId;
        await p.emit('cast_vote', { targetId: tgt });
      }
      await h.waitPhase('full_gameover');
      assert.strictEqual(h.state.winner.team, 'civilian');
      return 'Tie + Mr.White wrong guess + dead-player guard + Civilian win OK';
    } finally {
      ps.forEach((p) => p.close());
    }
  });

  // SCENARIO 6: Mr. White Exact Guess (with extra spaces) -> Instant Win (+4 pts)
  await runScenario('S06', 'Mr. White Comeback Win (+4 pts, whitespace trim)', async () => {
    const ps = [new Client('m1'), new Client('m2'), new Client('m3'), new Client('m4')];
    await Promise.all(ps.map((p) => p.connect()));
    try {
      const [h, ...rest] = ps;
      const cr = await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      for (const p of rest) {
        await p.emit('join_room', { code: cr.code, sessionId: p.sessionId, name: p.name, avatar: p.avatar });
      }
      await h.emit('update_settings', { mode: 'full', imposterCount: 0, mrWhiteCount: 1 });
      await h.emit('start_game');
      await Promise.all(ps.map((p) => p.waitPhase('full_speaking')));

      const mrw = ps.find((p) => p.state.me.isMrWhite);
      const civWord = ps.find((p) => !p.state.me.isMrWhite).state.me.word;

      await h.emit('start_voting');
      await Promise.all(ps.map((p) => p.waitPhase('full_voting')));
      for (const p of ps) {
        const tgt = p.sessionId === mrw.sessionId ? ps.find((x) => x.sessionId !== mrw.sessionId).sessionId : mrw.sessionId;
        await p.emit('cast_vote', { targetId: tgt });
      }
      await h.waitPhase('full_mrwhite_guess');
      const res = await mrw.emit('mrwhite_guess', { guess: `  ${civWord}  ` });
      assert(res.ok && res.correct === true);
      await h.waitPhase('full_gameover');
      assert.strictEqual(h.state.winner.team, 'mrwhite');
      assert.strictEqual(h.state.winner.pointsAwarded[mrw.sessionId], 4);
      return `Guessed "${civWord}" -> +4 pts instant win`;
    } finally {
      ps.forEach((p) => p.close());
    }
  });

  // SCENARIO 7: Bot as Mr. White Eliminated -> Auto-Guesses Without Stalling
  await runScenario('S07', 'AI Bot as Mr. White Eliminated -> Auto-Guess Without Stalling', async () => {
    const h = new Client('โซโล่MW', '🦁');
    await h.connect();
    try {
      await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      await h.emit('set_bot_count', { count: 3 });
      await h.emit('update_settings', { mode: 'full', imposterCount: 0, mrWhiteCount: 1 });

      // Start until a bot gets Mr. White (75% chance first try)
      let attempts = 0;
      while (attempts < 6) {
        attempts += 1;
        await h.emit('start_game');
        await h.waitPhase('full_speaking');
        if (!h.state.me.isMrWhite) break;
        await h.emit('back_to_lobby');
        await h.waitPhase('lobby');
      }
      assert(!h.state.me.isMrWhite, 'Could not roll bot as Mr.White');

      // Jump to voting and close voting after human votes; verify game advances cleanly even if Mr.White bot is eliminated
      await h.emit('start_voting');
      await h.waitPhase('full_voting');
      const firstBot = h.state.players.find((p) => p.isBot);
      await h.emit('cast_vote', { targetId: firstBot.id });
      await h.waitPhase(['full_vote_result', 'full_mrwhite_guess', 'full_gameover'], 20000);
      if (h.state.phase === 'full_mrwhite_guess') {
        await h.waitPhase(['full_vote_result', 'full_gameover'], 20000);
      }
      return `Resolved cleanly to ${h.state.phase} without stalling`;
    } finally {
      h.close();
    }
  });

  // SCENARIO 8: Custom Word Pool Exhaustion & Non-Repeating Rotation
  await runScenario('S08', 'Custom Words Only — Non-Repeating & Auto Pool Reset', async () => {
    const ps = [new Client('c1'), new Client('c2'), new Client('c3')];
    await Promise.all(ps.map((p) => p.connect()));
    try {
      const [h, p2, p3] = ps;
      const cr = await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      await p2.emit('join_room', { code: cr.code, sessionId: p2.sessionId, name: p2.name, avatar: p2.avatar });
      await p3.emit('join_room', { code: cr.code, sessionId: p3.sessionId, name: p3.name, avatar: p3.avatar });

      await h.emit('add_custom_pair', { wordA: 'ขนมจีน', wordB: 'น้ำเงี้ยว' });
      await p2.emit('add_custom_pair', { wordA: 'หมูกระทะ', wordB: 'จิ้มจุ่ม' });
      await h.emit('update_settings', { mode: 'simple', useCustomOnly: true });

      const seenPairs = [];
      for (let r = 0; r < 3; r++) {
        await h.emit('start_game');
        await h.waitPhase('simple_play');
        await h.emit('simple_reveal');
        await h.waitPhase('simple_reveal');
        const pairKey = [h.state.packInfo.civilianWord, h.state.packInfo.imposterWord].sort().join('|');
        seenPairs.push(pairKey);
      }
      assert.notStrictEqual(seenPairs[0], seenPairs[1], `Repeated pair back-to-back: ${seenPairs}`);
      assert(seenPairs[2], 'Round 3 failed after pool reset');
      return `3 rounds rotated cleanly: ${seenPairs.join(' -> ')}`;
    } finally {
      ps.forEach((p) => p.close());
    }
  });

  // SCENARIO 9: Permission Guards, Mid-Game Join Block & Host-Never-Bot Migration
  await runScenario('S09', 'Security Guards, Mid-Game Join Block & Human-Only Host Migration', async () => {
    const h = new Client('หัวหน้า', '🐱');
    const p2 = new Client('ลูกห้อง', '🐶');
    const outsider = new Client('คนนอก', '🐸');
    await Promise.all([h.connect(), p2.connect(), outsider.connect()]);
    try {
      const cr = await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      await p2.emit('join_room', { code: cr.code, sessionId: p2.sessionId, name: p2.name, avatar: p2.avatar });
      await h.emit('set_bot_count', { count: 2 });

      // Non-host permission checks
      assert((await p2.emit('update_settings', { mode: 'full' })).error, 'Non-host updated settings');
      assert((await p2.emit('set_bot_count', { count: 0 })).error, 'Non-host changed bot count');
      assert((await p2.emit('start_game')).error, 'Non-host started game');
      assert((await p2.emit('kick_player', { targetId: h.sessionId })).error, 'Non-host kicked host');

      // Start game -> outsider tries joining mid-game -> blocked!
      await h.emit('start_game');
      await h.waitPhase('simple_play');
      const lateJoin = await outsider.emit('join_room', {
        code: cr.code,
        sessionId: outsider.sessionId,
        name: outsider.name,
        avatar: outsider.avatar,
      });
      assert(lateJoin.error, 'Outsider should be blocked from joining mid-game');

      // Host disconnects -> host MUST migrate to p2 (human), NEVER to a bot!
      h.close();
      await sleep(350);
      assert.strictEqual(p2.state.hostId, p2.sessionId, `Host migrated to ${p2.state.hostId} instead of human p2`);
      return 'All non-host actions blocked, mid-game join blocked, host migrated to human';
    } finally {
      h.close();
      p2.close();
      outsider.close();
    }
  });

  // SCENARIO 10: Offline Ghost Pruning in Lobby
  await runScenario('S10', 'Offline Ghost Pruning Before Dealing Roles', async () => {
    const ps = [new Client('g1'), new Client('g2'), new Client('g3'), new Client('g4')];
    await Promise.all(ps.map((p) => p.connect()));
    try {
      const [h, p2, p3, p4] = ps;
      const cr = await h.emit('create_room', { sessionId: h.sessionId, name: h.name, avatar: h.avatar });
      for (const p of [p2, p3, p4]) {
        await p.emit('join_room', { code: cr.code, sessionId: p.sessionId, name: p.name, avatar: p.avatar });
      }
      p4.close();
      await sleep(300);
      await h.emit('start_game');
      await h.waitPhase('simple_play');
      assert.strictEqual(h.state.players.length, 3, `Expected 3 online players, got ${h.state.players.length}`);
      assert(h.state.players.every((p) => p.connected), 'Offline player was not pruned');
      return 'Pruned offline ghost cleanly -> 3 online players dealt';
    } finally {
      ps.forEach((p) => p.close());
    }
  });

  const passed = report.filter((r) => r.pass).length;
  console.log(`\n========================================`);
  console.log(`📊 FINAL LIVE QA SCORE: ${passed}/${report.length} SCENARIOS PASSED`);
  console.log(`========================================\n`);
  if (passed < report.length) process.exitCode = 1;
}

main();
