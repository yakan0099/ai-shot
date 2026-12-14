import { raycastMap } from '../shared/physics';

// Third-person camera: over the right shoulder, behind the robot's eye, looking along the same yaw/pitch.
// Only the picture moves: shots still leave from the eye along the aim (what the server judges), and the
// crosshair is drawn where that eye ray lands, so the hit check is identical in both views.
export const TP_BACK = 2.7, TP_SIDE = 0.55, TP_UP = 0.3;

/** camera position for blend k (0 = at the eye / first person, 1 = full third person), kept out of walls and floors */
export function tpCam(eye: { x: number; y: number; z: number }, yaw: number, pitch: number, k: number) {
  if (k <= 0) return { x: eye.x, y: eye.y, z: eye.z };
  const cp = Math.cos(pitch), fx = -Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = -Math.cos(yaw) * cp;
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const ox = (-fx * TP_BACK + rx * TP_SIDE) * k, oy = (-fy * TP_BACK + TP_UP) * k, oz = (-fz * TP_BACK + rz * TP_SIDE) * k;
  const len = Math.hypot(ox, oy, oz); if (len < 1e-4) return { x: eye.x, y: eye.y, z: eye.z };
  const free = raycastMap([eye.x, eye.y, eye.z], [ox / len, oy / len, oz / len], len + 0.3);
  const s = Math.max(0, Math.min(len, free - 0.3)) / len; // stop short of a wall instead of looking through it
  return { x: eye.x + ox * s, y: eye.y + oy * s, z: eye.z + oz * s };
}
