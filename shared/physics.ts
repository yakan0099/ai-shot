import {
  AIR_ACCEL, BODY_TOP, DRONE_ACCEL, DRONE_CEIL, DRONE_HALF_W, DRONE_HEIGHT, DRONE_SPEED, NADE_CD, NADE_GRAV, NADE_SPEED, NADES, BREAK_TICKS, FOAM_MAX, FOAM_DECAY_DELAY, FOAM_DECAY_EVERY, FOAM_SLOW, HARDEN_TICKS, BTN, DT, EYE_HEIGHT, FIRE_INTERVAL_TICKS, FRICTION, GRAVITY, GROUND_ACCEL,
  HEAD_HALF, JUMP_SPEED, MAG_SIZE, RELOAD_TICKS, MOVE_SPEED, PLAYER_HALF_W, PLAYER_HEIGHT,
} from './constants';
import { Box, MAP_BOXES, MAP_HALF } from './map';

export interface PState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  onGround: boolean;
  fireCd: number;
  ammo: number;
  reload: number; // ticks left in reload, 0 = not reloading
  // sticky foam (server applies hits; the timers below run here so prediction matches exactly)
  foam: number;   // stacks 0..FOAM_MAX, each slows movement by FOAM_SLOW
  hard: number;   // ticks until the foam sets and the player is immobilized (0 = not hardening)
  frozen: number; // ticks spent immobilized (0 = free). > BREAK_TICKS: jump breaks out
  foamT: number;  // ticks since the last foam hit (for dissolving)
  drone: number;  // 1 = flying a kamikaze drone (frozen > 0 then means shot down and falling)
  nades: number;  // foam grenades left
  nadeCd: number; // ticks until the next throw
  build: number;  // > 0: a drone rebuilding itself into a robot on a wreck (ticks left)
}
export interface Input { seq: number; buttons: number; yaw: number; pitch: number; viewTick: number; }

export function newState(x = 0, y = 0, z = 0): PState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, onGround: true, fireCd: 0, ammo: MAG_SIZE, reload: 0, foam: 0, hard: 0, frozen: 0, foamT: 0, drone: 0, nades: NADES, nadeCd: 0, build: 0 };
}
export function copyState(s: PState): PState { return { ...s }; }
export function copyInto(dst: PState, s: PState) {
  dst.x = s.x; dst.y = s.y; dst.z = s.z; dst.vx = s.vx; dst.vy = s.vy; dst.vz = s.vz;
  dst.onGround = s.onGround; dst.fireCd = s.fireCd; dst.ammo = s.ammo; dst.reload = s.reload;
  dst.foam = s.foam; dst.hard = s.hard; dst.frozen = s.frozen; dst.foamT = s.foamT;
  dst.drone = s.drone; dst.nades = s.nades; dst.nadeCd = s.nadeCd; dst.build = s.build;
}

/** Apply one foam hit (server only). Returns what happened: 'explode' when the target was already immobilized. */
export function applyFoamHit(s: PState, head: boolean): 'stack' | 'harden' | 'explode' | 'none' | 'down' {
  if (s.drone) { if (s.frozen > 0) return 'none'; s.frozen = 1; return 'down'; } // one hit downs a drone: it drops and bursts on the ground
  if (s.frozen > 0) return 'explode';
  if (s.hard > 0) return 'none'; // already setting: wait for it to harden, then one more hit
  s.foamT = 0;
  s.foam = head ? FOAM_MAX : Math.min(FOAM_MAX, s.foam + 1);
  if (s.foam >= FOAM_MAX) { s.hard = HARDEN_TICKS; return 'harden'; }
  return 'stack';
}
export function breakReady(s: { frozen: number }) { return s.frozen > BREAK_TICKS; }

