import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TICK_MS } from '../shared/constants';
import { Game } from './game';

const PORT = Number(process.env.PORT || 8080);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const startedAt = performance.now();

// Matchmaking: each room is a 5v5 match. Up to 2 humans per room (1v1: one per team), the rest are AI bots.
const HUMANS_PER_ROOM = Number(process.env.HUMANS_PER_ROOM || 2);
const rooms = new Set<Game>();
function newRoom() { const g = new Game(() => performance.now()); rooms.add(g); return g; }
function pickRoom(): { game: Game; team: number } {
  for (const g of rooms) {
    const humans = [...g.players.values()].filter(p => !p.bot);
    if (humans.length > 0 && humans.length < HUMANS_PER_ROOM) {
      // join the team with fewer humans
      const h0 = humans.filter(p => p.team === 0).length, h1 = humans.length - h0;
      return { game: g, team: h0 <= h1 ? 0 : 1 };
    }
  }
  return { game: newRoom(), team: Math.random() < 0.5 ? 0 : 1 };
}
const anyGame = () => [...rooms][0];
const server = http.createServer((req, res) => {
  if (req.url === '/health') { const game = anyGame(); const t = (game?.stats.tickMs ?? []).slice(-3600).sort((a, b) => a - b); res.end(JSON.stringify({ ok: true, rooms: rooms.size, humans: [...rooms].reduce((n, g) => n + g.humanCount(), 0), tick: game?.tick ?? 0, players: game?.players.size ?? 0, tickP99: t[Math.floor(t.length * 0.99)] ?? 0, tickMax: t[t.length - 1] ?? 0, uptimeTicksVsWall: game ? game.tick / ((performance.now() - startedAt) / TICK_MS) : 0 })); return; }
  if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  const pathname = (req.url ?? '/').split('?')[0];
  const file = pathname === '/' ? 'index.html' : path.normalize(pathname).replace(/^([/\\])+/, '');
  const full = path.join(dir, file);
  if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404); res.end(); return; }
  let body: Buffer | string = fs.readFileSync(full);
  if (file === 'index.html') body = body.toString().replace('<!--ONLINE-->', '<script>window.AI_SHOT_ONLINE=true</script>');
  res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(body);
});

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false, maxPayload: 4096 });
wss.on('connection', (ws, req) => {
  req.socket.setNoDelay(true); // no Nagle delay: send small packets immediately
  const { game, team } = pickRoom();
  const id = game.addPlayer('플레이어', false, (b) => { if (ws.readyState === 1 && ws.bufferedAmount < 64 * 1024) ws.send(b); }, team);
  if (id < 0) { ws.close(1013, 'full'); return; }
  game.fillBots();
  ws.on('message', (data) => game.onMessage(id, data as Buffer));
  ws.on('close', () => { game.removePlayer(id); if (game.humanCount() === 0) rooms.delete(game); else game.fillBots(); });
});

// precise fixed-rate loop (setTimeout drifts; catch up from a high-resolution clock)
let next = performance.now();
function loop() {
  const now = performance.now();
  let n = 0;
  while (now >= next && n++ < 5) { for (const g of rooms) g.step(); next += TICK_MS; }
  if (now - next > 250) next = now; // after a long pause, don't spiral
  setTimeout(loop, Math.max(0, next - performance.now() - 1));
}
loop();
setInterval(() => {
  const t = [...rooms].flatMap(g => g.stats.tickMs.slice(-600)).sort((a, b) => a - b);
  console.log(`[rooms ${rooms.size}] humans=${[...rooms].reduce((n, g) => n + g.humanCount(), 0)} tick p50=${(t[t.length >> 1] ?? 0).toFixed(3)}ms p99=${(t[Math.floor(t.length * 0.99)] ?? 0).toFixed(3)}ms`);
}, 30000);
server.listen(PORT, () => console.log(`AI SHOT server on http://localhost:${PORT}`));
