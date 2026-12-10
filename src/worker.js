import QRCode from 'qrcode';
import { getPackSummariesForLang, normalizeLang } from '../data/words/index.js';
import { generatePromptPayPayload } from '../services/promptpay.js';
import { setAiRuntimeEnv, isAiConfigured, getAiStatus } from '../services/ai.js';
import { AVATARS } from '../game/roomManager.js';
import { RoomDO } from './roomDO.js';
import { LobbyDO } from './lobbyDO.js';

export { RoomDO, LobbyDO };

const APP_VERSION = 'v35';

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

function withSecurityHeaders(res, pathname = '') {
  const next = new Response(res.body, res);
  next.headers.set('X-Content-Type-Options', 'nosniff');
  next.headers.set('X-Frame-Options', 'DENY');
  next.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/sw.js' ||
    pathname === '/manifest.webmanifest' ||
    /\.(js|css|html)$/i.test(pathname)
  ) {
    next.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  }
  if (/\.(png|jpg|jpeg|webp|svg)$/i.test(pathname)) {
    next.headers.set('Access-Control-Allow-Origin', '*');
  }
  return next;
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

    // WebSocket upgrade -> CSWSH Origin check + route directly to RoomDO(code)
    if (path === '/ws') {
      const origin = request.headers.get('Origin');
      if (origin) {
        let originUrl;
        try {
          originUrl = new URL(origin);
        } catch (_) {
          return new Response('Forbidden origin', { status: 403 });
        }
        const isLocalDev = !request.headers.get('cf-ray');
        const sameOrigin = originUrl.origin === url.origin;
        const localMatch = isLocalDev && /^(127\.0\.0\.1|localhost)$/i.test(originUrl.hostname);
        if (!sameOrigin && !localMatch) {
          return new Response('Forbidden origin', { status: 403 });
        }
      }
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
      let parsedQr;
      try {
        parsedQr = new URL(qrUrl);
      } catch (_) {
        return jsonRes({ error: 'Invalid URL' }, 400);
      }
      const isLocalDev = !request.headers.get('cf-ray');
      const allowedHost =
        parsedQr.origin === url.origin ||
        parsedQr.hostname === 'sus.tangmo.top' ||
        (isLocalDev && /^(127\.0\.0\.1|localhost)$/i.test(parsedQr.hostname));
      if (!allowedHost || qrUrl.length > 500) return jsonRes({ error: 'Invalid URL origin' }, 400);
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
        appVersion: APP_VERSION,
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
      const authToken = crypto.randomUUID();
      const hostPlayer = {
        id: String(body.sessionId || crypto.randomUUID()),
        authToken,
        socketId: null,
        name: cleanName,
        avatar: body.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
        isBot: false,
        connected: false,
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
        authToken: body.authToken ? String(body.authToken) : null,
        name: body.name,
        avatar: body.avatar,
        seenPairKeys: body.seenPairKeys || [],
      });
      if (res.error) {
        const status = /impersonation|token/i.test(res.error) ? 403 : 400;
        return jsonRes(res, status);
      }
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
          authToken: body.authToken ? String(body.authToken) : null,
          name: cleanName,
          avatar: body.avatar,
          seenPairKeys: body.seenPairKeys || [],
        });
        if (res.ok) {
          if (!res.reconnected) await lobby.incStat('totalPlayersJoined', 1);
          return jsonRes({ ok: true, code: matchCode, authToken: res.authToken, matchedExisting: true });
        }
      }

      const code = await lobby.allocateCode();
      const authToken = crypto.randomUUID();
      const hostPlayer = {
        id: sessionId,
        authToken,
        socketId: null,
        name: cleanName,
        avatar: body.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)],
        isBot: false,
        connected: false,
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
      return jsonRes({ ok: true, code, authToken, matchedExisting: false });
    }

    // Static assets (public/)
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      return withSecurityHeaders(assetRes, path);
    }
    return new Response('Not found', { status: 404 });
  },
};