/** Foam timers for one tick. Returns true while the player is immobilized (no move, no fire). */
export function foamTick(s: PState, btn: number): boolean {
  if (s.drone) { if (s.frozen > 0) { if (s.frozen < 60000) s.frozen++; return true; } return false; }
  if (s.frozen > 0) {
    if (s.frozen > BREAK_TICKS && (btn & BTN.JUMP)) { s.frozen = 0; s.foam = 0; s.foamT = 0; return false; } // break out (this tick's jump launches you)
    if (s.frozen < 60000) s.frozen++;
    return true;
  }
  if (s.hard > 0) { if (--s.hard === 0) { s.frozen = 1; return true; } return false; }
  if (s.foam > 0) {
    if (s.foamT < 60000) s.foamT++;
    if (s.foamT >= FOAM_DECAY_DELAY && (s.foamT - FOAM_DECAY_DELAY) % FOAM_DECAY_EVERY === 0) { s.foam--; if (s.foam === 0) s.foamT = 0; }
  }
  return false;
}

const EPS = 1e-4;
function overlaps(s: PState, bx: Box, hw: number, h: number) {
  return s.x - hw < bx.max[0] && s.x + hw > bx.min[0]
    && s.y < bx.max[1] && s.y + h > bx.min[1]
    && s.z - hw < bx.max[2] && s.z + hw > bx.min[2];
}

function collide(s: PState, axis: 0 | 1 | 2, boxes: Box[], hw = PLAYER_HALF_W, h = PLAYER_HEIGHT) {
  for (const bx of boxes) {
    if (!overlaps(s, bx, hw, h)) continue;
    if (axis === 0) {
      if (s.vx > 0) s.x = bx.min[0] - hw - EPS; else if (s.vx < 0) s.x = bx.max[0] + hw + EPS; else continue;
      s.vx = 0;
    } else if (axis === 2) {
      if (s.vz > 0) s.z = bx.min[2] - hw - EPS; else if (s.vz < 0) s.z = bx.max[2] + hw + EPS; else continue;
      s.vz = 0;
    } else {
      if (s.vy <= 0) { s.y = bx.max[1]; s.onGround = true; } else { s.y = bx.min[1] - h - EPS; }
      s.vy = 0;
    }
  }
}

/** Drone flight: W/S along the look direction (pitch included), A/D strafe, jump climbs. Shot down = no control, it falls. */
function stepDrone(s: PState, inp: Input, btn: number, locked: boolean, boxes: Box[]) {
  if (locked) { s.vy = Math.max(s.vy - GRAVITY * DT, -30); s.vx *= 0.99; s.vz *= 0.99; }
  else {
    const d = aimDir(inp.yaw, inp.pitch);
    const f = (btn & BTN.FWD ? 1 : 0) - (btn & BTN.BACK ? 1 : 0), r = (btn & BTN.RIGHT ? 1 : 0) - (btn & BTN.LEFT ? 1 : 0);
    let tx = d[0] * f + Math.cos(inp.yaw) * r, ty = d[1] * f + (btn & BTN.JUMP ? 1 : 0), tz = d[2] * f - Math.sin(inp.yaw) * r;
    const l = Math.hypot(tx, ty, tz); if (l > 1) { tx /= l; ty /= l; tz /= l; }
    const k = Math.min(1, DRONE_ACCEL * DT);
    s.vx += (tx * DRONE_SPEED - s.vx) * k; s.vy += (ty * DRONE_SPEED - s.vy) * k; s.vz += (tz * DRONE_SPEED - s.vz) * k;
  }
  const hw = DRONE_HALF_W, h = DRONE_HEIGHT, lim = MAP_HALF - hw;
  s.x += s.vx * DT; collide(s, 0, boxes, hw, h);
  s.onGround = false;
  s.y += s.vy * DT; collide(s, 1, boxes, hw, h);
  if (s.y <= 0) { s.y = 0; s.vy = 0; s.onGround = true; }
  if (s.y > DRONE_CEIL) { s.y = DRONE_CEIL; if (s.vy > 0) s.vy = 0; }
  s.z += s.vz * DT; collide(s, 2, boxes, hw, h);
  if (s.x > lim) { s.x = lim; s.vx = 0; } else if (s.x < -lim) { s.x = -lim; s.vx = 0; }
  if (s.z > lim) { s.z = lim; s.vz = 0; } else if (s.z < -lim) { s.z = -lim; s.vz = 0; }
}

