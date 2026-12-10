/**
 * Lightweight Socket.IO-compatible WebSocket client shim for Cloudflare Durable Objects.
 * Exposes global `io()` with `.on(event, fn)` and `.emit(event, data, cb)`.
 */
(function () {
  class CfSocket {
    constructor() {
      this.handlers = new Map();
      this.pendingAcks = new Map();
      this.ws = null;
      this.roomCode = null;
      this.sessionId = null;
      this.authToken = null;
      this.ackSeq = 1;
      this.sendQueue = [];
      this.pingTimer = null;
      this.reconnectTimer = null;
    }

    on(event, fn) {
      if (!this.handlers.has(event)) this.handlers.set(event, []);
      this.handlers.get(event).push(fn);
      return this;
    }

    _trigger(event, payload) {
      const list = this.handlers.get(event) || [];
      for (const fn of list) {
        try {
          fn(payload);
        } catch (err) {
          console.error('[WS handler error]', event, err);
        }
      }
    }

    _connectRoom(code, sessionId, authToken) {
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.ws) {
        try {
          this.ws.onclose = null;
          this.ws.close();
        } catch (_) {}
        this.ws = null;
      }

      this.roomCode = code;
      this.sessionId = sessionId;
      if (authToken) {
        this.authToken = authToken;
        try { sessionStorage.setItem(`ti_tok_${code}`, authToken); } catch (_) {}
      } else if (!this.authToken) {
        try { this.authToken = sessionStorage.getItem(`ti_tok_${code}`) || ''; } catch (_) {}
      }
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${location.host}/ws?room=${encodeURIComponent(code)}&sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(this.authToken || '')}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this._trigger('connect');
        while (this.sendQueue.length > 0 && this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(this.sendQueue.shift());
        }
        this.pingTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (msg.type === 'pong') return;
        if (msg.type === 'ack' && msg.ackId && this.pendingAcks.has(msg.ackId)) {
          const cb = this.pendingAcks.get(msg.ackId);
          this.pendingAcks.delete(msg.ackId);
          cb(msg.payload || {});
          return;
        }
        if (msg.type === 'event' && msg.event) {
          this._trigger(msg.event, msg.payload);
        }
      };

      ws.onclose = () => {
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        // Reject pending acks cleanly
        for (const [id, cb] of this.pendingAcks.entries()) {
          this.pendingAcks.delete(id);
          try { cb({ error: 'Connection lost' }); } catch (_) {}
        }
        if (this.roomCode && this.sessionId) {
          this.reconnectTimer = setTimeout(() => {
            if (this.roomCode && this.sessionId) {
              this._connectRoom(this.roomCode, this.sessionId, this.authToken);
            }
          }, 1800);
        }
      };
    }

    async _httpRoomAction(endpoint, payload, cb) {
      try {
        const bodyPayload = { ...(payload || {}) };
        if (endpoint === '/api/rooms/join' && bodyPayload.code) {
          try {
            const saved = sessionStorage.getItem(`ti_tok_${String(bodyPayload.code).trim().toUpperCase()}`);
            if (saved) bodyPayload.authToken = saved;
          } catch (_) {}
        }
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        const text = await res.text();
        let data = null;
        try {
          data = JSON.parse(text);
        } catch (_) {
          if (cb) cb({ error: `Server error (${res.status}) — please refresh` });
          return;
        }
        if (data.error) {
          if (cb) cb({ error: data.error });
          return;
        }
        if (data.code) {
          this._connectRoom(data.code, payload.sessionId || '', data.authToken || null);
        }
        if (cb) cb(data);
      } catch (err) {
        console.error('[ws-client] room action failed:', endpoint, err);
        if (cb) cb({ error: `Network error (${err?.message || 'offline'}) — please try again` });
      }
    }

    emit(event, data, cb) {
      if (typeof data === 'function') {
        cb = data;
        data = {};
      }
      data = data || {};

      if (event === 'create_room') {
        this._httpRoomAction('/api/rooms/create', data, cb);
        return this;
      }
      if (event === 'join_room') {
        this._httpRoomAction('/api/rooms/join', data, cb);
        return this;
      }
      if (event === 'quick_match') {
        this._httpRoomAction('/api/rooms/quick-match', data, cb);
        return this;
      }
      if (event === 'leave_room') {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'event', event: 'leave_room', payload: data }));
        }
        this.roomCode = null;
        if (this.ws) {
          try {
            this.ws.onclose = null;
            this.ws.close();
          } catch (_) {}
          this.ws = null;
        }
        return this;
      }

      if (!this.ws) {
        if (cb) cb({ error: 'Not connected to room' });
        return this;
      }

      const ackId = cb ? `a_${this.ackSeq++}` : null;
      if (ackId) this.pendingAcks.set(ackId, cb);
      const frame = JSON.stringify({ type: 'event', event, payload: data, ackId });
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(frame);
      } else if (this.ws.readyState === WebSocket.CONNECTING) {
        this.sendQueue.push(frame);
      } else {
        if (ackId) this.pendingAcks.delete(ackId);
        if (cb) cb({ error: 'Connection closed' });
      }
      return this;
    }
  }

  window.io = function () {
    return new CfSocket();
  };
})();
