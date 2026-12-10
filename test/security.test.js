const assert = require('assert');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { buildStateForPlayer } = require('../game/roomManager');

console.log('\n🔒 Running Security Regression Tests...\n');

// 1. Unit test: buildStateForPlayer must NEVER leak authToken
{
  const fakeRoom = {
    code: 'TEST',
    hostId: 'p1',
    phase: 'lobby',
    roundNumber: 0,
    subRound: 0,
    settings: {
      maxRounds: 3,
      aiCount: 0,
      mrWhiteEnabled: false,
      speakingDurationSec: 30,
      votingDurationSec: 20,
      gameMode: 'classic',
      lang: 'en',
      category: 'all',
    },
    speakingOrder: [],
    currentSpeakerIndex: 0,
    turnStartedAt: null,
    turnEndsAt: null,
    clues: [],
    votes: [],
    aiHistory: [],
    lastEliminatedId: null,
    winner: null,
    winReason: null,
    mrWhiteGuess: null,
    category: 'food',
    customPairs: [],
    players: [
      {
        id: 'p1',
        name: 'Host',
        avatar: '🦊',
        isAI: false,
        connected: true,
        eliminated: false,
        score: 0,
        role: 'civilian',
        word: 'Pizza',
        authToken: 'SECRET_HOST_TOKEN_12345',
      },
      {
        id: 'p2',
        name: 'Player2',
        avatar: '🐱',
        isAI: false,
        connected: true,
        eliminated: false,
        score: 0,
        role: 'imposter',
        word: 'Burger',
        authToken: 'SECRET_P2_TOKEN_67890',
      },
    ],
  };

  const stateForP1 = buildStateForPlayer(fakeRoom, 'p1');
  const serialized = JSON.stringify(stateForP1);
  assert(!serialized.includes('SECRET_HOST_TOKEN_12345'), 'Host authToken leaked in room state!');
  assert(!serialized.includes('SECRET_P2_TOKEN_67890'), 'Other player authToken leaked in room state!');
  assert.strictEqual(stateForP1.players[0].authToken, undefined, 'players[0].authToken must be undefined');
  assert.strictEqual(stateForP1.players[1].authToken, undefined, 'players[1].authToken must be undefined');
  console.log('✅ 1. buildStateForPlayer never leaks authToken');
}