/** One fixed simulation step. Shared by server and client prediction (must be deterministic). */
export function stepPlayer(s: PState, inp: Input, boxes: Box[] = MAP_BOXES): boolean {
  const locked = foamTick(s, inp.buttons);
  const btn = locked ? 0 : inp.buttons;
  if (s.build > 0) { // assembling on a wreck: no control; finishes as a fresh robot (a hit before that wrecks it: locked)
    s.vx = s.vz = 0; s.vy = 0;
    if (locked) { s.build = 0; return false; }
    if (--s.build === 0) { s.drone = 0; s.nades = NADES; s.ammo = MAG_SIZE; s.reload = 0; s.fireCd = 0; s.onGround = true; s.foam = s.hard = s.frozen = s.foamT = 0; }
    return false;
  }
  if (s.drone) { stepDrone(s, inp, btn, locked, boxes); return false; }
  const maxSp = MOVE_SPEED * (1 - FOAM_SLOW * s.foam);
  let fx = 0, fz = 0;
  if (btn & BTN.FWD) fz -= 1;
  if (btn & BTN.BACK) fz += 1;
  if (btn & BTN.LEFT) fx -= 1;
  if (btn & BTN.RIGHT) fx += 1;
  const c = Math.cos(inp.yaw), sn = Math.sin(inp.yaw);
  let wx = fx * c + fz * sn, wz = -fx * sn + fz * c;
  const wl = Math.hypot(wx, wz);
  if (wl > 0) { wx /= wl; wz /= wl; }

  if (s.onGround) {
    const sp = Math.hypot(s.vx, s.vz);
    if (sp > 0) {
      const ns = Math.max(sp - Math.max(sp, 1.5) * FRICTION * DT, 0) / sp;
      s.vx *= ns; s.vz *= ns;
    }
  }
  if (wl > 0) {
    const accel = s.onGround ? GROUND_ACCEL : AIR_ACCEL;
    const cur = s.vx * wx + s.vz * wz;
    const add = maxSp - cur;
    if (add > 0) {
      const a = Math.min(accel * DT * maxSp, add);
      s.vx += a * wx; s.vz += a * wz;
    }
  }
  if (s.onGround && (btn & BTN.JUMP)) { s.vy = JUMP_SPEED; }
  s.vy = Math.max(s.vy - GRAVITY * DT, -40);

  s.x += s.vx * DT; collide(s, 0, boxes);
  s.onGround = false;
  s.y += s.vy * DT; collide(s, 1, boxes);
  if (s.y <= 0) { s.y = 0; s.vy = 0; s.onGround = true; }
  s.z += s.vz * DT; collide(s, 2, boxes);

  let fired = false;
  // foam grenade: thrown when the cooldown allows (the caller sees nades drop by one)
  if (s.nadeCd > 0) s.nadeCd--;
  else if ((btn & BTN.NADE) && s.nades > 0) { s.nades--; s.nadeCd = NADE_CD; }
  if (s.fireCd > 0) s.fireCd--;
  if (s.reload > 0 && --s.reload === 0) s.ammo = MAG_SIZE;
  if ((btn & BTN.RELOAD) && s.reload === 0 && s.ammo < MAG_SIZE) s.reload = RELOAD_TICKS;
  if ((btn & BTN.FIRE) && s.fireCd === 0 && s.reload === 0) {
    if (s.ammo > 0) {
      fired = true; s.fireCd = FIRE_INTERVAL_TICKS;
      if (--s.ammo === 0) s.reload = RELOAD_TICKS; // auto reload on empty
    } else s.reload = RELOAD_TICKS;
  }
  return fired;
}

export function aimDir(yaw: number, pitch: number): [number, number, number] {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

export function rayAABB(o: number[], d: number[], min: number[], max: number[]): number {
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return Infinity;
    } else {
      const inv = 1 / d[i];
      let a = (min[i] - o[i]) * inv, b = (max[i] - o[i]) * inv;
      if (a > b) { const t = a; a = b; b = t; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return Infinity;
    }
  }
  return t0;
}

