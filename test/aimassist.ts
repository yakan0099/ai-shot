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
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
