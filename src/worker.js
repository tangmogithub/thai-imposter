import QRCode from 'qrcode';
import { getPackSummariesForLang, normalizeLang } from '../data/words/index.js';
import { generatePromptPayPayload } from '../services/promptpay.js';
import { setAiRuntimeEnv, isAiConfigured, getAiStatus } from '../services/ai.js';
import { AVATARS } from '../game/roomManager.js';
import { RoomDO } from './roomDO.js';
import { LobbyDO } from './lobbyDO.js';

export { RoomDO, LobbyDO };

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function svgQrDataUrl(text, darkColor = '#1e1b4b') {
  const svg = await QRCode.toString(text, {
    type: 'svg',
    width: 240,
    margin: 2,
    color: { dark: darkColor, light: '#ffffff' },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

export default {
  async fetch(request, env) {
    setAiRuntimeEnv(env);
    const url = new URL(request.url);
    const path = url.pathname;

    // WebSocket upgrade -> route directly to RoomDO(code)
    if (path === '/ws') {
      const code = (url.searchParams.get('room') || '').trim().toUpperCase();
      if (!code) return new Response('Missing room code', { status: 400 });
      const stub = env.ROOM_DO.getByName(code);
      return stub.fetch(request);
    }

    // API endpoints
    if (path === '/api/packs' && request.method === 'GET') {
      const lang = normalizeLang(url.searchParams.get('lang') || 'en');
      return jsonRes(getPackSummariesForLang(lang));
    }

    if (path === '/api/donate-config' && request.method === 'GET') {
      const promptPayId = String(env.DONATE_PROMPTPAY_ID || '').trim();
      const promptPayName = String(env.DONATE_PROMPTPAY_NAME || 'Who’s Sus? Dev').trim();
      const kofiUrl = String(env.DONATE_KOFI_URL || '').trim();
      const bmcUrl = String(env.DONATE_BMC_URL || '').trim();
      return jsonRes({
        promptPayConfigured: Boolean(generatePromptPayPayload(promptPayId)),
        promptPayName,
        kofiUrl: kofiUrl || null,
        bmcUrl: bmcUrl || null,
      });
    }

    if (path === '/api/donate-qr' && request.method === 'GET') {
      const promptPayId = String(env.DONATE_PROMPTPAY_ID || '').trim();
      const amount = Number(url.searchParams.get('amount') || 0);
      const payload = generatePromptPayPayload(promptPayId, amount);
      if (!payload) return jsonRes({ error: 'PromptPay not configured' }, 404);
      try {
        const dataUrl = await svgQrDataUrl(payload, '#1a163a');
        return jsonRes({ dataUrl, amount: amount > 0 ? amount : null });
      } catch (_) {
        return jsonRes({ error: 'QR generation failed' }, 500);
      }
    }

    if (path === '/api/qr' && request.method === 'GET') {
      const qrUrl = String(url.searchParams.get('url') || '');
      if (!qrUrl || qrUrl.length > 500) return jsonRes({ error: 'Invalid URL' }, 400);
      try {
        const dataUrl = await svgQrDataUrl(qrUrl, '#1e1b4b');
        return jsonRes({ dataUrl });
      } catch (_) {
        return jsonRes({ error: 'QR generation failed' }, 500);
      }
    }

    if (path === '/api/stats' && request.method === 'GET') {
      const lobby = env.LOBBY_DO.getByName('global');
      return jsonRes(await lobby.getStats());
    }

    if (path === '/api/status' && request.method === 'GET') {
      const lobby = env.LOBBY_DO.getByName('global');
      const stats = await lobby.getStats();
      return jsonRes({
        ok: true,
        runtime: 'cloudflare-workers',
        aiConfigured: isAiConfigured(),
        aiStatus: getAiStatus(),
        ...stats,
      });
    }

    if (path === '/api/public-rooms' && request.method === 'GET') {
      const lobby = env.LOBBY_DO.getByName('global');
      return jsonRes(await lobby.getPublicRooms());
    }

    // Room lifecycle HTTP actions (then client opens /ws?room=CODE)
    if (path === '/api/rooms/create' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const cleanName = String(body.name || '').trim().slice(0, 18);
      if (!cleanName) return jsonRes({ error: 'Please enter a nickname!' }, 400);

      const lobby = env.LOBBY_DO.getByName('global');
      const code = await lobby.allocateCode();
      const hostPlayer = {
        id: String(body.sessionId || crypto.randomUUID()),
        socketId: null,
        name: cleanName,
        avatar: body.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
        isBot: false,
        connected: true,
        score: 0,
        role: null,
        word: null,
        eliminated: false,
      };
      const roomStub = env.ROOM_DO.getByName(code);
      const res = await roomStub.initRoom({
        code,
        hostPlayer,
        lang: body.lang || 'en',
        isPublic: false,
        seenPairKeys: body.seenPairKeys || [],
      });
      await Promise.all([
        lobby.incStat('totalRoomsCreated', 1),
        lobby.incStat('totalPlayersJoined', 1),
      ]);
      return jsonRes(res);
    }

    if (path === '/api/rooms/join' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return jsonRes({ error: 'Enter a 4-character room code' }, 400);
      const roomStub = env.ROOM_DO.getByName(code);
      const res = await roomStub.joinPlayer({
        sessionId: String(body.sessionId || crypto.randomUUID()),
        name: body.name,
        avatar: body.avatar,
        seenPairKeys: body.seenPairKeys || [],
      });
      if (res.error) return jsonRes(res, 400);
      if (!res.reconnected) {
        await env.LOBBY_DO.getByName('global').incStat('totalPlayersJoined', 1);
      }
      return jsonRes(res);
    }

    if (path === '/api/rooms/quick-match' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const cleanName = String(body.name || '').trim().slice(0, 18) || 'Player';
      const targetLang = normalizeLang(body.lang || 'en');
      const sessionId = String(body.sessionId || crypto.randomUUID());
      const lobby = env.LOBBY_DO.getByName('global');

      const matchCode = await lobby.findQuickMatch(targetLang);
      if (matchCode) {
        const roomStub = env.ROOM_DO.getByName(matchCode);
        const res = await roomStub.joinPlayer({
          sessionId,
          name: cleanName,
          avatar: body.avatar,
          seenPairKeys: body.seenPairKeys || [],
        });
        if (res.ok) {
          if (!res.reconnected) await lobby.incStat('totalPlayersJoined', 1);
          return jsonRes({ ok: true, code: matchCode, matchedExisting: true });
        }
      }

      const code = await lobby.allocateCode();
      const hostPlayer = {
        id: sessionId,
        socketId: null,
        name: cleanName,
        avatar: body.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
        isBot: false,
        connected: true,
        score: 0,
        role: null,
        word: null,
        eliminated: false,
      };
      const roomStub = env.ROOM_DO.getByName(code);
      await roomStub.initRoom({
        code,
        hostPlayer,
        lang: targetLang,
        isPublic: true,
        seenPairKeys: body.seenPairKeys || [],
      });
      await Promise.all([
        lobby.incStat('totalRoomsCreated', 1),
        lobby.incStat('totalPlayersJoined', 1),
      ]);
      return jsonRes({ ok: true, code, matchedExisting: false });
    }

    // Static assets (public/)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};