export function raycastMap(o: number[], d: number[], maxT: number, boxes: Box[] = MAP_BOXES): number {
  let best = maxT;
  for (const bx of boxes) { const t = rayAABB(o, d, bx.min, bx.max); if (t < best) best = t; }
  // ground plane
  if (d[1] < 0) { const t = -o[1] / d[1]; if (t < best) best = t; }
  return best;
}

/** Returns hit distance and whether it was a headshot, or null. A drone is one small box (any hit downs it). */
export function rayPlayer(o: number[], d: number[], px: number, py: number, pz: number, pad = 0, drone = false): { t: number; head: boolean } | null {
  if (drone) {
    const w = DRONE_HALF_W + pad, t = rayAABB(o, d, [px - w, py - pad, pz - w], [px + w, py + DRONE_HEIGHT + pad, pz + w]);
    return t === Infinity ? null : { t, head: false };
  }
  const hp = pad * 0.5, hh = HEAD_HALF + hp, bw = PLAYER_HALF_W + pad;
  const th = rayAABB(o, d, [px - hh, py + BODY_TOP, pz - hh], [px + hh, py + BODY_TOP + HEAD_HALF * 2 + hp, pz + hh]);
  const tb = rayAABB(o, d, [px - bw, py, pz - bw], [px + bw, py + BODY_TOP, pz + bw]);
  if (th === Infinity && tb === Infinity) return null;
  return th <= tb ? { t: th, head: true } : { t: tb, head: false };
}

export function eyePos(s: { x: number; y: number; z: number }): [number, number, number] {
  return [s.x, s.y + EYE_HEIGHT, s.z];
}

// ---- foam grenades (same simulation on server and clients) ----
export interface NadeState { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; }
/** grenade launched from a player's eye along the view, lofted slightly */
export function throwNade(s: { x: number; y: number; z: number; vx: number; vz: number }, yaw: number, pitch: number, fuse: number): NadeState {
  const d = aimDir(yaw, Math.min(1.45, pitch + 0.15));
  const o = [s.x, s.y + EYE_HEIGHT - 0.15, s.z];
  const k = Math.max(0, Math.min(0.5, raycastMap(o, d, 0.5) - 0.15));
  return { x: o[0] + d[0] * k, y: o[1] + d[1] * k, z: o[2] + d[2] * k, vx: d[0] * NADE_SPEED + s.vx * 0.3, vy: d[1] * NADE_SPEED, vz: d[2] * NADE_SPEED + s.vz * 0.3, t: fuse };
}
const NR = 0.09;
function nadeHit(x: number, y: number, z: number, boxes: Box[]) {
  if (Math.abs(x) > MAP_HALF - NR || Math.abs(z) > MAP_HALF - NR) return true;
  for (const b of boxes) if (x > b.min[0] - NR && x < b.max[0] + NR && y > b.min[1] - NR && y < b.max[1] + NR && z > b.min[2] - NR && z < b.max[2] + NR) return true;
  return false;
}
/** one tick: gravity, bounce off walls/crates/floor (loses energy), fuse counts down. Returns true on the tick it bursts. */
export function stepNade(n: NadeState, boxes: Box[] = MAP_BOXES): boolean {
  n.vy -= NADE_GRAV * DT;
  const nx = n.x + n.vx * DT; if (nadeHit(nx, n.y, n.z, boxes)) { n.vx *= -0.4; n.vy *= 0.8; n.vz *= 0.8; } else n.x = nx;
  const nz = n.z + n.vz * DT; if (nadeHit(n.x, n.y, nz, boxes)) { n.vz *= -0.4; n.vy *= 0.8; n.vx *= 0.8; } else n.z = nz;
  const ny = n.y + n.vy * DT;
  if (ny < NR || nadeHit(n.x, ny, n.z, boxes)) { if (n.vy < 0 && ny < NR) n.y = NR; n.vy *= -0.35; n.vx *= 0.7; n.vz *= 0.7; if (Math.abs(n.vy) < 0.8) n.vy = 0; }
  else n.y = ny;
  return --n.t <= 0;
}
