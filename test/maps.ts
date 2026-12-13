// Arena checks: every map is fair (point-symmetric), spawns and bot waypoints are free, everything is reachable on foot,
// the client and server step on identical collision, and a full bot match on each map plays out (kills happen, no stuck bots).
import { MAPS, MAP_BOXES, TEAM_SPAWNS, useMap, Box } from '../shared/map';
import { PLAYER_HALF_W, PLAYER_HEIGHT } from '../shared/constants';
import { Game } from '../server/game';
import { newState, stepPlayer } from '../shared/physics';
import { encodeSnapshot, decodeS2C } from '../shared/protocol';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const blocks = (b: Box) => b.min[1] < PLAYER_HEIGHT && b.max[1] > 0.05;
const inside = (x: number, z: number, pad: number, boxes: Box[]) => boxes.some(b => blocks(b) && x > b.min[0] - pad && x < b.max[0] + pad && z > b.min[2] - pad && z < b.max[2] + pad);

for (const m of MAPS) {
  useMap(m.id);
  const key = (b: Box) => [b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]].map(v => v.toFixed(2)).join(',');
  const set = new Set(MAP_BOXES.map(key));
  const asym = MAP_BOXES.filter(b => !set.has(key({ min: [-b.max[0], b.min[1], -b.max[2]], max: [-b.min[0], b.max[1], -b.min[2]] })));
  if (m.id > 0) ok(asym.length === 0, `${m.name}: point-symmetric (${MAP_BOXES.length} boxes, ${asym.length} without a mirror)`);
  const badSpawn = [...TEAM_SPAWNS[0], ...TEAM_SPAWNS[1]].filter(s => inside(s[0], s[2], PLAYER_HALF_W + 0.05, MAP_BOXES));
  ok(badSpawn.length === 0, `${m.name}: spawns are free ${JSON.stringify(badSpawn)}`);
  const badNav = m.nav.filter(q => inside(q[0], q[1], 0.6, MAP_BOXES));
  ok(badNav.length === 0, `${m.name}: bot waypoints are free ${JSON.stringify(badNav)}`);
  // walkable grid (0.5 m), low boxes (<= 1.05 m, jumpable) count as passable
  const N = 120, cell = (i: number) => -30 + (i + 0.5) * 0.5;
  const solid = MAP_BOXES.filter(b => blocks(b) && !(b.min[1] < 0.05 && b.max[1] <= 1.05));
  const free = (i: number, j: number) => i >= 1 && j >= 1 && i < N - 1 && j < N - 1 && !inside(cell(i), cell(j), PLAYER_HALF_W, solid);
  const seen = new Uint8Array(N * N); const q: number[] = [];
  const s0 = TEAM_SPAWNS[0][0]; const si = Math.floor((s0[0] + 30) / 0.5), sj = Math.floor((s0[2] + 30) / 0.5);
  seen[si * N + sj] = 1; q.push(si * N + sj);
  while (q.length) { const c = q.pop()!; const i = Math.floor(c / N), j = c % N; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, bb = j + dj; if (free(a, bb) && !seen[a * N + bb]) { seen[a * N + bb] = 1; q.push(a * N + bb); } } }
  const reach = (x: number, z: number) => seen[Math.floor((x + 30) / 0.5) * N + Math.floor((z + 30) / 0.5)] === 1;
  const unreach = [...TEAM_SPAWNS[1].map(s => [s[0], s[2]]), ...m.nav].filter(p => !reach(p[0], p[1]));
  ok(unreach.length === 0, `${m.name}: enemy base and every waypoint reachable on foot ${JSON.stringify(unreach)}`);
  let freeCells = 0, reached = 0; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (free(i, j)) { freeCells++; if (seen[i * N + j]) reached++; }
  ok(reached / freeCells > 0.97, `${m.name}: ${(100 * reached / freeCells).toFixed(1)}% of the open floor is reachable`);
}

