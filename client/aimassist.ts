import { BODY_TOP, EYE_HEIGHT, HEAD_HALF } from '../shared/constants';
import { raycastMap } from '../shared/physics';
import { PF_FROZEN, PF_HARD } from '../shared/protocol';
import type { RemoteView } from './net';

/**
 * Fire-held aim assist: while shooting, pull the crosshair toward the HEAD of the enemy closest to it (in angle),
 * if that enemy is visible and inside a small cone. It only changes the player's own yaw/pitch input,
 * so the server judges exactly what the client aimed at. Same rules for every human player.
 */
export class AimAssist {
  target = -1;
  acquireDeg = 7; keepDeg = 11; strength = 9; // strength: fraction of remaining error removed per second (exp)
  /** touch screens (user request): a wider pick-up cone for thumb aiming. Same pull strength, so it never snaps harder. */
  forTouch() { this.acquireDeg = 14; this.keepDeg = 19; return this; } // 2x the PC pick-up cone (user request)

  reset() { this.target = -1; }

  /** cam: where the picture is drawn from when it isn't the eye (third person). The cone is then judged as the player sees it:
   *  the angle, seen from the camera, between the target's head and the crosshair (the eye ray at the target's distance).
   *  From behind the shoulder a close enemy looks much nearer the crosshair than its angle from the eye, so measuring from the
   *  eye alone shrank the cone in third person. The pull itself still turns the eye ray, so the server judges the same shot. */
  update(dtMs: number, me: { x: number; y: number; z: number }, yaw: number, pitch: number, enemies: RemoteView[], cam?: { x: number; y: number; z: number } | null): { yaw: number; pitch: number } | null {
    const ex = me.x, ey = me.y + EYE_HEIGHT, ez = me.z;
    let best: { id: number; dy: number; dp: number; ang: number } | null = null;
    for (const r of enemies) {
      if (!r.alive) continue;
      // the robot reads the target's state: foam already setting (turning purple) = incapacitation locked in, don't waste rounds
      // tracking it during that second; a downed drone is falling to its end anyway. Set (purple) robots stay targets: one hit detonates.
      if ((r.foam & PF_HARD) || (r.drone && (r.foam & PF_FROZEN))) continue;
      const tx = r.x - ex, ty = r.y + (r.drone ? 0.2 : BODY_TOP + HEAD_HALF) - ey, tz = r.z - ez;
      const dist = Math.hypot(tx, ty, tz); if (dist < 0.5 || dist > 80) continue;
      const wantYaw = Math.atan2(-tx, -tz), wantPitch = Math.atan2(ty, Math.hypot(tx, tz));
      let dy = wantYaw - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const dp = wantPitch - pitch;
      let ang = Math.hypot(dy * Math.cos(pitch), dp) * 180 / Math.PI;
      if (cam) { // third person: also judge it as seen from the camera (never narrower than from the eye)
        const cp = Math.cos(pitch), ax = ex - Math.sin(yaw) * cp * dist - cam.x, ay = ey + Math.sin(pitch) * dist - cam.y, az = ez - Math.cos(yaw) * cp * dist - cam.z;
        const bx = r.x - cam.x, by = ty + ey - cam.y, bz = r.z - cam.z;
        const c = (ax * bx + ay * by + az * bz) / (Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz) || 1);
        ang = Math.min(ang, Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI);
      }
      const limit = r.id === this.target ? this.keepDeg : this.acquireDeg;
      if (ang > limit) continue;
      if (raycastMap([ex, ey, ez], [tx / dist, ty / dist, tz / dist], dist) < dist - 0.3) continue; // behind cover
      const score = r.id === this.target ? ang * 0.6 : ang; // prefer the current target (no flicking between enemies)
      if (!best || score < best.ang) best = { id: r.id, dy, dp, ang: score };
    }
    if (!best) { this.target = -1; return null; }
    this.target = best.id;
    const k = 1 - Math.exp(-this.strength * dtMs / 1000);
    return { yaw: yaw + best.dy * k, pitch: pitch + best.dp * k };
  }
}
