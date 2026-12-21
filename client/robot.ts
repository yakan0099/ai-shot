// Remote-operated combat robot (original design: tall, slim, dark gunmetal with glowing team strips and a
// foam-agent tank on the back) + the sticky-foam visuals: blobs that swell per hit, a hardening shell,
// the detonation and the break-out. Everything is pooled/instanced: no allocations per hit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FOAM_MAX } from '../shared/constants';
import { PF_FROZEN, PF_HARD, PF_READY, pfStacks } from '../shared/protocol';
import { radialTex } from './textures';

export const FOAM_WET = new THREE.Color(0xffd21f);   // fresh chemical foam: yellow
export const FOAM_HARD = new THREE.Color(0x8a3dff);  // set foam: purple (immobilized, one more hit blows it)
const FOAM_HOT = new THREE.Color(0xd9a6ff);          // primed to blow: bright violet pulse

// ---------------------------------------------------------------- robot model
// Vertex colours carry 4 components: rgb = albedo, a = how metallic/glossy the part is (0 = matte paint, 1 = polished metal).
// The robot material (robotMaterial) turns that into PBR metalness/roughness, so one draw call still has paint and bare metal.
const METAL = new Map<number, number>();
function colored(geo: THREE.BufferGeometry, color: number, metal?: number) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const col = new THREE.Color(color); const n = g.attributes.position.count; const arr = new Float32Array(n * 4);
  const m = metal ?? METAL.get(color) ?? 0.7;
  for (let i = 0; i < n; i++) { arr[i * 4] = col.r; arr[i * 4 + 1] = col.g; arr[i * 4 + 2] = col.b; arr[i * 4 + 3] = m; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 4));
  g.deleteAttribute('uv');
  return g;
}
export function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d); if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz))); g.translate(x, y, z); return colored(g, color);
}
export function cyl(r: number, h: number, color: number, x: number, y: number, z: number, rx = 0, rz = 0, seg = 10) {
  const g = new THREE.CylinderGeometry(r, r, h, seg); if (rx || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz))); g.translate(x, y, z); return colored(g, color);
}
/** bevelled armour plate: rounded edges catch the light (the main thing that makes the robot read as machined metal).
 *  taper < 1 narrows the bottom (x and z) for sculpted, non-boxy silhouettes. */
export function plate(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, taper = 1, seg = 1) {
  const r = Math.min(w, h, d) * 0.38;
  const g = LOW ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, seg, r);
  if (taper !== 1) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + (taper - 1) * (0.5 - p.getY(i) / h); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * (1 + (k - 1) * 0.5)); } }
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z); return colored(g, color);
}
const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3();
/** limb segment from point a to point b (bevelled, w wide, d deep) */
function seg(a: number[], b: number[], w: number, d: number, color: number, taper = 1) {
  _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = _dir.length(); _dir.normalize();
  const g = plate(w, len, d, color, 0, 0, 0, 0, 0, 0, taper);
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, _dir)));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); return g;
}
/** joint drum along the x axis */
function joint(r: number, len: number, color: number, x: number, y: number, z: number) { return cyl(r, len, color, x, y, z, 0, Math.PI / 2, 12); }

/** cylinder from point a to point b (hoses, arm bands) */
function tube(a: number[], b: number[], r: number, color: number, seg = 8) {
  _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = _dir.length(); _dir.normalize();
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, _dir)));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); return colored(g, color);
}
const lerp3 = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** ring around the a->b limb axis at t (len long along the axis) */
function band(a: number[], b: number[], t: number, r: number, len: number, color: number) {
  _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  const c = lerp3(a, b, t), h = len / 2;
  return tube([c[0] - _dir.x * h, c[1] - _dir.y * h, c[2] - _dir.z * h], [c[0] + _dir.x * h, c[1] + _dir.y * h, c[2] + _dir.z * h], r, color, 14);
}
/** corrugated hose through the given points (tube + ribs) */
function hose(pts: number[][], r: number, color: number, rib: number) {
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    out.push(tube(pts[i], pts[i + 1], r, color, 8));
    if (!LOW) for (const t of [0.2, 0.5, 0.8]) out.push(band(pts[i], pts[i + 1], t, r * 1.3, r * 0.9, rib));
  }
  return out;
}

// v2.2 "Warden Mk.II" frame (owner's reference image, own styling): glossy black-iron armour, an angular helmet with two
// slanted glowing eye slits, a hexagonal chest core, exposed mechanical ribs / muscle bundles / pistons between the plates,
// layered pauldrons, a segmented abdomen and a slim, long-limbed humanoid build. The foam-agent canister stays on the back
// (compact). Team colour lives in the glow (eyes, chest core, arm bands, pauldron edges, back strips) so red vs blue reads
// at a glance; the armour itself is the same black iron for both teams.
const C = { base: 0x30353d, panel: 0x3a4048, deep: 0x16191d, metal: 0x474d56, joint: 0x1c1f24, chrome: 0xa3abb4, accent: 0x9a7438, muscle: 0x23272c };
METAL.set(C.base, 0.84).set(C.panel, 0.78).set(C.deep, 0.6).set(C.metal, 0.95).set(C.joint, 0.9).set(C.chrome, 1).set(C.accent, 0.95).set(C.muscle, 0.5);
const TEAM = [0xff3b30, 0x3d9bff];        // glow: enemy red, my team blue
const TEAM_PAINT = [0x8f1f1a, 0x1b4fb8];  // deep candy-metallic paint (drones)
METAL.set(TEAM_PAINT[0], 0.72).set(TEAM_PAINT[1], 0.72);

export interface RobotGeo { body: THREE.BufferGeometry; leg: THREE.BufferGeometry; glow: THREE.BufferGeometry; }
/** the robot split into the modules it is assembled from (same boxes as the merged model, in robot-local positions) */
export interface RobotParts { core: THREE.BufferGeometry; chest: THREE.BufferGeometry; shoulderL: THREE.BufferGeometry; shoulderR: THREE.BufferGeometry; head: THREE.BufferGeometry; armR: THREE.BufferGeometry; armL: THREE.BufferGeometry; tank: THREE.BufferGeometry; launcher: THREE.BufferGeometry;
  glowHead: THREE.BufferGeometry; glowChest: THREE.BufferGeometry; glowShoulders: THREE.BufferGeometry; glowTank: THREE.BufferGeometry; glowLauncher: THREE.BufferGeometry; leg: THREE.BufferGeometry; legUpper: THREE.BufferGeometry; legLower: THREE.BufferGeometry; poseArm: THREE.BufferGeometry; poseFist: THREE.BufferGeometry; }
