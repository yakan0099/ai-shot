import {
  AIR_ACCEL, BODY_TOP, BREAK_TICKS, FOAM_MAX, FOAM_DECAY_DELAY, FOAM_DECAY_EVERY, FOAM_SLOW, HARDEN_TICKS, BTN, DT, EYE_HEIGHT, FIRE_INTERVAL_TICKS, FRICTION, GRAVITY, GROUND_ACCEL,
  HEAD_HALF, JUMP_SPEED, MAG_SIZE, RELOAD_TICKS, MOVE_SPEED, PLAYER_HALF_W, PLAYER_HEIGHT,
} from './constants';
import { Box, MAP_BOXES } from './map';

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
}
export interface Input { seq: number; buttons: number; yaw: number; pitch: number; viewTick: number; }

export function newState(x = 0, y = 0, z = 0): PState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, onGround: true, fireCd: 0, ammo: MAG_SIZE, reload: 0, foam: 0, hard: 0, frozen: 0, foamT: 0 };
}
export function copyState(s: PState): PState { return { ...s }; }
export function copyInto(dst: PState, s: PState) {
  dst.x = s.x; dst.y = s.y; dst.z = s.z; dst.vx = s.vx; dst.vy = s.vy; dst.vz = s.vz;
  dst.onGround = s.onGround; dst.fireCd = s.fireCd; dst.ammo = s.ammo; dst.reload = s.reload;
  dst.foam = s.foam; dst.hard = s.hard; dst.frozen = s.frozen; dst.foamT = s.foamT;
}

/** Apply one foam hit (server only). Returns what happened: 'explode' when the target was already immobilized. */
export function applyFoamHit(s: PState, head: boolean): 'stack' | 'harden' | 'explode' | 'none' {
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
function overlaps(s: PState, bx: Box) {
  return s.x - PLAYER_HALF_W < bx.max[0] && s.x + PLAYER_HALF_W > bx.min[0]
    && s.y < bx.max[1] && s.y + PLAYER_HEIGHT > bx.min[1]
    && s.z - PLAYER_HALF_W < bx.max[2] && s.z + PLAYER_HALF_W > bx.min[2];
}

function collide(s: PState, axis: 0 | 1 | 2, boxes: Box[]) {
  for (const bx of boxes) {
    if (!overlaps(s, bx)) continue;
    if (axis === 0) {
      if (s.vx > 0) s.x = bx.min[0] - PLAYER_HALF_W - EPS; else if (s.vx < 0) s.x = bx.max[0] + PLAYER_HALF_W + EPS; else continue;
      s.vx = 0;
    } else if (axis === 2) {
      if (s.vz > 0) s.z = bx.min[2] - PLAYER_HALF_W - EPS; else if (s.vz < 0) s.z = bx.max[2] + PLAYER_HALF_W + EPS; else continue;
      s.vz = 0;
    } else {
      if (s.vy <= 0) { s.y = bx.max[1]; s.onGround = true; } else { s.y = bx.min[1] - PLAYER_HEIGHT - EPS; }
      s.vy = 0;
    }
  }
}

/** One fixed simulation step. Shared by server and client prediction (must be deterministic). */
export function stepPlayer(s: PState, inp: Input, boxes: Box[] = MAP_BOXES): boolean {
  const locked = foamTick(s, inp.buttons);
  const btn = locked ? 0 : inp.buttons;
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

/** Returns hit distance and whether it was a headshot, or null. */
export function rayPlayer(o: number[], d: number[], px: number, py: number, pz: number, pad = 0): { t: number; head: boolean } | null {
  const hp = pad * 0.5, hh = HEAD_HALF + hp, bw = PLAYER_HALF_W + pad;
  const th = rayAABB(o, d, [px - hh, py + BODY_TOP, pz - hh], [px + hh, py + BODY_TOP + HEAD_HALF * 2 + hp, pz + hh]);
  const tb = rayAABB(o, d, [px - bw, py, pz - bw], [px + bw, py + BODY_TOP, pz + bw]);
  if (th === Infinity && tb === Infinity) return null;
  return th <= tb ? { t: th, head: true } : { t: tb, head: false };
}

export function eyePos(s: { x: number; y: number; z: number }): [number, number, number] {
  return [s.x, s.y + EYE_HEIGHT, s.z];
}
