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
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