const cache: (RobotGeo | null)[] = [null, null, null, null];
/** building the far-away version (plain boxes, ~7x fewer triangles) */
let LOW = false;
const partCache: (RobotParts | null)[] = [null, null];
/** layered pauldron on side s (1 = right, -1 = left): three stacked plates stepping down and out */
function pauldron(s: number) {
  return [plate(0.2, 0.11, 0.24, C.base, 0.315 * s, 1.445, 0, 0, 0, -0.28 * s, 0.85, 2),                       // top shell
    plate(0.175, 0.075, 0.225, C.panel, 0.355 * s, 1.385, 0, 0, 0, -0.5 * s, 0.85),                            // second layer
    plate(0.13, 0.065, 0.2, C.base, 0.385 * s, 1.33, 0, 0, 0, -0.72 * s, 0.85), joint(0.065, 0.09, C.joint, 0.28 * s, 1.36, 0),
    ...(LOW ? [] : [box(0.13, 0.008, 0.012, C.accent, 0.318 * s, 1.47, -0.122, 0, 0, -0.28 * s),                // brass edge trim
      ...[0, 1, 2].map(i => box(0.06, 0.006, 0.014, C.deep, 0.3 * s, 1.497, -0.05 + i * 0.03, 0, 0, -0.28 * s))])]; // vent slits
}
/** arm from shoulder sh via elbow el to hand ha on side s: thin exposed upper arm with a piston, armoured gauntlet */
function arm(sh: number[], el: number[], ha: number[], s: number) {
  return [seg(sh, el, 0.085, 0.09, C.deep, 0.85), joint(0.05, 0.11, C.joint, el[0], el[1], el[2]), seg(el, ha, 0.11, 0.11, C.base, 0.75), plate(0.085, 0.09, 0.1, C.deep, ha[0], ha[1], ha[2]),
    seg([sh[0] + 0.045 * s, sh[1] - 0.05, sh[2]], [el[0] + 0.05 * s, el[1] + 0.03, el[2]], 0.03, 0.09, C.panel, 0.85),          // outer upper-arm plate
    ...(LOW ? [] : [tube([sh[0] - 0.01 * s, sh[1] - 0.06, sh[2] - 0.05], [el[0], el[1] + 0.03, el[2] - 0.04], 0.012, C.chrome, 6), // biceps piston rod
      tube([sh[0] - 0.035 * s, sh[1] - 0.05, sh[2] + 0.03], [el[0] - 0.02 * s, el[1] + 0.04, el[2] + 0.03], 0.022, C.muscle, 6), // muscle bundle
      seg([el[0] + 0.055 * s, el[1] + 0.01, el[2] - 0.02], [ha[0] + 0.05 * s, ha[1] + 0.02, ha[2] + 0.06], 0.028, 0.085, C.panel, 0.7), // gauntlet blade
      seg([el[0], el[1] - 0.045, el[2] - 0.0], [ha[0], ha[1] - 0.04, ha[2] + 0.07], 0.06, 0.03, C.panel, 0.8)])];                    // gauntlet underside
}
/** Robot-local: feet at y 0, facing -z; legs are hip-relative (pivot y 0.8). */
function partLists(mate: number) {
  const glowC = TEAM[mate];
  // arm chains: shoulder -> elbow -> hand on the launcher grip / foregrip
  const shR = [0.3, 1.36, 0.0], elR = [0.33, 1.13, -0.1], haR = [0.22, 1.19, -0.33];
  const shL = [-0.3, 1.36, 0.0], elL = [-0.3, 1.14, -0.17], haL = [-0.08, 1.24, -0.47];
  const thigh = [plate(0.13, 0.4, 0.15, C.deep, 0, -0.2, 0, 0, 0, 0, 0.75), joint(0.07, 0.2, C.joint, 0, -0.01, 0),
    plate(0.15, 0.3, 0.05, C.base, 0, -0.17, -0.08, 0.05, 0, 0, 0.72, 2),                                          // front thigh armour
    plate(0.035, 0.28, 0.14, C.panel, 0.075, -0.2, 0.0, 0, 0, 0.04, 0.8),                                          // outer thigh plate
    ...(LOW ? [] : [
      plate(0.03, 0.24, 0.12, C.panel, -0.075, -0.21, 0.0, 0, 0, -0.04, 0.8),                                      // inner thigh plate
      tube([0.03, -0.05, 0.075], [0.02, -0.36, 0.07], 0.024, C.muscle, 6), tube([-0.03, -0.05, 0.075], [-0.02, -0.36, 0.07], 0.024, C.muscle, 6), // hamstring bundles
      cyl(0.011, 0.26, C.chrome, 0, -0.22, 0.1, 0, 0, 6), plate(0.045, 0.06, 0.045, C.joint, 0, -0.1, 0.095),      // rear hydraulic ram
      plate(0.12, 0.07, 0.045, C.panel, 0, -0.06, -0.085, 0.1), box(0.1, 0.006, 0.012, C.deep, 0, -0.26, -0.108),
      box(0.006, 0.2, 0.012, C.accent, 0.094, -0.2, -0.02, 0, 0, 0.04)])];                                          // brass seam
  const lower = [
    joint(0.06, 0.15, C.joint, 0, -0.41, 0.0),                          // knee drum
    plate(0.11, 0.12, 0.07, C.base, 0, -0.41, -0.075, -0.25, 0, 0, 0.6), // pointed knee cap
    plate(0.1, 0.36, 0.12, C.deep, 0, -0.59, 0.02, 0, 0, 0, 0.75),      // shin frame
    plate(0.125, 0.18, 0.05, C.base, 0, -0.52, -0.07, 0.08, 0, 0, 0.85), // upper shin guard
    plate(0.115, 0.17, 0.05, C.base, 0, -0.67, -0.062, 0.03, 0, 0, 0.9), // lower shin guard (layered)
    plate(0.1, 0.18, 0.07, C.panel, 0, -0.53, 0.07, -0.1, 0, 0, 0.7),   // calf armour
    joint(0.04, 0.11, C.joint, 0, -0.75, 0.01),                         // ankle
    plate(0.14, 0.07, 0.22, C.base, 0, -0.765, -0.02),   // boot
    plate(0.115, 0.045, 0.1, C.panel, 0, -0.78, -0.15, 0.12),           // toe cap
    plate(0.08, 0.05, 0.07, C.deep, 0, -0.775, 0.1),                    // heel spur
    ...(LOW ? [] : [
      cyl(0.016, 0.22, C.chrome, 0, -0.57, 0.115, 0, 0, 6), plate(0.05, 0.1, 0.05, C.joint, 0, -0.46, 0.11),           // calf piston + housing
      tube([0.04, -0.45, 0.06], [0.035, -0.7, 0.045], 0.02, C.muscle, 6), tube([-0.04, -0.45, 0.06], [-0.035, -0.7, 0.045], 0.02, C.muscle, 6), // calf bundles
      plate(0.03, 0.14, 0.09, C.panel, 0.065, -0.44, 0.0), plate(0.03, 0.14, 0.09, C.panel, -0.065, -0.44, 0.0),     // knee side guards
      plate(0.14, 0.03, 0.12, C.panel, 0, -0.722, -0.05, 0.1),                                                       // instep armour
      box(0.08, 0.006, 0.012, C.deep, 0, -0.6, -0.093, 0.08), box(0.006, 0.12, 0.012, C.accent, 0, -0.67, -0.088, 0.03)]), // seams, brass line
  ];
  return {
    core: [plate(0.27, 0.12, 0.2, C.deep, 0, 0.86, 0, 0, 0, 0, 1, 2), cyl(0.07, 0.2, C.muscle, 0, 0.99, 0.01, 0, 0, 10), // pelvis, slim waist
      plate(0.15, 0.045, 0.05, C.base, 0, 1.115, -0.1, 0.06), plate(0.14, 0.045, 0.05, C.base, 0, 1.065, -0.095, 0.04),     // segmented abdomen
      plate(0.13, 0.045, 0.05, C.base, 0, 1.015, -0.09), plate(0.12, 0.045, 0.05, C.base, 0, 0.965, -0.088),
      plate(0.13, 0.13, 0.05, C.base, 0, 0.87, -0.105, 0, 0, 0, 0.45),                                                   // V-shaped groin plate
      joint(0.055, 0.28, C.joint, 0, 0.81, 0),
      ...(LOW ? [] : [
        plate(0.07, 0.16, 0.17, C.base, 0.18, 0.84, 0, 0, 0, 0.16, 0.8), plate(0.07, 0.16, 0.17, C.base, -0.18, 0.84, 0, 0, 0, -0.16, 0.8), // hip plates
        tube([0.085, 1.15, -0.03], [0.07, 0.92, -0.02], 0.022, C.muscle, 6), tube([-0.085, 1.15, -0.03], [-0.07, 0.92, -0.02], 0.022, C.muscle, 6), // oblique bundles
        cyl(0.011, 0.2, C.chrome, 0.1, 1.0, 0.05, 0, 0, 6), cyl(0.011, 0.2, C.chrome, -0.1, 1.0, 0.05, 0, 0, 6),       // waist hydraulics
        ...[0, 1, 2].map(i => plate(0.1, 0.035, 0.05, C.panel, 0, 0.93 + i * 0.05, 0.085)),                              // spine segments
        box(0.05, 0.006, 0.012, C.accent, 0, 0.92, -0.131)])],                                                           // brass belt mark
    chest: [plate(0.4, 0.28, 0.24, C.deep, 0, 1.29, 0.01, 0, 0, 0, 0.6),                                             // inner frame (shows between plates)
      plate(0.18, 0.17, 0.07, C.base, 0.104, 1.335, -0.12, -0.12, 0.3, 0.1, 0.65, 2), plate(0.18, 0.17, 0.07, C.base, -0.104, 1.335, -0.12, -0.12, -0.3, -0.1, 0.65, 2), // pectoral plates
      plate(0.34, 0.05, 0.2, C.base, 0, 1.43, 0.0), plate(0.3, 0.22, 0.07, C.base, 0, 1.3, 0.13, 0, 0, 0, 0.75),           // collar yoke, back plate
      cyl(0.048, 0.04, C.metal, 0, 1.335, -0.17, Math.PI / 2, 0, 6),                                                       // hexagonal core housing
      plate(0.08, 0.06, 0.05, C.base, 0, 1.2, -0.11, 0.2, 0, 0, 0.7),                                                      // sternum keel
      cyl(0.04, 0.1, C.joint, 0, 1.48, 0, 0, 0, 8),                                                                         // neck
      ...(LOW ? [] : [
        plate(0.13, 0.035, 0.15, C.panel, 0.15, 1.455, 0, 0, 0, -0.35), plate(0.13, 0.035, 0.15, C.panel, -0.15, 1.455, 0, 0, 0, 0.35), // trapezius plates
        ...[0, 1, 2, 3].flatMap(i => [box(0.085, 0.013, 0.14, C.metal, 0.15, 1.235 - i * 0.03, -0.01, 0, 0, -0.28), box(0.085, 0.013, 0.14, C.metal, -0.15, 1.235 - i * 0.03, -0.01, 0, 0, 0.28)]), // exposed ribs
        tube([0.13, 1.27, -0.07], [0.09, 1.14, -0.07], 0.018, C.muscle, 6), tube([-0.13, 1.27, -0.07], [-0.09, 1.14, -0.07], 0.018, C.muscle, 6),       // serratus bundles
        ...[[0.022, -0.02], [-0.022, -0.02], [0.03, 0.02], [-0.03, 0.02]].map(([x, z]) => tube([x * 1.4, 1.44, z], [x, 1.53, z * 0.6], 0.008, C.chrome, 5)), // neck cables
        box(0.12, 0.006, 0.012, C.accent, 0.1, 1.405, -0.148, -0.12, 0.2, 0.06), box(0.12, 0.006, 0.012, C.accent, -0.1, 1.405, -0.148, -0.12, -0.2, -0.06), // brass pec edges
        box(0.006, 0.12, 0.012, C.deep, 0.06, 1.32, -0.157, -0.12, 0.2), box(0.006, 0.12, 0.012, C.deep, -0.06, 1.32, -0.157, -0.12, -0.2)])], // panel seams
    shoulderR: pauldron(1),
    shoulderL: pauldron(-1),
    // angular helmet: crest, V brow over two slanted eye slits (in glowHead), cheek plates and a narrow vented chin
    head: [plate(0.16, 0.19, 0.2, C.base, 0, 1.675, 0.01, 0, 0, 0, 0.85, 2),
      plate(0.12, 0.1, 0.07, C.base, 0, 1.565, -0.06, -0.15, 0, 0, 0.55),                    // faceplate / chin, narrows down
      plate(0.034, 0.05, 0.22, C.panel, 0, 1.775, 0.0),                                        // crest
      plate(0.08, 0.04, 0.05, C.base, 0, 1.53, 0.0),                                           // jaw / neck collar
      ...(LOW ? [] : [
        plate(0.075, 0.026, 0.035, C.panel, 0.036, 1.67, -0.1, 0, 0, 0.28), plate(0.075, 0.026, 0.035, C.panel, -0.036, 1.67, -0.1, 0, 0, -0.28), // V brow
        plate(0.035, 0.07, 0.03, C.panel, 0, 1.725, -0.098),                                                                                   // forehead ridge
        plate(0.03, 0.1, 0.15, C.panel, 0.083, 1.62, -0.005, 0, 0, -0.12), plate(0.03, 0.1, 0.15, C.panel, -0.083, 1.62, -0.005, 0, 0, 0.12), // cheek plates
        cyl(0.028, 0.03, C.joint, 0.088, 1.66, 0.04, 0, Math.PI / 2, 10), cyl(0.028, 0.03, C.joint, -0.088, 1.66, 0.04, 0, Math.PI / 2, 10),   // ear actuators
        ...[-1, 0, 1].map(i => box(0.008, 0.04, 0.01, C.deep, i * 0.02, 1.56, -0.096, -0.15)),                                                // chin vents
        plate(0.12, 0.12, 0.05, C.deep, 0, 1.64, 0.11, -0.1)])],                                                                             // rear plate
    armR: arm(shR, elR, haR, 1),
    armL: arm(shL, elL, haL, -1),
    // compact foam-agent canister on the back, ribbed hose down to the right hip
    tank: [cyl(0.125, 0.4, C.metal, 0, 1.33, 0.25, 0, 0, 14), cyl(0.132, 0.03, C.deep, 0, 1.52, 0.25, 0, 0, 14), cyl(0.132, 0.03, C.deep, 0, 1.14, 0.25, 0, 0, 14),
      cyl(0.1, 0.035, C.deep, 0, 1.55, 0.25, 0, 0, 12), cyl(0.05, 0.03, C.chrome, 0, 1.58, 0.25, 0, 0, 10), cyl(0.09, 0.03, C.deep, 0, 1.115, 0.25, 0, 0, 12),
      plate(0.14, 0.3, 0.06, C.joint, 0, 1.3, 0.14),
      ...(LOW ? [] : [cyl(0.13, 0.016, C.deep, 0, 1.4, 0.25, 0, 0, 14), cyl(0.13, 0.016, C.deep, 0, 1.26, 0.25, 0, 0, 14),
        ...hose([[0.08, 1.11, 0.28], [0.16, 1.02, 0.23], [0.2, 0.97, 0.12], [0.19, 0.95, 0.02]], 0.02, C.joint, C.panel)])],
    launcher: [cyl(0.018, 0.4, C.deep, 0.12, 1.05, -0.05, 0.9, 0.5, 6), plate(0.075, 0.12, 0.5, C.deep, 0.12, 1.25, -0.42), plate(0.085, 0.085, 0.24, C.panel, 0.12, 1.26, -0.66),
      plate(0.05, 0.05, 0.2, C.base, 0.12, 1.33, -0.48), cyl(0.026, 0.12, C.metal, 0.12, 1.26, -0.82, Math.PI / 2), cyl(0.045, 0.15, C.metal, 0.12, 1.16, -0.36, Math.PI / 2, 0, 12),
      plate(0.04, 0.12, 0.06, C.deep, 0.12, 1.15, -0.22, 0.3)], // hose, body, shroud, top optic, muzzle, canister, grip
    leg: [...thigh, ...lower],
    legUpper: thigh,
    legLower: lower,
    poseArm: [joint(0.06, 0.12, C.joint, 0, -0.02, 0), plate(0.085, 0.36, 0.09, C.deep, 0, -0.22, 0, 0, 0, 0, 0.85), plate(0.03, 0.3, 0.09, C.panel, 0.045, -0.2, 0), joint(0.05, 0.1, C.joint, 0, -0.43, 0), plate(0.11, 0.32, 0.11, C.base, 0, -0.62, 0, 0, 0, 0, 0.75)], // straight arm from the shoulder joint
    poseFist: [plate(0.12, 0.12, 0.12, C.deep, 0, -0.84, 0)],
    glowHead: [box(0.048, 0.014, 0.012, glowC, 0.036, 1.648, -0.104, 0, 0, 0.22), box(0.048, 0.014, 0.012, glowC, -0.036, 1.648, -0.104, 0, 0, -0.22), // slanted eye slits
      box(0.008, 0.014, 0.12, glowC, 0.083, 1.69, 0.02), box(0.008, 0.014, 0.12, glowC, -0.083, 1.69, 0.02)],                                         // helmet side lines
    glowChest: [cyl(0.034, 0.012, glowC, 0, 1.335, -0.192, Math.PI / 2, 0, 6)],                                                    // hexagonal chest core
    // glowing team arm bands, pauldron edge strips, spine line
    glowShoulders: [band(shR, elR, 0.45, 0.056, 0.05, glowC), band(shL, elL, 0.45, 0.056, 0.05, glowC),
      ...(LOW ? [] : [box(0.012, 0.012, 0.17, glowC, 0.43, 1.31, 0, 0, 0, -0.95), box(0.012, 0.012, 0.17, glowC, -0.43, 1.31, 0, 0, 0, 0.95), box(0.012, 0.14, 0.012, glowC, 0, 0.98, 0.115)])],
    glowTank: [box(0.19, 0.03, 0.012, glowC, 0, 1.47, 0.38), box(0.19, 0.03, 0.012, glowC, 0, 1.2, 0.38),                                                  // back strips (team, seen from behind)
      box(0.012, 0.22, 0.07, 0xffd21f, 0.127, 1.33, 0.25), box(0.012, 0.22, 0.07, 0xffd21f, -0.127, 1.33, 0.25)],                                          // yellow foam sight windows
    glowLauncher: [cyl(0.047, 0.05, 0xffd21f, 0.12, 1.16, -0.36, Math.PI / 2, 0, 12), box(0.01, 0.015, 0.3, glowC, 0.162, 1.27, -0.45)], // canister window + side strip
  };
}
/** lod 1 = the far version: same silhouette, plain boxes (swapped in beyond ~18 m) */
export function robotGeo(mate: number, lod = 0): RobotGeo {
  const ck = mate + lod * 2;
  if (cache[ck]) return cache[ck]!;
  LOW = lod === 1; const L = partLists(mate); LOW = false;
  const body = mergeGeometries([...L.core, ...L.chest, ...L.shoulderR, ...L.shoulderL, ...L.head, ...L.armR, ...L.armL, ...L.tank, ...L.launcher]);
  const leg = mergeGeometries(L.leg);
  const glow = mergeGeometries([...L.glowHead, ...L.glowChest, ...L.glowShoulders, ...L.glowTank, ...L.glowLauncher]);
  return (cache[ck] = { body, leg, glow });
}
export function robotParts(mate: number): RobotParts {
  if (partCache[mate]) return partCache[mate]!;
  const L = partLists(mate) as Record<string, THREE.BufferGeometry[]>;
  const o: Record<string, THREE.BufferGeometry> = {};
  for (const k of Object.keys(L)) o[k] = mergeGeometries(L[k]);
  return (partCache[mate] = o as unknown as RobotParts);
}
export const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
/** robot paint/metal material. pbr: physically based (environment reflections, glossy metal vs satin paint from the
 *  vertex colour's 4th component); otherwise the cheap Lambert look (quality 'low'). A new instance per call (clone() would
 *  drop the shader hook). */
