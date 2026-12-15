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

  /** the target's angular velocity as seen from the eye (rad/s, low-passed), so the pull moves WITH a moving target
   *  instead of trailing it: a pure "remove a fraction of the error per second" pull lags a strafing robot by
   *  speed/strength (5.67 m/s / 9 = ~60 cm, measured: on the head only ~10% of the time). */
  private rate = { id: -1, yaw: 0, pitch: 0, vy: 0, vp: 0 };
  /** fastest the proportional pull may turn the view (rad/s): the PC cone edge x strength (7 deg x 9 = 63 deg/s).
   *  The wider touch / third-person cones then pick up from further out without snapping harder. */
  maxPull = 7 * Math.PI / 180 * 9;

  reset() { this.target = -1; this.rate.id = -1; }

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
    if (!best) { this.reset(); return null; }
    this.target = best.id;
    // follow the target's motion (feed-forward): measured from frame to frame where the head is, as seen from the eye,
    // so the player's own strafing is covered too. Low-passed (~40 ms) and reset on a jump (respawn, correction snap).
    const wy = yaw + best.dy, wp = pitch + best.dp, rt = this.rate;
    if (rt.id === best.id && dtMs > 0) {
      let ry = wy - rt.yaw; ry = Math.atan2(Math.sin(ry), Math.cos(ry)); const rp = wp - rt.pitch;
      if (Math.hypot(ry, rp) > 0.06) { rt.vy = 0; rt.vp = 0; }
      else { const f = Math.min(1, dtMs / 40); rt.vy += (ry / dtMs * 1000 - rt.vy) * f; rt.vp += (rp / dtMs * 1000 - rt.vp) * f; }
    } else { rt.vy = 0; rt.vp = 0; }
    rt.id = best.id; rt.yaw = wy; rt.pitch = wp;
    const s = dtMs / 1000, cap = 3; // rad/s: nothing on the map crosses the view faster at assist range
    const ffy = Math.max(-cap, Math.min(cap, rt.vy)) * s, ffp = Math.max(-cap, Math.min(cap, rt.vp)) * s;
    // proportional pull on what is left after following, capped in speed
    const k = 1 - Math.exp(-this.strength * s);
    let py = best.dy * k, pp = best.dp * k; const pm = Math.hypot(py, pp), lim = this.maxPull * s;
    if (pm > lim) { py *= lim / pm; pp *= lim / pm; }
    return { yaw: yaw + py + ffy, pitch: Math.max(-1.5, Math.min(1.5, pitch + pp + ffp)) };
  }
}
