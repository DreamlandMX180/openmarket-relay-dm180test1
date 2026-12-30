/* 同步用的中转，跑在 Cloudflare Workers 的免费版上。
   它只存加密过的内容，看不懂里面是什么。一组设备是一个房间，房间号和口令都由设备自己从密钥算出来。
   这个文件不依赖别的东西，local.mjs 可以把它原样跑在自己的电脑上 */

/** 一条最多多少字，一批最多多少字，一个房间最多多少字、多少条 */
const ITEM = 800_000, BATCH = 800_000, ROOM = 50_000_000, COUNT = 50_000, /** 设备的钟最多可以快多少 */ AHEAD = 60_000, /** 一个房间一天最多处理多少条。就算设备那边出错一直送，到这里也会停 */ DAILY = 4000, /** 一天最多写多少条 */ ROWS = 10_000;
const ROOM_ID = /^\/v1\/([0-9a-f]{32})$/, KEY = /^[\w-]{22,64}$/;

export default {
  async fetch(req, env) {
    const room = ROOM_ID.exec(new URL(req.url).pathname)?.[1];
    if (!room) return new Response('OpenMarket relay', { status: 404 });
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket only', { status: 426 });
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(req);
  },
};

const hex = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    // 心跳由平台直接回，不用把房间叫醒
    ctx.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); return new Response(null, { status: 101, webSocket: client });
  }

  sql(q, ...v) { return this.ctx.storage.sql.exec(q, ...v).toArray(); }
  /** 验过口令的设备 */
  inside() { return this.ctx.getWebSockets().filter(w => w.deserializeAttachment()?.in); }
  count() { const all = this.inside(), text = JSON.stringify({ t: 'who', n: all.length }); for (const w of all) try { w.send(text); } catch { /* 刚断开 */ } }
  refuse(ws, why) { ws.serializeAttachment({}); ws.send(JSON.stringify({ t: 'no', why })); ws.close(4000, why); }

  async webSocketMessage(ws, text) {
    let m; try { m = JSON.parse(text); } catch { return this.refuse(ws, 'bad'); }
    if (m?.t === 'hi') return this.hello(ws, m);
    if (!ws.deserializeAttachment()?.in) return this.refuse(ws, 'bad'); if (m.t !== 'end' && this.spent(m.t === 'put' && Array.isArray(m.items) ? m.items.length : 0)) return this.refuse(ws, 'busy');
    if (m.t === 'more') return this.page(ws, m.since);
    if (m.t === 'put') return this.put(ws, m);
    if (m.t === 'end') { for (const w of this.ctx.getWebSockets()) this.refuse(w, 'gone'); return this.ctx.storage.deleteAll(); }
    this.refuse(ws, 'bad');
  }
  webSocketClose(ws) { ws.serializeAttachment({}); try { ws.close(); } catch { /* 已经关了 */ } this.count(); }
  webSocketError(ws) { this.webSocketClose(ws); }

  /** 记一次，超过一天的上限就是 true。按世界时间每天从头算 */
  spent(rows = 0) {
    const day = Math.floor(Date.now() / 86_400_000), [t] = this.sql('SELECT day, used, rows FROM total'), used = t.day === day ? t.used : 0, had = t.day === day ? t.rows : 0;
    if (used >= (Number(this.env.OM_DAILY) || DAILY) || had + rows > ROWS) return true; this.sql('UPDATE total SET day = ?, used = ?, rows = ?', day, used + 1, had + rows); return false;
  }

  /** 没有开通码就不能新建房间，别人知道网址也用不了 */
  async hello(ws, { token, code, make, since }) {
    if (typeof token !== 'string' || !KEY.test(token)) return this.refuse(ws, 'bad');
    const mine = await hex(token), had = await this.ctx.storage.get('token');
    if (had === undefined) {
      if (!make) return this.refuse(ws, 'gone');
      if (!this.env.OM_CODE || typeof code !== 'string' || !same(await hex(code), await hex(this.env.OM_CODE))) return this.refuse(ws, 'code');
      this.sql('CREATE TABLE IF NOT EXISTS items (k TEXT PRIMARY KEY, seq INTEGER NOT NULL, at INTEGER NOT NULL, v TEXT NOT NULL) WITHOUT ROWID'); this.sql('CREATE INDEX IF NOT EXISTS items_seq ON items (seq)');
      // 总数单独记着，不用每次把全部内容数一遍
      this.sql('CREATE TABLE IF NOT EXISTS total (count INTEGER, size INTEGER, seq INTEGER, day INTEGER, used INTEGER, rows INTEGER)'); this.sql('DELETE FROM total'); this.sql('INSERT INTO total VALUES (0, 0, 0, 0, 0, 0)');
      await this.ctx.storage.put('token', mine);
    } else if (!same(had, mine)) return this.refuse(ws, 'token');
    if (this.spent()) return this.refuse(ws, 'busy');
    ws.serializeAttachment({ in: true, ready: false }); ws.send(JSON.stringify({ t: 'hi', now: Date.now() })); this.page(ws, since); this.count();
  }

  /** 从 since 往后的，一次给一批。没给完就等对方来要 */
  page(ws, since) {
    const from = Number.isSafeInteger(since) && since >= 0 ? since : 0, items = []; let size = 0, seq = from, done = true;
    for (const r of this.ctx.storage.sql.exec('SELECT k, seq, at, v FROM items WHERE seq > ? ORDER BY seq', from)) { if (items.length && size + r.v.length > BATCH) { done = false; break; } items.push({ k: r.k, at: r.at, v: r.v }); size += r.v.length; seq = r.seq; }
    // 以前的给完了，才开始收别的设备新改的
    ws.send(JSON.stringify({ t: 'new', items, seq, done })); if (done) ws.serializeAttachment({ in: true, ready: true });
  }

  /** 每一条谁的时间新就用谁的。旧的不收，把现有的还给对方 */
  put(ws, { n, items }) {
    const now = Date.now(), ok = i => i && typeof i.k === 'string' && KEY.test(i.k) && Number.isSafeInteger(i.at) && i.at > 0 && i.at <= now + AHEAD && typeof i.v === 'string' && i.v.length <= ITEM;
    if (!Number.isSafeInteger(n) || !Array.isArray(items) || !items.length || items.length > 2000) return this.refuse(ws, 'bad');
    if (!items.every(ok)) return this.refuse(ws, items.some(i => i?.at > now + AHEAD) ? 'clock' : 'bad');
    const [{ count, size, top }] = this.sql('SELECT count, size, seq top FROM total');
    if (count + items.length > COUNT || size + items.reduce((s, i) => s + i.v.length, 0) > ROOM) return this.refuse(ws, 'full');
    let seq = top, more = 0, grown = 0; const took = [], stale = [];
    for (const i of items) {
      const [had] = this.sql('SELECT at, v FROM items WHERE k = ?', i.k);
      if (had && had.at >= i.at) { if (had.at !== i.at || had.v !== i.v) stale.push({ k: i.k, at: had.at, v: had.v }); continue; }
      this.sql('INSERT INTO items VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET seq = excluded.seq, at = excluded.at, v = excluded.v', i.k, ++seq, i.at, i.v); if (!had) more++; grown += i.v.length - (had ? had.v.length : 0); took.push({ k: i.k, at: i.at, v: i.v });
    }
    if (took.length) { this.sql('UPDATE total SET count = count + ?, size = size + ?, seq = ?', more, grown, seq); const text = JSON.stringify({ t: 'new', items: took, seq, done: true }); for (const w of this.inside()) if (w !== ws && w.deserializeAttachment().ready) try { w.send(text); } catch { /* 刚断开，重连时会补 */ } }
    // 还回去的可能很大，一条一条给
    for (const s of stale) ws.send(JSON.stringify({ t: 'new', items: [s], done: true })); ws.send(JSON.stringify({ t: 'ok', n, seq }));
  }
}
