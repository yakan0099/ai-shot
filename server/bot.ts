import { BTN, DRONE_EYE, EYE_HEIGHT, NADE_GRAV, NADE_R, NADE_SPEED } from '../shared/constants';
import { currentMap, MAP_HALF } from '../shared/map';
import { breakReady, Input, raycastMap } from '../shared/physics';
import type { Game, SPlayer } from './game';

function angDiff(a: number, b: number) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

export class BotBrain {
  seq = 0; target = -1; reaction = 0; strafe = 1; strafeT = 0; wx = 0; wz = 0; wanderT = 0; stuckT = 0;
  wobble = Math.random() * 100; skill = 0.4 + Math.random() * 0.4; burst = 0; pause = 0;
  lastX = 0; lastZ = 0; breakDelay = -1;
  /** shooting-range target: never shoots; faces the player; optionally strafes around its anchor */
  dummy: { ax: number; az: number; strafe: boolean } | null = null;

  /** hardened in foam: wait it out, then break free with jump after a short human-like delay */
  private freeze(g: Game, p: SPlayer): Input {
    let buttons = 0;
    if (breakReady(p.state)) { if (this.breakDelay < 0) this.breakDelay = 4 + Math.floor(Math.random() * 18); if (this.breakDelay-- <= 0) { buttons = BTN.JUMP; this.breakDelay = -1; } }
    return { seq: ++this.seq, buttons, yaw: p.yaw, pitch: p.pitch, viewTick: g.tick - 1 };
  }