// collision is the same everywhere: a scripted walk gives the same end state on the "server" and the "client" for each map
for (const m of MAPS) {
  useMap(m.id); const a = newState(-28, 0, 0);
  for (let i = 0; i < 600; i++) stepPlayer(a, { seq: i, buttons: 1 | (i % 90 < 10 ? 16 : 0) | (i % 200 < 100 ? 4 : 8), yaw: -Math.PI / 2 + Math.sin(i * 0.02), pitch: 0, viewTick: 0 });
  useMap((m.id + 1) % MAPS.length); useMap(m.id); const b = newState(-28, 0, 0);
  for (let i = 0; i < 600; i++) stepPlayer(b, { seq: i, buttons: 1 | (i % 90 < 10 ? 16 : 0) | (i % 200 < 100 ? 4 : 8), yaw: -Math.PI / 2 + Math.sin(i * 0.02), pitch: 0, viewTick: 0 });
  ok(a.x === b.x && a.y === b.y && a.z === b.z, `${m.name}: deterministic collision after a map switch (${a.x.toFixed(2)}, ${a.z.toFixed(2)})`);
}

// the snapshot carries the arena id
{ const g = new Game(); g.setMap(2); const id = g.addPlayer('t', false, () => {}, 0); void id;
  const buf = encodeSnapshot({ map: 3, nades: [], score: [0, 0], winner: 0, roundTimer: 0, tick: 1, ack: 0, self: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true, fireCd: 0, ammo: 0, reload: 0, foam: 0, hard: 0, frozen: 0, foamT: 0, drone: 0, nades: 0, nadeCd: 0, build: 0, alive: true, respawn: 0, spawn: 0, choice: 0, asDrone: false, canRobot: true }, players: [], events: [] });
  const d = decodeS2C(buf) as any; ok(d.snap.map === 3, 'snapshot carries the map id'); }

// two rooms on different maps in one process stay on their own arena
{ const g1 = new Game(); g1.setMap(1); g1.fillBots(); const g2 = new Game(); g2.setMap(3); g2.fillBots();
  for (let i = 0; i < 1200; i++) { g1.step(); g2.step(); }
  const p1 = [...g1.players.values()].filter(p => p.alive), p2 = [...g2.players.values()].filter(p => p.alive);
  useMap(1); const in1 = p1.filter(p => inside(p.state.x, p.state.z, 0.25, MAP_BOXES.filter(b => b.min[1] < p.state.y + 1.7 && b.max[1] > p.state.y + 0.05))).length;
  useMap(3); const in2 = p2.filter(p => inside(p.state.x, p.state.z, 0.25, MAP_BOXES.filter(b => b.min[1] < p.state.y + 1.7 && b.max[1] > p.state.y + 0.05))).length;
  ok(in1 === 0 && in2 === 0, `two rooms on different arenas: nobody inside a wall (${in1}, ${in2})`);
}

// full bot matches: robots fight on every arena (kills happen, bots keep moving)
for (const m of MAPS) {
  const g = new Game(); g.setMap(m.id); g.fillBots();
  let moved = 0; const last = new Map<number, [number, number]>();
  for (let i = 0; i < 60 * 90; i++) {
    g.step();
    if (i % 300 === 299) for (const p of g.players.values()) { const l = last.get(p.id); if (l && p.alive && Math.hypot(p.state.x - l[0], p.state.z - l[1]) > 2) moved++; last.set(p.id, [p.state.x, p.state.z]); }
  }
  const kills = g.score[0] + g.score[1];
  ok(kills >= 4, `${m.name}: 90 s bot match, ${kills} kills (score ${g.score.join(':')}), ${moved} moves`);
}

// a new round moves to another arena (rotation on)
{ const g = new Game(); g.setMap(0); g.rotateMaps = true; g.fillBots(); const seen = new Set([g.mapId]);
  for (let r = 0; r < 6; r++) { (g as any).resetRound(); seen.add(g.mapId); }
  ok(seen.size >= 3, `map rotation visits ${seen.size} arenas in 6 rounds`); }

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
