import * as THREE from 'three';
import { BODY_TOP, EYE_HEIGHT, HEAD_HALF, PLAYER_HALF_W, WEAPON_RANGE } from '../shared/constants';
import { MAP_BOXES } from '../shared/map';
import { aimDir, raycastMap } from '../shared/physics';
import type { RemoteView } from './net';


interface Tracer { line: THREE.Line; life: number; }

export class Renderer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private players = new Map<number, THREE.Group>();
  private tracers: Tracer[] = [];
  private gun: THREE.Group;
  private flash: THREE.Mesh;
  private flashLife = 0;
  private recoil = 0;
  pixelRatio = 1;

  constructor(canvas: HTMLCanvasElement, mobile: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance', stencil: false });
    this.pixelRatio = Math.min(devicePixelRatio, mobile ? 1.5 : 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.camera = new THREE.PerspectiveCamera(mobile ? 80 : 90, 1, 0.05, 300);
    this.camera.rotation.order = 'YXZ';
    this.scene.background = new THREE.Color(0x9fc6e8);
    this.scene.fog = new THREE.Fog(0x9fc6e8, 40, 120);
    this.scene.add(new THREE.HemisphereLight(0xdfefff, 0x6b5a48, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(20, 40, 10); this.scene.add(sun);

    // ground with grid texture (helps judging movement speed)
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!; g.fillStyle = '#7a8a6a'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#6a7a5c'; g.lineWidth = 4; g.strokeRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(30, 30);
    tex.anisotropy = 4; tex.colorSpace = THREE.SRGBColorSpace;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(62, 62), new THREE.MeshLambertMaterial({ map: tex }));
    ground.rotation.x = -Math.PI / 2; this.scene.add(ground);

    const wallMat = new THREE.MeshLambertMaterial({ color: 0xb8b0a0 });
    const crateMat = new THREE.MeshLambertMaterial({ color: 0xc28a4a });
    for (const b of MAP_BOXES) {
      const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), (w > 10 || d > 10) ? wallMat : crateMat);
      m.position.set((b.max[0] + b.min[0]) / 2, (b.max[1] + b.min[1]) / 2, (b.max[2] + b.min[2]) / 2);
      this.scene.add(m);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x3a3428 }));
      edges.position.copy(m.position); this.scene.add(edges);
    }

    // view model
    this.gun = new THREE.Group();
    const gm = new THREE.MeshLambertMaterial({ color: 0x2a2e33 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.5), gm); body.position.set(0, 0, -0.1);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), gm); mag.position.set(0, -0.1, -0.05);
    this.gun.add(body, mag);
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffdd66 }));
    this.flash.position.set(0, 0.01, -0.4); this.flash.visible = false; this.gun.add(this.flash);
    this.gun.position.set(0.18, -0.17, -0.3);
    this.camera.add(this.gun);
    this.scene.add(this.camera);
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  setPixelRatio(r: number) { this.pixelRatio = r; this.renderer.setPixelRatio(r); }

  private playerMesh(id: number, team: number, mate: boolean) {
    let g = this.players.get(id);
    if (g && g.userData.team === team) return g;
    if (g) { this.scene.remove(g); this.players.delete(id); }
    g = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color: team === 0 ? 0xd8443a : 0x3a78d8 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(PLAYER_HALF_W * 2, BODY_TOP, PLAYER_HALF_W * 2), mat);
    body.position.y = BODY_TOP / 2;
    const head = new THREE.Mesh(new THREE.BoxGeometry(HEAD_HALF * 2, HEAD_HALF * 2, HEAD_HALF * 2), new THREE.MeshLambertMaterial({ color: 0xf0d0b0 }));
    head.position.y = BODY_TOP + HEAD_HALF; head.name = 'head';
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.6), new THREE.MeshLambertMaterial({ color: 0x222222 }));
    gun.position.set(0.25, 1.25, -0.3); gun.name = 'gun';
    g.add(body, head, gun);
    g.userData.team = team;
    if (mate) { // teammate marker above head
      const mk = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 4), new THREE.MeshBasicMaterial({ color: 0x7dffa0 }));
      mk.rotation.x = Math.PI; mk.position.y = 2.25; g.add(mk);
    }
    this.scene.add(g); this.players.set(id, g);
    return g;
  }

  updatePlayers(list: RemoteView[], myTeam: number) {
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      const g = this.playerMesh(p.id, p.team, p.team === myTeam);
      g.visible = p.alive;
      g.position.set(p.x, p.y, p.z);
      g.rotation.y = p.yaw;
      g.getObjectByName('head')!.rotation.x = p.pitch;
    }
    for (const [id, g] of this.players) if (!seen.has(id)) { this.scene.remove(g); this.players.delete(id); }
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xffee88) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
    this.scene.add(line); this.tracers.push({ line, life: 70 });
  }

  localShot(eye: { x: number; y: number; z: number }, yaw: number, pitch: number) {
    const o = [eye.x, eye.y, eye.z], d = aimDir(yaw, pitch);
    const t = raycastMap(o, d, WEAPON_RANGE);
    const muzzle = new THREE.Vector3(0.18, -0.12, -0.75).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).add(new THREE.Vector3(eye.x, eye.y, eye.z));
    this.tracer(muzzle, new THREE.Vector3(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t));
    this.flash.visible = true; this.flashLife = 40; this.recoil = 1;
  }

  remoteShot(p: RemoteView) {
    const o = [p.x, p.y + EYE_HEIGHT, p.z], d = aimDir(p.yaw, p.pitch);
    const t = raycastMap(o, d, WEAPON_RANGE);
    const from = new THREE.Vector3(p.x, p.y + 1.25, p.z);
    this.tracer(from, new THREE.Vector3(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t), 0xff9966);
  }

  render(frameMs: number, eye: { x: number; y: number; z: number }, yaw: number, pitch: number, alive: boolean) {
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.rotation.set(pitch, yaw, 0);
    this.gun.visible = alive;
    this.recoil = Math.max(0, this.recoil - frameMs / 80);
    this.gun.position.z = -0.3 + this.recoil * 0.04;
    this.gun.rotation.x = this.recoil * 0.06;
    if (this.flashLife > 0) { this.flashLife -= frameMs; if (this.flashLife <= 0) this.flash.visible = false; }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i]; t.life -= frameMs;
      (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 70);
      if (t.life <= 0) { this.scene.remove(t.line); t.line.geometry.dispose(); (t.line.material as THREE.Material).dispose(); this.tracers.splice(i, 1); }
    }
    this.renderer.render(this.scene, this.camera);
  }
}
