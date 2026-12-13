// Headless rules check for the sticky-foam combat (server + shared physics only).
import { BTN, FOAM_MAX, HARDEN_TICKS, BREAK_TICKS, MOVE_SPEED, DT } from '../shared/constants';
import { applyFoamHit, newState, stepPlayer, breakReady } from '../shared/physics';
import { EV_BREAK, EV_HIT, EV_KILL, EV_PICKUP, HIT_HARDEN, decodeS2C } from '../shared/protocol';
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
  console.log('10 min: pickups', picks, 'rounds won', wins, winScores.join(' | '), 'max wrecks', maxScraps, 'max out', outSeen);
  ok(picks > 0, 'bots recover wrecks'); ok(wins > 0, 'rounds end (30 kills or wipe)'); ok(outSeen > 0, 'robots run out of spares');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
