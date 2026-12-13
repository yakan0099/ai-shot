import { MAPS } from '../shared/map';
// Practice-mode game server running in its own thread so rendering hitches never delay the simulation.
import { TICK_MS } from '../shared/constants';
import { Game } from '../server/game';
import { applyFoamHit } from '../shared/physics';
import { LinkSim, LinkParams } from './linksim';

const now = () => performance.now();
let game: Game | null = null;
let paused = false; // ESC menu in practice mode really pauses the simulation
let up: LinkSim, down: LinkSim; let pid = -1;
const pending: ArrayBuffer[] = [];

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data;
  if (m.t === 'init') {
    const params: LinkParams = m.params;
    game = new Game(now);
    if (m.range) game.range = true;
    else if (m.map >= 0) game.setMap(m.map);
    else { game.setMap(Math.floor(Math.random() * MAPS.length)); game.rotateMaps = true; }
    down = new LinkSim(params, now, (b) => pending.push(b));
    up = new LinkSim(params, now, (b) => game!.onMessage(pid, b));
    pid = game.addPlayer(m.name || '나', false, (b) => down.send(b), 0);
    if (m.range) game.setupRange(); else game.fillBots();
    let next = now();
    const loop = () => {
      const n = now();
      up.pump();
      let k = 0;
      while (n >= next && k++ < 30) { game!.step(); next += TICK_MS; }
      if (n - next > 1000) next = n;
      down.pump();
      if (pending.length) { for (const b of pending) (self as any).postMessage(b, [b]); pending.length = 0; }
    };
    setInterval(() => { if (!paused) loop(); else next = now(); }, 1);
  } else if (m.t === 'up') up.send(m.b);
  else if (m.t === 'pause') paused = !!m.on;
  else if (m.t === 'params') { up.params = m.params; down.params = m.params; }
  else if (m.t === 'score' && game) game.score = m.score; // test hook
  else if (m.t === 'droneme' && game) { const p = game.players.get(pid); if (p) { p.lives = 0; p.out = true; p.state.drone = 1; p.state.y += 3; p.state.nades = 0; } } // test hook: fly a drone now
  else if (m.t === 'scrapat' && game) { const p = game.players.get(pid); if (p) game.scraps.push({ id: 202, x: p.state.x + (m.dx || 0), y: 0, z: p.state.z + (m.dz || 0) }); } // test hook: a wreck nearby
  else if (m.t === 'scrapme' && game) { const p = game.players.get(pid); if (p) game.scraps.push({ id: 201, x: p.state.x, y: p.state.y, z: p.state.z }); } // test hook: a wreck under my feet
  else if (m.t === 'buildme' && game) { const p = game.players.get(pid); if (p) { p.lives = 0; p.out = true; p.state.drone = 1; p.state.nades = 0; game.scraps.push({ id: 200, x: p.state.x, y: p.state.y, z: p.state.z }); } } // test hook: land my drone on a wreck now
  else if (m.t === 'spares' && game) { for (const p of game.players.values()) if (p.bot) p.lives = Math.min(p.lives, m.n); } // test hook
  else if (m.t === 'killme' && game) { const p = game.players.get(pid); if (p) (game as any).kill(null, p); } // test hook: lose my robot now
  else if (m.t === 'killmate' && game) { const me = game.players.get(pid); const v = [...game.players.values()].find(q => q !== me && q.alive && q.team === me?.team && q.bot); if (v) (game as any).kill(null, v); } // test hook: lose a teammate bot now
  else if (m.t === 'foamme' && game) { const p = game.players.get(pid); if (p) applyFoamHit(p.state, !!m.head); } // test hook
};