export function robotMaterial(pbr: boolean): THREE.MeshLambertMaterial | THREE.MeshStandardMaterial {
  if (!pbr) return new THREE.MeshLambertMaterial({ vertexColors: true });
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.45 });
  m.onBeforeCompile = robotShader;
  return m;
}
function robotShader(sh: { fragmentShader: string }) {
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness;\n#ifdef USE_COLOR_ALPHA\nroughnessFactor = mix(0.55, 0.16, vColor.a);\n#endif')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness;\n#ifdef USE_COLOR_ALPHA\nmetalnessFactor = mix(0.1, 0.9, vColor.a);\n#endif');
}

// ---------------------------------------------------------------- foam layout (player-local, facing -z)
type Blob = [number, number, number, number, number, number]; // x y z sx sy sz
/** five stack clusters: chest, left shoulder, right thigh, belly, launcher arm */
const STACKS: Blob[][] = [
  [[0.02, 1.22, -0.17, 0.13, 0.12, 0.1], [-0.08, 1.12, -0.15, 0.09, 0.08, 0.08], [0.1, 1.3, -0.14, 0.08, 0.07, 0.07]],
  [[-0.3, 1.4, -0.02, 0.12, 0.11, 0.13], [-0.33, 1.27, -0.07, 0.08, 0.08, 0.08], [-0.2, 1.44, 0.07, 0.08, 0.07, 0.08]],
  [[0.12, 0.62, -0.09, 0.11, 0.13, 0.1], [0.14, 0.48, -0.07, 0.08, 0.09, 0.08], [0.08, 0.73, -0.12, 0.08, 0.07, 0.07]],
  [[-0.1, 0.93, -0.13, 0.12, 0.1, 0.1], [-0.15, 0.81, -0.1, 0.08, 0.09, 0.08], [0.02, 0.99, -0.16, 0.08, 0.07, 0.07]],
  [[0.3, 1.15, -0.2, 0.11, 0.11, 0.12], [0.22, 1.24, -0.32, 0.09, 0.08, 0.09], [0.31, 1.04, -0.08, 0.08, 0.08, 0.08]],
];
const HEAD_BLOB: Blob = [0, 1.64, -0.04, 0.2, 0.19, 0.21];
/** the shell that grows over the whole body while the foam sets */
const SHELL: Blob[] = [
  [0, 1.2, 0, 0.36, 0.36, 0.3], [0, 0.9, 0, 0.27, 0.22, 0.24], [-0.12, 0.5, -0.01, 0.15, 0.4, 0.16], [0.12, 0.5, -0.01, 0.15, 0.4, 0.16],
  [0, 0.13, -0.03, 0.3, 0.16, 0.26], [0.3, 1.2, -0.14, 0.15, 0.27, 0.17], [-0.28, 1.27, -0.16, 0.15, 0.27, 0.18],
  [0, 1.63, 0, 0.18, 0.21, 0.2], [0, 1.36, 0.27, 0.21, 0.32, 0.2], [0.12, 1.24, -0.5, 0.1, 0.1, 0.3], [0, 1.45, -0.05, 0.3, 0.14, 0.22],
];
const PER = STACKS.length * 3 + 1 + SHELL.length;
/** how far foam swells beyond its base blob size (user: bigger, more visible expansion) */
const SWELL = 1.6;

