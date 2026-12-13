// Drop-in deployment (own design). Robot, 10s: the carrier flies over the arena, the bay powers up, the robot is
// assembled module by module (crane and wall arms deliver each part, sparks at every joint), a system check, a
// countdown, the hatch opens and it falls onto its landing spot. Drone, 4s: unfolds on a sled, slides over the
// hatch, drops and dives to the launch point. Purely visual: the server owns the timing (DEPLOY_TICKS) and picks
// the landing spot DEPLOY_PICK_TICKS before touchdown; the last frame is exactly the first-person view at the
// spawn and control returns the moment the server spawns the player. Built once, hidden when idle, and made only
// of programs the renderer already uses (vertex-coloured Lambert/Basic, sprites, one line material).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEPLOY_TICKS, DRONE_EYE, EYE_HEIGHT, TICK_MS } from '../shared/constants';
import { raycastMap } from '../shared/physics';
import { box, cyl, droneGeo, glowMat, robotParts, RobotParts } from './robot';
import { radialTex } from './textures';

export type DeployCue = 'clank' | 'power' | 'hatch' | 'drop' | 'retro' | 'spin' | 'weld' | 'lights' | 'count' | 'check' | 'impact';
export interface DeployPose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; done: boolean; }
export interface DeployHud { cap: string; sub: string; lines: string[]; count: string; }

const HULL = 0x56606b, HULL2 = 0x6c7681, RIB = 0x30363e, STRIPE = 0x1f5fcf, HAZ_Y = 0xe0b020, HAZ_K = 0x15171a;
/** robot timeline (s), fitted to the server's drop-in length: the tail (countdown, fall, hero landing) keeps its
 *  timing and the assembly takes whatever is left */
function robotTimeline(dur: number) {
  const land = dur - 1.2, drop = land - 1.2, hatch = drop - 0.35, ready = drop - 0.75, check = ready - 0.6;
  const inside = Math.min(1.4, dur * 0.125), assemble = inside + Math.min(0.8, dur * 0.0625);
  return { dur, inside, assemble, pscale: (check - 0.2 - assemble) / 3.7, check, ready, hatch, drop, chase: drop + 0.6, land, hold: land + 0.5, rise: land + 0.85, cut: dur - 0.06, H: 55 };
}
export const ROBOT_T = robotTimeline(DEPLOY_TICKS * TICK_MS / 1000);
/** drone timeline (s) */
export const DRONE_T = { dur: 4, slide: 0.8, hatch: 1.6, drop: 2.0, chase: 2.3, land: 3.5, H: 22, back: 12 };

const ss = (a: number, b: number, t: number) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
const ease = (a: number, b: number, t: number) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return 1 - (1 - x) ** 3; };
const lerpAng = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

type PartKey = 'legL' | 'legR' | 'core' | 'chest' | 'shoulderL' | 'shoulderR' | 'armL' | 'armR' | 'launcher' | 'tank' | 'head';
/** delivery: from (offset from the final pose) between t0 and t1; ceiling parts come down through the roof on the crane */
interface Part { key: PartKey; mesh: THREE.Object3D; from: [number, number, number]; t0: number; t1: number; ceil: boolean; c: THREE.Vector3; done: boolean; }

export class Deploy {
  readonly root = new THREE.Group();
  private carrier = new THREE.Group();
  private escorts: THREE.Group[] = [];
  private doorL = new THREE.Group(); private doorR = new THREE.Group();
  private strobe: THREE.MeshBasicMaterial; private ceilLight: THREE.MeshBasicMaterial; private engine: THREE.MeshBasicMaterial;
  private crane: THREE.Mesh; private wallArms: THREE.Mesh[] = []; private clamps: THREE.Mesh; private sled: THREE.Mesh;
  private robot = new THREE.Group(); private parts: Part[] = [];
  private assembled = new THREE.Group(); private pose = new THREE.Group(); private torso!: THREE.Group; private restArms = new THREE.Group();
  private armFist!: THREE.Group; private armUp!: THREE.Group; private slung!: THREE.Group; private legsPose!: { hip: THREE.Group; knee: THREE.Group }[];
  private glows: { m: THREE.Mesh; on: number }[] = [];
  private drone = new THREE.Group(); private rotors: THREE.Mesh[] = [];
  private flare: THREE.Sprite[] = []; private sparks: { s: THREE.Sprite; life: number }[] = [];
  private clouds: THREE.Sprite[] = [];
  private streaks: THREE.LineSegments; private streakPos: Float32Array;
  private t = 0; private cues = 0; private prevT = 0;
  private sx = 0; private sy = 0; private sz = 0; private yaw = 0; private isDrone = false; private spotKnown = false;
  private fx = 0; private fz = 0; private rx = 0; private rz = 0;
  active = false;
  onCue: ((c: DeployCue) => void) | null = null;

