import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TICK_MS } from '../shared/constants';
import { Game } from './game';
import { MAPS } from '../shared/map';
import { setupHighResTimers } from './hires';
const timerInfo = setupHighResTimers();

const PORT = Number(process.env.PORT || 8080);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const startedAt = performance.now();

// Matchmaking: each room is a 5v5 match. Up to 2 humans per room (1v1: one per team), the rest are AI bots.
const HUMANS_PER_ROOM = Number(process.env.HUMANS_PER_ROOM || 2);
const rooms = new Set<Game>();
function newRoom() {
  const g = new Game(() => performance.now());
  // arena: MAP=n pins one (tests), otherwise a random one and a different one every round
  const fixed = process.env.MAP; if (fixed !== undefined && fixed !== '') g.setMap(Number(fixed)); else { g.setMap(Math.floor(Math.random() * MAPS.length)); g.rotateMaps = true; }
  rooms.add(g); return g;
}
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
  if (req.url === '/health') { const game = anyGame(); const t = (game?.stats.tickMs ?? []).slice(-3600).sort((a, b) => a - b); res.end(JSON.stringify({ ok: true, waiting: queue.length, rooms: rooms.size, humans: [...rooms].reduce((n, g) => n + g.humanCount(), 0), tick: game?.tick ?? 0, players: game?.players.size ?? 0, tickP99: t[Math.floor(t.length * 0.99)] ?? 0, tickMax: t[t.length - 1] ?? 0, uptimeTicksVsWall: game ? game.tick / ((performance.now() - startedAt) / TICK_MS) : 0, ...gapStats(), timer: timerInfo })); return; }
  if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  const pathname = (req.url ?? '/').split('?')[0];
  const file = pathname === '/' ? 'index.html' : path.normalize(pathname).replace(/^([/\\])+/, '');
  const full = path.join(dir, file);
  if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404); res.end(); return; }
  let body: Buffer | string = fs.readFileSync(full);
  if (file === 'index.html') body = body.toString().replace('<!--ONLINE-->', '<script>window.AI_SHOT_ONLINE=true</script>');
  const img = file.endsWith('.webp');
  res.writeHead(200, { 'content-type': img ? 'image/webp' : file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', 'cache-control': img ? 'public, max-age=86400' : 'no-cache' });
  res.end(body);
});

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false, maxPayload: 4096 });
// Matchmaking: a new player waits up to MATCH_WAIT_MS for another human (1v1 + bots).
// Joins a running room that has one human right away; otherwise pairs with the next arrival;
// after the wait, starts alone: you + 4 bots vs 5 bots (a later arrival can still join you).
const MATCH_WAIT_MS = Number(process.env.MATCH_WAIT_MS || 10000);
type Waiting = { ws: import('ws').WebSocket; msgs: Buffer[]; timer: NodeJS.Timeout | null; place: ((d: Buffer) => void) | null };
const queue: Waiting[] = [];
function place(w: Waiting, game: Game, team: number) {
  if (w.timer) clearTimeout(w.timer);
  const i = queue.indexOf(w); if (i >= 0) queue.splice(i, 1);
  const ws = w.ws;
  const id = game.addPlayer('플레이어', false, (b) => { if (ws.readyState === 1 && ws.bufferedAmount < 64 * 1024) ws.send(b); }, team);
  if (id < 0) { ws.close(1013, 'full'); return; }
  game.fillBots();
  w.place = (d) => game.onMessage(id, d);
  for (const d of w.msgs) game.onMessage(id, d); w.msgs.length = 0; // hello etc. sent while waiting
  ws.on('close', () => { game.removePlayer(id); if (game.humanCount() === 0) rooms.delete(game); else game.fillBots(); });
}
function roomWithOneHuman(): { game: Game; team: number } | null {
  for (const g of rooms) {
    const humans = [...g.players.values()].filter(p => !p.bot);
    if (humans.length > 0 && humans.length < HUMANS_PER_ROOM) { const h0 = humans.filter(p => p.team === 0).length; return { game: g, team: h0 <= humans.length - h0 ? 0 : 1 }; }
  }
  return null;
}
wss.on('connection', (ws, req) => {
  req.socket.setNoDelay(true); // no Nagle delay: send small packets immediately
  const w: Waiting = { ws, msgs: [], timer: null, place: null };
  ws.on('message', (data) => { if (w.place) w.place(data as Buffer); else if (w.msgs.length < 50) w.msgs.push(data as Buffer); });
  ws.on('close', () => { if (!w.place) { if (w.timer) clearTimeout(w.timer); const i = queue.indexOf(w); if (i >= 0) queue.splice(i, 1); } });
  const open = roomWithOneHuman();
  if (open) { place(w, open.game, open.team); return; }
  const other = queue.shift();
  if (other) { const g = newRoom(); const t = Math.random() < 0.5 ? 0 : 1; place(other, g, t); place(w, g, 1 - t); return; }
  queue.push(w);
  w.timer = setTimeout(() => { if (!w.place && ws.readyState === 1) place(w, newRoom(), Math.random() < 0.5 ? 0 : 1); }, MATCH_WAIT_MS);
});
void pickRoom;

// precise fixed-rate loop (setTimeout drifts; catch up from a high-resolution clock)
let next = performance.now(), lastTickAt = 0;
const tickGap: number[] = []; // wall time between consecutive ticks (should be ~16.7 ms; bursts = stutter)
function loop() {
  const now = performance.now();
  let n = 0;
  while (now >= next && n++ < 5) {
    const t = performance.now(); if (lastTickAt) { tickGap.push(t - lastTickAt); if (tickGap.length > 7200) tickGap.splice(0, 3600); } lastTickAt = t;
    for (const g of rooms) g.step(); next += TICK_MS;
  }
  if (now - next > 250) next = now; // after a long pause, don't spiral
  setTimeout(loop, Math.max(0, next - performance.now() - 0.5));
}
loop();
function gapStats() {
  const t = tickGap.slice(-3600).sort((a, b) => a - b);
  return { gapP50: +(t[t.length >> 1] ?? 0).toFixed(2), gapP99: +(t[Math.floor(t.length * 0.99)] ?? 0).toFixed(2), burst: t.filter(x => x < 4).length };
}
setInterval(() => {
  const t = [...rooms].flatMap(g => g.stats.tickMs.slice(-600)).sort((a, b) => a - b);
  const g = gapStats();
  console.log(`[rooms ${rooms.size}] humans=${[...rooms].reduce((n, g) => n + g.humanCount(), 0)} tick p50=${(t[t.length >> 1] ?? 0).toFixed(3)}ms p99=${(t[Math.floor(t.length * 0.99)] ?? 0).toFixed(3)}ms interval p50=${g.gapP50}ms p99=${g.gapP99}ms bursts=${g.burst}`);
}, 30000);
server.listen(PORT, () => console.log(`AI SHOT server on http://localhost:${PORT}` + (timerInfo ? ` (${timerInfo})` : '')));
