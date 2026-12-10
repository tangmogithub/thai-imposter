import { DurableObject } from 'cloudflare:workers';

function randomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export class LobbyDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS stats (
          key TEXT PRIMARY KEY,
          val INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS rooms (
          code TEXT PRIMARY KEY,
          lang TEXT NOT NULL DEFAULT 'en',
          is_public INTEGER NOT NULL DEFAULT 0,
          phase TEXT NOT NULL DEFAULT 'lobby',
          player_count INTEGER NOT NULL DEFAULT 0,
          mode TEXT NOT NULL DEFAULT 'simple',
          updated_at INTEGER NOT NULL
        );
      `);
    });
  }

  _pruneStale() {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    this.ctx.storage.sql.exec('DELETE FROM rooms WHERE updated_at < ?', cutoff);
  }

  async allocateCode() {
    this._pruneStale();
    for (let i = 0; i < 20; i++) {
      const code = randomCode();
      const existing = this.ctx.storage.sql
        .exec('SELECT code FROM rooms WHERE code = ?', code)
        .toArray();
      if (existing.length === 0) return code;
    }
    return randomCode();
  }

  async upsertRoom({ code, lang, isPublic, phase, playerCount, mode }) {
    if (!code) return;
    if (playerCount <= 0) {
      this.ctx.storage.sql.exec('DELETE FROM rooms WHERE code = ?', code);
      return;
    }
    this.ctx.storage.sql.exec(
      `INSERT INTO rooms (code, lang, is_public, phase, player_count, mode, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET
         lang = excluded.lang,
         is_public = excluded.is_public,
         phase = excluded.phase,
         player_count = excluded.player_count,
         mode = excluded.mode,
         updated_at = excluded.updated_at`,
      code,
      lang || 'en',
      isPublic ? 1 : 0,
      phase || 'lobby',
      Number(playerCount) || 0,
      mode || 'simple',
      Date.now()
    );
  }

  async removeRoom(code) {
    this.ctx.storage.sql.exec('DELETE FROM rooms WHERE code = ?', code);
  }

  async incStat(key, delta = 1) {
    this.ctx.storage.sql.exec(
      `INSERT INTO stats (key, val) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET val = val + excluded.val`,
      key,
      Number(delta) || 1
    );
  }

  async getStats() {
    this._pruneStale();
    const statRows = this.ctx.storage.sql.exec('SELECT key, val FROM stats').toArray();
    const sMap = Object.fromEntries(statRows.map((r) => [r.key, r.val]));
    const roomAgg = this.ctx.storage.sql
      .exec('SELECT COUNT(*) AS activeRooms, COALESCE(SUM(player_count), 0) AS onlinePlayers FROM rooms')
      .one();
    return {
      onlinePlayers: roomAgg?.onlinePlayers || 0,
      activeRooms: roomAgg?.activeRooms || 0,
      totalRoomsCreated: sMap.totalRoomsCreated || 0,
      totalRoundsPlayed: sMap.totalRoundsPlayed || 0,
      totalPlayersJoined: sMap.totalPlayersJoined || 0,
    };
  }

  async getPublicRooms() {
    this._pruneStale();
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT code, lang, player_count AS playerCount, mode
         FROM rooms
         WHERE is_public = 1 AND phase = 'lobby' AND player_count > 0 AND player_count < 16
         ORDER BY updated_at DESC
         LIMIT 20`
      )
      .toArray();
    return { count: rows.length, rooms: rows };
  }

  async findQuickMatch(lang = 'en') {
    this._pruneStale();
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT code, lang, player_count
         FROM rooms
         WHERE is_public = 1 AND phase = 'lobby' AND player_count > 0 AND player_count < 16
         ORDER BY (CASE WHEN lang = ? THEN 1 ELSE 0 END) DESC, player_count DESC, updated_at DESC
         LIMIT 1`,
        lang
      )
      .toArray();
    return rows[0]?.code || null;
  }
}
