import { EV_HIT, EV_KILL, GameEvent, Snapshot } from '../shared/protocol';
import type { RemoteView } from './net';

function lerpAngle(a: number, b: number, f: number) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * f; }

/** Interpolate every player at fractional tick rt from a list of snapshots (same rules as live play). */
export function interpolateAll(sn: Snapshot[], rt: number): RemoteView[] {
  const out: RemoteView[] = []; if (!sn.length) return out;
  let i = sn.length - 1; while (i > 0 && sn[i].tick > rt) i--;
  const a = sn[i], b = sn[Math.min(i + 1, sn.length - 1)];
  const f = b.tick > a.tick ? Math.max(0, Math.min(1, (rt - a.tick) / (b.tick - a.tick))) : 0;
  const bm = new Map(b.players.map(p => [p.id, p]));
  for (const pa of a.players) {
    const pb = bm.get(pa.id) ?? pa;
    const ff = pa.alive !== pb.alive || pa.drone !== pb.drone || Math.hypot(pb.x - pa.x, pb.z - pa.z) > 3 ? 0 : f;
    out.push({ team: pa.team, id: pa.id, x: pa.x + (pb.x - pa.x) * ff, y: pa.y + (pb.y - pa.y) * ff, z: pa.z + (pb.z - pa.z) * ff,
      yaw: lerpAngle(pa.yaw, pb.yaw, ff), pitch: pa.pitch + (pb.pitch - pa.pitch) * ff, alive: pa.alive, foam: pa.foam, ft: pa.ft, drone: pa.drone, build: pa.build });
  }
  return out;
}

export interface ReplayHooks {
  shot(p: RemoteView, isKiller: boolean): void;
  hit(e: GameEvent): void;
  finalKill(e: GameEvent): void;
}

/**
 * Kill-cam of the round-deciding kill, from the killer's eyes.
 * Timeline (ticks relative to the kill): -150..-24 at 1x, -24..+6 in slow motion (0.18x), then 0.5x, end at +36.
 */
export class KillCam {
  rt: number; done = false; private lastRt: number; private finalShown = false;
  slow = false;
  constructor(private buf: Snapshot[], public killer: number, public victim: number, public killTick: number, public head: boolean, private hooks: ReplayHooks) {
    const first = buf.length ? buf[0].tick : killTick;
    this.rt = Math.max(first, killTick - 150); this.lastRt = this.rt;
  }
  speed() {
    const d = this.rt - this.killTick;
    if (d < -24) return 1;
    if (d < 6) return 0.18;
    return 0.5;
  }
  update(frameTicks: number) {
    if (this.done) return;
    const sp = this.speed(); this.slow = sp < 1;
    this.rt += frameTicks * sp;
    if (this.rt >= this.killTick + 36) { this.done = true; return; }
    for (const s of this.buf) {
      if (s.tick <= this.lastRt || s.tick > this.rt) continue;
      for (const p of s.players) if (p.fired) {
        const v = interpolateAll(this.buf, s.tick).find(q => q.id === p.id);
        if (v) this.hooks.shot(v, p.id === this.killer);
      }
      for (const e of s.events) {
        if (e.type === EV_HIT) this.hooks.hit(e);
        if (e.type === EV_KILL && e.a === this.killer && e.b === this.victim && !this.finalShown && s.tick === this.killTick) { this.finalShown = true; this.hooks.finalKill(e); }
      }
    }
    this.lastRt = this.rt;
  }
  view() { return interpolateAll(this.buf, this.rt); }
}