export interface FoamView {
  /** packed foam byte from the snapshot + hardening/frozen ticks */ foam: number; ft: number;
  pop: number[]; // ms since each stack appeared (-1 absent)
  ev: number; evT: number; // stacks known from a hit event (shown before the snapshot catches up)
  head: boolean; // the current foam came from a headshot (head blob)
  seed: number; frozenPrev: boolean;
}
export function newFoamView(seed: number): FoamView { return { foam: 0, ft: 0, pop: [-1, -1, -1, -1, -1], ev: 0, evT: 0, head: false, seed, frozenPrev: false }; }

const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();

function hash(n: number) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }

export class FoamFx {
  blobs: THREE.InstancedMesh;
  private n = 0;
  // debris: robot chunks and foam shards flying out of an explosion or a break-out
  private debris: { pos: THREE.Vector3; rot: THREE.Euler; scl: THREE.Vector3; v: THREE.Vector3; r: THREE.Vector3; life: number; floor: number; s: number; kind: number }[] = [];
  private chunks: THREE.InstancedMesh;
  private static KIND = [new THREE.Color(0x3a4049), new THREE.Color(0x6f7782), new THREE.Color(0x8a3dff), new THREE.Color(0xffd21f)];
  private fire: { s: THREE.Sprite; life: number; max: number; grow: number }[] = [];
  private cores: THREE.Sprite[] = [];
  private light: THREE.PointLight | null = null;
  private ringPool: { m: THREE.Mesh; life: number }[] = [];
  time = 0;