  constructor(scene: THREE.Scene, private renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    // ---- carrier (local frame: bay floor centre at the origin, nose toward -z like every model here)
    const g: THREE.BufferGeometry[] = [];
    const slab = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: number) => g.push(box(x1 - x0, y1 - y0, z1 - z0, c, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
    slab(-2.4, -1.5, -0.25, 0, -4.2, 4.2, HULL2); slab(1.5, 2.4, -0.25, 0, -4.2, 4.2, HULL2);   // floor around the hatch
    slab(-1.5, 1.5, -0.25, 0, -4.2, -1.5, HULL2); slab(-1.5, 1.5, -0.25, 0, 1.5, 4.2, HULL2);
    slab(-2.6, -2.4, -0.25, 3.4, -4.4, 4.4, HULL); slab(2.4, 2.6, -0.25, 3.4, -4.4, 4.4, HULL); // side walls
    slab(-2.6, 2.6, -0.25, 3.4, -4.4, -4.2, HULL); slab(-2.6, 2.6, -0.25, 3.4, 4.2, 4.4, HULL); // bulkheads
    slab(-2.6, -0.5, 3.4, 3.65, -4.4, 4.4, HULL); slab(0.5, 2.6, 3.4, 3.65, -4.4, 4.4, HULL);   // roof with the crane slot
    slab(-0.5, 0.5, 3.6, 3.65, -4.4, 4.4, RIB);
    for (let z = -3.6; z <= 3.7; z += 1.2) { slab(-2.4, -2.2, 0, 3.4, z - 0.1, z + 0.1, RIB); slab(2.2, 2.4, 0, 3.4, z - 0.1, z + 0.1, RIB); slab(-2.4, -0.5, 3.2, 3.4, z - 0.1, z + 0.1, RIB); slab(0.5, 2.4, 3.2, 3.4, z - 0.1, z + 0.1, RIB); }
    slab(-0.55, -0.45, 3.0, 3.4, -4.2, 4.2, RIB); slab(0.45, 0.55, 3.0, 3.4, -4.2, 4.2, RIB);   // crane rails
    for (let i = 0; i < 12; i++) { const a = -1.5 + i * 0.25; slab(a, a + 0.25, 0, 0.012, -1.62, -1.5, i % 2 ? HAZ_K : HAZ_Y); slab(a, a + 0.25, 0, 0.012, 1.5, 1.62, i % 2 ? HAZ_Y : HAZ_K); } // hazard edge
    for (let i = 0; i < 12; i++) { const a = -1.5 + i * 0.25; slab(-1.62, -1.5, 0, 0.012, a, a + 0.25, i % 2 ? HAZ_K : HAZ_Y); slab(1.5, 1.62, 0, 0.012, a, a + 0.25, i % 2 ? HAZ_Y : HAZ_K); }
    // parts racks along the walls, tool cabinets, cable runs
    for (const s of [-1, 1]) {
      slab(s * 2.2 - 0.3, s * 2.2 + 0.3, 0, 0.12, 1.4, 3.2, RIB); slab(s * 2.2 - 0.3, s * 2.2 + 0.3, 0.9, 0.98, 1.4, 3.2, RIB); // rear racks (legs)
      slab(s * 2.2 - 0.3, s * 2.2 + 0.3, 0.75, 0.83, -2.6, -0.8, RIB);                                                    // front racks (arms)
      g.push(box(0.5, 0.9, 0.5, HULL2, s * 2.0, 0.45, -3.5), box(0.08, 0.08, 7.8, RIB, s * 2.15, 2.6, 0), box(0.08, 0.08, 7.8, RIB, s * 2.15, 2.45, 0));
    }
    slab(-0.6, 0.6, 0, 0.6, 3.4, 4.2, RIB); slab(-0.6, 0.6, 0.6, 0.64, 3.4, 4.2, HULL2);       // rear bench (tank)
    // outside: nose, tail, wings, engine pods, team stripe
    g.push(box(4.2, 2.6, 3, HULL, 0, 1.5, -5.8, -0.18), box(2.6, 1.4, 1.6, HULL2, 0, 1.1, -7.6, -0.3), box(2.2, 0.5, 1.2, 0x1b2a3a, 0, 2.3, -6.4, -0.5));
    g.push(box(4.4, 2.6, 2.6, HULL, 0, 1.7, 5.6, 0.12), box(0.25, 2.2, 2.2, HULL2, 0, 3.9, 6.2, -0.35));
    g.push(box(0.25, 1.6, 1.8, HULL2, 1.6, 3.4, 6.3, -0.3, 0, -0.35), box(0.25, 1.6, 1.8, HULL2, -1.6, 3.4, 6.3, -0.3, 0, 0.35));
    g.push(box(4.4, 0.22, 3.2, HULL2, 4.6, 1.6, 0.6), box(4.4, 0.22, 3.2, HULL2, -4.6, 1.6, 0.6));
    for (const s of [-1, 1]) {
      g.push(cyl(0.85, 5.2, HULL, s * 6.4, 1.6, 0.6, Math.PI / 2, 0, 14), cyl(0.95, 0.5, RIB, s * 6.4, 1.6, -2.0, Math.PI / 2, 0, 14));
      g.push(box(0.05, 0.5, 8.6, STRIPE, s * 2.63, 2.4, 0), box(1.2, 0.05, 2.2, STRIPE, s * 4.6, 1.72, 0.6));
    }
    slab(-2.6, -1.5, -0.4, -0.25, -4.4, 4.4, RIB); slab(1.5, 2.6, -0.4, -0.25, -4.4, 4.4, RIB); slab(-1.5, 1.5, -0.4, -0.25, -4.4, -1.5, RIB); slab(-1.5, 1.5, -0.4, -0.25, 1.5, 4.4, RIB); // belly (open over the hatch)
    const hullGeo = mergeGeometries(g);
    this.carrier.add(new THREE.Mesh(hullGeo, mat));
    // lights: red warning strips (strobe), ceiling panels (power-on), engine exhausts
    const unlit = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.strobe = unlit(); this.ceilLight = unlit(); this.engine = unlit();
    this.carrier.add(new THREE.Mesh(mergeGeometries([
      box(0.04, 0.08, 7.8, 0xff3020, -2.18, 2.9, 0), box(0.04, 0.08, 7.8, 0xff3020, 2.18, 2.9, 0),
      box(3.0, 0.03, 0.05, 0xffa020, 0, 0.02, -1.66), box(3.0, 0.03, 0.05, 0xffa020, 0, 0.02, 1.66),
      box(0.5, 0.1, 0.04, 0xff3020, 0, 3.0, -4.18),
    ]), this.strobe));
    const panels: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) { const z = -3.3 + i * 1.32; panels.push(box(0.8, 0.03, 1.0, 0xc8dcf0, -1.3, 3.19, z), box(0.8, 0.03, 1.0, 0xc8dcf0, 1.3, 3.19, z)); }
    this.carrier.add(new THREE.Mesh(mergeGeometries(panels), this.ceilLight));
    const eng = mergeGeometries([cyl(0.7, 0.05, 0x7fc8ff, 6.4, 1.6, 3.22, Math.PI / 2, 0, 14), cyl(0.7, 0.05, 0x7fc8ff, -6.4, 1.6, 3.22, Math.PI / 2, 0, 14), box(0.5, 0.1, 0.04, 0x30ff70, 0, 2.7, -4.18)]);
    this.carrier.add(new THREE.Mesh(eng, this.engine));
    // escort carriers in formation (same geometry), seen in the opening shot and while falling
    for (const o of [[-22, 5, 16], [19, -4, 26]]) { const e = new THREE.Group(); e.add(new THREE.Mesh(hullGeo, mat), new THREE.Mesh(eng, this.engine)); e.userData.off = o; this.escorts.push(e); this.root.add(e); }
    // hatch doors hinge on the outer edges and swing down
    const door = box(1.5, 0.18, 3.0, HULL2, 0, -0.09, 0);
    const dl = new THREE.Mesh(door, mat); dl.position.x = 0.75; this.doorL.add(dl); this.doorL.position.set(-1.5, 0, 0);
    const dr = new THREE.Mesh(door, mat); dr.position.x = -0.75; this.doorR.add(dr); this.doorR.position.set(1.5, 0, 0);
    this.carrier.add(this.doorL, this.doorR);
    // assembly rig: ceiling crane (unit height, scaled), two wall arms (unit length along x), floor clamps, drone sled
    this.crane = new THREE.Mesh(mergeGeometries([box(0.16, 1, 0.16, RIB, 0, 0.5, 0), box(0.5, 0.08, 0.3, HAZ_Y, 0, 0, 0)]), mat); this.carrier.add(this.crane);
    for (let i = 0; i < 2; i++) { const a = new THREE.Mesh(mergeGeometries([box(1, 0.09, 0.09, RIB, 0.5, 0, 0), box(0.12, 0.16, 0.16, HAZ_Y, 1, 0, 0)]), mat); a.visible = false; this.carrier.add(a); this.wallArms.push(a); }
    this.clamps = new THREE.Mesh(mergeGeometries([box(0.12, 0.25, 0.4, HAZ_Y, -0.32, 0.12, 0), box(0.12, 0.25, 0.4, HAZ_Y, 0.32, 0.12, 0), box(1.0, 0.06, 0.6, RIB, 0, 0.03, 0)]), mat);
    this.carrier.add(this.clamps);
    this.sled = new THREE.Mesh(mergeGeometries([box(0.9, 0.08, 0.9, RIB, 0, 0.04, 0), box(0.1, 0.12, 0.9, HAZ_Y, -0.45, 0.1, 0), box(0.1, 0.12, 0.9, HAZ_Y, 0.45, 0.1, 0)]), mat);
    this.carrier.add(this.sled);
    // ---- my robot in modules (my team's paint); each part's geometry sits at its final robot-local position
    const P: RobotParts = robotParts(1);
    const add = (key: PartKey, geo: THREE.BufferGeometry, from: [number, number, number], t0: number, t1: number, ceil = false, pos?: [number, number, number]) => {
      const m = new THREE.Mesh(geo, mat); const holder = new THREE.Group(); holder.add(m); if (pos) m.position.set(...pos);
      geo.computeBoundingBox(); const c = new THREE.Vector3(); geo.boundingBox!.getCenter(c); if (pos) c.add(new THREE.Vector3(...pos));
      this.robot.add(holder); this.parts.push({ key, mesh: holder, from, t0, t1, ceil, c, done: false });
    };
    const A = ROBOT_T.assemble, S = ROBOT_T.pscale;
    add('legL', P.leg, [-1.95, 0.25, 2.3], A + 0.0 * S, A + 0.5 * S, false, [-0.1, 0.8, 0]);
    add('legR', P.leg, [1.95, 0.25, 2.3], A + 0.25 * S, A + 0.75 * S, false, [0.1, 0.8, 0]);
    add('core', P.core, [0, 2.4, 0], A + 0.7 * S, A + 1.15 * S, true);
    add('chest', P.chest, [0, 2.3, 0], A + 1.15 * S, A + 1.6 * S, true);
    add('shoulderL', P.shoulderL, [-1.8, 0.1, 0.2], A + 1.6 * S, A + 1.95 * S);
    add('shoulderR', P.shoulderR, [1.8, 0.1, 0.2], A + 1.75 * S, A + 2.1 * S);
    add('armR', P.armR, [1.85, -0.35, -1.7], A + 2.1 * S, A + 2.45 * S);
    add('armL', P.armL, [-1.85, -0.35, -1.4], A + 2.25 * S, A + 2.6 * S);
    add('launcher', P.launcher, [1.75, -0.4, -1.2], A + 2.45 * S, A + 2.85 * S);
    add('tank', P.tank, [0, -0.55, 3.0], A + 2.75 * S, A + 3.1 * S);
    add('head', P.head, [0, 2.2, 0], A + 3.05 * S, A + 3.4 * S, true);
    const glow = (geo: THREE.BufferGeometry, on: number) => { const m = new THREE.Mesh(geo, glowMat); this.robot.add(m); this.glows.push({ m, on }); };
    glow(P.glowTank, A + 3.15 * S); glow(P.glowHead, A + 3.45 * S); glow(P.glowChest, A + 3.55 * S); glow(P.glowShoulders, A + 3.62 * S); glow(P.glowLauncher, A + 3.66 * S);
    // landing model (same parts, jointed): hips/knees, a torso that leans, straight arms for the hero landing
    this.assembled.add(...this.robot.children); this.robot.add(this.assembled, this.pose);
    const T = new THREE.Group(); T.position.y = 0.8; const inner = new THREE.Group(); inner.position.y = -0.8; T.add(inner); this.pose.add(T); this.torso = T;
    for (const geo of [P.core, P.chest, P.shoulderL, P.shoulderR, P.head, P.tank]) inner.add(new THREE.Mesh(geo, mat));
    for (const geo of [P.glowHead, P.glowChest, P.glowShoulders, P.glowTank]) inner.add(new THREE.Mesh(geo, glowMat));
    this.restArms.add(new THREE.Mesh(P.armR, mat), new THREE.Mesh(P.armL, mat), new THREE.Mesh(P.launcher, mat), new THREE.Mesh(P.glowLauncher, glowMat)); inner.add(this.restArms);
    const mkArm = (x: number) => { const g = new THREE.Group(); g.position.set(x, 1.38, 0); g.add(new THREE.Mesh(P.poseArm, mat), new THREE.Mesh(P.poseFist, mat)); g.visible = false; inner.add(g); return g; };
    this.armFist = mkArm(0.33); this.armUp = mkArm(-0.33);
    { // both hands are busy: the launcher is slung across the back
      const lg = new THREE.Group(); const lm = new THREE.Mesh(P.launcher, mat), lw = new THREE.Mesh(P.glowLauncher, glowMat);
      lm.position.set(-0.12, -1.2, 0.5); lw.position.copy(lm.position); lg.add(lm, lw); lg.position.set(0, 1.2, 0.42); lg.rotation.set(0, Math.PI / 2, 0.55); lg.visible = false; inner.add(lg); this.slung = lg;
    }
    const mkLeg = (x: number) => { const hip = new THREE.Group(); hip.position.set(x, 0.8, 0); hip.add(new THREE.Mesh(P.legUpper, mat)); const knee = new THREE.Group(); knee.position.y = -0.39; const low = new THREE.Mesh(P.legLower, mat); low.position.y = 0.39; knee.add(low); hip.add(knee); this.pose.add(hip); return { hip, knee }; };
    this.legsPose = [mkLeg(-0.1), mkLeg(0.1)];
    this.pose.visible = false;
    const tex = radialTex('rgba(255,220,150,1)', 'rgba(255,120,40,0)');
    const addSprite = (parent: THREE.Object3D) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); parent.add(s); return s; };
    for (let i = 0; i < 2; i++) { const s = addSprite(this.robot); s.scale.set(0.5, 1.1, 1); s.position.set(i ? 0.1 : -0.1, -0.15, 0); this.flare.push(s); }
    for (let i = 0; i < 5; i++) { const s = addSprite(this.carrier); s.visible = false; this.sparks.push({ s, life: 0 }); }
    // ---- drone variant
    const dgeo = droneGeo(1);
    this.drone.add(new THREE.Mesh(dgeo.body, mat), new THREE.Mesh(dgeo.glow, glowMat));
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0xcfd8e3, transparent: true, opacity: 0.35, depthWrite: false });
    for (const [x, z] of [[-0.34, -0.34], [0.34, -0.34], [-0.34, 0.34], [0.34, 0.34]]) { const r = new THREE.Mesh(dgeo.rotor, rotorMat); r.position.set(x, 0, z); this.drone.add(r); this.rotors.push(r); }
    // ---- clouds to punch through, wind streaks around the camera while falling
    const ctex = radialTex('rgba(255,255,255,0.85)', 'rgba(255,255,255,0)');
    for (let i = 0; i < 12; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ctex, transparent: true, depthWrite: false, opacity: 0.55 })); this.clouds.push(s); this.root.add(s); }
    const N = 36; this.streakPos = new Float32Array(N * 6);
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3));
    this.streaks = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
    this.streaks.frustumCulled = false;
    this.root.add(this.carrier, this.robot, this.drone, this.streaks);
    scene.add(this.root);
    // compile the few programs this adds now, not at the first respawn
    try { this.renderer.compile(scene, camera); } catch { /* ignore */ }
    this.root.visible = false;
  }

  /** start. yaw = facing after landing; (x, y, z) = the spot, or a provisional one until setSpot. t0 = seconds already elapsed. */
  start(x: number, y: number, z: number, yaw: number, drone: boolean, t0: number, spotKnown: boolean) {
    this.yaw = yaw; this.isDrone = drone;
    this.fx = -Math.sin(yaw); this.fz = -Math.cos(yaw); this.rx = Math.cos(yaw); this.rz = -Math.sin(yaw);
    this.t = this.prevT = Math.max(0, t0); this.cues = 0; this.active = true; this.root.visible = true;
    this.robot.visible = !drone; this.drone.visible = drone; this.sled.visible = drone; this.clamps.visible = !drone;
    for (const p of this.parts) p.done = this.t > p.t1;
    this.carrier.rotation.set(0, yaw, 0); for (const e of this.escorts) e.rotation.set(0, yaw, 0);
    this.spotKnown = false; this.setSpot(x, y, z); this.spotKnown = spotKnown;
  }
  /** the server picked the landing spot (arrives while inside the closed bay, so moving the carrier is invisible) */
  setSpot(x: number, y: number, z: number) {
    if (this.spotKnown && x === this.sx && y === this.sy && z === this.sz) return;
    this.sx = x; this.sy = y; this.sz = z; this.spotKnown = true;
    const H = this.isDrone ? DRONE_T.H : ROBOT_T.H;
    this.clouds.forEach((c, i) => {
      if (i < 6) { const a = i * 2.4 + this.yaw, r = 2.5 + (i % 3) * 2.2; c.position.set(x + Math.cos(a) * r, y + H * (0.45 + (i % 4) * 0.08), z + Math.sin(a) * r); c.scale.setScalar(9 + (i % 3) * 4); }
      else { const k = i - 6, s = k % 2 ? 9 : -7; c.position.set(x - this.fx * (40 - k * 8) + this.rx * s, y + H - 1 + (k % 3), z - this.fz * (40 - k * 8) + this.rz * s); c.scale.setScalar(14 + (k % 3) * 5); } // along the approach
    });
    for (let i = 0; i < this.streakPos.length; i += 6) this.seedStreak(i, x, y + H, z, true);
  }
  stop() { this.active = false; this.root.visible = false; }
  get spot() { return { x: this.sx, y: this.sy, z: this.sz }; }
  get time() { return this.t; }

  /** caption / countdown / system-check lines for the overlay */
  hud(): DeployHud {
    const t = this.t;
    if (this.isDrone) {
      const D = DRONE_T;
      if (t < D.hatch) return { cap: '드론 사출 준비', sub: 'LAUNCH PREP', lines: [], count: '' };
      return { cap: '사출!', sub: 'LAUNCH', lines: [], count: '' };
    }
    const R = ROBOT_T;
    if (t < R.inside) return { cap: '강하 수송선', sub: 'CARRIER · ALT 600', lines: [], count: '' };
    if (t < R.check) { const n = this.parts.filter(p => t >= p.t1).length; return { cap: '기체 조립', sub: `ASSEMBLY ${Math.round(100 * n / this.parts.length)}%`, lines: [], count: '' }; }
    if (t < R.ready) {
      const all = ['장갑 · 정상', '폼 발사기 · 정상', '폼 탱크 · 100%', '원격 링크 · 연결'];
      return { cap: '시스템 점검', sub: 'SYSTEM CHECK', lines: all.slice(0, 1 + Math.min(3, Math.floor((t - R.check) / (R.ready - R.check) * 4))), count: '' };
    }
    if (t < R.drop) return { cap: '강하 준비', sub: 'STAND BY', lines: [], count: String(Math.max(1, 3 - Math.floor((t - R.ready) / ((R.drop - R.ready) / 3)))) };
    return { cap: '강하!', sub: 'DROP', lines: [], count: '' };
  }

  private seedStreak(i: number, cx: number, cy: number, cz: number, anyY: boolean) {
    const a = Math.random() * Math.PI * 2, r = 0.8 + Math.random() * 4, y = cy + (anyY ? (Math.random() - 0.5) * 12 : -6 - Math.random() * 4);
    const p = this.streakPos; p[i] = p[i + 3] = cx + Math.cos(a) * r; p[i + 2] = p[i + 5] = cz + Math.sin(a) * r; p[i + 1] = y; p[i + 4] = y + 1.2 + Math.random() * 1.5;
  }
  /** a sound cue, once, only if its moment was actually reached in this run (a late start skips old cues silently) */
  private cue(n: number, at: number, c: DeployCue) {
    if (this.t < at || this.cues & (1 << n)) return;
    this.cues |= 1 << n; if (this.prevT < at + 0.25) this.onCue?.(c);
  }

  /** advance and return the camera pose (world). Holds the final first-person pose once finished. */
  update(dtMs: number): DeployPose {
    this.prevT = this.t;
    const hold = this.isDrone ? DRONE_T.hatch - 0.05 : ROBOT_T.hatch - 0.05; // no spot yet (packet loss): keep the doors shut
    this.t += dtMs / 1000; if (!this.spotKnown && this.t > hold) this.t = Math.max(this.prevT, hold);
    for (const sp of this.sparks) { if (sp.life <= 0) continue; sp.life -= dtMs; sp.s.visible = sp.life > 0; const k = 0.15 + Math.random() * 0.25; sp.s.scale.set(k, k, 1); }
    return this.isDrone ? this.updateDrone(dtMs) : this.updateRobot(dtMs);
  }

  private look(cx: number, cy: number, cz: number, tx: number, ty: number, tz: number) {
    const lx = tx - cx, ly = ty - cy, lz = tz - cz;
    return { yaw: Math.atan2(-lx, -lz), pitch: Math.atan2(ly, Math.hypot(lx, lz)) };
  }
  /** keep a chase camera out of walls/crates near the ground */
  private clampCam(tx: number, ty: number, tz: number, cx: number, cy: number, cz: number) {
    if (cy > this.sy + 7) return [cx, cy, cz];
    const dx = cx - tx, dy = cy - ty, dz = cz - tz, len = Math.hypot(dx, dy, dz); if (len < 1e-4) return [cx, cy, cz];
    const free = raycastMap([tx, ty, tz], [dx / len, dy / len, dz / len], len);
    const k = Math.max(0.05, Math.min(len, free - 0.25)) / len;
    return [tx + dx * k, ty + dy * k, tz + dz * k];
  }
  private carrierAt(t: number, H: number, back: number, release: number) {
    // flies forward over the drop point; exactly above it (minus `back`) at the release
    const v = 9, d = (t - release) * v - back;
    this.carrier.position.set(this.sx + this.fx * d, this.sy + H, this.sz + this.fz * d);
    for (const e of this.escorts) { const o = e.userData.off as number[]; const w = this.local(o[0], o[1], o[2]); e.position.set(w[0], w[1], w[2]); }
  }
  private local(x: number, y: number, z: number) { // carrier-local -> world
    const c = this.carrier.position, cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    return [c.x + x * cs + z * sn, c.y + y, c.z - x * sn + z * cs];
  }
  private doors(open: number) { this.doorL.rotation.z = -open * 1.9; this.doorR.rotation.z = open * 1.9; }
  private moveStreaks(cx: number, cy: number, cz: number, speed: number, dt: number, show: number) {
    (this.streaks.material as THREE.LineBasicMaterial).opacity = 0.35 * show;
    this.streaks.visible = show > 0.02; if (!this.streaks.visible) return;
    const p = this.streakPos, rise = speed * 0.55 * dt;
    for (let i = 0; i < p.length; i += 6) {
      p[i + 1] += rise; p[i + 4] += rise;
      if (p[i + 1] > cy + 6 || Math.hypot(p[i] - cx, p[i + 2] - cz) > 7) this.seedStreak(i, cx, cy, cz, false);
    }
    (this.streaks.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
  private spark(x: number, y: number, z: number) {
    const sp = this.sparks.find(q => q.life <= 0) ?? this.sparks[0];
    sp.s.position.set(x, y, z); sp.life = 160; sp.s.visible = true;
  }
  /** wall arm from (x0,y0,z0) on the wall to the part it carries (bay-local) */
  private arm(i: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const a = this.wallArms[i]; a.visible = true;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.max(0.05, Math.hypot(dx, dy, dz));
    a.position.set(x0, y0, z0); a.scale.set(len, 1, 1);
    a.rotation.set(0, Math.atan2(-dz, dx), Math.asin(Math.max(-1, Math.min(1, dy / len))), 'YZX');
  }
  private finish(cx: number, cy: number, cz: number, lk: { yaw: number; pitch: number }, k2: number, eyeY: number) {
    cx += (this.sx - cx) * k2; cy += (this.sy + eyeY - cy) * k2; cz += (this.sz - cz) * k2;
    return { x: cx, y: cy, z: cz, yaw: lerpAng(lk.yaw, this.yaw, k2), pitch: lk.pitch * (1 - k2) };
  }

  private hipDrop = 0;
  /** superhero landing (w = 0 standing .. 1 full pose): right knee down with the shin flat behind, left foot planted
   *  forward, torso leaning in, right fist on the ground, left arm (with the launcher) raised back for balance */
  private heroPose(w: number, armsOut: boolean) {
    const [L, Rg] = this.legsPose;
    this.hipDrop = 0.38 * w;
    L.hip.rotation.set(1.35 * w, 0, 0.08 * w); L.knee.rotation.x = -1.35 * w;     // left: thigh forward, shin straight down (foot planted)
    Rg.hip.rotation.set(-0.15 * w, 0, -0.05 * w); Rg.knee.rotation.x = -1.4 * w;  // right: thigh down, shin flat behind (knee on the ground)
    this.torso.rotation.set(-0.75 * w, 0.22 * w, -0.05 * w);
    this.restArms.visible = !armsOut; this.armFist.visible = this.armUp.visible = this.slung.visible = armsOut;
    this.armFist.rotation.set(1.25, 0, 0.12);                                         // fist planted on the ground, ahead of the knee
    this.armUp.rotation.set(-2.05, 0, -0.6);                                          // raised up and back for balance
  }

  private updateRobot(dtMs: number): DeployPose {
    const R = ROBOT_T, t = Math.min(this.t, R.dur), dt = dtMs / 1000;
    this.cue(0, R.inside, 'lights'); this.cue(1, R.ready, 'count'); this.cue(2, R.ready + 0.33, 'count'); this.cue(3, R.ready + 0.66, 'count');
    this.cue(4, R.hatch, 'hatch'); this.cue(5, R.drop, 'drop'); this.cue(6, R.land - 0.16, 'retro'); this.cue(9, R.land, 'impact'); this.cue(7, R.check - 0.3, 'power'); this.cue(8, R.check, 'check');
    this.carrierAt(t, R.H, 0, R.drop);
    // bay: ceiling panels switch on (with a flicker), red strobe from the countdown, doors at the hatch time
    this.ceilLight.color.setScalar(t < R.inside ? 0 : Math.min(1, (t - R.inside) / 0.5) * (Math.random() < 0.08 && t < R.inside + 0.6 ? 0.3 : 1));
    const open = ss(R.hatch, R.drop - 0.05, t); this.doors(open);
    this.strobe.color.setScalar(t >= R.ready ? (Math.sin(t * 22) > 0 ? 1.4 : 0.25) : 0.5);
    this.engine.color.setScalar(0.8 + Math.random() * 0.4);
    // assembly: each module travels from its rack (or down through the roof) to its place; sparks + clank on contact
    let craneOn = false, arms = 0;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      const e = ease(p.t0, p.t1, t), u = Math.max(0, Math.min(1, (t - p.t0) / (p.t1 - p.t0)));
      const lift = p.ceil ? 0 : Math.sin(u * Math.PI) * 0.35;
      const ox = p.from[0] * (1 - e), oy = p.from[1] * (1 - e) + lift, oz = p.from[2] * (1 - e);
      p.mesh.position.set(ox, oy, oz);
      p.mesh.visible = !p.ceil || t > p.t0 - 0.05;
      if (t >= p.t1 && !p.done) { p.done = true; if (t < p.t1 + 0.3) { this.onCue?.(i % 3 === 2 ? 'weld' : 'clank'); this.spark(p.c.x, p.c.y, p.c.z); } }
      if (t < R.drop && t > p.t0 - 0.15 && t < p.t1 + 0.12) {
        const cx = p.c.x + ox, cy = p.c.y + oy, cz = p.c.z + oz;
        if (p.ceil) { craneOn = true; const top = cy + 0.12; this.crane.position.set(cx, top, cz); this.crane.scale.set(1, Math.max(0.05, 3.4 - top), 1); }
        else if (arms < 2) { const side = Math.abs(p.from[0]) > 0.5; this.arm(arms++, side ? Math.sign(p.from[0]) * 2.2 : cx, cy + 0.15, side ? cz : Math.sign(p.from[2]) * 4.2, cx, cy, cz); }
      }
    }
    this.crane.visible = craneOn; for (let i = arms; i < 2; i++) this.wallArms[i].visible = false;
    for (const g of this.glows) g.m.visible = t > g.on && !(t > g.on + 0.05 && t < g.on + 0.1);
    this.clamps.scale.set(1 + ss(R.hatch - 0.2, R.hatch, t) * 1.6, 1, 1);
    // the fall: straight down onto the landing spot, a short retro burst just before touchdown
    let rxp: number, ryp: number, rzp: number, vy = 0;
    if (t < R.drop) { [rxp, ryp, rzp] = this.local(0, 0, 0); }
    else {
      const u = Math.min(1, (t - R.drop) / (R.land - R.drop));
      const f = u < 0.85 ? 0.95 * (u / 0.85) ** 2 : 0.95 + 0.05 * (1 - (1 - (u - 0.85) / 0.15) ** 2);
      rxp = this.sx; rzp = this.sz; ryp = this.sy + R.H * (1 - f);
      vy = u < 0.85 ? R.H * 0.95 * 2 * u / 0.85 / 0.85 / (R.land - R.drop) : 6;
    }
    const fall = ss(R.drop, R.drop + 0.15, t) * (1 - ss(R.land - 0.1, R.land, t));
    this.robot.position.set(rxp, ryp, rzp);
    this.robot.scale.set(1, 1, 1);
    this.robot.rotation.set(fall * 0.22, this.yaw, 0, 'YXZ');
    this.assembled.visible = t < R.drop; this.pose.visible = t >= R.drop;
    this.heroPose(t < R.land ? 0.25 * ss(R.land - 0.35, R.land, t) // tuck before touchdown
      : t < R.hold ? Math.min(1.08, 0.25 + (t - R.land) / 0.09 * 0.83) - Math.max(0, Math.min(0.08, (t - R.land - 0.09) * 0.7)) // slam, small overshoot, settle
        : 1 - ss(R.hold, R.rise, t), t >= R.land && t < R.hold + (R.rise - R.hold) * 0.5); // rise; arms back halfway up
    if (t >= R.land) this.robot.position.y = this.sy - this.hipDrop;
    const burn = t > R.land - 0.18 && t < R.land + 0.02;
    for (const s of this.flare) { s.visible = burn; s.scale.set(0.45 + Math.random() * 0.15, 1.1 + Math.random() * 0.5, 1); }
    for (const e of this.escorts) e.visible = t < R.inside || t > R.drop;
    // ---- shots
    let cam: number[], lk: { yaw: number; pitch: number };
    const L = (x: number, y: number, z: number) => this.local(x, y, z);
    const at = (c: number[], x: number, y: number, z: number) => { const q = L(x, y, z); return this.look(c[0], c[1], c[2], q[0], q[1], q[2]); };
    if (t < R.inside) { // 1. outside: the carrier and its escorts over the clouds
      const k = ss(0, R.inside, t); cam = L(15 - 6 * k, 3.5 - 2 * k, -15 + 7 * k); lk = at(cam, 0, 1.4, 0);
    } else if (t < R.assemble) { // 2. inside: the bay powers up
      const k = ss(R.inside, R.assemble, t); cam = L(1.5, 2.7 - 0.3 * k, -3.7 + 0.4 * k); lk = at(cam, 0, 0.7, 1.2);
    } else if (t < R.check) { // 3. slow orbit around the assembly
      const k = ss(R.assemble, R.check, t), a = 0.75 - k * 2.9, r = 1.95;
      cam = L(Math.sin(a) * r, 1.75 - 0.3 * k, -Math.cos(a) * r * 1.25); lk = at(cam, 0, 0.9 + 0.45 * k, 0);
    } else if (t < R.ready) { // 4. close on the visor during the system check
      const k = ss(R.check, R.ready, t); cam = L(0.22 + 0.25 * k, 1.66 - 0.1 * k, -0.72 - 0.6 * k); lk = at(cam, 0, 1.6, 0);
    } else if (t < R.drop) { // 5. low wide angle: countdown, strobes, the hatch opens
      const k = ss(R.ready, R.drop, t); cam = L(-1.55, 0.5 + 0.2 * k, -2.85 + 0.2 * k); lk = at(cam, 0, 1.0 - 0.3 * open, 0);
    } else { // 6. under the belly as it drops out, then chase it down
      const under = L(3.2, -6, -3.5);
      const off = [-this.fx * 2.7 + this.rx * 0.9, 1.5, -this.fz * 2.7 + this.rz * 0.9];
      const chase = this.clampCam(rxp, ryp + 1.2, rzp, rxp + off[0], ryp + off[1], rzp + off[2]);
      const k1 = ss(R.drop + 0.45, R.chase, t);
      cam = [under[0] + (chase[0] - under[0]) * k1, under[1] + (chase[1] - under[1]) * k1, under[2] + (chase[2] - under[2]) * k1];
      const u = Math.max(0, Math.min(1, (t - R.drop) / (R.land - R.drop)));
      const a = this.look(cam[0], cam[1], cam[2], rxp, ryp + 1, rzp);
      const b = this.look(cam[0], cam[1], cam[2], rxp + this.fx * 2, ryp + 0.9 - 4 * (1 - u), rzp + this.fz * 2);
      lk = { yaw: lerpAng(a.yaw, b.yaw, k1), pitch: a.pitch + (b.pitch - a.pitch) * k1 };
    }
    // 7. hero landing: the camera swings round to the front-right, low, while it lands and holds the pose
    if (t >= R.land) {
      const k = ss(R.land, R.land + 0.3, t), push = ss(R.hold, R.cut, t) * 0.5;
      const hx = this.sx + this.rx * (2.2 - push) + this.fx * (0.6 - push * 0.2), hy = this.sy + 0.7 + push * 0.4, hz = this.sz + this.rz * (2.2 - push) + this.fz * (0.6 - push * 0.2);
      const hc = this.clampCam(this.sx, this.sy + 0.8, this.sz, hx, hy, hz);
      cam = [cam[0] + (hc[0] - cam[0]) * k, cam[1] + (hc[1] - cam[1]) * k, cam[2] + (hc[2] - cam[2]) * k];
      const hl = this.look(cam[0], cam[1], cam[2], this.sx + this.fx * 0.15, this.sy + 0.55 + push * 0.5, this.sz + this.fz * 0.15);
      lk = { yaw: lerpAng(lk.yaw, hl.yaw, k), pitch: lk.pitch + (hl.pitch - lk.pitch) * k };
    }
    // 8. cut to the first-person view at the spawn
    const k2 = t >= R.cut ? 1 : 0;
    const f = this.finish(cam[0], cam[1], cam[2], lk, k2, EYE_HEIGHT);
    this.robot.visible = k2 < 1;
    this.moveStreaks(f.x, f.y, f.z, vy, dt, fall);
    const roll = Math.sin(t * 9) * 0.02 * fall;
    return { ...f, roll: roll * (1 - k2), done: this.t >= R.dur };
  }

  private updateDrone(dtMs: number): DeployPose {
    const D = DRONE_T, t = Math.min(this.t, D.dur), dt = dtMs / 1000;
    this.cue(0, 0, 'lights'); this.cue(1, D.slide, 'spin'); this.cue(2, D.hatch, 'hatch'); this.cue(3, D.drop, 'drop');
    this.carrierAt(t, D.H, D.back, D.drop);
    this.ceilLight.color.setScalar(Math.min(1, t / 0.3));
    const open = ss(D.hatch, D.drop - 0.05, t); this.doors(open);
    this.strobe.color.setScalar(t >= D.hatch - 0.4 ? (Math.sin(t * 22) > 0 ? 1.4 : 0.25) : 0.5);
    this.engine.color.setScalar(0.8 + Math.random() * 0.4);
    this.crane.visible = false; for (const a of this.wallArms) a.visible = false;
    for (const e of this.escorts) e.visible = t > D.drop;
    // sled: brings the drone from the rear bench over the hatch; arms unfold, rotors spin up
    const slideZ = 3.0 * (1 - ss(D.slide, D.hatch - 0.15, t));
    this.sled.visible = t < D.drop; this.sled.position.set(0, 0, slideZ);
    const unfold = ss(0.15, D.slide, t);
    for (const r of this.rotors) { r.scale.setScalar(0.2 + 0.8 * unfold); r.rotation.y += dtMs * (0.004 + ss(D.slide, D.hatch, t) * 0.06); }
    const [p0x, p0y, p0z] = this.local(0, 0.12, slideZ);
    let x: number, y: number, z: number, tilt = 0;
    if (t < D.drop) { x = p0x; y = p0y; z = p0z; }
    else { // drop, then a powered dive along a curve to the launch point
      const u = ss(D.drop, D.land, t), a = 1 - u, b = u;
      const [ax, ay, az] = this.local(0, -6, 0);
      x = a * a * ax + 2 * a * b * ax + b * b * this.sx; z = a * a * az + 2 * a * b * az + b * b * this.sz;
      y = a * a * ay + 2 * a * b * (ay - 2) + b * b * this.sy; y = Math.min(y, p0y);
      tilt = 0.5 * Math.sin(u * Math.PI);
    }
    this.drone.position.set(x, y, z); this.drone.rotation.set(tilt, this.yaw, 0, 'YXZ');
    let cam: number[], lk: { yaw: number; pitch: number };
    if (t < D.drop) {
      const k = ss(0, D.drop, t); cam = this.local(0.9 - 0.3 * k, 1.0 - 0.2 * k, -1.6 + 0.2 * k);
      lk = this.look(cam[0], cam[1], cam[2], x, y + 0.2, z);
    } else {
      const under = this.local(2.5, -4, -2.5);
      const chase = this.clampCam(x, y + 0.4, z, x - this.fx * 1.9, y + 0.8, z - this.fz * 1.9);
      const k1 = ss(D.drop + 0.1, D.chase + 0.3, t);
      cam = [under[0] + (chase[0] - under[0]) * k1, under[1] + (chase[1] - under[1]) * k1, under[2] + (chase[2] - under[2]) * k1];
      const a = this.look(cam[0], cam[1], cam[2], x, y + 0.2, z), b = this.look(cam[0], cam[1], cam[2], x + this.fx * 3, y - 1, z + this.fz * 3);
      lk = { yaw: lerpAng(a.yaw, b.yaw, k1), pitch: a.pitch + (b.pitch - a.pitch) * k1 };
    }
    const k2 = ss(D.land, D.dur, t);
    const f = this.finish(cam[0], cam[1], cam[2], lk, k2, DRONE_EYE);
    this.drone.visible = k2 < 0.6;
    this.moveStreaks(f.x, f.y, f.z, 14, dt, ss(D.drop, D.chase, t) * (1 - k2));
    return { ...f, roll: 0, done: this.t >= D.dur };
  }
}
