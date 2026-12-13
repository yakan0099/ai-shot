// Headless rules check for the sticky-foam combat (server + shared physics only).
import { BTN, FOAM_MAX, HARDEN_TICKS, BREAK_TICKS, MOVE_SPEED, DT, DRONE_SPEED, NADES, NADE_FUSE, DEPLOY_TICKS, DEPLOY_DRONE_TICKS, DEPLOY_PICK_TICKS, DROP_FALL_TICKS, CHOICE_TICKS, DRONE_SPAWN_Y } from '../shared/constants';
import { TEAM_SPAWNS, MAP_BOXES } from '../shared/map';
import { raycastMap, applyFoamHit, newState, stepPlayer, breakReady, stepNade, throwNade } from '../shared/physics';
import { EV_BUILT, EV_BREAK, EV_HIT, EV_KILL, EV_NADE, EV_PICKUP, EV_RAM, HIT_DOWN, HIT_HARDEN, HIT_NADE, HIT_RAM, KILL_CRASH, KILL_DRONE, decodeS2C, encodeChoice } from '../shared/protocol';
import { Game } from '../server/game';

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fails++; };
const run = (s: ReturnType<typeof newState>, buttons: number, n: number) => { for (let i = 0; i < n; i++) stepPlayer(s, { seq: i, buttons, yaw: 0, pitch: 0, viewTick: 0 }); };
const speedAfter = (stacks: number) => { const s = newState(); s.foam = stacks; run(s, BTN.FWD, 90); return Math.hypot(s.vx, s.vz); };

// 1. slow: 10% per stack
for (const k of [0, 1, 3, 4]) ok(Math.abs(speedAfter(k) - MOVE_SPEED * (1 - 0.1 * k)) < 0.01, `stack ${k}: speed ${speedAfter(k).toFixed(2)} = ${(MOVE_SPEED * (1 - 0.1 * k)).toFixed(2)}`);
// 2. five body hits -> hardening -> immobilized after exactly 1s
{ const s = newState(); const r: string[] = []; for (let i = 0; i < 5; i++) r.push(applyFoamHit(s, false));
  ok(r.join() === 'stack,stack,stack,stack,harden', `5 hits: ${r.join()}`);
  ok(applyFoamHit(s, false) === 'none', 'hit while setting does nothing extra');
  run(s, BTN.FWD, HARDEN_TICKS - 1); ok(s.frozen === 0, 'still moving at 59 ticks');
  run(s, BTN.FWD, 1); ok(s.frozen > 0, 'immobilized at 60 ticks (1s)');
  const x = s.x; run(s, BTN.FWD | BTN.FIRE, 30); ok(Math.abs(s.x - x) + Math.abs(s.z - x * 0) < 1e-6 || Math.hypot(s.vx, s.vz) < 0.01, 'cannot move while immobilized');
  const ammo = s.ammo; run(s, BTN.FIRE, 20); ok(s.ammo === ammo, 'cannot fire while immobilized');
  ok(applyFoamHit(s, false) === 'explode', 'hit while immobilized = explode');
}
// 3. headshot = instant hardening
{ const s = newState(); ok(applyFoamHit(s, true) === 'harden' && s.foam === FOAM_MAX, 'headshot -> full foam, hardening'); }
// 4. break free with jump only after 5s
{ const s = newState(); applyFoamHit(s, true); run(s, 0, HARDEN_TICKS);
  run(s, BTN.JUMP, BREAK_TICKS - 5); ok(s.frozen > 0, 'jump before 5s does nothing');
  run(s, 0, 10); ok(breakReady(s), 'break-ready after 5s');
  run(s, BTN.JUMP, 1); ok(s.frozen === 0 && s.foam === 0 && s.vy > 0, 'jump breaks out (foam cleared, hops)'); }
// 5. foam dissolves 4s after the last hit, 1 stack/s
{ const s = newState(); applyFoamHit(s, false); applyFoamHit(s, false); run(s, 0, 239); ok(s.foam === 2, 'stacks kept for 4s');
  run(s, 0, 1); ok(s.foam === 1, '-1 stack at 4s'); run(s, 0, 60); ok(s.foam === 0, 'gone at 5s'); }