  constructor(private scene: THREE.Scene, mobile: boolean, capacity = 16) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, emissive: 0x2a2a1a });
    this.blobs = new THREE.InstancedMesh(geo, mat, capacity * PER);
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.setColorAt(0, FOAM_WET); this.blobs.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.blobs.count = 0; this.blobs.frustumCulled = false; scene.add(this.blobs);
    // all flying chunks in one instanced draw call
    this.chunks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x111111 }), 72);
    this.chunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.chunks.setColorAt(0, FOAM_HARD); this.chunks.count = 0; this.chunks.frustumCulled = false; scene.add(this.chunks);
    for (let i = 0; i < 72; i++) this.debris.push({ pos: new THREE.Vector3(), rot: new THREE.Euler(), scl: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), life: 0, floor: 0, s: 1, kind: i % 4 });
    const fireTex = radialTex('rgba(255,240,200,1)', 'rgba(255,120,30,0)');
    for (let i = 0; i < 24; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: fireTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); s.visible = false; scene.add(s); this.fire.push({ s, life: 0, max: 1, grow: 1 }); }
    const coreTex = radialTex('rgba(215,160,255,1)', 'rgba(140,60,255,0)');
    for (let i = 0; i < capacity; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: coreTex, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, toneMapped: false })); s.visible = false; scene.add(s); this.cores.push(s); }
    const ringGeo = new THREE.RingGeometry(0.85, 1, 40); ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); m.visible = false; scene.add(m); this.ringPool.push({ m, life: 0 }); }
    if (!mobile) { this.light = new THREE.PointLight(0xff9040, 0, 14, 2); scene.add(this.light); }
  }

  /** call once per frame before add() */
  begin() { this.n = 0; for (const c of this.cores) c.visible = false; this.coreIdx = 0; }
  private coreIdx = 0;

  private put(g: THREE.Matrix4, b: Blob, scale: number, seed: number, color: THREE.Color, jitter = 0) {
    if (scale <= 0.01 || this.n >= this.blobs.instanceMatrix.count) return;
    scale *= SWELL;
    _e.set(hash(seed) * 6, hash(seed + 1) * 6, hash(seed + 2) * 6); _q.setFromEuler(_e);
    _p.set(b[0] + jitter * (hash(seed + this.time) - 0.5), b[1], b[2]);
    _s.set(b[3] * scale, b[4] * scale, b[5] * scale);
    _l.compose(_p, _q, _s); _m.multiplyMatrices(g, _l);
    this.blobs.setMatrixAt(this.n, _m); this.blobs.setColorAt(this.n, color); this.n++;
  }

  /** Add the foam of one robot (g = its world matrix). Returns the swell/pop envelope (for squash). */
  add(g: THREE.Matrix4, f: FoamView, frameMs: number, worldPos: THREE.Vector3) {
    const hard = (f.foam & PF_HARD) !== 0, frozen = (f.foam & PF_FROZEN) !== 0, ready = (f.foam & PF_READY) !== 0;
    let stacks = pfStacks(f.foam);
    if (f.evT > 0) { f.evT -= frameMs; stacks = Math.max(stacks, f.ev); }
    if (stacks === 0 && !hard && !frozen) f.head = false;
    for (let i = 0; i < FOAM_MAX; i++) {
      if (i < stacks) { if (f.pop[i] < 0) f.pop[i] = 0; else f.pop[i] += frameMs; } else f.pop[i] = -1;
    }
    // how far the foam has set: 0 = wet, 1 = rock hard
    const set = frozen ? 1 : hard ? Math.max(0, Math.min(1, 1 - f.ft / 60)) : 0;
    void ready; // set foam is steady (no blinking): it isn't a bomb, it only blows when shot
    _c.copy(FOAM_WET).lerp(FOAM_HARD, set);
    const col = _c.clone();
    for (let i = 0; i < FOAM_MAX; i++) {
      const t = f.pop[i]; if (t < 0) continue;
      // swell: 0 -> 1.35 overshoot -> 1 in ~0.3s, then grows a bit more while it sets
      const k = t < 120 ? (t / 120) * 1.35 : t < 300 ? 1.35 - 0.35 * ((t - 120) / 180) : 1;
      const s = k * (1 + 0.25 * set);
      for (let j = 0; j < 3; j++) this.put(g, STACKS[i][j], s, f.seed * 31 + i * 7 + j, col);
    }
    if (f.head && (stacks > 0 || hard || frozen)) this.put(g, HEAD_BLOB, Math.min(1, (f.pop[0] < 0 ? 300 : f.pop[0]) / 160) * (1 + 0.15 * set), f.seed * 13, col);
    if (set > 0) {
      const e = 1 - Math.pow(1 - set, 2.2);
      const jit = 0;
      for (let j = 0; j < SHELL.length; j++) this.put(g, SHELL[j], e * (0.92 + 0.12 * hash(f.seed + j)) * 0.78, f.seed * 17 + j + 50, col, jit);
    }
    if (frozen && !f.frozenPrev) this.thud(worldPos);
    f.frozenPrev = frozen;
  }

  end() {
    this.blobs.count = this.n;
    this.blobs.instanceMatrix.needsUpdate = true; if (this.blobs.instanceColor) this.blobs.instanceColor.needsUpdate = true;
  }

  private thud(p: THREE.Vector3) { this.ring(p, 0.6, 0.25, 0xb98cff); }
  private ring(p: THREE.Vector3, size: number, life: number, color: number) {
    const r = this.ringPool.reduce((a, b) => (a.life < b.life ? a : b));
    r.m.position.set(p.x, p.y + 0.05, p.z); r.m.scale.setScalar(size); r.m.visible = true; r.life = life; r.m.userData = { max: life, size };
    (r.m.material as THREE.MeshBasicMaterial).color.setHex(color);
  }

  private chunk(p: THREE.Vector3, matIdx: number, size: number, speed: number, up: number, life: number, floor: number) {
    let best = this.debris[0];
    for (let i = matIdx; i < this.debris.length; i += 4) { const d = this.debris[i]; if (d.life <= 0) { best = d; break; } if (d.life < best.life) best = d; }
    best.pos.copy(p).add(_p.set((Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.3)); best.rot.set(0, 0, 0);
    const a = Math.random() * Math.PI * 2, sp = speed * (0.4 + Math.random() * 0.8);
    best.v.set(Math.cos(a) * sp, up * (0.5 + Math.random()), Math.sin(a) * sp);
    best.r.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
    best.s = size * (0.6 + Math.random() * 0.8); best.scl.set(best.s, best.s * (0.5 + Math.random()), best.s * (0.7 + Math.random() * 0.6));
    best.life = life; best.floor = floor;
  }
  private flame(p: THREE.Vector3, size: number, life: number, grow: number, color = 0xffffff) {
    const f = this.fire.reduce((a, b) => (a.life < b.life ? a : b));
    f.s.position.copy(p); f.s.scale.setScalar(size); f.s.visible = true; f.life = f.max = life; f.grow = grow; f.s.material.color.setHex(color); f.s.material.rotation = Math.random() * 6;
  }

  /** the hardened robot detonates: fireball, shock ring, robot chunks + foam shards, light flash */
  explode(p: THREE.Vector3, floor: number) {
    const c = new THREE.Vector3(p.x, p.y + 1.0, p.z);
    this.flame(c, 1.2, 0.18, 22, 0xffffff);
    for (let i = 0; i < 6; i++) this.flame(c.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.2) * 0.9, (Math.random() - 0.5) * 0.8)), 0.8 + Math.random() * 0.6, 0.45 + Math.random() * 0.35, 3 + Math.random() * 2, i < 3 ? 0xffc070 : 0xff7a30);
    for (let i = 0; i < 2; i++) this.flame(c.clone().add(new THREE.Vector3(0, 0.6 + i * 0.4, 0)), 1.2, 1.1, 1.4, 0x6a625a); // smoke (dim)
    for (let i = 0; i < 12; i++) this.chunk(c, i % 2, 0.11, 6, 6, 2.6, floor);
    for (let i = 0; i < 14; i++) this.chunk(c, 2, 0.09, 7.5, 5, 2.2, floor);
    for (let i = 0; i < 4; i++) this.chunk(c, 3, 0.06, 5, 4, 1.4, floor);
    this.ring(new THREE.Vector3(p.x, floor, p.z), 0.4, 0.55, 0xffd9a0);
    if (this.light) { this.light.position.copy(c); this.light.intensity = 40; }
  }
  /** breaking out of set foam: chalky shards and dust, no fire */
  shatter(p: THREE.Vector3, floor: number) {
    const c = new THREE.Vector3(p.x, p.y + 0.9, p.z);
    for (let i = 0; i < 18; i++) this.chunk(c, 2, 0.1, 3.5, 3.5, 1.6, floor);
    for (let i = 0; i < 3; i++) this.flame(c.clone().add(new THREE.Vector3(0, (i - 1) * 0.5, 0)), 0.9, 0.5, 2.2, 0x3a3830);
    this.ring(new THREE.Vector3(p.x, floor, p.z), 0.4, 0.35, 0xb98cff);
  }

  update(frameMs: number) {
    const dt = frameMs / 1000; this.time += dt;
    let nc = 0;
    for (const d of this.debris) {
      if (d.life <= 0) continue;
      d.life -= dt; d.v.y -= 16 * dt;
      d.pos.addScaledVector(d.v, dt);
      if (d.pos.y < d.floor + d.s * 0.3) { d.pos.y = d.floor + d.s * 0.3; d.v.y *= -0.35; d.v.x *= 0.6; d.v.z *= 0.6; d.r.multiplyScalar(0.6); }
      d.rot.x += d.r.x * dt; d.rot.y += d.r.y * dt; d.rot.z += d.r.z * dt;
      if (d.life < 0.5) d.scl.multiplyScalar(Math.max(0, 1 - dt * 4));
      if (d.life <= 0) continue;
      _q.setFromEuler(d.rot); _m.compose(d.pos, _q, d.scl); this.chunks.setMatrixAt(nc, _m); this.chunks.setColorAt(nc, FoamFx.KIND[d.kind]); nc++;
    }
    this.chunks.count = nc; if (nc) { this.chunks.instanceMatrix.needsUpdate = true; this.chunks.instanceColor!.needsUpdate = true; }
    for (const f of this.fire) {
      if (f.life <= 0) continue;
      f.life -= dt; const k = Math.max(0, f.life / f.max);
      f.s.scale.multiplyScalar(1 + dt * f.grow); f.s.material.opacity = k * k;
      if (f.life <= 0) f.s.visible = false;
    }
    for (const r of this.ringPool) {
      if (r.life <= 0) continue;
      r.life -= dt; const k = 1 - r.life / r.m.userData.max;
      r.m.scale.setScalar(r.m.userData.size + k * 4.5); (r.m.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.8;
      if (r.life <= 0) r.m.visible = false;
    }
    if (this.light) this.light.intensity = Math.max(0, this.light.intensity - frameMs * 0.12);
  }
}

