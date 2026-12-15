// Aim assist target rules: hardening (turning purple) robots and downed drones are skipped; set (purple) robots are still tracked.
import { AimAssist } from '../client/aimassist';
import { PF_FROZEN, PF_HARD } from '../shared/protocol';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fails++; };
const me = { x: -26, y: 0, z: -16 };
const enemy = (foam: number, drone = false) => [{ team: 1, id: 5, x: -16, y: drone ? 1.5 : 0, z: -16.3, yaw: 0, pitch: 0, alive: true, foam, ft: 0, drone, build: 0 }];
const yaw = -Math.PI / 2;
const run = (list: any) => { const a = new AimAssist(); return a.update(16, me, yaw, 0.05, list); };
ok(!!run(enemy(0)), 'normal enemy: tracked');
ok(!!run(enemy(3)), 'enemy with 3 foam stacks: tracked');
ok(!run(enemy(5 | PF_HARD)), 'hardening (turning purple): not tracked');
ok(!!run(enemy(5 | PF_FROZEN)), 'set (purple, one hit detonates): tracked');
ok(!!run(enemy(0, true)), 'flying drone: tracked');
ok(!run(enemy(PF_FROZEN, true)), 'downed drone: not tracked');
{ const a = new AimAssist(); a.update(16, me, yaw, 0.05, enemy(2)); ok(a.target === 5, 'locked on'); ok(!a.update(16, me, yaw, 0.05, enemy(5 | PF_HARD)) && a.target === -1, 'drops the lock the moment its foam starts setting'); }
{ // third person: a close enemy seen from behind the shoulder looks nearer the crosshair than from the eye; the cone follows the picture
  const near = [{ team: 1, id: 7, x: -22, y: 0, z: -16, yaw: 0, pitch: 0, alive: true, foam: 0, ft: 0, drone: false, build: 0 }]; // 4 m ahead
  const off = yaw + 9 * Math.PI / 180, pit = Math.atan2(1.75 - 1.6, 4); // 9 degrees off from the eye (PC cone 7)
  const cam = { x: me.x + 2.7 * Math.sin(off), y: me.y + 1.6 + 0.3, z: me.z + 2.7 * Math.cos(off) }; // 2.7 m behind the eye
  ok(!new AimAssist().update(16, me, off, pit, near), 'first person: 9 deg off a close enemy is outside the 7 deg cone');
  const a = new AimAssist(), res = a.update(16, me, off, pit, near, cam);
  ok(!!res && a.target === 7, 'third person: the same aim (about 5 deg off on screen) is tracked');
  ok(!!res && Math.abs(res.yaw - off) > 0 && Math.abs(res.yaw - yaw) < Math.abs(off - yaw), 'and the pull turns the eye ray toward the target');
  const far = new AimAssist().update(16, me, yaw + 20 * Math.PI / 180, pit, near, cam);
  ok(!far, 'third person: far outside the cone is still ignored');
}
{ // a strafing robot (full speed, turning back every second): the pull must move WITH it, not trail behind (v2.1.3)
  const track = (fps: number, dist: number, touch = false) => {
    const a = touch ? new AimAssist().forTouch() : new AimAssist(), dt = 1000 / fps; let y = yaw, p = Math.atan2(0.03, dist), t = 0, on = 0, n = 0, maxStep = 0;
    for (let i = 0; i < fps * 4; i++) {
      t += dt; const ph = (t / 1000) % 2, off = ph < 1 ? -1 + 2 * ph : 3 - 2 * ph, z = me.z + off * 5.67 / 2;
      const r = a.update(dt, me, y, p, [{ team: 1, id: 9, x: me.x + dist, y: 0, z, yaw: 0, pitch: 0, alive: true, foam: 0, ft: 0, drone: false, build: 0 }] as any);
      if (r) { maxStep = Math.max(maxStep, Math.hypot(r.yaw - y, r.pitch - p) * 1000 / dt); y = r.yaw; p = r.pitch; }
      if (t > 500) { let d = Math.atan2(-dist, -(z - me.z)) - y; d = Math.atan2(Math.sin(d), Math.cos(d)); n++; if (Math.abs(Math.sin(d)) * dist < 0.28) on++; }
    }
    return { on: on / n, maxStep };
  };
  for (const fps of [60, 144]) for (const d of [8, 15]) { const r = track(fps, d); ok(r.on > 0.85, `${fps} fps, strafing enemy at ${d} m: crosshair on the head ${(100 * r.on).toFixed(0)}% of the time (was ~10%; misses only right at an instant direction flip)`); }
  const r = track(60, 15, true); ok(r.on > 0.85, `touch: on the head ${(100 * r.on).toFixed(0)}%`);
  const snap = (touch: boolean) => { const a = touch ? new AimAssist().forTouch() : new AimAssist(); const res = a.update(16, me, yaw + 13 * Math.PI / 180, 0.05, enemy(0))!; return Math.abs(res.yaw - yaw - 13 * Math.PI / 180) / 0.016 * 180 / Math.PI; };
  ok(snap(true) <= 7 * 9 + 0.5, `touch 13 deg off: turns at ${snap(true).toFixed(0)} deg/s, no faster than the PC cone edge (63)`);
}
{ // the player's own hand (v2.1.4): the assist adds only what the hand isn't doing, and never holds a turn away
  const run = (fps: number, frac: number, lumpy: boolean, awayDeg = 0) => {
    const a = new AimAssist(), dt = 1000 / fps, dist = 12; let y = yaw, p = Math.atan2(0.03, dist), t = 0, on = 0, n = 0, bank = 0, prevWant = yaw, hand1 = 0, view1 = 0, seed = 7;
    for (let i = 0; i < fps * 3; i++) {
      t += dt; const ph = (t / 1000) % 2, off = ph < 1 ? -1 + 2 * ph : 3 - 2 * ph, z = me.z + off * 5.67 / 2;
      const want = Math.atan2(-dist, -(z - me.z)); let wd = want - prevWant; wd = Math.atan2(Math.sin(wd), Math.cos(wd)); prevWant = want;
      let u = awayDeg ? (t > 1000 ? awayDeg * Math.PI / 180 * dt / 1000 : 0) : wd * frac;
      if (lumpy) { bank += u; seed = (seed * 16807) % 2147483647; u = seed % 2 ? bank : 0; if (u) bank = 0; } // hand input arriving every other frame or so
      const y0 = y; y += u; const r = a.update(dt, me, y, p, [{ team: 1, id: 9, x: me.x + dist, y: 0, z, yaw: 0, pitch: 0, alive: true, foam: 0, ft: 0, drone: false, build: 0 }] as any);
      if (r) { y = r.yaw; p = r.pitch; }
      if (awayDeg && t > 1000 && t < 1100) { hand1 += u; view1 += y - y0; }
      if (!awayDeg && t > 300) { let d = want - y; d = Math.atan2(Math.sin(d), Math.cos(d)); n++; if (Math.abs(Math.sin(d)) * dist < 0.28) on++; }
    }
    return awayDeg ? view1 / hand1 : on / n;
  };
  for (const [fps, frac, lumpy] of [[120, 1, false], [120, 0.5, false], [120, 1.3, false], [120, 1, true], [60, 1, true]] as const) {
    const r = run(fps, frac, lumpy); ok(r > 0.9, `hand tracking at ${frac}x the target's speed${lumpy ? ' (uneven input)' : ''}, ${fps} fps: on the head ${(100 * r).toFixed(0)}% (v2.1.3 doubled it: 9%)`);
  }
  for (const d of [60, 120]) { const r = run(120, 0, false, d); ok(r > 0.9 && r < 1.1, `turning away at ${d} deg/s: the view follows the hand ${(100 * r).toFixed(0)}% (not held back)`); }
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