// 6. full match: bots foam, freeze, explode, break free
{
  const g = new Game(); g.fillBots();
  const ev = { hit: 0, harden: 0, kill: 0, brk: 0, headKill: 0 };
  let snapBytes = 0, snaps = 0; const sid = g.addPlayer('watch', false, (b) => { snapBytes += b.byteLength; snaps++; const m = decodeS2C(b); if (m && m.t === 11) for (const e of m.snap.events) { if (e.type === EV_HIT) { ev.hit++; if (e.c & HIT_HARDEN) ev.harden++; } if (e.type === EV_KILL) { ev.kill++; if (e.c) ev.headKill++; } if (e.type === EV_BREAK) ev.brk++; } });
  g.players.get(sid)!.team = 0; g.fillBots();
  const p = g.players.get(sid)!; p.alive = false; p.respawn = 1e9; // spectator
  const t0 = performance.now(); for (let i = 0; i < 60 * 180; i++) g.step(); const ms = performance.now() - t0;
  console.log('3 min bot match', JSON.stringify(ev), 'score', g.score, 'avg tick', (ms / (60 * 180)).toFixed(3), 'ms', 'snapshot', (snapBytes / snaps).toFixed(0), 'B');
  ok(ev.harden > 5 && ev.kill > 5, 'bots harden and explode enemies');
  ok(ev.kill <= ev.harden, 'every kill was preceded by hardening');
}
// 7. lives + wrecks: long bot match
{
  const g = new Game(); g.fillBots();
  let picks = 0, wins = 0, maxScraps = 0, outSeen = 0, lastWinner = 0; const winScores: string[] = [];
  const sid = g.addPlayer('watch', false, (b) => { const m = decodeS2C(b); if (m && m.t === 11) { for (const e of m.snap.events) if (e.type === EV_PICKUP) picks++; if (m.snap.scraps) maxScraps = Math.max(maxScraps, m.snap.scraps.length); outSeen = Math.max(outSeen, m.snap.players.filter(q => q.out).length);
    if (m.snap.winner && !lastWinner) { wins++; winScores.push(m.snap.score.join(':') + ' out=' + m.snap.players.filter(q => q.out).length); } lastWinner = m.snap.winner; } });
  g.fillBots(); // the watcher stands still in team 0 (a free target)
  for (let i = 0; i < 60 * 600; i++) g.step();
  for (let i = 0; i < 60 * 900 && outSeen === 0; i++) g.step(); // random bot matches: a slow one may need longer before a robot uses up its spares
  console.log('10 min: pickups', picks, 'rounds won', wins, winScores.join(' | '), 'max wrecks', maxScraps, 'max out', outSeen);
  ok(picks > 0, 'bots recover wrecks'); ok(wins > 0, 'rounds end (30 kills or wipe)'); ok(outSeen > 0, 'robots run out of spares');
}
const X0 = -26, Z0 = -16; // open ground on the map
// 8. drone flight / shot down
{ const s = newState(0, 3, 0); s.drone = 1;
  run(s, BTN.FWD, 120); ok(Math.abs(Math.hypot(s.vx, s.vy, s.vz) - DRONE_SPEED) < 0.05 && Math.abs(s.y - 3) < 0.01, `drone cruises level at ${Math.hypot(s.vx, s.vz).toFixed(2)} m/s`);
  const y = s.y; run(s, BTN.JUMP, 60); ok(s.y > y + 4, 'jump climbs');
  const ammo = s.ammo; run(s, BTN.FIRE | BTN.NADE, 30); ok(s.ammo === ammo && s.nades === NADES, 'drone cannot fire or throw');
  ok(applyFoamHit(s, false) === 'down' && applyFoamHit(s, true) === 'none', 'one hit downs a drone');
  run(s, BTN.JUMP | BTN.FWD, 200); ok(s.y === 0 && s.onGround, 'downed drone falls to the ground (no control)'); }