/** first-person foam: blobs on the launcher and sleeves, one cluster per stack */
export const VM_BLOBS: Blob[] = [
  [-0.06, -0.05, -0.22, 0.05, 0.045, 0.06], [0.04, -0.06, 0.16, 0.05, 0.05, 0.06], [0.01, 0.02, -0.28, 0.045, 0.04, 0.05],
  [0.03, 0.06, 0.02, 0.045, 0.035, 0.06], [-0.03, -0.03, -0.34, 0.05, 0.05, 0.05],
];
export function vmFoam(mesh: THREE.InstancedMesh, stacks: number, set: number, frozen: boolean, pops: number[], time: number) {
  let n = 0;
  _c.copy(FOAM_WET).lerp(FOAM_HARD, set); void frozen; void time;
  const count = set > 0 ? FOAM_MAX : stacks;
  for (let i = 0; i < count; i++) {
    const t = pops[i] ?? 400; const k = t < 120 ? (t / 120) * 1.35 : t < 300 ? 1.35 - 0.35 * ((t - 120) / 180) : 1;
    const b = VM_BLOBS[i]; const s = k * 1.4 * (1 + 0.6 * set);
    _e.set(i * 1.3, i * 2.1, i * 0.7); _q.setFromEuler(_e); _p.set(b[0], b[1], b[2]); _s.set(b[3] * s, b[4] * s, b[5] * s);
    _m.compose(_p, _q, _s); mesh.setMatrixAt(n, _m); mesh.setColorAt(n, _c); n++;
  }
  mesh.count = n; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------- wrecks (recoverable robot parts)
/** a pile of broken robot parts: shared geometry, one draw call per pile */
let scrapCache: THREE.BufferGeometry | null = null;
export function scrapGeo() {
  if (scrapCache) return scrapCache;
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const parts: THREE.BufferGeometry[] = [];
  const cols = [C.base, C.panel, C.deep, C.metal, 0x8a3dff, 0xffd21f];
  for (let i = 0; i < 14; i++) {
    const a = rnd() * 6.28, d = rnd() * 0.45, w = 0.08 + rnd() * 0.22;
    parts.push(box(w, 0.05 + rnd() * 0.16, 0.08 + rnd() * 0.2, cols[i % cols.length], Math.cos(a) * d, 0.06 + rnd() * 0.12, Math.sin(a) * d, rnd() * 2, rnd() * 3, rnd() * 2));
  }
  parts.push(box(0.17, 0.25, 0.22, C.base, 0.1, 0.12, -0.05, 0.4, 0.6, 1.2)); // a head lying on its side
  parts.push(box(0.03, 0.1, 0.02, 0xffffff, 0.1, 0.16, -0.17, 0.4, 0.6, 1.2));
  parts.push(cyl(0.12, 0.3, C.metal, -0.2, 0.12, 0.12, 1.4, 0.3, 10)); // dented foam tank
  return (scrapCache = mergeGeometries(parts));
}
export const RECYCLE = 0x3dffc0; // wreck gem colour (recover = rebuild): not a team or foam colour

/** team badge shown over a set (purple) robot: friend or foe at a glance */
export function teamBadge(mate: boolean) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d')!;
  g.fillStyle = mate ? '#2f7dff' : '#ff3b30'; g.strokeStyle = '#fff'; g.lineWidth = 5;
  g.beginPath(); g.moveTo(14, 6); g.lineTo(114, 6); g.quadraticCurveTo(122, 6, 122, 14); g.lineTo(122, 40); g.quadraticCurveTo(122, 48, 114, 48); g.lineTo(76, 48); g.lineTo(64, 60); g.lineTo(52, 48); g.lineTo(14, 48); g.quadraticCurveTo(6, 48, 6, 40); g.lineTo(6, 14); g.quadraticCurveTo(6, 6, 14, 6); g.fill(); g.stroke();
  g.fillStyle = '#fff'; g.font = '800 30px "Noto Sans KR", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(mate ? '아군' : '적', 64, 28);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false }));
  s.scale.set(0.9, 0.45, 1); s.center.set(0.5, 0); return s;
}

