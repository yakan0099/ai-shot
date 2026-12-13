// Drop-in deployment (own design): the robot is assembled in the bay of a carrier flying high over the arena,
// the floor hatch opens and it falls straight onto its landing spot. Drones get a short launch variant
// (spin up, drop through the hatch, dive to the launch point). Purely visual: it plays inside the respawn wait
// (the server picks the landing spot DEPLOY_TICKS early), the last frame is exactly the first-person view at
// the spawn, and control returns the moment the server spawns the player. Everything is built once and
// reuses the renderer's existing shader programs (vertex-coloured Lambert / Basic), so no hitch at first use.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DRONE_EYE, EYE_HEIGHT } from '../shared/constants';
import { raycastMap } from '../shared/physics';
import { box, cyl, droneGeo, glowMat, robotGeo } from './robot';
import { radialTex } from './textures';

export type DeployCue = 'clank' | 'power' | 'hatch' | 'drop' | 'retro' | 'spin';
export interface DeployPose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; done: boolean; }

const HULL = 0x56606b, HULL2 = 0x6c7681, RIB = 0x30363e, STRIPE = 0x1f5fcf, HAZ_Y = 0xe0b020, HAZ_K = 0x15171a;
const ROBOT = { dur: 1.6, assembleEnd: 0.55, hatch: 0.48, drop: 0.62, chase: 0.82, land: 1.42, H: 30 };
const DRONE = { dur: 1.0, hatch: 0.18, drop: 0.3, chase: 0.45, land: 0.84, H: 16, back: 9 };

const ss = (a: number, b: number, t: number) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
const lerpAng = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