function rawHttpRequest(targetUrl, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve({
        status: res.statusCode,
        headers: res.headers,
        body: '',
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function wsUpgradeRequest(targetUrl, origin) {
  const key = crypto.randomBytes(16).toString('base64');
  const headers = {
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Key': key,
  };
  if (origin !== undefined && origin !== null) {
    headers.Origin = origin;
  }
  return rawHttpRequest(targetUrl, { method: 'GET', headers });
}

async function runIntegrationChecks(baseUrl) {
  const origin = new URL(baseUrl).origin;
  console.log(`\n🌐 Running HTTP/WS security checks against ${origin}...\n`);

  // 2. Security headers on /api/status
  const statusRes = await rawHttpRequest(`${origin}/api/status`);
  assert.strictEqual(statusRes.status, 200, `Expected 200 on /api/status, got ${statusRes.status}`);
  assert.strictEqual(statusRes.headers['x-content-type-options'], 'nosniff', 'Missing X-Content-Type-Options: nosniff');
  assert.strictEqual(statusRes.headers['x-frame-options'], 'DENY', 'Missing X-Frame-Options: DENY');
  assert.strictEqual(
    statusRes.headers['referrer-policy'],
    'strict-origin-when-cross-origin',
    'Missing Referrer-Policy: strict-origin-when-cross-origin'
  );
  assert(
    String(statusRes.headers['cache-control'] || '').includes('no-store'),
    'Missing Cache-Control: no-store on /api/status'
  );
  const statusJson = JSON.parse(statusRes.body);
  assert(typeof statusJson.appVersion === 'string' && statusJson.appVersion.length > 0, 'Missing appVersion on /api/status');
  console.log('✅ 2. Security & no-store headers + appVersion present on /api/status');

  // 3. /api/qr rejects external arbitrary URLs, accepts own origin
  const evilQr = await rawHttpRequest(`${origin}/api/qr?url=${encodeURIComponent('https://evil.com/phish')}`);
  assert.strictEqual(evilQr.status, 400, `Expected 400 for external QR url, got ${evilQr.status}`);
  const goodQr = await rawHttpRequest(`${origin}/api/qr?url=${encodeURIComponent(`${origin}/?room=TEST`)}`);
  assert.strictEqual(goodQr.status, 200, `Expected 200 for own-origin QR url, got ${goodQr.status}: ${goodQr.body}`);
  const goodQrJson = JSON.parse(goodQr.body);
  assert(
    typeof goodQrJson.dataUrl === 'string' && goodQrJson.dataUrl.startsWith('data:image/svg+xml;base64,'),
    'Expected SVG dataUrl from /api/qr'
  );
  console.log('✅ 3. /api/qr rejects external URLs (400) and allows own origin (200)');

  // 4. Create a room to test authToken + WS protections
  const sessionId = crypto.randomUUID();
  const createRes = await rawHttpRequest(`${origin}/api/rooms/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'SecTester', avatar: '🦊', lang: 'en', sessionId }),
  });
  assert.strictEqual(createRes.status, 200, `Room create failed: ${createRes.status} ${createRes.body}`);
  const created = JSON.parse(createRes.body);
  assert(created.ok && created.code && created.authToken, `Room create missing code/authToken: ${createRes.body}`);
  const { code: roomCode, authToken } = created;

  const afterCreateStatus = JSON.parse((await rawHttpRequest(`${origin}/api/status`)).body);
  assert.strictEqual(
    afterCreateStatus.onlinePlayers,
    statusJson.onlinePlayers,
    'HTTP room create without WebSocket must not inflate onlinePlayers'
  );

  // 5. Reconnect impersonation without authToken or with wrong authToken must be rejected
  const noTokJoin = await rawHttpRequest(`${origin}/api/rooms/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: roomCode, sessionId, name: 'Attacker', avatar: '😈' }),
  });
  assert.strictEqual(noTokJoin.status, 403, `Expected 403 for reconnect without authToken, got ${noTokJoin.status}`);

  const wrongTokJoin = await rawHttpRequest(`${origin}/api/rooms/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: roomCode, sessionId, authToken: 'wrong-token', name: 'Attacker', avatar: '😈' }),
  });
  assert.strictEqual(wrongTokJoin.status, 403, `Expected 403 for reconnect with wrong authToken, got ${wrongTokJoin.status}`);

  const validTokJoin = await rawHttpRequest(`${origin}/api/rooms/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: roomCode, sessionId, authToken, name: 'SecTester', avatar: '🦊' }),
  });
  assert.strictEqual(validTokJoin.status, 200, `Expected 200 for reconnect with valid authToken, got ${validTokJoin.status}`);
  console.log('✅ 4. /api/rooms/join rejects session impersonation (403) and allows valid authToken (200)');

  // 6. WebSocket CSWSH & token checks
  const wsNoToken = await wsUpgradeRequest(`${origin}/ws?room=${roomCode}&sessionId=${sessionId}`, origin);
  assert.strictEqual(wsNoToken.status, 403, `Expected 403 for /ws without token, got ${wsNoToken.status}`);

  const wsWrongToken = await wsUpgradeRequest(
    `${origin}/ws?room=${roomCode}&sessionId=${sessionId}&token=wrong-token`,
    origin
  );
  assert.strictEqual(wsWrongToken.status, 403, `Expected 403 for /ws with wrong token, got ${wsWrongToken.status}`);

  const wsEvilOrigin = await wsUpgradeRequest(
    `${origin}/ws?room=${roomCode}&sessionId=${sessionId}&token=${encodeURIComponent(authToken)}`,
    'https://evil.com'
  );
  assert.strictEqual(wsEvilOrigin.status, 403, `Expected 403 for /ws with spoofed Origin, got ${wsEvilOrigin.status}`);

  const wsValid = await wsUpgradeRequest(
    `${origin}/ws?room=${roomCode}&sessionId=${sessionId}&token=${encodeURIComponent(authToken)}`,
    origin
  );
  assert.strictEqual(wsValid.status, 101, `Expected 101 Switching Protocols for valid /ws, got ${wsValid.status}`);
  console.log('✅ 5. /ws rejects missing/wrong token (403), spoofed Origin (403), and accepts valid token+Origin (101)');
}

(async () => {
  const targetUrl = process.argv[2];
  if (targetUrl) {
    await runIntegrationChecks(targetUrl);
  }
  console.log('\n🎉 All security checks passed!\n');
})().catch((err) => {
  console.error('\n❌ Security test failed:', err);
  process.exit(1);
});