/** kamikaze drone (own design): low quad frame in the team colour, foam payload pod underneath, glowing nose eye */
export function droneGeo(mate: number) {
  const col = (g: THREE.BufferGeometry, c: number) => { const cc = new THREE.Color(c), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = cc.r; a[i * 3 + 1] = cc.g; a[i * 3 + 2] = cc.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, ry = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (ry) g.rotateY(ry); g.translate(x, y, z); parts.push(col(g, c)); };
  box(0.36, 0.12, 0.46, 0, 0.22, 0, 0x2a2f36);                 // fuselage
  box(0.3, 0.03, 0.36, 0, 0.295, 0, TEAM_PAINT[mate]);          // painted top plate
  for (const s of [-1, 1]) for (const t of [-1, 1]) { box(0.05, 0.04, 0.5, s * 0.17, 0.25, t * 0.17, 0x3a4048, s * t * Math.PI / 4); box(0.07, 0.07, 0.07, s * 0.34, 0.27, t * 0.34, 0x1c2026); }
  { const g = new THREE.SphereGeometry(0.12, 12, 8); g.scale(1, 0.75, 1.2); g.translate(0, 0.11, 0.02); parts.push(col(g, 0xffd21f)); } // foam payload
  const body = mergeGeometries(parts)!;
  const eye = new THREE.BoxGeometry(0.16, 0.04, 0.02); eye.translate(0, 0.23, -0.235);
  const strip = new THREE.BoxGeometry(0.32, 0.02, 0.02); strip.translate(0, 0.3, 0.19);
  const glow = col(mergeGeometries([eye, strip])!, TEAM[mate]);
  const rotor = new THREE.CylinderGeometry(0.15, 0.15, 0.008, 14); rotor.translate(0, 0.31, 0);
  return { body, glow, rotor };
}
