import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TICK_MS } from '../shared/constants';
import { Game } from './game';

const PORT = Number(process.env.PORT || 8080);
const MIN_PLAYERS = Number(process.env.MIN_PLAYERS ?? 6); // fill with bots up to this many
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const game = new Game(() => performance.now());
const startedAt = performance.now();
const BOT_NAMES = ['알파봇', '브라보봇', '찰리봇', '델타봇', '에코봇', '폭스봇', '골프봇', '호텔봇'];

function balanceBots() {
  const total = game.players.size, bots = game.botIds();
  if (total < MIN_PLAYERS) for (let i = total; i < MIN_PLAYERS; i++) {
    const used = new Set([...game.players.values()].map(p => p.name));
    game.addPlayer(BOT_NAMES.find(n => !used.has(n)) ?? '봇', true, null);
  }
  else if (total > MIN_PLAYERS && bots.length) game.removePlayer(bots[0]);
}
balanceBots();

const server = http.createServer((req, res) => {
  if (req.url === '/health') { const t = game.stats.tickMs.slice(-3600).sort((a, b) => a - b); res.end(JSON.stringify({ ok: true, tick: game.tick, players: game.players.size, tickP99: t[Math.floor(t.length * 0.99)] ?? 0, tickMax: t[t.length - 1] ?? 0, uptimeTicksVsWall: game.tick / ((performance.now() - startedAt) / TICK_MS) })); return; }
  if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  const file = req.url === '/' || !req.url ? 'index.html' : path.normalize(req.url.split('?')[0]).replace(/^([/\\])+/, '');
  const full = path.join(dir, file);
  if (!full.startsWith(dir) || !fs.existsSync(full)) { res.writeHead(404); res.end(); return; }
  let body: Buffer | string = fs.readFileSync(full);
  if (file === 'index.html') body = body.toString().replace('<!--ONLINE-->', '<script>window.AI_SHOT_ONLINE=true</script>');
  res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(body);
});

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false, maxPayload: 4096 });
wss.on('connection', (ws, req) => {
  req.socket.setNoDelay(true); // no Nagle delay: send small packets immediately
  if (game.humanCount() >= 12) { ws.close(1013, 'full'); return; }
  const bots = game.botIds(); if (game.players.size >= MIN_PLAYERS && bots.length) game.removePlayer(bots[0]);
  const id = game.addPlayer('플레이어', false, (b) => { if (ws.readyState === 1 && ws.bufferedAmount < 64 * 1024) ws.send(b); });
  if (id < 0) { ws.close(1013, 'full'); return; }
  ws.on('message', (data) => game.onMessage(id, data as Buffer));
  ws.on('close', () => { game.removePlayer(id); balanceBots(); });
});

// precise fixed-rate loop (setTimeout drifts; catch up from a high-resolution clock)
let next = performance.now();
function loop() {
  const now = performance.now();
  let n = 0;
  while (now >= next && n++ < 5) { game.step(); next += TICK_MS; }
  if (now - next > 250) next = now; // after a long pause, don't spiral
  setTimeout(loop, Math.max(0, next - performance.now() - 1));
}
loop();
setInterval(() => {
  const t = game.stats.tickMs.slice(-600).sort((a, b) => a - b);
  console.log(`[tick ${game.tick}] players=${game.players.size} humans=${game.humanCount()} tick p50=${(t[t.length >> 1] ?? 0).toFixed(3)}ms p99=${(t[Math.floor(t.length * 0.99)] ?? 0).toFixed(3)}ms`);
}, 30000);
server.listen(PORT, () => console.log(`AI SHOT server on http://localhost:${PORT}`));
