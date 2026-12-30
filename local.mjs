/* 在自己的电脑上跑同一个中转，测试用：OM_CODE=开通码 node relay/local.mjs。只有这台电脑能连 */
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './worker.js';

export async function startRelay({ port = 0, code = '', daily } = {}) {
  const rooms = new Map(), http = createServer((_q, r) => r.writeHead(404).end()), wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  const roomOf = id => { let r = rooms.get(id); if (r) return r;
    let db = new DatabaseSync(':memory:'), kv = new Map(); const sockets = new Set();
    const storage = { get: async k => kv.get(k), put: async (k, v) => { kv.set(k, v); }, deleteAll: async () => { db.close(); db = new DatabaseSync(':memory:'); kv = new Map(); }, sql: { exec: (q, ...v) => { const s = db.prepare(q), all = /^\s*select/i.test(q) ? s.all(...v) : (s.run(...v), []); return Object.assign(all, { toArray: () => all }); } } };
    rooms.set(id, r = { room: new Room({ storage, getWebSockets: () => [...sockets] }, { OM_CODE: code, OM_DAILY: daily }), sockets, turn: Promise.resolve() }); return r; };
  http.on('upgrade', (req, socket, head) => {
    const id = /^\/v1\/([0-9a-f]{32})$/.exec(req.url)?.[1]; if (!id) return socket.destroy(); const r = roomOf(id);
    wss.handleUpgrade(req, socket, head, ws => {
      let kept = {}; ws.serializeAttachment = v => { kept = v; }; ws.deserializeAttachment = () => kept; r.sockets.add(ws);
      // 和平台上一样，一条一条按顺序来
      ws.on('message', raw => { const text = String(raw); if (text === 'ping') return ws.send('pong'); r.turn = r.turn.then(() => r.room.webSocketMessage(ws, text)).catch(e => console.warn(e)); });
      ws.on('close', () => { r.sockets.delete(ws); r.room.webSocketClose(ws); }).on('error', () => {});
    });
  });
  await new Promise(done => http.listen(port, '127.0.0.1', done));
  return { port: http.address().port, stop: () => new Promise(done => { for (const w of wss.clients) w.terminate(); http.close(done); }) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const r = await startRelay({ port: Number(process.env.OM_RELAY_PORT ?? 4320), code: process.env.OM_CODE ?? '' }); console.log(`中转已启动：127.0.0.1:${r.port}`); }
