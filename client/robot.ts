// Remote-operated combat robot (original design: tall, slim, dark gunmetal with glowing team strips and a
// foam-agent tank on the back) + the sticky-foam visuals: blobs that swell per hit, a hardening shell,
// the detonation and the break-out. Everything is pooled/instanced: no allocations per hit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FOAM_MAX } from '../shared/constants';
import { PF_FROZEN, PF_HARD, PF_READY, pfStacks } from '../shared/protocol';
import { radialTex } from './textures';

export const FOAM_WET = new THREE.Color(0xffd21f);   // fresh chemical foam: yellow
export const FOAM_HARD = new THREE.Color(0x8a3dff);  // set foam: purple (immobilized, one more hit blows it)
const FOAM_HOT = new THREE.Color(0xd9a6ff);          // primed to blow: bright violet pulse

// ---------------------------------------------------------------- robot model
function colored(geo: THREE.BufferGeometry, color: number) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const col = new THREE.Color(color); const n = g.attributes.position.count; const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}
export function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d); if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz))); g.translate(x, y, z); return colored(g, color);
}
export function cyl(r: number, h: number, color: number, x: number, y: number, z: number, rx = 0, rz = 0, seg = 10) {
  const g = new THREE.CylinderGeometry(r, r, h, seg); if (rx || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz))); g.translate(x, y, z); return colored(g, color);
}

const C = { base: 0x3a4049, panel: 0x5b626d, deep: 0x1c1f24, metal: 0x6f7782, joint: 0x2a2e34 };
const TEAM = [0xff3b30, 0x3d9bff];        // glow strips: enemy red, my team blue
const TEAM_PAINT = [0xb3261e, 0x1f5fcf];  // armour plates painted in the team colour: red vs blue at a glance

export interface RobotGeo { body: THREE.BufferGeometry; leg: THREE.BufferGeometry; glow: THREE.BufferGeometry; }
/** the robot split into the modules it is assembled from (same boxes as the merged model, in robot-local positions) */
export interface RobotParts { core: THREE.BufferGeometry; chest: THREE.BufferGeometry; shoulderL: THREE.BufferGeometry; shoulderR: THREE.BufferGeometry; head: THREE.BufferGeometry; armR: THREE.BufferGeometry; armL: THREE.BufferGeometry; tank: THREE.BufferGeometry; launcher: THREE.BufferGeometry;
  glowHead: THREE.BufferGeometry; glowChest: THREE.BufferGeometry; glowShoulders: THREE.BufferGeometry; glowTank: THREE.BufferGeometry; glowLauncher: THREE.BufferGeometry; leg: THREE.BufferGeometry; legUpper: THREE.BufferGeometry; legLower: THREE.BufferGeometry; poseArm: THREE.BufferGeometry; poseFist: THREE.BufferGeometry; }