export class Deploy {
  readonly root = new THREE.Group();
  private carrier = new THREE.Group();
  private doorL = new THREE.Group(); private doorR = new THREE.Group();
  private lights: THREE.MeshBasicMaterial;
  private arm: THREE.Mesh; private clamps: THREE.Mesh;
  private robot = new THREE.Group(); private body: THREE.Group; private legL: THREE.Mesh; private legR: THREE.Mesh; private rglow: THREE.Mesh;
  private drone = new THREE.Group(); private rotors: THREE.Mesh[] = [];
  private flare: THREE.Sprite[] = [];
  private clouds: THREE.Sprite[] = [];
  private streaks: THREE.LineSegments; private streakPos: Float32Array;
  private t = 0; private cues = 0;
  private sx = 0; private sy = 0; private sz = 0; private yaw = 0; private isDrone = false;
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
    slab(-2.6, 2.6, 3.4, 3.65, -4.4, 4.4, HULL);                                                   // roof
    for (let z = -3.6; z <= 3.7; z += 1.2) { slab(-2.4, -2.2, 0, 3.4, z - 0.1, z + 0.1, RIB); slab(2.2, 2.4, 0, 3.4, z - 0.1, z + 0.1, RIB); slab(-2.4, 2.4, 3.2, 3.4, z - 0.1, z + 0.1, RIB); }
    slab(-0.25, 0.25, 3.05, 3.2, -4.2, 4.2, RIB);                                                  // gantry rail
    for (let i = 0; i < 12; i++) { const a = -1.5 + i * 0.25; slab(a, a + 0.25, 0, 0.012, -1.62, -1.5, i % 2 ? HAZ_K : HAZ_Y); slab(a, a + 0.25, 0, 0.012, 1.5, 1.62, i % 2 ? HAZ_Y : HAZ_K); } // hazard edge
    for (let i = 0; i < 12; i++) { const a = -1.5 + i * 0.25; slab(-1.62, -1.5, 0, 0.012, a, a + 0.25, i % 2 ? HAZ_K : HAZ_Y); slab(1.5, 1.62, 0, 0.012, a, a + 0.25, i % 2 ? HAZ_Y : HAZ_K); }
    slab(-2.2, -1.9, 0, 1.6, 2.6, 3.8, RIB); slab(1.9, 2.2, 0, 1.6, 2.6, 3.8, RIB);               // racks of spare parts
    g.push(box(0.5, 0.9, 0.5, HULL2, -2.0, 0.45, -3.4), box(0.5, 0.9, 0.5, HULL2, 2.0, 0.45, -3.4));
    // outside: nose, tail, wings, engine pods, team stripe (seen while falling away from it)
    g.push(box(4.2, 2.6, 3, HULL, 0, 1.5, -5.8, -0.18), box(2.6, 1.4, 1.6, HULL2, 0, 1.1, -7.6, -0.3));
    g.push(box(4.4, 2.6, 2.6, HULL, 0, 1.7, 5.6, 0.12), box(0.25, 2.2, 2.2, HULL2, 0, 3.9, 6.2, -0.35));
    g.push(box(0.25, 1.6, 1.8, HULL2, 1.6, 3.4, 6.3, -0.3, 0, -0.35), box(0.25, 1.6, 1.8, HULL2, -1.6, 3.4, 6.3, -0.3, 0, 0.35));
    g.push(box(4.4, 0.22, 3.2, HULL2, 4.6, 1.6, 0.6), box(4.4, 0.22, 3.2, HULL2, -4.6, 1.6, 0.6));
    for (const s of [-1, 1]) {
      g.push(cyl(0.85, 5.2, HULL, s * 6.4, 1.6, 0.6, Math.PI / 2, 0, 14), cyl(0.95, 0.5, RIB, s * 6.4, 1.6, -2.0, Math.PI / 2, 0, 14));
      g.push(box(0.05, 0.5, 8.6, STRIPE, s * 2.63, 2.4, 0));
    }
    slab(-2.6, -1.5, -0.4, -0.25, -4.4, 4.4, RIB); slab(1.5, 2.6, -0.4, -0.25, -4.4, 4.4, RIB); slab(-1.5, 1.5, -0.4, -0.25, -4.4, -1.5, RIB); slab(-1.5, 1.5, -0.4, -0.25, 1.5, 4.4, RIB); // belly (open over the hatch)
    const hull = new THREE.Mesh(mergeGeometries(g), mat); this.carrier.add(hull);
    // lights: warning strips along the bay + engine exhausts (one unlit mesh, pulsed through its colour)
    const lg = mergeGeometries([
      box(0.04, 0.08, 7.8, 0xff3020, -2.18, 2.9, 0), box(0.04, 0.08, 7.8, 0xff3020, 2.18, 2.9, 0),
      box(3.0, 0.03, 0.05, 0xffa020, 0, 0.02, -1.66), box(3.0, 0.03, 0.05, 0xffa020, 0, 0.02, 1.66),
      box(0.9, 0.03, 6.8, 0x9fb4c8, -1.2, 3.19, 0), box(0.9, 0.03, 6.8, 0x9fb4c8, 1.2, 3.19, 0), // ceiling light panels
      box(0.5, 0.1, 0.04, 0xff3020, 0, 3.0, -4.18), box(0.5, 0.1, 0.04, 0x30ff70, 0, 2.7, -4.18),
      cyl(0.7, 0.05, 0x7fc8ff, 6.4, 1.6, 3.22, Math.PI / 2, 0, 14), cyl(0.7, 0.05, 0x7fc8ff, -6.4, 1.6, 3.22, Math.PI / 2, 0, 14),
    ]);
    this.lights = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.carrier.add(new THREE.Mesh(lg, this.lights));
    // hatch doors hinge on the outer edges and swing down
    const door = box(1.5, 0.18, 3.0, HULL2, 0, -0.09, 0);
    const dl = new THREE.Mesh(door, mat); dl.position.x = 0.75; this.doorL.add(dl); this.doorL.position.set(-1.5, 0, 0);
    const dr = new THREE.Mesh(door, mat); dr.position.x = -0.75; this.doorR.add(dr); this.doorR.position.set(1.5, 0, 0);
    this.carrier.add(this.doorL, this.doorR);
    // assembly rig: ceiling arm that lowers the torso, floor clamps that hold the legs
    this.arm = new THREE.Mesh(mergeGeometries([box(0.18, 1.6, 0.18, RIB, 0, 0.8, 0), box(0.7, 0.1, 0.34, HULL2, 0, 0, 0)]), mat);
    this.clamps = new THREE.Mesh(mergeGeometries([box(0.12, 0.25, 0.4, HAZ_Y, -0.32, 0.12, 0), box(0.12, 0.25, 0.4, HAZ_Y, 0.32, 0.12, 0)]), mat);
    this.carrier.add(this.arm, this.clamps);
    // ---- my robot (my team's paint), split into parts for the assembly
    const rg = robotGeo(1);
    this.body = new THREE.Group(); this.body.add(new THREE.Mesh(rg.body, mat)); this.rglow = new THREE.Mesh(rg.glow, glowMat); this.body.add(this.rglow);
    this.legL = new THREE.Mesh(rg.leg, mat); this.legR = new THREE.Mesh(rg.leg, mat);
    this.robot.add(this.body, this.legL, this.legR);
    const tex = radialTex('rgba(255,220,150,1)', 'rgba(255,120,40,0)');
    for (let i = 0; i < 2; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); s.scale.set(0.5, 1.1, 1); s.position.set(i ? 0.1 : -0.1, -0.15, 0); this.robot.add(s); this.flare.push(s); }
    // ---- drone variant
    const dgeo = droneGeo(1);
    this.drone.add(new THREE.Mesh(dgeo.body, mat), new THREE.Mesh(dgeo.glow, glowMat));
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0xcfd8e3, transparent: true, opacity: 0.35, depthWrite: false });
    for (const [x, z] of [[-0.34, -0.34], [0.34, -0.34], [-0.34, 0.34], [0.34, 0.34]]) { const r = new THREE.Mesh(dgeo.rotor, rotorMat); r.position.set(x, 0, z); this.drone.add(r); this.rotors.push(r); }
    // ---- cloud layer to punch through, and wind streaks around the camera while falling
    const ctex = radialTex('rgba(255,255,255,0.85)', 'rgba(255,255,255,0)');
    for (let i = 0; i < 7; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ctex, transparent: true, depthWrite: false, opacity: 0.55 })); this.clouds.push(s); this.root.add(s); }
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

  /** start (or restart) toward a landing spot. t0 = seconds already elapsed (joined late in the wait). */
  start(x: number, y: number, z: number, yaw: number, drone: boolean, t0: number) {
    this.sx = x; this.sy = y; this.sz = z; this.yaw = yaw; this.isDrone = drone;
    this.fx = -Math.sin(yaw); this.fz = -Math.cos(yaw); this.rx = Math.cos(yaw); this.rz = -Math.sin(yaw);
    this.t = Math.max(0, t0); this.cues = 0; this.active = true; this.root.visible = true;
    this.robot.visible = !drone; this.drone.visible = drone;
    this.carrier.rotation.set(0, yaw, 0);
    // clouds scattered around the fall line
    const H = drone ? DRONE.H : ROBOT.H;
    this.clouds.forEach((c, i) => { const a = i * 2.4 + yaw, r = 2.5 + (i % 3) * 2.2; c.position.set(x + Math.cos(a) * r, y + H * (0.45 + (i % 4) * 0.08), z + Math.sin(a) * r); c.scale.setScalar(9 + (i % 3) * 4); });
    for (let i = 0; i < this.streakPos.length; i += 6) this.seedStreak(i, x, y + H, z, true);
  }
  stop() { this.active = false; this.root.visible = false; }
  get duration() { return this.isDrone ? DRONE.dur : ROBOT.dur; }

  private seedStreak(i: number, cx: number, cy: number, cz: number, anyY: boolean) {
    const a = Math.random() * Math.PI * 2, r = 0.8 + Math.random() * 4, y = cy + (anyY ? (Math.random() - 0.5) * 12 : -6 - Math.random() * 4);
    const p = this.streakPos; p[i] = p[i + 3] = cx + Math.cos(a) * r; p[i + 2] = p[i + 5] = cz + Math.sin(a) * r; p[i + 1] = y; p[i + 4] = y + 1.2 + Math.random() * 1.5;
  }
  private cue(n: number, at: number, c: DeployCue) { if (this.t >= at && !(this.cues & (1 << n))) { this.cues |= 1 << n; this.onCue?.(c); } }

  /** advance and return the camera pose (world). Holds the final first-person pose once finished. */
  update(dtMs: number): DeployPose {
    this.t += dtMs / 1000;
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
  }
  private bayToWorld(x: number, y: number, z: number) { // carrier-local -> world
    const c = this.carrier.position, cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    return [c.x + x * cs + z * sn, c.y + y, c.z - x * sn + z * cs];
  }
  private lightsPulse(t: number, open: number) {
    const k = open > 0 ? (Math.sin(t * 40) > 0 ? 1.4 : 0.35) : 0.75 + 0.25 * Math.sin(t * 18);
    this.lights.color.setScalar(k);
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

  private updateRobot(dtMs: number): DeployPose {
    const R = ROBOT, t = Math.min(this.t, R.dur), dt = dtMs / 1000;
    this.cue(0, 0.17, 'clank'); this.cue(1, 0.33, 'clank'); this.cue(2, 0.4, 'power'); this.cue(3, R.hatch, 'hatch'); this.cue(4, R.drop, 'drop'); this.cue(5, R.land - 0.14, 'retro');
    this.carrierAt(t, R.H, 0, R.drop);
    const open = ss(R.hatch, R.drop + 0.04, t); this.doors(open); this.lightsPulse(t, open);
    // assembly: legs rise out of the floor clamps, the arm lowers the torso onto them, the visor lights up
    const legUp = 1 - Math.pow(1 - ss(0, 0.2, t), 2), bodyIn = ss(0.1, 0.34, t), seat = Math.max(0, Math.sin(Math.min(1, (t - 0.34) / 0.1) * Math.PI)) * (t > 0.34 ? 1 : 0);
    this.legL.position.set(-0.1, 0.8 - (1 - legUp) * 1.1, 0); this.legR.position.set(0.1, 0.8 - (1 - legUp) * 1.1, 0);
    this.legL.rotation.x = this.legR.rotation.x = 0;
    this.body.position.set(0, (1 - bodyIn) * 1.7 - seat * 0.04, 0);
    this.rglow.visible = t > 0.4 && !(t > 0.43 && t < 0.46);
    const armUp = ss(0.4, 0.55, t);
    this.arm.position.set(0, 1.5 + (1 - bodyIn) * 1.7 + armUp * 1.6, 0); this.arm.visible = armUp < 0.98;
    this.clamps.position.set(0, 0, 0); this.clamps.scale.set(1 + ss(0.5, 0.6, t) * 1.6, 1, 1);
    // the fall: straight down onto the landing spot, a short retro burst just before touchdown
    let rxp: number, ryp: number, rzp: number, vy = 0;
    if (t < R.drop) { [rxp, ryp, rzp] = this.bayToWorld(0, 0, 0); }
    else {
      const u = Math.min(1, (t - R.drop) / (R.land - R.drop));
      const f = u < 0.82 ? 0.94 * (u / 0.82) ** 2 : 0.94 + 0.06 * (1 - (1 - (u - 0.82) / 0.18) ** 2);
      rxp = this.sx; rzp = this.sz; ryp = this.sy + R.H * (1 - f);
      vy = u < 0.82 ? R.H * 0.94 * 2 * u / 0.82 / 0.82 / (R.land - R.drop) : 6;
    }
    const fall = ss(R.drop, R.drop + 0.12, t) * (1 - ss(R.land - 0.1, R.land, t));
    this.robot.position.set(rxp, ryp, rzp);
    const crouch = t > R.land ? Math.sin(Math.min(1, (t - R.land) / 0.16) * Math.PI) * 0.12 : 0;
    this.robot.scale.set(1, 1 - crouch, 1);
    this.robot.rotation.set(fall * 0.22, this.yaw, 0, 'YXZ');
    const burn = t > R.land - 0.16 && t < R.land + 0.02 ? 1 : 0;
    for (const s of this.flare) { s.visible = burn > 0; s.scale.set(0.45 + Math.random() * 0.15, 1.1 + Math.random() * 0.5, 1); }
    // camera
    const eye = [this.sx, this.sy + EYE_HEIGHT, this.sz];
    const inBay = this.bayToWorld(1.25 * (1 - t * 0.12), 1.6, -1.85 * (1 - t * 0.12));
    const off = [-this.fx * 2.7 + this.rx * 0.9, 1.5, -this.fz * 2.7 + this.rz * 0.9];
    const u = Math.max(0, Math.min(1, (t - R.drop) / (R.land - R.drop)));
    const tgtY = ryp + 0.9 - 4 * (1 - u);
    let cx: number, cy: number, cz: number, lk: { yaw: number; pitch: number };
    const k1 = ss(R.drop - 0.02, R.chase, t), k2 = ss(R.land, R.dur, t);
    const chase = this.clampCam(rxp, ryp + 1.2, rzp, rxp + off[0], ryp + off[1], rzp + off[2]);
    cx = inBay[0] + (chase[0] - inBay[0]) * k1; cy = inBay[1] + (chase[1] - inBay[1]) * k1; cz = inBay[2] + (chase[2] - inBay[2]) * k1;
    const [bx, by, bz] = this.bayToWorld(0, 1.15, 0);
    const lookBay = this.look(cx, cy, cz, bx, by - ss(R.hatch, R.drop, t) * 0.8, bz);
    const lookFall = this.look(cx, cy, cz, rxp + this.fx * 2, tgtY, rzp + this.fz * 2);
    lk = { yaw: lerpAng(lookBay.yaw, lookFall.yaw, k1), pitch: lookBay.pitch + (lookFall.pitch - lookBay.pitch) * k1 };
    // landing: swoop into the robot's head and turn to its facing
    cx += (eye[0] - cx) * k2; cy += (eye[1] - cy) * k2; cz += (eye[2] - cz) * k2;
    lk = { yaw: lerpAng(lk.yaw, this.yaw, k2), pitch: lk.pitch * (1 - k2) };
    this.robot.visible = k2 < 0.65;
    this.moveStreaks(cx, cy, cz, vy, dt, fall);
    const roll = Math.sin(t * 9) * 0.02 * fall;
    return { x: cx, y: cy, z: cz, yaw: lk.yaw, pitch: lk.pitch, roll: roll * (1 - k2), done: this.t >= R.dur };
  }

  private updateDrone(dtMs: number): DeployPose {
    const D = DRONE, t = Math.min(this.t, D.dur), dt = dtMs / 1000;
    this.cue(0, 0, 'spin'); this.cue(1, D.hatch, 'hatch'); this.cue(2, D.drop, 'drop');
    this.carrierAt(t, D.H, D.back, D.drop);
    const open = ss(D.hatch, D.drop, t); this.doors(open); this.lightsPulse(t, open);
    this.arm.visible = false; this.clamps.scale.set(1 + open * 1.6, 1, 1);
    for (const r of this.rotors) r.rotation.y += dtMs * (0.01 + ss(0, 0.25, t) * 0.06);
    // hatch drop, then a powered dive along a curve to the launch point
    const [p0x, p0y, p0z] = this.bayToWorld(0, 0, 0);
    let x: number, y: number, z: number, tilt = 0;
    if (t < D.drop) { x = p0x; y = p0y; z = p0z; }
    else {
      const u = ss(D.drop, D.land, t), a = 1 - u, b = u;
      const [ax, ay, az] = this.bayToWorld(0, -5, 0);
      x = a * a * ax + 2 * a * b * ax + b * b * this.sx; z = a * a * az + 2 * a * b * az + b * b * this.sz;
      y = a * a * ay + 2 * a * b * (ay - 2) + b * b * this.sy; y = Math.min(y, p0y);
      tilt = 0.5 * Math.sin(u * Math.PI);
    }
    this.drone.position.set(x, y, z); this.drone.rotation.set(tilt, this.yaw, 0, 'YXZ');
    const eye = [this.sx, this.sy + DRONE_EYE, this.sz];
    const inBay = this.bayToWorld(0.8, 0.9, -1.4);
    const k1 = ss(D.drop - 0.02, D.chase, t), k2 = ss(D.land, D.dur, t);
    const chase = this.clampCam(x, y + 0.4, z, x - this.fx * 1.9, y + 0.8, z - this.fz * 1.9);
    let cx = inBay[0] + (chase[0] - inBay[0]) * k1, cy = inBay[1] + (chase[1] - inBay[1]) * k1, cz = inBay[2] + (chase[2] - inBay[2]) * k1;
    const lookBay = this.look(cx, cy, cz, x, y + 0.2, z);
    const lookChase = this.look(cx, cy, cz, x + this.fx * 3, y - 1, z + this.fz * 3);
    let yaw = lerpAng(lookBay.yaw, lookChase.yaw, k1), pitch = lookBay.pitch + (lookChase.pitch - lookBay.pitch) * k1;
    cx += (eye[0] - cx) * k2; cy += (eye[1] - cy) * k2; cz += (eye[2] - cz) * k2;
    yaw = lerpAng(yaw, this.yaw, k2); pitch *= 1 - k2;
    this.drone.visible = k2 < 0.6;
    this.moveStreaks(cx, cy, cz, 14, dt, ss(D.drop, D.chase, t) * (1 - k2));
    return { x: cx, y: cy, z: cz, yaw, pitch, roll: 0, done: this.t >= D.dur };
  }
}
