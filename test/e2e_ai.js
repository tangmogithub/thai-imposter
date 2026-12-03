const { io } = require('socket.io-client');
const assert = require('assert');

const TARGET_URL = process.env.TARGET_URL || 'http://localhost:3098';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runSoloAiTest() {
  console.log(`\n🤖 Running Solo + AI Bots & Online Chat E2E against: ${TARGET_URL}\n`);
  const socket = io(TARGET_URL, { transports: ['websocket'], reconnection: false });
  let roomState = null;
  const chatEvents = [];

  socket.on('room_state', (s) => (roomState = s));
  socket.on('chat_event', (m) => chatEvents.push(m));

  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });

  const emit = (ev, data = {}) => new Promise((resolve) => socket.emit(ev, data, (res) => resolve(res || {})));

  try {
    // 1. Create room as solo player
    const cr = await emit('create_room', { sessionId: 'solo_human_1', name: 'แตงโม', avatar: '🦊' });
    assert(cr.ok, 'Create room failed');

    // 2. Fill bots to 4 players
    const fb = await emit('fill_bots');
    assert(fb.ok && fb.added === 3, `Expected 3 bots added, got ${fb.added}`);
    await sleep(150);
    assert.strictEqual(roomState.players.length, 4);
    assert.strictEqual(roomState.settings.mode, 'full');
    console.log('✅ PASS | 1. Solo Room + Fill 3 AI Bots (4 players total, Full Mode)');

    // 3. Start game -> handle human speaking turn + wait for bots to speak -> auto voting
    const st = await emit('start_game');
    assert(st.ok, `Start game failed: ${st.error}`);

    const deadline = Date.now() + 20000;
    let humanSpoke = false;
    while (Date.now() < deadline && roomState.phase === 'full_speaking') {
      if (roomState.currentSpeakerId === 'solo_human_1' && !humanSpoke) {
        const sc = await emit('submit_clue', { text: 'กินอร่อยมาก คนไทยชอบสุดๆ' });
        assert(sc.ok, `Submit clue failed: ${sc.error}`);
        humanSpoke = true;
      }
      await sleep(250);
    }
    assert.strictEqual(roomState.phase, 'full_voting', `Expected full_voting, got ${roomState.phase}`);
    assert(roomState.clues.length === 4, `Expected 4 clues (1 human + 3 bots), got ${roomState.clues.length}`);
    console.log('✅ PASS | 2. Human Clue + 3 AI Bots Auto-Speaking -> Auto Transition to Voting');

    // 4. Online free discussion chat
    const ch = await emit('send_chat', { text: 'บอทตัวไหนเนียน สารภาพมา!' });
    assert(ch.ok, 'Send chat failed');
    console.log('✅ PASS | 3. Online Discussion Chat Sent');

    // 5. Cast human vote and wait for all 3 bots to auto-vote & resolve!
    const targetBot = roomState.players.find((p) => p.isBot && !p.eliminated);
    const cv = await emit('cast_vote', { targetId: targetBot.id });
    assert(cv.ok, `Cast vote failed: ${cv.error}`);

    const voteDeadline = Date.now() + 15000;
    while (Date.now() < voteDeadline && roomState.phase === 'full_voting') {
      await sleep(250);
    }
    assert(
      ['full_vote_result', 'full_mrwhite_guess', 'full_gameover'].includes(roomState.phase),
      `Expected post-vote phase, got ${roomState.phase}`
    );
    const gmMsgs = chatEvents.filter((m) => m.type === 'gm');
    assert(gmMsgs.length >= 1, 'Expected AI GM commentary');
    console.log(`✅ PASS | 4. 3 AI Bots Auto-Accused & Auto-Voted -> Phase: ${roomState.phase} (GM lines: ${gmMsgs.length})`);

    console.log('\n🎉 All 4 Solo + AI Bot E2E suites passed!\n');
  } finally {
    socket.disconnect();
  }
}

runSoloAiTest().catch((err) => {
  console.error('❌ SOLO AI TEST FAILED:', err);
  process.exit(1);
});