  private thinkDummy(g: Game, p: SPlayer): Input {
    if (p.alive && p.state.frozen > 0) return this.freeze(g, p);
    const s = p.state; let buttons = 0; let yaw = p.yaw;
    const me = [...g.players.values()].find(o => !o.bot);
    if (me) yaw = Math.atan2(-(me.state.x - s.x), -(me.state.z - s.z));
    if (this.dummy!.strafe && p.alive) {
      // strafe left/right within ~2.2m of the anchor, changing direction at random moments
      const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right vector for this yaw
      const off = (s.x - this.dummy!.ax) * rx + (s.z - this.dummy!.az) * rz;
      if (--this.strafeT <= 0) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 30 + Math.random() * 60; }
      if (off > 2.2) this.strafe = -1; else if (off < -2.2) this.strafe = 1;
      buttons |= this.strafe > 0 ? BTN.RIGHT : BTN.LEFT;
    }
    return { seq: ++this.seq, buttons, yaw, pitch: 0, viewTick: g.tick - 1 };
  }

  private visible(g: Game, p: SPlayer, o: SPlayer) {
    const e = [p.state.x, p.state.y + EYE_HEIGHT, p.state.z];
    const dx = o.state.x - e[0], dy = o.state.y + (o.state.drone ? 0.2 : 1.2) - e[1], dz = o.state.z - e[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 45) return false;
    return raycastMap(e, [dx / dist, dy / dist, dz / dist], dist) >= dist - 0.01;
  }

  /** kamikaze drone: dive onto a wreck nearby (rebuild) or slam into the nearest enemy robot; climb over cover */
  private thinkDrone(g: Game, p: SPlayer): Input {
    const s = p.state; let yaw = p.yaw, pitch = p.pitch, buttons = 0;
    if (s.frozen > 0) return { seq: ++this.seq, buttons: 0, yaw, pitch, viewTick: g.tick - 1 };
    const e = [s.x, s.y + DRONE_EYE, s.z];
    let tx = 0, ty = 0, tz = 0, have = false, bd = 1e9;
    for (const c of g.scraps) { const d = Math.hypot(c.x - s.x, c.z - s.z); if (d < 18 && d < bd) { bd = d; tx = c.x; ty = c.y + 0.2; tz = c.z; have = true; } }
    if (!have) for (const o of g.players.values()) {
      if (!o.alive || o.team === p.team || o.state.drone || o.protect > 0 || o.state.hard > 0) continue;
      const d = Math.hypot(o.state.x - s.x, o.state.y - s.y, o.state.z - s.z) * (o.state.frozen > 0 ? 0.6 : 1);
      if (d < bd) { bd = d; tx = o.state.x; ty = o.state.y + 1.0; tz = o.state.z; have = true; }
    }
    if (have) {
      const dx = tx - e[0], dy = ty - e[1], dz = tz - e[2], dist = Math.hypot(dx, dy, dz) || 1;
      const clear = raycastMap(e, [dx / dist, dy / dist, dz / dist], dist) >= dist - 0.3;
      const wantYaw = Math.atan2(-dx, -dz);
      // blocked: climb and fly level until the line opens up
      const wantPitch = clear ? Math.atan2(dy, Math.hypot(dx, dz)) : 0;
      const turn = 0.09 + 0.06 * this.skill;
      yaw += Math.max(-turn, Math.min(turn, angDiff(wantYaw, yaw)));
      pitch += Math.max(-turn, Math.min(turn, wantPitch - pitch));
      buttons |= BTN.FWD;
      if (!clear && s.y < 9) buttons |= BTN.JUMP;
      this.wobble += 0.04; if (clear && dist > 8) buttons |= Math.sin(this.wobble * 2) > 0.3 ? BTN.LEFT : Math.sin(this.wobble * 2) < -0.3 ? BTN.RIGHT : 0; // weave on the way in
    } else { pitch *= 0.9; if (s.y < 4) buttons |= BTN.JUMP; }
    const moved = Math.hypot(s.x - this.lastX, s.z - this.lastZ); this.lastX = s.x; this.lastZ = s.z;
    if (moved < 0.02 && (buttons & BTN.FWD)) { if (++this.stuckT > 15) buttons |= BTN.JUMP; } else this.stuckT = 0;
    if (yaw > Math.PI) yaw -= 2 * Math.PI; if (yaw < -Math.PI) yaw += 2 * Math.PI;
    return { seq: ++this.seq, buttons, yaw, pitch, viewTick: g.tick - 1 };
  }

  /** lob a foam grenade at a target in range (pitch for the ballistic arc); true when this tick throws */
  nadeT = 120 + Math.floor(Math.random() * 240);
  private lob(g: Game, p: SPlayer, t: SPlayer): { yaw: number; pitch: number } | null {
    if (p.state.nades <= 0 || p.state.nadeCd > 0 || --this.nadeT > 0) return null;
    const s = p.state, dx = t.state.x - s.x, dz = t.state.z - s.z, d = Math.hypot(dx, dz);
    if (d < NADE_R + 2 || d > 16) return null;
    // a cluster or a set robot is worth a grenade; otherwise sometimes
    let near = 0; for (const o of g.players.values()) if (o.alive && o.team === t.team && Math.hypot(o.state.x - t.state.x, o.state.z - t.state.z) < NADE_R) near++;
    if (near < 2 && t.state.frozen === 0 && Math.random() < 0.6) { this.nadeT = 90; return null; }
    const k = d * NADE_GRAV / (NADE_SPEED * NADE_SPEED); if (k >= 1) return null;
    this.nadeT = 300 + Math.floor(Math.random() * 400);
    return { yaw: Math.atan2(-dx, -dz), pitch: 0.5 * Math.asin(k) - 0.15 };
  }

  think(g: Game, p: SPlayer): Input {
    if (this.dummy) return this.thinkDummy(g, p);
    if (p.alive && p.state.drone) return this.thinkDrone(g, p);
    let buttons = 0;
    const s = p.state;
    let yaw = p.yaw, pitch = p.pitch;
    if (!p.alive) { this.target = -1; return { seq: ++this.seq, buttons: 0, yaw, pitch, viewTick: g.tick - 1 }; }
    if (s.frozen > 0) return this.freeze(g, p);

    if (g.tick % 8 === p.id % 8) {
      let best = -1, bd = 1e9;
      for (const o of g.players.values()) {
        if (o === p || !o.alive || o.team === p.team) continue;
        // finish off hardened enemies first (one hit detonates them); skip ones whose foam is still setting
        const d = Math.hypot(o.state.x - s.x, o.state.z - s.z) * (o.state.frozen > 0 ? 0.35 : o.state.hard > 0 ? 2.5 : 1);
        if (d < bd && this.visible(g, p, o)) { bd = d; best = o.id; }
      }
      if (best !== this.target) { this.target = best; this.reaction = Math.round(20 + Math.random() * 20 / this.skill); }
    }
    const t = this.target >= 0 ? g.players.get(this.target) : undefined;
    if (t && t.alive) {
      const dx = t.state.x - s.x, dz = t.state.z - s.z, dy = (t.state.y + (t.state.drone ? 0.2 : 0.95)) - (s.y + EYE_HEIGHT);
      this.wobble += 0.05;
      const err = (1.2 - this.skill) * 0.11 * (t.state.drone ? 3 : 1); // a small fast drone is much harder to track
      const wantYaw = Math.atan2(-dx, -dz) + Math.sin(this.wobble * 1.7) * err;
      const wantPitch = Math.atan2(dy, Math.hypot(dx, dz)) + Math.cos(this.wobble * 1.3) * err * 0.2;
      const turn = 0.12 * this.skill;
      const dyaw = angDiff(wantYaw, yaw);
      yaw += Math.max(-turn, Math.min(turn, dyaw));
      pitch += Math.max(-turn, Math.min(turn, wantPitch - pitch));
      const lob = this.reaction > 0 || t.state.hard > 0 || t.state.drone ? null : this.lob(g, p, t);
      if (lob) { return { seq: ++this.seq, buttons: BTN.NADE, yaw: lob.yaw, pitch: lob.pitch, viewTick: g.tick - 1 }; }
      if (this.reaction > 0) this.reaction--;
      else if (t.state.hard > 0) { /* foam is setting: hold aim, shots would be wasted */ }
      else if (this.pause > 0 && t.state.frozen === 0) this.pause--;
      else if (Math.abs(dyaw) < 0.06) {
        buttons |= BTN.FIRE;
        if (p.state.fireCd === 0 && ++this.burst >= 3 + Math.floor(Math.random() * 3)) { this.burst = 0; this.pause = 18 + Math.floor(Math.random() * 25); }
      }
      if (--this.strafeT <= 0) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 25 + Math.random() * 50; }
      buttons |= this.strafe > 0 ? BTN.RIGHT : BTN.LEFT;
      if (Math.hypot(dx, dz) > 18) buttons |= BTN.FWD;
    } else {
      // nothing to shoot: go and recover the nearest wreck (+1 spare robot)
      let sc: { x: number; z: number } | null = null, sd = 30;
      for (const c of g.scraps) { const d = Math.hypot(c.x - s.x, c.z - s.z); if (d < sd) { sd = d; sc = c; } }
      if (sc) { this.wx = sc.x; this.wz = sc.z; this.wanderT = 60; }
      else if (--this.wanderT <= 0 || Math.hypot(this.wx - s.x, this.wz - s.z) < 2) {
        const nav = currentMap().nav; // open spots of this arena (random points could be inside a building)
        if (nav.length) { const q = nav[Math.floor(Math.random() * nav.length)]; this.wx = q[0] + (Math.random() - 0.5) * 3; this.wz = q[1] + (Math.random() - 0.5) * 3; }
        else { this.wx = (Math.random() * 2 - 1) * (MAP_HALF - 4); this.wz = (Math.random() * 2 - 1) * (MAP_HALF - 4); }
        this.wanderT = 400;
      }
      const want = Math.atan2(-(this.wx - s.x), -(this.wz - s.z));
      yaw += Math.max(-0.08, Math.min(0.08, angDiff(want, yaw)));
      pitch *= 0.9;
      buttons |= BTN.FWD;
    }
    const moved = Math.hypot(s.x - this.lastX, s.z - this.lastZ);
    this.lastX = s.x; this.lastZ = s.z;
    if (moved < 0.01 && (buttons & (BTN.FWD | BTN.LEFT | BTN.RIGHT))) { if (++this.stuckT > 20) { buttons |= BTN.JUMP; if (this.stuckT > 60) { this.wanderT = 0; this.strafe *= -1; this.stuckT = 0; } } }
    else this.stuckT = 0;
    if (yaw > Math.PI) yaw -= 2 * Math.PI; if (yaw < -Math.PI) yaw += 2 * Math.PI;
    return { seq: ++this.seq, buttons, yaw, pitch, viewTick: g.tick - 1 };
  }
}