// 9. grenade: throw, bounce, settle, fuse
{ const s = newState(); run(s, BTN.NADE, 1); ok(s.nades === NADES - 1 && s.nadeCd > 0, 'G throws one grenade'); run(s, BTN.NADE, 5); ok(s.nades === NADES - 1, 'cooldown between throws');
  s.x = X0; s.y = 0; s.z = Z0; const n = throwNade(s, -Math.PI / 2, 0.3, NADE_FUSE); let k = 0; while (!stepNade(n)) k++; ok(k === NADE_FUSE - 1 && n.y < 0.6 && n.y > 0 && n.x - X0 > 6, `grenade lands ${(n.x - X0).toFixed(1)}m away and bursts after 1.2s`); }
// 10. ram + grenade on a live server
{ const g = new Game(); const evs: any[] = [];
  const a = g.addPlayer('A', false, (b) => { const m = decodeS2C(b); if (m && m.t === 11) evs.push(...m.snap.events); }, 0);
  const v = g.addPlayer('V', false, null, 1), w = g.addPlayer('W', false, null, 1);
  const A = g.players.get(a)!, V = g.players.get(v)!, W = g.players.get(w)!;
  ok(!A.alive && !V.alive, 'joining = drop-in: not on the field during the deploy wait');
  for (let i = 0; i < DEPLOY_TICKS; i++) g.step();
  ok(A.alive && V.alive && W.alive, `players land after exactly ${DEPLOY_TICKS} ticks`);
  V.protect = W.protect = 0; V.state = newState(5 + X0, 0, 0 + Z0); W.state = newState(5 + X0, 0, 2.5 + Z0);
  A.out = true; A.lives = 0; A.state = newState(0 + X0, 1, 0 + Z0); A.state.drone = 1;
  for (let i = 1; i < 60; i++) { A.queue.push({ seq: i, buttons: BTN.FWD, yaw: -Math.PI / 2, pitch: 0, viewTick: g.tick }); V.protect = W.protect = 0; g.step(); if (!A.alive) break; }
  ok(!A.alive && V.state.hard > 0 && evs.some(e => e.type === EV_RAM) && evs.some(e => e.type === EV_HIT && (e.c & HIT_RAM)), 'drone ram: target hardens like a headshot, drone is spent');
  ok(g.score[0] === 0 && g.scraps.length === 0, 'spent drone leaves no wreck and no score');
  // grenade burst next to W: full foam
  for (let i = 0; i < 600; i++) { g.step(); if (A.alive) break; }
  ok(A.alive && A.state.drone === 1, 'no spare robot: respawns as a drone again');
  A.out = false; A.state = newState(5 + X0, 0, -3 + Z0); A.state.nades = 2; A.yaw = 0;
  const q = A.lastSeq; for (let i = 1; i < 6; i++) A.queue.push({ seq: q + i, buttons: i === 1 ? BTN.NADE : 0, yaw: Math.PI, pitch: -0.6, viewTick: g.tick });
  for (let i = 0; i < 100; i++) { V.protect = W.protect = 0; g.step(); }
  ok(evs.some(e => e.type === EV_NADE) && evs.some(e => e.type === EV_HIT && (e.c & HIT_NADE) && e.b === w), 'grenade bursts and foams the enemy in range');
  ok(W.state.hard > 0 || W.state.frozen > 0 || !W.alive, 'grenade = 5 hits (hardening)');
  // shoot a drone down -> crash -> drone kill (no score)
  W.alive = true; W.state = newState(5 + X0, 0, 6 + Z0); W.state.foam = 0; W.state.hard = W.state.frozen = 0; W.protect = 0;
  V.alive = true; V.out = true; V.state = newState(5 + X0, 6, 6 + Z0); V.state.drone = 1; V.state.frozen = 0;
  const before = g.score[0]; A.state = newState(5 + X0, 0, 0 + Z0); A.state.frozen = A.state.hard = 0;
  const q2 = A.lastSeq; for (let i = 1; i < 120; i++) A.queue.push({ seq: q2 + i, buttons: i < 3 ? BTN.FIRE : 0, yaw: Math.PI, pitch: Math.atan2(6.2 - 1.6, 6), viewTick: g.tick + i - 1 });
  for (let i = 0; i < 120; i++) g.step();
  ok(evs.some(e => e.type === EV_HIT && (e.c & HIT_DOWN) && e.b === v), 'shot drone goes down');
  ok(evs.some(e => e.type === EV_KILL && (e.c & KILL_DRONE) && e.b === v && e.a === a) && g.score[0] === before, 'downed drone bursts on the ground (credited, no team score)');
  ok(evs.some(e => e.type === EV_KILL && (e.c & KILL_CRASH) && e.b === v) && W.alive && W.state.foam === 0 && W.state.hard === 0, 'crash blast spares the drone\'s own team');
  // the crash blast: an enemy robot 3m away gets a full grenade load (hardens); one 6m away does not; cover blocks it
  evs.length = 0; A.alive = true; A.protect = 0; A.state = newState(X0 + 3, 0, Z0); W.state = newState(X0, 0, Z0 + 6);
  V.alive = true; V.out = true; V.state = newState(X0, 1.5, Z0); V.state.drone = 1; V.state.frozen = 1; V.downBy = a;
  let sv = V.lastSeq; for (let i = 0; i < 80 && V.alive; i++) { V.queue.push({ seq: ++sv, buttons: 0, yaw: 0, pitch: 0, viewTick: g.tick }); A.protect = 0; g.step(); }
  ok(!V.alive && evs.some(e => e.type === EV_KILL && (e.c & KILL_CRASH) && e.b === v), 'downed drone hits the ground and bursts');
  ok((A.state.hard > 0 || A.state.frozen > 0) && evs.some(e => e.type === EV_HIT && (e.c & HIT_NADE) && e.b === a && e.a === v), 'crash blast = foam grenade (5 foam, enemy 3m away hardens, credited to the pilot)');
}
// 12. drone lands on a wreck: 2s assembly (stuck), then a robot; a hit during assembly wrecks it
{ const g = new Game(); const evs: any[] = [];
  const a = g.addPlayer('A', false, (b) => { const m = decodeS2C(b); if (m && m.t === 11) evs.push(...m.snap.events); }, 0);
  const e = g.addPlayer('E', false, null, 1);
  const A = g.players.get(a)!, E = g.players.get(e)!; E.alive = false; E.respawn = 1e9;
  const put = () => { A.alive = true; A.protect = 0; A.out = true; A.lives = 0; A.state = newState(X0, 0.3, Z0); A.state.drone = 1; A.state.nades = 0; g.scraps.push({ id: 99, x: X0 + 0.2, y: 0, z: Z0 }); };
  put(); let seq = A.lastSeq; const feed = (n: number, btn: number = BTN.FWD) => { for (let i = 0; i < n; i++) A.queue.push({ seq: ++seq, buttons: btn, yaw: 0, pitch: 0, viewTick: g.tick + i }); };
  feed(2); g.step(); g.step();
  ok(A.state.build > 0 && A.state.drone === 1 && evs.some(q => q.type === EV_PICKUP && q.c === 1), 'drone on a wreck starts assembling');
  const x = A.state.x; feed(60, BTN.FWD | BTN.JUMP | BTN.FIRE); for (let i = 0; i < 60; i++) g.step();
  ok(A.state.x === x && A.state.build > 0 && A.state.build <= 60 && A.out, 'stuck in place while assembling (1s in)');
  feed(70); for (let i = 0; i < 70; i++) g.step();
  ok(A.state.drone === 0 && A.state.build === 0 && !A.out && A.state.nades === 2 && evs.some(q => q.type === EV_BUILT && q.a === a), 'after 2s: a robot again (grenades restocked)');
  // hit during assembly -> wrecked
  evs.length = 0; put(); feed(2); g.step(); g.step(); ok(A.state.build > 0, 'assembling again');
  E.alive = true; E.protect = 0; E.state = newState(X0 + 8, 0, Z0); let s2 = E.lastSeq;
  const yaw = Math.atan2(-(A.state.x - E.state.x), -(A.state.z - E.state.z)), pitch = Math.atan2(1.0 - 1.6, Math.hypot(A.state.x - E.state.x, A.state.z - E.state.z));
  for (let i = 0; i < 3; i++) E.queue.push({ seq: ++s2, buttons: i === 0 ? BTN.FIRE : 0, yaw, pitch, viewTick: g.tick + i - 1 });
  feed(10, 0); for (let i = 0; i < 10; i++) g.step();
  ok(!A.alive && evs.some(q => q.type === EV_HIT && (q.c & HIT_DOWN) && q.b === a) && evs.some(q => q.type === EV_KILL && (q.c & KILL_DRONE) && q.b === a), 'one hit on the half-built robot (robot-size hitbox) wrecks it');
  // cruising drone (spawn height, not aiming down) flying near a wreck also picks it up
  evs.length = 0; E.alive = false; E.respawn = 1e9; put(); g.scraps.length = 0; A.state.y = DRONE_SPAWN_Y; g.scraps.push({ id: 98, x: X0 + 1.7, y: 0, z: Z0 - 1 });
  feed(3, 0); for (let i = 0; i < 3; i++) g.step();
  ok(A.state.build > 0 && A.state.y < 0.5 && evs.some(q => q.type === EV_PICKUP && q.c === 1), 'drone cruising at spawn height within 2m of a wreck starts assembling (snapped to the ground)');
  // far above (> SCRAP_DRONE_H) does not
  evs.length = 0; put(); g.scraps.length = 0; A.state.y = 5; g.scraps.push({ id: 97, x: X0, y: 0, z: Z0 }); feed(2, 0); g.step(); g.step();
  ok(A.state.build === 0 && !evs.some(q => q.type === EV_PICKUP), 'drone high overhead (5m) does not pick up');
}
// 11. long match with drones and grenades
{
  const g = new Game(); g.fillBots();
  const c = { ram: 0, rammed: 0, nade: 0, nadeHit: 0, droneKill: 0, rebuild: 0, droneSeen: 0, wins: 0 }; let last = 0; const ws: string[] = [];
  g.addPlayer('watch', false, (b) => { const m = decodeS2C(b); if (!m || m.t !== 11) return; for (const e of m.snap.events) {
    if (e.type === EV_RAM) c.ram++; if (e.type === EV_HIT && (e.c & HIT_RAM)) c.rammed++; if (e.type === EV_NADE) c.nade++; if (e.type === EV_HIT && (e.c & HIT_NADE)) c.nadeHit++;
    if (e.type === EV_KILL && (e.c & KILL_DRONE)) c.droneKill++; if (e.type === EV_BUILT) c.rebuild++; }
    c.droneSeen = Math.max(c.droneSeen, m.snap.players.filter(q => q.drone).length);
    if (m.snap.winner && !last) { c.wins++; ws.push(m.snap.score.join(':') + ' drones=' + m.snap.players.filter(q => q.out).length); } last = m.snap.winner; }, 0);
  g.fillBots();
  const t0 = performance.now(); for (let i = 0; i < 60 * 900; i++) { if (!g.winner) for (const q of g.players.values()) if (q.bot) q.lives = Math.min(q.lives, 1); g.step(); } const ms = performance.now() - t0; // spares capped to 1 so drones show up
  console.log('15 min:', JSON.stringify(c), ws.join(' | '), 'avg tick', (ms / 54000).toFixed(3), 'ms');
  ok(c.droneSeen > 0 && c.ram > 0, 'bots fly drones and ram'); ok(c.nade > 0 && c.nadeHit > 0, 'bots throw grenades that land'); ok(c.droneKill > 0, 'drones get shot down'); ok(c.wins > 0, 'rounds still end');
}
// 12. respawn: 3s robot/drone choice, then the drop-in (5s robot / 4s drone); landing spot announced DEPLOY_PICK_TICKS before touchdown
{ const g = new Game(); g.fillBots(); let last: any = null;
  const id = g.addPlayer('me', false, (b) => { const m = decodeS2C(b); if (m && m.t === 11) last = m.snap.self; }, 0);
  const P = g.players.get(id)!;
  g.step(); ok(!!last && !last.alive && last.choice === 0 && last.respawn > 0, 'join: drop-in right away (no choice at the start)');
  let n = 1; while (!P.alive && n < 2000) { g.step(); n++; }
  const sp = TEAM_SPAWNS[0]; ok(P.alive && n === DEPLOY_TICKS && sp.some(s => s[0] === P.state.x && s[2] === P.state.z), `join: lands on a team spawn after ${n} ticks`);
  const run = (pickDrone: boolean | null) => {
    (g as any).kill(null, P); let ticks = 0, firstSpot = -1, spot = 0, choiceSeen = 0, chosenAt = -1;
    while (!P.alive && ticks < 2000) {
      if (ticks === 30 && pickDrone !== null) g.onMessage(id, encodeChoice(pickDrone));
      g.step(); ticks++;
      if (last && last.choice > 0) choiceSeen = ticks;
      if (last && !last.alive && last.choice === 0 && chosenAt < 0) chosenAt = ticks;
      if (last && !last.alive && last.spawn && firstSpot < 0) { firstSpot = ticks; spot = last.spawn; }
    }
    return { ticks, firstSpot, spot, choiceSeen, chosenAt };
  };
  const lives0 = P.lives;
  let r = run(null);
  ok(r.chosenAt === CHOICE_TICKS && r.ticks === CHOICE_TICKS + DEPLOY_TICKS, `robot (default): choice ${r.chosenAt} ticks, back after ${r.ticks} ticks`);
  ok(P.lives === lives0 - 1 && !P.state.drone, 'robot uses one spare');
  ok(r.ticks - r.firstSpot + 1 === DEPLOY_PICK_TICKS, `spot announced ${r.ticks - r.firstSpot + 1} ticks before landing`);
  ok(P.state.x === sp[r.spot - 1][0] && P.state.z === sp[r.spot - 1][2], 'lands exactly on the announced spot');
  r = run(true);
  ok(P.state.drone === 1 && r.ticks === CHOICE_TICKS + DEPLOY_DRONE_TICKS && P.lives === lives0 - 1, `drone chosen: back after ${r.ticks} ticks, spare kept`);
  ok(P.state.x === sp[r.spot - 1][0], 'drone launches toward its announced spot');
  r = run(null);
  ok(P.state.drone === 1, 'last pick (drone) is preselected at the next respawn');
  r = run(false); ok(!P.state.drone, 'picking robot again switches the default back');
  P.lives = 0; r = run(false);
  ok(P.state.drone === 1, 'no spare: robot cannot be chosen, comes back as a drone');
  // round reset: everyone drops in together, no choice
  g.winner = 1; g.roundTimer = 1; g.step();
  ok([...g.players.values()].every(q => !q.alive && q.choice === 0), 'new round: everyone drops in');
  for (let i = 0; i < DEPLOY_TICKS; i++) g.step();
  ok([...g.players.values()].every(q => q.alive && !q.state.drone), 'new round: everyone lands together as robots');
  const spots = [0, 1].map(t => new Set([...g.players.values()].filter(q => q.team === t).map(q => `${q.state.x},${q.state.z}`)).size);
  ok(spots.every((n, t) => n === g.teamCount(t)), `no two teammates on the same spot (${spots.join(',')})`);
}
// 13. everyone sees robots drop in: a dead robot with its spot picked is announced to all (ticks to landing + spot),
// lands exactly there on that tick, and can't be hit while falling (it's dead until it lands)
{ const g = new Game(); g.fillBots(); let snap: any = null;
  g.addPlayer('watcher', false, (b) => { const m = decodeS2C(b); if (m && m.t === 11) snap = m.snap; }, 1);
  for (let i = 0; i < DEPLOY_TICKS + 2; i++) g.step();
  const V = [...g.players.values()].find(q => q.bot && q.team === 0)!; V.bot = null; // keep it still (no brain)
  (g as any).kill(null, V);
  let first = -1, landAt = -1, spot = 0, consistent = true, droneLeak = false, n = 0;
  while (!V.alive && n < 1000) {
    g.step(); n++;
    const e = snap.players.find((q: any) => q.id === V.id);
    if (e.inc) { if (first < 0) { first = n; spot = e.spot; landAt = snap.tick + e.inc; } else if (snap.tick + e.inc !== landAt || e.spot !== spot) consistent = false; if (e.alive) consistent = false; }
    if (e.inc && V.asDrone) droneLeak = true;
  }
  const sp = TEAM_SPAWNS[0][spot - 1];
  ok(first > 0 && V.alive && snap.tick === landAt, `others are told the landing ${n - first + 1} ticks ahead, it lands on that tick (${snap.tick} = ${landAt})`);
  ok(consistent && !droneLeak, 'announcement stays the same until landing, never for a drone');
  ok(!!sp && V.state.x === sp[0] && V.state.z === sp[2], 'lands exactly on the announced spot');
  ok(n - first + 1 >= DROP_FALL_TICKS, `announced early enough for the whole fall (${n - first + 1} >= ${DROP_FALL_TICKS} ticks)`);
  ok(snap.players.find((q: any) => q.id === V.id).inc === 0, 'no announcement once it has landed');
}
// 14. team spotting: an enemy any ally can see is marked for the whole team (through walls), lingers 1.5s, then clears
{ const g = new Game(); let snap: any = null;
  const a = g.addPlayer('A', false, (b) => { const m = decodeS2C(b); if (m && m.t === 11) snap = m.snap; }, 0);
  const bb = g.addPlayer('B', false, null, 0), e = g.addPlayer('E', false, null, 1);
  for (let i = 0; i < DEPLOY_TICKS + 2; i++) g.step();
  const A = g.players.get(a)!, B = g.players.get(bb)!, E = g.players.get(e)!;
  for (const p of g.players.values()) if (p.bot) { p.alive = false; p.respawn = 1e9; }
  // find a wall: A on one side, E on the other (blocked), B with a clear view of E
  const clear = (p: number[], q: number[]) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); return raycastMap(p, [(q[0] - p[0]) / d, (q[1] - p[1]) / d, (q[2] - p[2]) / d], d) >= d - 0.05; };
  const free = (x: number, z: number) => clear([x, 0.3, z + 0.01], [x, 2.4, z]) && clear([x, 3.5, z], [x + 0.01, 0.2, z]);
  let found: number[] | null = null;
  for (const bx of MAP_BOXES) { if (found) break; if (bx.max[1] < 2.4 || bx.min[1] > 0.1) continue;
    const cz = (bx.min[2] + bx.max[2]) / 2, ax = bx.min[0] - 2, ex = bx.max[0] + 2;
    if (!free(ax, cz) || !free(ex, cz) || !free(ex + 6, cz)) continue;
    if (clear([ax, 1.6, cz], [ex, 1.7, cz]) || clear([ax, 1.6, cz], [ex, 1.0, cz]) || !clear([ex + 6, 1.6, cz], [ex, 1.7, cz])) continue;
    found = [ax, ex, cz]; }
  ok(!!found, 'found a wall for the spotting test');
  if (found) {
    const [ax, ex, cz] = found; const place = () => { A.alive = B.alive = E.alive = true; A.state = newState(ax, 0, cz); E.state = newState(ex, 0, cz); };
    place(); B.state = newState(ax, 0, cz - 0.6); // B beside A: also blocked
    const seenE = () => (snap?.players.find((q: any) => q.id === e)?.seen ?? 0) & 1;
    for (let i = 0; i < 12; i++) g.step();
    ok(!seenE(), 'enemy behind a wall, no ally sees it: not spotted');
    B.state = newState(ex + 6, 0, cz); for (let i = 0; i < 12; i++) g.step();
    ok(!!seenE(), 'an ally with a clear line spots it: marked for the whole team');
    B.state = newState(ax, 0, cz - 0.6); for (let i = 0; i < 60; i++) g.step();
    ok(!!seenE(), 'mark lingers after the ally loses sight (1.5s)');
    for (let i = 0; i < 60; i++) g.step();
    ok(!seenE(), 'mark clears after the linger time');
  }
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