const cache: (RobotGeo | null)[] = [null, null];
const partCache: (RobotParts | null)[] = [null, null];
function partLists(mate: number) {
  const paint = TEAM_PAINT[mate], glowC = TEAM[mate];
  return {
    core: [box(0.34, 0.13, 0.22, C.deep, 0, 0.86, 0), box(0.15, 0.16, 0.13, C.joint, 0, 0.99, 0.01), box(0.3, 0.12, 0.2, C.base, 0, 1.08, -0.01)], // pelvis, spine, abdomen
    chest: [box(0.46, 0.25, 0.27, paint, 0, 1.27, 0), box(0.38, 0.17, 0.05, paint, 0, 1.29, -0.15, -0.12), box(0.2, 0.06, 0.05, paint, 0, 1.17, -0.14), cyl(0.05, 0.1, C.joint, 0, 1.46, 0)], // chest (team colour), plate, team plate, neck
    shoulderR: [box(0.17, 0.12, 0.24, paint, 0.31, 1.38, 0, 0, 0, -0.25)],
    shoulderL: [box(0.17, 0.12, 0.24, paint, -0.31, 1.38, 0, 0, 0, 0.25)],
    head: [box(0.19, 0.24, 0.27, paint, 0, 1.62, 0.01), box(0.15, 0.15, 0.06, C.deep, 0, 1.6, -0.135), box(0.05, 0.06, 0.3, C.panel, 0, 1.76, 0.02), cyl(0.008, 0.16, C.metal, 0.08, 1.82, 0.08)], // narrow long head, face plate, crest, antenna
    armR: [box(0.1, 0.42, 0.11, C.base, 0.3, 1.18, -0.12, 1.1), box(0.08, 0.08, 0.09, C.deep, 0.22, 1.2, -0.33)],
    armL: [box(0.1, 0.46, 0.11, C.base, -0.26, 1.25, -0.25, 1.25), box(0.08, 0.08, 0.09, C.deep, -0.08, 1.25, -0.48)],
    tank: [cyl(0.13, 0.34, C.metal, 0, 1.22, 0.25, 0, 0, 14), cyl(0.137, 0.035, C.deep, 0, 1.4, 0.25, 0, 0, 14), cyl(0.137, 0.035, C.deep, 0, 1.04, 0.25, 0, 0, 14), box(0.12, 0.2, 0.08, C.joint, 0, 1.22, 0.12)], // foam-agent tank on the back
    launcher: [cyl(0.018, 0.4, C.deep, 0.12, 1.05, -0.05, 0.9, 0.5, 6), box(0.07, 0.11, 0.62, C.deep, 0.12, 1.25, -0.45), box(0.05, 0.05, 0.2, C.panel, 0.12, 1.31, -0.5),
      cyl(0.03, 0.12, C.metal, 0.12, 1.25, -0.8, Math.PI / 2), cyl(0.045, 0.15, C.metal, 0.12, 1.16, -0.36, Math.PI / 2, 0, 10)], // hose + foam launcher
    leg: [
      box(0.13, 0.36, 0.15, paint, 0, -0.18, 0),                 // thigh (team colour)
      box(0.03, 0.22, 0.01, paint, 0, -0.18, -0.08),             // team stripe
      box(0.14, 0.08, 0.16, C.panel, 0, -0.39, -0.01),           // knee
      box(0.1, 0.34, 0.12, C.base, 0, -0.57, 0.02),              // shin
      box(0.06, 0.2, 0.05, C.joint, 0, -0.55, 0.09),             // calf piston
      box(0.14, 0.07, 0.27, C.deep, 0, -0.765, -0.04),           // foot
    ],
    legUpper: [box(0.13, 0.36, 0.15, paint, 0, -0.18, 0), box(0.03, 0.22, 0.01, paint, 0, -0.18, -0.08)], // thigh + stripe (pivot: hip)
    legLower: [box(0.14, 0.08, 0.16, C.panel, 0, -0.39, -0.01), box(0.1, 0.34, 0.12, C.base, 0, -0.57, 0.02), box(0.06, 0.2, 0.05, C.joint, 0, -0.55, 0.09), box(0.14, 0.07, 0.27, C.deep, 0, -0.765, -0.04)], // knee..foot (hip-relative)
    poseArm: [box(0.12, 0.12, 0.12, C.joint, 0, -0.02, 0), box(0.1, 0.36, 0.11, C.base, 0, -0.22, 0), box(0.09, 0.08, 0.1, C.joint, 0, -0.43, 0), box(0.09, 0.32, 0.1, C.base, 0, -0.62, 0)], // straight arm from the shoulder joint
    poseFist: [box(0.13, 0.12, 0.13, C.deep, 0, -0.84, 0)],
    glowHead: [box(0.13, 0.028, 0.02, glowC, 0, 1.645, -0.168), box(0.012, 0.028, 0.2, glowC, 0.1, 1.66, 0.01), box(0.012, 0.028, 0.2, glowC, -0.1, 1.66, 0.01)], // visor slit + head side lines
    glowChest: [box(0.03, 0.17, 0.012, glowC, 0.13, 1.28, -0.178, -0.12), box(0.03, 0.17, 0.012, glowC, -0.13, 1.28, -0.178, -0.12)],
    glowShoulders: [box(0.16, 0.025, 0.012, glowC, 0.31, 1.38, -0.125), box(0.16, 0.025, 0.012, glowC, -0.31, 1.38, -0.125)],
    glowTank: [box(0.3, 0.05, 0.012, glowC, 0, 1.33, 0.385), box(0.3, 0.05, 0.012, glowC, 0, 1.1, 0.385), cyl(0.134, 0.05, 0xffd21f, 0, 1.22, 0.25, 0, 0, 14)], // back of the tank + yellow foam window
    glowLauncher: [cyl(0.047, 0.05, 0xffd21f, 0.12, 1.16, -0.36, Math.PI / 2, 0, 10)], // launcher canister window
  };
}
/** mate = 1 for my team (blue), 0 for enemies (red). Geometry is shared by every robot of that side. */
export function robotGeo(mate: number): RobotGeo {
  if (cache[mate]) return cache[mate]!;
  const L = partLists(mate);
  const body = mergeGeometries([...L.core, ...L.chest, ...L.shoulderR, ...L.shoulderL, ...L.head, ...L.armR, ...L.armL, ...L.tank, ...L.launcher]);
  const leg = mergeGeometries(L.leg);
  const glow = mergeGeometries([...L.glowHead, ...L.glowChest, ...L.glowShoulders, ...L.glowTank, ...L.glowLauncher]);
  return (cache[mate] = { body, leg, glow });
}
export function robotParts(mate: number): RobotParts {
  if (partCache[mate]) return partCache[mate]!;
  const L = partLists(mate) as Record<string, THREE.BufferGeometry[]>;
  const o: Record<string, THREE.BufferGeometry> = {};
  for (const k of Object.keys(L)) o[k] = mergeGeometries(L[k]);
  return (partCache[mate] = o as unknown as RobotParts);
}
export const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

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
  [0, 1.63, 0, 0.18, 0.21, 0.2], [0, 1.22, 0.27, 0.2, 0.26, 0.18], [0.12, 1.24, -0.5, 0.1, 0.1, 0.3], [0, 1.45, -0.05, 0.3, 0.14, 0.22],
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
  parts.push(box(0.19, 0.2, 0.24, C.base, 0.1, 0.12, -0.05, 0.4, 0.6, 1.2)); // a head lying on its side
  parts.push(box(0.13, 0.028, 0.02, 0xffffff, 0.1, 0.16, -0.18, 0.4, 0.6, 1.2));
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
