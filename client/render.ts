import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { AIM_PAD, DROP_FALL_TICKS, EYE_HEIGHT, TICK_MS, WEAPON_RANGE } from '../shared/constants';
import { currentMap, MAP_BOXES, MAPS, useMap } from '../shared/map';
import { aimDir, raycastMap } from '../shared/physics';
import type { RemoteView } from './net';
import { flashTex, radialTex } from './textures';
import { buildWorld, disposeWorld, showWorld, THEMES, World } from './world';
import { settings } from './settings';
import { droneGeo, robotMaterial, FoamFx, FoamView, glowMat, newFoamView, RECYCLE, robotGeo, scrapGeo, teamBadge, vmFoam } from './robot';
import { BUILD_TICKS, NADE_R } from '../shared/constants';
import { FOAM_MAX } from '../shared/constants';
import { PF_FROZEN, PF_HARD, Scrap } from '../shared/protocol';

// colours are relative to the viewer: index 0 = enemy (red), 1 = my team (blue)
const TEAM_COLOR = [0xc8372d, 0x2f6fd0];
const TEAM_DARK = [0x5a1712, 0x14305c];

interface Tracer { line: THREE.Mesh; life: number; max: number; }
interface PView { mat: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial; hitT: number; flinch: number; g: THREE.Group; legL: THREE.Object3D; legR: THREE.Object3D; armL: THREE.Object3D; phase: number; lx: number; lz: number; alive: boolean; deathT: number; team: number; flash: THREE.Sprite; flashT: number; foam: FoamView; floor: number; badge: THREE.Sprite; ring: THREE.Mesh; dg: THREE.Group | null; rotors: THREE.Mesh[]; dpod: THREE.Mesh | null; tilt: number; roll: number; clip: THREE.Plane | null; sparkT: number; lod: number; /** team spotting: through-wall silhouette (enemies only) */ xr?: { g: THREE.Group; dx: THREE.Mesh | null; legL: THREE.Mesh; legR: THREE.Mesh; t: number; occ: boolean }; /** shown dropping in this life */ fell?: boolean; }

/** Box with UVs scaled to world size so textures keep a constant density. */
function worldBox(w: number, h: number, d: number, density = 0.5) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // faces order: +x,-x,+y,-y,+z,-z ; 4 verts each
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
    const i = f * 4 + v; uv.setXY(i, uv.getX(i) * dims[f][0] * density, uv.getY(i) * dims[f][1] * density);
  }
  return geo;
}

export class Renderer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private vmScene = new THREE.Scene();
  private vmCamera: THREE.PerspectiveCamera;
  private players = new Map<number, PView>();
  private gun = new THREE.Group();
  private gunRoot = new THREE.Group();
  private sleeves: THREE.MeshStandardMaterial;
  private vmFlash: THREE.Sprite;
  private flashLife = 0;
  private muzzleLight: THREE.PointLight | null = null;
  private recoil = 0; private recoilV = 0;
  private bobT = 0; private swayX = 0; private swayY = 0; private lastYaw = 0; private lastPitch = 0;
  private decals: THREE.Mesh[] = []; private decalIdx = 0;
  private sparkGeo: THREE.BufferGeometry; private sparkPos: Float32Array; private sparkVel: Float32Array; private sparkLife: Float32Array; private sparkIdx = 0;
  private puffs: { s: THREE.Sprite; life: number }[] = [];
  private flashTexture = flashTex();
  private puffTex = radialTex('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
  private holeTex = radialTex('rgba(255,215,40,1)', 'rgba(255,190,0,0)'); // foam round splat (paint-ball like)
  pixelRatio = 1;
  shake = 0;
  private skyTime = { value: 0 };
  foamFx!: FoamFx;
  private vmFoamMesh!: THREE.InstancedMesh;
  /** own foam for the first-person view: stacks, how far it has set (0..1), immobilized */
  selfFoam = { stacks: 0, set: 0, frozen: false, pops: [-1, -1, -1, -1, -1] };
  private zones: THREE.Mesh[] = []; private zoneTeam = -1;
  private blobs = new Map<number, THREE.Mesh>();
  private blobGeo = (() => { const g = new THREE.PlaneGeometry(1.1, 1.1); g.rotateX(-Math.PI / 2); return g; })();
  private blobMat = new THREE.MeshBasicMaterial({ map: radialTex('rgba(0,0,0,0.55)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false });
  private casings: { m: THREE.Mesh; v: THREE.Vector3; r: THREE.Vector3; life: number }[] = [];
  private dust!: THREE.Points;
  view = { speed: 0, onGround: true, reloadFrac: 0 };
  /** 0 = hip, 1 = fully scoped */
  zoom = 0; baseFov = 90; scopeFov = 30;
  /** third-person view this frame: my own robot is drawn (id selfId) and shots/flash come from its gun, not the view model */
  tp = false; selfId = -1;

  constructor(canvas: HTMLCanvasElement, private mobile: boolean) {
    // Frames go through the compositor in step with the display refresh (vsync). The 'desynchronized' low-latency
    // canvas skipped that, but presents frames off the refresh (tearing, uneven frame spacing = visible stutter) for
    // at most one refresh less latency (8 ms at 120 Hz). Smooth motion wins; ?desync=1 restores it for comparison.
    const attrs = { antialias: !mobile, powerPreference: 'high-performance' as const, stencil: false, alpha: false, depth: true, desynchronized: /desync=1/.test(location.search) };
    let gl: WebGL2RenderingContext | null = null;
    try { gl = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null; } catch { gl = null; }
    const r = this.renderer = new THREE.WebGLRenderer(gl ? { canvas, context: gl, antialias: !mobile, powerPreference: 'high-performance', stencil: false } : { canvas, antialias: !mobile, powerPreference: 'high-performance', stencil: false });
    this.pixelRatio = Math.min(devicePixelRatio, 1); // start at 1x; automatic quality raises it only while the frame rate holds
    r.setPixelRatio(this.pixelRatio);
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.autoClear = false; r.info.autoReset = false;
    const noShadow = /noshadow/.test(location.search);
    // the sun and the map never move, so the shadow map is drawn once (not every frame); players use blob shadows
    if (!mobile && !noShadow) { r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true; }

    this.baseFov = mobile ? 80 : 90;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
    this.vmCamera = new THREE.PerspectiveCamera(65, 1, 0.01, 5);

    // world look (sky, sun, reflections, surfaces, skyline). Quality tiers:
    //  PC: physically based everything (normal/roughness maps, reflections, sun shadows)
    //  phone/tablet: PBR robots + reflections, cheaper Lambert surfaces with baked contact shadows (the floor fills the screen)
    //  slow GPU: the frame-rate guard in main.ts drops resolution, then shadows, then to the cheap surfaces
    //  ?gfx=low: Lambert everywhere, no reflections (software-GPU test runs)
    this.pbr = !/gfx=low/.test(location.search);
    this.worldOpts = { mobile, pbr: this.pbr && !mobile, env: this.pbr, shadows: !mobile, time: this.skyTime };
    this.world = this.worldFor(currentMap().id); showWorld(this.scene, r, this.world);
    this.zones = this.world.zones; this.envTex = this.world.envTex; this.builtMap = currentMap().id;
    this.playerMat = robotMaterial(this.pbr);
    // sparks
    const N = 240;
    this.sparkPos = new Float32Array(N * 3).fill(-999); this.sparkVel = new Float32Array(N * 3); this.sparkLife = new Float32Array(N);
    this.sparkGeo = new THREE.BufferGeometry(); this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    const sparks = new THREE.Points(this.sparkGeo, new THREE.PointsMaterial({ color: 0xffe066, size: 0.04, map: radialTex('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    sparks.frustumCulled = false; this.scene.add(sparks);
    for (let i = 0; i < 48; i++) {
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.28), new THREE.MeshBasicMaterial({ map: this.holeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
      dm.visible = false; this.scene.add(dm); this.decals.push(dm);
    }
    if (!mobile) { this.muzzleLight = new THREE.PointLight(0xffb050, 0, 8, 2); this.scene.add(this.muzzleLight); }
    // floating dust motes around the camera (depth cue, cheap)
    { const n = mobile ? 60 : 160, pos = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) pos[i] = (Math.random() - 0.5) * 16;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.dust = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff4dd, size: 0.03, map: radialTex('rgba(255,255,255,.9)', 'rgba(255,255,255,0)'), transparent: true, opacity: 0.55, depthWrite: false }));
      this.dust.frustumCulled = false; this.scene.add(this.dust); }

    // ---- view model (rendered in its own pass so it never clips into walls) ----
    this.vmScene.add(new THREE.HemisphereLight(0xdfefff, 0x403830, 1.6));
    const vl = new THREE.DirectionalLight(0xfff0d6, 1.8); vl.position.set(1, 2, 1); this.vmScene.add(vl);
    // physically based materials for the always-on-screen rifle (metal sheen, matte polymer)
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.7, roughness: 0.32 });
    const mid = new THREE.MeshStandardMaterial({ color: 0x555c66, metalness: 0.8, roughness: 0.3 });
    const tan = new THREE.MeshStandardMaterial({ color: 0x3e444c, metalness: 0.25, roughness: 0.55 });
    const lime = new THREE.MeshStandardMaterial({ color: 0xffd21f, emissive: 0x9a7a00, emissiveIntensity: 0.6, metalness: 0, roughness: 0.3, transparent: true, opacity: 0.9 });
    const part = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(Math.min(w, h, d) > 0.012 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.3) : new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); this.gun.add(o); return o; };
    part(0.06, 0.08, 0.36, dark, 0, 0, -0.02);           // receiver
    part(0.055, 0.06, 0.2, tan, 0, -0.005, -0.28);       // handguard
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), dark); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.005, -0.46); this.gun.add(barrel);
    part(0.03, 0.03, 0.05, dark, 0, 0.005, -0.57);       // muzzle brake
    { const can = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.13, 12), lime); can.position.set(0, -0.1, -0.06); can.rotation.x = 0.15; this.gun.add(can); } // foam canister (magazine)
    part(0.04, 0.1, 0.05, dark, 0, -0.08, 0.1).rotation.x = -0.3;   // grip
    part(0.05, 0.07, 0.2, tan, 0, -0.01, 0.24);          // stock
    part(0.03, 0.035, 0.09, dark, 0, 0.06, -0.02);       // sight body
    part(0.036, 0.008, 0.012, new THREE.MeshBasicMaterial({ color: 0xff3b30 }), 0, 0.08, -0.06); // sight dot
    part(0.026, 0.012, 0.3, mid, 0, 0.046, -0.12);      // top rail
    for (let i = 0; i < 8; i++) part(0.03, 0.006, 0.012, dark, 0, 0.055, -0.25 + i * 0.035); // rail teeth
    part(0.008, 0.04, 0.008, dark, 0, 0.05, -0.36);      // front sight post
    part(0.012, 0.02, 0.05, mid, 0.032, 0.015, -0.02);   // ejection port cover
    part(0.03, 0.016, 0.03, mid, 0, 0.03, 0.12);         // charging handle
    part(0.035, 0.07, 0.035, tan, 0, -0.065, -0.32).rotation.x = 0.1; // vertical foregrip
    part(0.047, 0.03, 0.075, dark, 0, -0.17, -0.07).rotation.x = 0.25; // magazine base plate
    part(0.052, 0.018, 0.1, mid, 0, -0.04, 0.3);         // stock pad
    this.sleeves = new THREE.MeshStandardMaterial({ color: TEAM_COLOR[1], metalness: 0.35, roughness: 0.4 });
    this.vmScene.environment = this.envTex; this.vmScene.environmentIntensity = 0.8;
    const skin = new THREE.MeshLambertMaterial({ color: 0xd9a47e });
    const glove = new THREE.MeshStandardMaterial({ color: 0x1d2024, metalness: 0.6, roughness: 0.4 }); // robot hands
    part(0.06, 0.06, 0.07, glove, 0.0, -0.06, 0.08);     // right hand on grip
    part(0.07, 0.07, 0.17, this.sleeves, 0.03, -0.09, 0.2).rotation.y = -0.2;        // forearm armour (team colour)
    part(0.05, 0.05, 0.2, glove, 0.035, -0.1, 0.26).rotation.y = -0.2;              // forearm frame
    part(0.06, 0.055, 0.08, glove, -0.02, -0.04, -0.3);  // left hand on handguard
    part(0.07, 0.07, 0.19, this.sleeves, -0.07, -0.07, -0.2).rotation.y = 0.55;
    part(0.05, 0.05, 0.2, glove, -0.1, -0.08, -0.16).rotation.y = 0.55;
    void skin;
    this.vmFlash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flashTexture, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.vmFlash.position.set(0, 0.005, -0.66); this.vmFlash.scale.set(0.22, 0.22, 1); this.vmFlash.visible = false; this.gun.add(this.vmFlash);
    this.vmFoamMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ flatShading: true, emissive: 0x2a2a1a }), FOAM_MAX);
    this.vmFoamMesh.setColorAt(0, new THREE.Color()); this.vmFoamMesh.count = 0; this.vmFoamMesh.frustumCulled = false; this.gun.add(this.vmFoamMesh);
    this.foamFx = new FoamFx(this.scene, mobile);
    this.gunRoot.add(this.gun);
    this.gunRoot.position.set(0.2, -0.19, -0.42); this.gunRoot.scale.setScalar(0.85);
    this.vmScene.add(this.gunRoot);
    const brass = new THREE.MeshLambertMaterial({ color: 0xd8b23a, emissive: 0x302408 }); // spent foam capsules
    const cg = new THREE.CylinderGeometry(0.008, 0.008, 0.03, 6); cg.rotateZ(Math.PI / 2);
    for (let i = 0; i < 10; i++) { const m = new THREE.Mesh(cg, brass); m.visible = false; this.vmScene.add(m); this.casings.push({ m, v: new THREE.Vector3(), r: new THREE.Vector3(), life: 0 }); }
  }

  /** Compile every shader the match will use before the first frame (robots of both sides and both detail levels,
   *  drones, wrecks, the view model). Uses the browser's parallel shader compile, so the page stays responsive and the
   *  first drop-in / first enemy on screen never stalls on a shader build. */
  async warmup(ms = 4000) {
    // hit effects (foam droplets, splats, burst/puff pools) exist from the start so their shaders compile here, in the
    // menu, and not on the frame of the first hit (a one-off hitch right when the hit should register)
    if (!this.bloodGeo.attributes.position) this.initBlood();
    for (let i = 0; i < 8; i++) this.puff({ x: 0, y: -40, z: 0 }, 0xffffff, 0.1); // fills the pool (they fade out unseen)
    const tmp: THREE.Object3D[] = [];
    for (const mate of [0, 1]) for (const lod of [0, 1]) { const G = robotGeo(mate, lod); tmp.push(new THREE.Mesh(G.body, this.playerMat), new THREE.Mesh(G.glow, glowMat)); }
    tmp.push(new THREE.Mesh(droneGeo(0).body, robotMaterial(this.pbr)), new THREE.Mesh(scrapGeo(), this.playerMat));
    for (const o of tmp) { o.position.set(0, -40, 0); this.scene.add(o); }
    try {
      await Promise.race([Promise.all([this.renderer.compileAsync(this.scene, this.camera), this.renderer.compileAsync(this.vmScene, this.vmCamera)]), new Promise(r => setTimeout(r, ms))]);
      // some drivers link lazily on first use: draw everything once into a tiny off-screen target (culling off)
      const rt = new THREE.WebGLRenderTarget(4, 4), culled: THREE.Object3D[] = [];
      for (const sc of [this.scene, this.vmScene]) sc.traverse(o => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } });
      this.renderer.setRenderTarget(rt); this.renderer.render(this.scene, this.camera); this.renderer.render(this.vmScene, this.vmCamera);
      for (const o of culled) o.frustumCulled = true;
      // every other arena too: built, uploaded and drawn once now (menu time) so a round-start map swap costs nothing
      const cur = this.world;
      for (const m of MAPS) {
        const w = this.worldFor(m.id); if (w === cur) continue;
        this.scene.remove(cur.root); showWorld(this.scene, this.renderer, w);
        w.root.traverse(o => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } });
        this.renderer.render(this.scene, this.camera);
        for (const o of culled) o.frustumCulled = true;
        this.scene.remove(w.root);
        await new Promise(r => setTimeout(r, 0)); // let the menu breathe between arenas
      }
      this.renderer.setRenderTarget(null); showWorld(this.scene, this.renderer, cur);
      rt.dispose(); this.renderer.shadowMap.needsUpdate = true;
    } catch { /* compile errors surface on render as before */ }
    for (const o of tmp) this.scene.remove(o);
  }

  get shadows() { return this.renderer.shadowMap.enabled; }
  /** quality fallback for slow GPUs */
  disableShadows() {
    this.renderer.shadowMap.enabled = false;
    this.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
  }

  /** sleeve colour of the first-person arms: blue for my team, red when viewing an enemy (kill-cam) */
  setSleeves(mate: boolean) { this.sleeves.color.setHex(TEAM_COLOR[mate ? 1 : 0]); }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.vmCamera.aspect = w / h;
    this.camera.updateProjectionMatrix(); this.vmCamera.updateProjectionMatrix();
  }
  setPixelRatio(r: number) { this.pixelRatio = r; this.renderer.setPixelRatio(r); }

  /** Robot model: body, glow strips and 2 legs = 4 draw calls per robot (geometry shared per side). */
  private playerMat!: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  /** physically based materials (every quality but 'low') */
  pbr = true; private envTex: THREE.Texture | null = null;
  private world!: World; private builtMap = -1; private worldOpts!: Omit<Parameters<typeof buildWorld>[3], 'theme'>;
  get worldPbr() { return this.worldOpts.pbr; }
  /** frame-rate fallback: rebuild the arena with the cheap surfaces (no normal/roughness maps, Lambert) */
  cheapWorld() {
    this.worldOpts.pbr = false;
    for (const [k, w] of this.worlds) if (w !== this.world) { disposeWorld(w); this.worlds.delete(k); } // the PBR versions are no longer used
    this.setMap(currentMap().id, true);
  }
  /** Built arenas, kept after first use: switching maps at a round start is then only a swap (no geometry/texture
   *  rebuild, no reflection-map render, no shader compile), so the round transition does not hitch. */
  private worlds = new Map<string, World>();
  private worldFor(id: number) {
    const key = id + '|' + this.worldOpts.pbr; let w = this.worlds.get(key);
    if (!w) {
      const m = MAPS[id] ?? MAPS[0];
      w = buildWorld(this.scene, this.renderer, m.boxes, { ...this.worldOpts, theme: THEMES[m.theme] });
      this.scene.remove(w.root); this.worlds.set(key, w);
    }
    return w;
  }
  /** the arena changed (new round / joined a room on another map): swap in that map's world */
  setMap(id: number, force = false) {
    if (!force && id === this.builtMap) return;
    useMap(id); this.builtMap = id;
    const old = this.world;
    this.scene.remove(old.root);
    if (force) { for (const [k, w] of this.worlds) if (w === old) this.worlds.delete(k); disposeWorld(old); }
    this.world = this.worldFor(id); showWorld(this.scene, this.renderer, this.world);
    this.zones = this.world.zones; this.zoneTeam = -1; this.envTex = this.world.envTex;
    this.vmScene.environment = this.envTex;
    for (const d of this.decals) d.visible = false; for (const m of this.splats) m.visible = false; // marks on the old walls
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = true;
  }
  private ringGeo = (() => { const g = new THREE.RingGeometry(0.62, 0.8, 36); g.rotateX(-Math.PI / 2); return g; })();
  private ringMat = [0xff3b30, 0x2f7dff].map(c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3 }));
  // ---- wrecks ----
  private scrapMeshes = new Map<number, { g: THREE.Group; gem: THREE.Mesh; t: number }>();
  private gemGeo = new THREE.OctahedronGeometry(0.14);
  private gemMat = new THREE.MeshBasicMaterial({ color: RECYCLE, toneMapped: false });
  /** sync wreck piles with the server list (parts + a small floating recycle gem, no light pillar) */
  setScraps(list: Scrap[], frameMs: number) {
    const seen = new Set<number>();
    for (const c of list) {
      seen.add(c.id);
      let m = this.scrapMeshes.get(c.id);
      if (!m) {
        const g = new THREE.Group(); g.add(new THREE.Mesh(scrapGeo(), this.playerMat));
        const gem = new THREE.Mesh(this.gemGeo, this.gemMat); gem.position.y = 1.0; g.add(gem);
        const floor = c.y + 0.1 - raycastMap([c.x, c.y + 0.1, c.z], [0, -1, 0], 6);
        g.position.set(c.x, floor, c.z); g.rotation.y = (c.id * 2.399) % 6.28; this.scene.add(g);
        m = { g, gem, t: Math.random() * 6 }; this.scrapMeshes.set(c.id, m);
      }
      m.t += frameMs / 1000;
      m.gem.rotation.y = m.t * 2; m.gem.position.y = 0.95 + Math.sin(m.t * 2.5) * 0.08;
    }
    for (const [id, m] of this.scrapMeshes) if (!seen.has(id)) { this.scene.remove(m.g); this.scrapMeshes.delete(id); }
  }
  /** someone recovered a wreck: parts fly up into them */
  pickupFx(x: number, y: number, z: number) { this.puff({ x, y: y + 0.6, z }, RECYCLE, 1.4); this.puff({ x, y: y + 1.2, z }, 0xffffff, 0.8); }
  private buildPlayer(team: number, mate: boolean, id: number): PView {
    const g = new THREE.Group();
    const geo = robotGeo(mate ? 1 : 0);
    const mat = robotMaterial(this.pbr); mat.emissive = new THREE.Color(0xffffff); mat.emissiveIntensity = 0;
    g.add(new THREE.Mesh(geo.body, mat));
    g.add(new THREE.Mesh(geo.glow, glowMat)); // unlit team strips + foam tank window: readable at any distance and in shade
    const leg = (x: number) => { const m = new THREE.Mesh(geo.leg, mat); m.position.set(x, 0.8, 0); g.add(m); return m; };
    const legL = leg(-0.1), legR = leg(0.1);
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flashTexture, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xfff0b0 }));
    flash.position.set(0.12, 1.25, -0.9); flash.scale.set(0.45, 0.45, 1); flash.visible = false; g.add(flash);
    if (mate) {
      const mk = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.18, 4), new THREE.MeshBasicMaterial({ color: 0x7dffa0, fog: false }));
      mk.rotation.x = Math.PI; mk.position.y = 2.15; g.add(mk);
    }
    // friend-or-foe for a set robot (the purple shell hides the team paint): badge overhead + team ring on the floor
    const badge = teamBadge(mate); badge.position.y = 2.25; badge.visible = false; g.add(badge);
    const ring = new THREE.Mesh(this.ringGeo, mate ? this.ringMat[1] : this.ringMat[0]); ring.position.y = 0.04; ring.visible = false; g.add(ring);
    this.scene.add(g);
    return { lod: 0, clip: null, sparkT: 0, dg: null, rotors: [], dpod: null, tilt: 0, roll: 0, badge, ring, mat, hitT: 0, flinch: 0, g, legL, legR, armL: legL, phase: 0, lx: 0, lz: 0, alive: true, deathT: 0, team, flash, flashT: 0, foam: newFoamView(id), floor: 0 };
  }

  /** dust ring at a landing robot's feet (pooled puffs) */
  landDust(x: number, y: number, z: number) {
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; this.puff({ x: x + Math.cos(a) * 0.55, y: y + 0.15, z: z + Math.sin(a) * 0.55 }, 0xb8ae9c, 0.9); }
  }
  /** new round: every robot leaves the field to drop in again; that is not a destruction, so no explosions for a moment */
  private quietT = 0;
  quietDeaths(ms: number) { this.quietT = ms; }

  /** own robot blows up (my death): same explosion others see */
  explodeAt(x: number, y: number, z: number) {
    const floor = y + 0.1 - raycastMap([x, y + 0.1, z], [0, -1, 0], 6);
    this.foamFx.explode(new THREE.Vector3(x, y, z), floor);
  }

  private droneGeos: ReturnType<typeof droneGeo>[] = [];
  private podGeo = new THREE.IcosahedronGeometry(0.28, 1);
  private podMat = new THREE.MeshLambertMaterial({ color: 0xffd21f, emissive: 0x6a5200 });
  /** team spotting: an enemy an ally can see (server says so) but I can't is drawn through walls as a red silhouette */
  private xrayMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, fog: false });
  private xrayMark: THREE.SpriteMaterial | null = null;
  private xrayStep(v: PView, p: RemoteView, frameMs: number) {
    const want = !!p.seen && p.alive && !p.fall && !p.build;
    if (!want) { if (v.xr) { v.xr.g.visible = false; if (v.xr.dx) v.xr.dx.visible = false; v.xr.occ = false; v.xr.t = 0; } return; }
    if (!v.xr) {
      const geo = robotGeo(0, 1), g = new THREE.Group(); g.renderOrder = 20;
      const body = new THREE.Mesh(geo.body, this.xrayMat); body.renderOrder = 20; g.add(body);
      const leg = (x: number) => { const m = new THREE.Mesh(geo.leg, this.xrayMat); m.renderOrder = 20; m.position.set(x, 0.8, 0); g.add(m); return m; };
      const mk = new THREE.Sprite(this.xrayMark ??= new THREE.SpriteMaterial({ map: (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d')!;
        x.fillStyle = '#ff3b30'; x.strokeStyle = '#000'; x.lineWidth = 2; x.beginPath(); x.moveTo(4, 6); x.lineTo(28, 6); x.lineTo(16, 26); x.closePath(); x.fill(); x.stroke(); return new THREE.CanvasTexture(c); })(),
        depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false }));
      mk.scale.set(0.045, 0.045, 1); mk.position.y = 2.35; mk.renderOrder = 21; g.add(mk); // fixed screen size: findable at any range
      v.xr = { g, dx: null, legL: leg(-0.1), legR: leg(0.1), t: 0, occ: false }; g.visible = false; v.g.add(g);
    }
    const xr = v.xr;
    if (p.drone && v.dg && !xr.dx) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.16, 0.75), this.xrayMat); m.position.y = 0.22; m.renderOrder = 20; v.dg.add(m); xr.dx = m; }
    // is it hidden from me? (re-checked 10x a second from the camera: chest and head both behind cover)
    xr.t -= frameMs;
    if (xr.t <= 0) {
      xr.t = 100; const c = this.camera.position, o = [c.x, c.y, c.z];
      const pts = p.drone ? [[p.x, p.y + 0.2, p.z]] : [[p.x, p.y + 1.7, p.z], [p.x, p.y + 1.0, p.z]];
      xr.occ = pts.every(q => { const dx = q[0] - o[0], dy = q[1] - o[1], dz = q[2] - o[2], d = Math.hypot(dx, dy, dz); return d > 0.5 && raycastMap(o, [dx / d, dy / d, dz / d], d) < d - 0.3; });
    }
    xr.g.visible = xr.occ && !p.drone; if (xr.dx) xr.dx.visible = xr.occ && p.drone;
    if (xr.g.visible) { xr.legL.rotation.x = v.legL.rotation.x; xr.legR.rotation.x = v.legR.rotation.x; }
  }

  private buildDrone(v: PView, mate: boolean) {
    const k = mate ? 1 : 0; const geo = this.droneGeos[k] ??= droneGeo(k);
    const g = new THREE.Group();
    const dm = robotMaterial(this.pbr); // own material: the robot's assembly clipping must not cut the drone
    g.add(new THREE.Mesh(geo.body, dm)); g.add(new THREE.Mesh(geo.glow, glowMat));
    for (const [x, z] of [[-0.34, -0.34], [0.34, -0.34], [-0.34, 0.34], [0.34, 0.34]]) { const r = new THREE.Mesh(geo.rotor, this.rotorMat); r.position.set(x, 0, z); g.add(r); v.rotors.push(r); }
    const pod = new THREE.Mesh(this.podGeo, this.podMat); pod.position.y = 0.2; pod.visible = false; g.add(pod); v.dpod = pod; // foam that downed it
    this.scene.add(g); v.dg = g;
  }
  private rotorMat = new THREE.MeshBasicMaterial({ color: 0xcfd8e3, transparent: true, opacity: 0.35, depthWrite: false });
  // ---- foam grenades ----
  private nadePool: THREE.Mesh[] = [];
  private nadeGeo = new THREE.SphereGeometry(0.11, 12, 8);
  private nadeMat = new THREE.MeshLambertMaterial({ color: 0xffd21f, emissive: 0x806000 });
  private nadeLight = new THREE.MeshBasicMaterial({ color: 0xff3b30, toneMapped: false });
  /** grenades in flight (a yellow canister with a blinking light) */
  setNades(list: { st: { x: number; y: number; z: number; t: number } }[]) {
    while (this.nadePool.length < list.length) {
      const m = new THREE.Mesh(this.nadeGeo, this.nadeMat); const l = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), this.nadeLight); l.position.y = 0.1; m.add(l);
      this.scene.add(m); this.nadePool.push(m);
    }
    this.nadePool.forEach((m, i) => {
      const n = list[i]; m.visible = !!n; if (!n) return;
      m.position.set(n.st.x, n.st.y, n.st.z); m.rotation.x += 0.3; m.rotation.z += 0.2;
      m.children[0].visible = n.st.t < 24 ? (n.st.t >> 2) % 2 === 0 : (n.st.t >> 3) % 2 === 0; // blinks faster just before it bursts
    });
  }
  // ---- grenade aim preview: dotted arc + blast area where it will burst (same simulation as the real throw) ----
  private aimDots: THREE.InstancedMesh | null = null;
  private aimArea: THREE.Group | null = null;
  private aimM = new THREE.Matrix4();
  setNadePreview(pts: number[] | null, end?: { x: number; y: number; z: number }, t = 0) {
    if (!this.aimDots) {
      this.aimDots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe066, toneMapped: false, fog: false }), 64);
      this.aimDots.frustumCulled = false; this.scene.add(this.aimDots);
      const g = new THREE.Group(); g.rotation.x = -Math.PI / 2;
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd21f, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), ringMat); ring.name = 'ring';
      const disk = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: 0xffd21f, transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 })); disk.name = 'disk';
      const dot = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.2, 24), ringMat); dot.name = 'dot';
      g.add(disk, ring, dot); this.aimArea = g; this.scene.add(g);
    }
    const dots = this.aimDots!, area = this.aimArea!;
    if (!pts || !end) { dots.visible = false; area.visible = false; return; }
    const n = Math.min(64, pts.length / 3);
    for (let i = 0; i < n; i++) { const k = 1 - 0.5 * i / n; this.aimM.makeScale(k, k, k).setPosition(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]); dots.setMatrixAt(i, this.aimM); }
    dots.count = n; dots.instanceMatrix.needsUpdate = true; dots.visible = true;
    // blast area drawn on the surface under the burst point: the slice of the burst sphere at that height
    const floor = end.y + 0.05 - raycastMap([end.x, end.y + 0.05, end.z], [0, -1, 0], 20);
    const h = Math.max(0, end.y - floor), r = Math.sqrt(Math.max(0.25, NADE_R * NADE_R - h * h));
    area.position.set(end.x, floor + 0.04, end.z);
    (area.getObjectByName('ring') as THREE.Mesh).scale.setScalar(r * (1 + 0.015 * Math.sin(t * 0.008)));
    (area.getObjectByName('disk') as THREE.Mesh).scale.setScalar(r);
    area.visible = true;
  }
  private bursts: { m: THREE.Mesh; life: number }[] = [];
  private burstGeo = (() => { const g = new THREE.SphereGeometry(1, 20, 14); return g; })();
  /** grenade burst: a yellow foam bubble swells to the burst radius and pops, plus foam splats */
  nadeBurst(x: number, y: number, z: number) {
    let b = this.bursts.find(q => q.life <= 0);
    if (!b) { const m = new THREE.Mesh(this.burstGeo, new THREE.MeshBasicMaterial({ color: 0xffd21f, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false })); this.scene.add(m); b = { m, life: 0 }; this.bursts.push(b); }
    b.life = 650; b.m.position.set(x, y, z); b.m.visible = true; b.m.scale.setScalar(0.3);
    for (let i = 0; i < 10; i++) { const a = i * 0.628, r = 1 + Math.random() * (NADE_R - 1.5); this.puff({ x: x + Math.cos(a) * r, y: y + 0.3 + Math.random() * 0.8, z: z + Math.sin(a) * r }, 0xffd21f, 0.9 + Math.random() * 0.6); }
    this.puff({ x, y: y + 0.4, z }, 0xfff3b0, 2.2);
  }
  private updateBursts(frameMs: number) {
    for (const b of this.bursts) {
      if (b.life <= 0) continue; b.life -= frameMs;
      const k = 1 - Math.max(0, b.life) / 650, e = 1 - Math.pow(1 - Math.min(1, k * 3), 3);
      b.m.scale.setScalar(0.3 + (NADE_R - 0.3) * e); (b.m.material as THREE.MeshBasicMaterial).opacity = 0.5 * Math.pow(1 - k, 1.5);
      if (b.life <= 0) b.m.visible = false;
    }
  }

  /** drone rebuilding a robot on a wreck: the robot is printed from the feet up under a cutting plane, the drone rides the
   *  weld line as the build head and sinks into the chest at the end; recycle-coloured sparks and a ring mark the spot */
  private buildingFx(v: PView, p: RemoteView, mate: boolean, frameMs: number) {
    const k = 1 - p.build / BUILD_TICKS; // 0..1
    if (!v.dg) this.buildDrone(v, mate);
    if (!v.clip) { v.clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0); v.mat.clippingPlanes = [v.clip]; v.mat.needsUpdate = true; this.renderer.localClippingEnabled = true; }
    const h = p.y + 0.02 + k * 1.95;
    v.clip.constant = h; // keeps everything below h
    v.g.visible = true; v.g.rotation.set(0, p.yaw, 0, 'YXZ'); v.g.position.set(p.x, p.y, p.z); v.g.updateMatrix();
    (v.g.children[1] as THREE.Mesh).visible = k > 0.85; // team glow strips light up when the head goes on
    v.legL.rotation.x = v.legR.rotation.x = 0;
    v.badge.visible = false; v.ring.visible = true; v.ring.scale.setScalar(1 + 0.08 * Math.sin(k * 30));
    const dg = v.dg!; dg.visible = k < 0.92; dg.position.set(p.x, h + 0.02, p.z); dg.rotation.set(0, p.yaw + k * 9, 0, "YXZ"); dg.scale.setScalar(1 - 0.5 * k);
    for (const r of v.rotors) r.rotation.y += frameMs * 0.05;
    v.sparkT -= frameMs;
    if (v.sparkT <= 0) { // welding sparks around the build line
      v.sparkT = 45; const a = Math.random() * 6.28;
      const sp = new THREE.Vector3(p.x + Math.cos(a) * 0.32, h, p.z + Math.sin(a) * 0.32);
      this.sparksAt(sp, new THREE.Vector3(Math.cos(a), 0.4, Math.sin(a)), 3);
      if (Math.random() < 0.35) this.puff(sp, RECYCLE, 0.25);
    }
  }
  /** assembly complete: drop the cutting plane, a flash of recycle light */
  private builtFx(v: PView, p: RemoteView) {
    v.mat.clippingPlanes = null; v.mat.needsUpdate = true; v.clip = null; (v.g.children[1] as THREE.Mesh).visible = true; v.dg!.scale.setScalar(1);
    this.puff({ x: p.x, y: p.y + 1.0, z: p.z }, RECYCLE, 1.6); this.puff({ x: p.x, y: p.y + 1.6, z: p.z }, 0xffffff, 0.9);
    this.sparksAt(new THREE.Vector3(p.x, p.y + 1.7, p.z), new THREE.Vector3(0, 1, 0), 14);
  }

  private seen = new Set<number>();
  updatePlayers(list: RemoteView[], myTeam: number, frameMs = 16) {
    if (myTeam !== this.zoneTeam) { // my side's spawn zone is blue, the enemy's red
      this.zoneTeam = myTeam;
      this.zones.forEach((z, i) => (z.material as THREE.MeshBasicMaterial).color.setHex(TEAM_COLOR[i === myTeam ? 1 : 0]));
    }
    const seen = this.seen; seen.clear(); this.quietT -= frameMs;
    this.foamFx.begin();
    for (const p of list) {
      seen.add(p.id);
      let v = this.players.get(p.id);
      const mate = p.team === myTeam;
      if (v && (v.team !== p.team || (v.g.userData.mate ?? false) !== mate)) { this.scene.remove(v.g); if (v.dg) this.scene.remove(v.dg); this.players.delete(p.id); v = undefined; }
      if (!v) { v = this.buildPlayer(p.team, mate, p.id); v.g.userData.mate = mate; v.lx = p.x; v.lz = p.z; v.alive = p.alive; this.players.set(p.id, v); }
      if (!mate) this.xrayStep(v, p, frameMs);
      const moved = Math.hypot(p.x - v.lx, p.z - v.lz); v.lx = p.x; v.lz = p.z;
      const frozen = (p.foam & PF_FROZEN) !== 0;
      if (moved < 1 && !frozen) v.phase += moved * 4.2;
      const speed = moved / Math.max(1, frameMs) * 1000;
      const amp = frozen ? 0 : Math.min(1, speed / 6) * 0.65;
      if (!frozen) { v.legL.rotation.x = Math.sin(v.phase) * amp; v.legR.rotation.x = -Math.sin(v.phase) * amp; }
      v.floor = p.y + 0.1 - raycastMap([p.x, p.y + 0.1, p.z], [0, -1, 0], p.fall ? 80 : 6); // surface under the feet
      // destroyed: the hardened shell detonated (every kill is a detonation)
      if (v.alive && !p.alive) { v.deathT = 0; if (this.quietT <= 0) this.foamFx.explode(new THREE.Vector3(p.x, p.y, p.z), v.floor); }
      // broke out of the set foam
      if (p.alive && v.alive && v.foam.frozenPrev && !frozen) { this.foamFx.shatter(new THREE.Vector3(p.x, p.y, p.z), v.floor); v.foam.frozenPrev = false; }
      if (!v.alive && p.alive) { // respawned: clean robot; a robot that drops in from the carrier leaves a streak from the sky and kicks up dust
        v.foam = newFoamView(p.id);
        if (!p.drone) { if (!v.fell) this.tracer(new THREE.Vector3(p.x, p.y + 28, p.z), new THREE.Vector3(p.x, p.y + 0.6, p.z), mate ? 0x9cc8ff : 0xffb0a0, 0.05, 0.6, 220); this.landDust(p.x, p.y, p.z); }
      }
      if (p.alive || !p.fall) v.fell = false;
      v.alive = p.alive;
      if (p.drone && !v.dg) this.buildDrone(v, mate);
      if (v.dg) v.dg.visible = p.alive && p.drone;
      if (!p.alive && p.fall) { // dropping in from the carrier (only a picture: it can't be hit until it lands)
        if (!v.fell) { // a faint guide streak from the sky down to the landing spot, for the length of the fall
          v.fell = true; const gy = v.floor;
          this.tracer(new THREE.Vector3(p.x, p.y + 6, p.z), new THREE.Vector3(p.x, gy + 0.05, p.z), mate ? 0x9cc8ff : 0xffb0a0, 0.04, 0.45, Math.max(120, (1 - p.fall) * DROP_FALL_TICKS * TICK_MS));
        }
        if (v.clip) { v.mat.clippingPlanes = null; v.mat.needsUpdate = true; v.clip = null; }
        v.badge.visible = v.ring.visible = false; if (v.dg) v.dg.visible = false;
        v.legL.rotation.x = -0.35 * (1 - p.fall); v.legR.rotation.x = 0.2 * (1 - p.fall); // tucks its legs on the way down
        v.g.visible = true; v.g.position.set(p.x, p.y, p.z); v.g.rotation.set(0.22 * (1 - p.fall), p.yaw, 0, 'YXZ'); v.g.updateMatrix();
      } else if (!p.alive) {
        v.deathT += frameMs; v.g.visible = false;
        if (v.clip) { v.mat.clippingPlanes = null; v.mat.needsUpdate = true; v.clip = null; }
      } else if (p.build > 0) { this.buildingFx(v, p, mate, frameMs); continue;
      } else if (p.drone && v.dg) { // kamikaze drone: banks into its motion, rotors spin; shot down = foam-wrapped, tumbling
        v.g.visible = false; v.badge.visible = v.ring.visible = false;
        const dg = v.dg; const vx = (p.x - dg.position.x) / Math.max(1, frameMs) * 1000, vz = (p.z - dg.position.z) / Math.max(1, frameMs) * 1000;
        const c = Math.cos(p.yaw), s = Math.sin(p.yaw), fwd = -(vx * s + vz * c), side = vx * c - vz * s;
        const kf = Math.min(1, frameMs / 120);
        v.tilt += (Math.max(-0.45, Math.min(0.45, -fwd * 0.035)) - v.tilt) * kf; v.roll += (Math.max(-0.45, Math.min(0.45, -side * 0.035)) - v.roll) * kf;
        const down = frozen; if (v.dpod) v.dpod.visible = down;
        if (down) { v.tilt += frameMs * 0.004; v.roll += frameMs * 0.006; }
        dg.position.set(p.x, p.y, p.z); dg.rotation.set(v.tilt, p.yaw, v.roll, 'YXZ');
        const spin = down ? 0.004 : 0.06; for (const r of v.rotors) r.rotation.y += frameMs * spin;
        if (v.hitT > 0) { v.hitT -= frameMs; v.mat.emissiveIntensity = Math.max(0, v.hitT / 140) * 0.7; }
        continue;
      } else {
        if (v.clip) { this.builtFx(v, p); }
        v.flinch = Math.max(0, v.flinch - frameMs / 160);
        const fl = frozen ? 0 : v.flinch;
        v.g.visible = true; v.g.rotation.set(-fl * 0.18, p.yaw, 0, 'YXZ'); v.g.position.set(p.x, p.y, p.z);
        { // level of detail: plain-box robot when it covers few pixels (distance scaled by zoom)
          const d = this.camera.position.distanceTo(v.g.position) * this.camera.fov / this.baseFov, far = v.lod ? d > 13 : d > 15;
          if ((far ? 1 : 0) !== v.lod) { v.lod = far ? 1 : 0; const G = robotGeo(mate ? 1 : 0, v.lod); (v.g.children[0] as THREE.Mesh).geometry = G.body; (v.legL as THREE.Mesh).geometry = (v.legR as THREE.Mesh).geometry = G.leg; }
        }
        v.g.updateMatrix();
        v.foam.foam = p.foam; v.foam.ft = p.ft;
        const setFoam = (p.foam & (PF_FROZEN | PF_HARD)) !== 0; v.badge.visible = setFoam; v.ring.visible = setFoam;
        this.foamFx.add(v.g.matrix, v.foam, frameMs, v.g.position);
      }
      if (v.hitT > 0) { v.hitT -= frameMs; v.mat.emissiveIntensity = Math.max(0, v.hitT / 140) * 0.7; v.mat.emissive.setHex(0xffe060); }
      if (v.flashT > 0) { v.flashT -= frameMs; if (v.flashT <= 0) v.flash.visible = false; }
    }
    for (const [id, v] of this.players) if (!seen.has(id)) { this.scene.remove(v.g); if (v.dg) this.scene.remove(v.dg); this.players.delete(id); }
    for (const p of list) { // soft contact shadow under each player, shrinking while they are in the air
      let b = this.blobs.get(p.id); if (!b) { b = new THREE.Mesh(this.blobGeo, this.blobMat); b.renderOrder = 1; this.scene.add(b); this.blobs.set(p.id, b); }
      const v = this.players.get(p.id); b.visible = !!v && (v.g.visible || !!v.dg?.visible);
      const gy = v ? v.floor : 0;
      const k = Math.max(0.3, 1 - (p.y - gy) * 0.35); b.position.set(p.x, gy + 0.03, p.z); b.scale.setScalar(k);
    }
    for (const [id, b] of this.blobs) if (!seen.has(id)) { this.scene.remove(b); this.blobs.delete(id); }
    this.foamFx.end();
  }

  // pooled effects: no allocations per shot (avoids GC hitches)
  private tracerGeo = (() => { const g = new THREE.CylinderGeometry(0.012, 0.012, 1, 8, 1, true); g.rotateX(Math.PI / 2); return g; })();
  private tracerPool: Tracer[] = [];
  private tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xffe08a, radius = 0.012, alpha = 0.85, life = 90) {
    const len = from.distanceTo(to); if (len < 0.5) return;
    let tr = this.tracerPool.find(t => t.life <= 0);
    if (!tr) {
      if (this.tracerPool.length >= 40) tr = this.tracerPool.reduce((a, b) => (a.life < b.life ? a : b));
      else { const m = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); m.frustumCulled = false; this.scene.add(m); tr = { line: m, life: 0, max: 90 }; this.tracerPool.push(tr); }
    }
    const m = tr.line; (m.material as THREE.MeshBasicMaterial).color.setHex(color);
    m.position.copy(from).lerp(to, 0.5); m.lookAt(to); const k = radius / 0.012; m.scale.set(k, k, len); m.visible = true; m.userData.alpha = alpha;
    tr.life = tr.max = life;
  }

  /** world-space hit point and surface normal of a ray against the map */
  private impact(o: number[], d: number[]) {
    const t = raycastMap(o, d, WEAPON_RANGE);
    const p = new THREE.Vector3(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t);
    let n = new THREE.Vector3(0, 1, 0);
    if (p.y > 0.02) {
      let best = 1e9;
      for (const b of MAP_BOXES) {
        if (p.x < b.min[0] - 0.02 || p.x > b.max[0] + 0.02 || p.y < b.min[1] - 0.02 || p.y > b.max[1] + 0.02 || p.z < b.min[2] - 0.02 || p.z > b.max[2] + 0.02) continue;
        const cands: [number, THREE.Vector3][] = [
          [Math.abs(p.x - b.min[0]), new THREE.Vector3(-1, 0, 0)], [Math.abs(p.x - b.max[0]), new THREE.Vector3(1, 0, 0)],
          [Math.abs(p.y - b.min[1]), new THREE.Vector3(0, -1, 0)], [Math.abs(p.y - b.max[1]), new THREE.Vector3(0, 1, 0)],
          [Math.abs(p.z - b.min[2]), new THREE.Vector3(0, 0, -1)], [Math.abs(p.z - b.max[2]), new THREE.Vector3(0, 0, 1)],
        ];
        for (const [dist, nn] of cands) if (dist < best) { best = dist; n = nn; }
      }
    }
    return { p, n, t };
  }

  private sparksAt(p: THREE.Vector3, n: THREE.Vector3, count = 8) {
    for (let k = 0; k < count; k++) {
      const i = this.sparkIdx = (this.sparkIdx + 1) % this.sparkLife.length;
      this.sparkPos[i * 3] = p.x; this.sparkPos[i * 3 + 1] = p.y; this.sparkPos[i * 3 + 2] = p.z;
      this.sparkVel[i * 3] = n.x * 3 + (Math.random() - 0.5) * 4; this.sparkVel[i * 3 + 1] = n.y * 3 + Math.random() * 3; this.sparkVel[i * 3 + 2] = n.z * 3 + (Math.random() - 0.5) * 4;
      this.sparkLife[i] = 0.25 + Math.random() * 0.2;
    }
  }

  private decalAt(p: THREE.Vector3, n: THREE.Vector3) {
    const d = this.decals[this.decalIdx = (this.decalIdx + 1) % this.decals.length];
    d.position.copy(p).addScaledVector(n, 0.01); d.lookAt(p.clone().add(n)); d.rotateZ(Math.random() * 6); d.visible = true;
  }

  puff(pos: { x: number; y: number; z: number }, color: number, size = 0.45) {
    let pf = this.puffs.find(q => q.life <= 0);
    if (!pf) {
      if (this.puffs.length >= 32) pf = this.puffs.reduce((a, b) => (a.life < b.life ? a : b));
      else { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.puffTex, transparent: true, depthWrite: false })); this.scene.add(s); pf = { s, life: 0 }; this.puffs.push(pf); }
    }
    pf.s.material.color.setHex(color); pf.s.position.set(pos.x, pos.y, pos.z); pf.s.scale.setScalar(size); pf.s.visible = true; pf.life = 260;
  }

  /** screen position of a world point (for damage numbers) */
  project(x: number, y: number, z: number) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, behind: v.z > 1 };
  }
  playerPos(id: number) { const v = this.players.get(id); return v ? v.g.position : null; }

  /** victim hit puff at the victim's rendered position */
  // ---- blood ----
  private bloodN = 600;
  private bloodPos = new Float32Array(600 * 3).fill(-999); private bloodVel = new Float32Array(600 * 3); private bloodLife = new Float32Array(600); private bloodIdx = 0;
  private bloodGeo = new THREE.BufferGeometry();
  private splats: THREE.Mesh[] = []; private splatIdx = 0;
  private initBlood() {
    this.bloodGeo.setAttribute('position', new THREE.BufferAttribute(this.bloodPos, 3));
    const pts = new THREE.Points(this.bloodGeo, new THREE.PointsMaterial({ color: 0xffd21f, size: 0.12, map: radialTex('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), transparent: true, depthWrite: false, alphaTest: 0.05 }));
    pts.frustumCulled = false; this.scene.add(pts);
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(255,210,31,0.95)';
    g.beginPath(); g.arc(64, 64, 26, 0, 7); g.fill();
    for (let i = 0; i < 16; i++) { const a = Math.random() * 6.28, d = 22 + Math.random() * 34, r = 3 + Math.random() * 8; g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, 7); g.fill(); }
    const tex = new THREE.CanvasTexture(c);
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 }));
      m.visible = false; this.scene.add(m); this.splats.push(m);
    }
  }
  private splatAt(p: THREE.Vector3, n: THREE.Vector3, size: number) {
    const m = this.splats[this.splatIdx = (this.splatIdx + 1) % this.splats.length];
    m.position.copy(p).addScaledVector(n, 0.012); m.lookAt(p.clone().add(n)); m.rotateZ(Math.random() * 6.28);
    m.scale.setScalar(size); m.visible = true; (m.material as THREE.MeshBasicMaterial).opacity = 1; m.userData.life = 8000;
  }

  /** foam round bursting on a robot: flash, flinch, lime droplets along the shot, splatter behind.
   *  stacks = foam stacks after this hit (from the hit event, shown before the snapshot catches up) */
  hitPuff(id: number, head: boolean, from?: { x: number; z: number }, stacks = 0, harden = false) {
    const v = this.players.get(id); if (!v) return;
    if (!this.bloodGeo.attributes.position) this.initBlood();
    v.hitT = 140; v.flinch = head ? 1 : 0.6;
    if (stacks) { v.foam.ev = stacks; v.foam.evT = 450; }
    if (harden && head) v.foam.head = true;
    const hp = new THREE.Vector3(v.g.position.x, v.g.position.y + (head ? 1.62 : 1.15), v.g.position.z);
    const dir = new THREE.Vector3(from ? hp.x - from.x : 0, 0, from ? hp.z - from.z : 1); dir.normalize();
    const count = head ? 70 : 36;
    for (let k = 0; k < count; k++) {
      const i = this.bloodIdx = (this.bloodIdx + 1) % this.bloodN;
      this.bloodPos[i * 3] = hp.x + (Math.random() - 0.5) * 0.15; this.bloodPos[i * 3 + 1] = hp.y + (Math.random() - 0.5) * 0.15; this.bloodPos[i * 3 + 2] = hp.z + (Math.random() - 0.5) * 0.15;
      const sp = (head ? 4.5 : 3) * (0.4 + Math.random());
      this.bloodVel[i * 3] = dir.x * sp + (Math.random() - 0.5) * 2.4;
      this.bloodVel[i * 3 + 1] = (Math.random() * 2.2) + (head ? 1 : 0.3);
      this.bloodVel[i * 3 + 2] = dir.z * sp + (Math.random() - 0.5) * 2.4;
      this.bloodLife[i] = 0.45 + Math.random() * 0.45;
    }
    this.puff(hp, 0xfff0a0, head ? 1.6 : 1.2);
    this.puff(hp.clone().addScaledVector(dir, 0.5), 0xffd21f, head ? 1.1 : 0.8);
    // splatter on whatever is behind the victim (within 3.5m), and a drop on the floor
    const o = [hp.x, hp.y, hp.z], d = [dir.x, -0.15, dir.z];
    const imp = this.impact(o, d);
    if (imp.t < 3.5) this.splatAt(imp.p, imp.n, head ? 0.9 : 0.6);
  }

  private updateBlood(dt: number, frameMs: number) {
    if (!this.bloodGeo.attributes.position) return;
    for (let i = 0; i < this.bloodN; i++) {
      if (this.bloodLife[i] <= 0) continue;
      this.bloodLife[i] -= dt;
      if (this.bloodLife[i] <= 0 || this.bloodPos[i * 3 + 1] < 0.02) { this.bloodLife[i] = 0; this.bloodPos[i * 3 + 1] = -999; continue; }
      this.bloodVel[i * 3 + 1] -= 14 * dt;
      for (let a = 0; a < 3; a++) this.bloodPos[i * 3 + a] += this.bloodVel[i * 3 + a] * dt;
    }
    (this.bloodGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    for (const m of this.splats) {
      if (!m.visible) continue;
      m.userData.life -= frameMs;
      if (m.userData.life < 2000) (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, m.userData.life / 2000);
      if (m.userData.life <= 0) m.visible = false;
    }
  }

  /** returns the distance to the impact point (for the impact sound) */
  localShot(eye: { x: number; y: number; z: number }, yaw: number, pitch: number): number {
    const o = [eye.x, eye.y, eye.z], d = aimDir(yaw, pitch);
    const { p, n } = this.impact(o, d);
    const self = this.tp ? this.players.get(this.selfId) : undefined;
    const muzzle = self // third person: the tracer leaves my robot's gun (the shot itself is still the eye ray above)
      ? new THREE.Vector3(0.12, 1.26, -0.88).applyEuler(new THREE.Euler(0, yaw, 0)).add(new THREE.Vector3(eye.x, eye.y - EYE_HEIGHT, eye.z))
      : new THREE.Vector3(0.16, -0.12, -0.9).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).add(new THREE.Vector3(eye.x, eye.y, eye.z));
    // white beam exactly as wide as the hit zone (AIM_PAD on each side), so what you see is what hits
    // glow as wide as the hit zone; starts a few metres out so it doesn't blot out the view right in front of the gun
    { const len = muzzle.distanceTo(p); if (len > 4) this.tracer(muzzle.clone().lerp(p, 3.5 / len), p, 0xffffff, AIM_PAD, 0.5, 170); }
    this.tracer(muzzle, p, 0xfff4c0, 0.022, 1, 170);       // bright core so it reads against the sky
    this.sparksAt(p, n); this.decalAt(p, n); this.puff(p, 0xffe27a, 0.45);
    if (self) { self.flash.visible = true; self.flash.material.rotation = Math.random() * 6; self.flashT = 50; if (this.muzzleLight) { this.muzzleLight.position.copy(muzzle); this.muzzleLight.intensity = 6; } return p.distanceTo(new THREE.Vector3(eye.x, eye.y, eye.z)); }
    this.vmFlash.visible = true; this.vmFlash.material.rotation = Math.random() * 6; this.flashLife = 45;
    if (this.muzzleLight) { this.muzzleLight.position.copy(muzzle); this.muzzleLight.intensity = 6; }
    this.recoilV += 0.5; // short straight slide-back only: no muzzle climb, no camera shake
    { const c = this.casings.reduce((a, b) => (a.life < b.life ? a : b)); // eject a brass casing
      c.m.position.set(0.24, -0.13, -0.5); c.v.set(0.9 + Math.random() * 0.4, 0.9 + Math.random() * 0.4, 0.15); c.r.set(Math.random() * 20, Math.random() * 20, Math.random() * 20); c.life = 450; c.m.visible = true; }
    return p.distanceTo(new THREE.Vector3(eye.x, eye.y, eye.z));
  }

  remoteShot(p: RemoteView) {
    const o = [p.x, p.y + EYE_HEIGHT, p.z], d = aimDir(p.yaw, p.pitch);
    const { p: hit, n } = this.impact(o, d);
    const v = this.players.get(p.id);
    const from = new THREE.Vector3(0.12, 1.26, -0.88).applyEuler(new THREE.Euler(0, p.yaw, 0)).add(new THREE.Vector3(p.x, p.y, p.z));
    this.tracer(from, hit, 0xffd84a, 0.02, 1, 130);
    this.sparksAt(hit, n, 5); this.decalAt(hit, n);
    if (v) { v.flash.visible = true; v.flash.material.rotation = Math.random() * 6; v.flashT = 50; }
  }

  render(frameMs: number, eye: { x: number; y: number; z: number }, yaw: number, pitch: number, alive: boolean, roll = 0) {
    const dt = frameMs / 1000;
    // camera shake from own fire (tiny, purely visual)
    this.shake = Math.max(0, this.shake - dt * 6);
    const sh = 0;
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.rotation.set(pitch + (Math.random() - 0.5) * sh, yaw + (Math.random() - 0.5) * sh, roll);

    // view model: recoil spring, bob, sway, reload dip
    this.recoilV -= this.recoil * 180 * dt + this.recoilV * 14 * dt;
    this.recoil = Math.max(0, this.recoil + this.recoilV * dt * 10);
    if (this.recoil < 0.0001 && this.recoilV < 0) { this.recoil = 0; this.recoilV = 0; }
    const sp = this.view.onGround ? Math.min(1, this.view.speed / 7) : 0;
    this.bobT += dt * (6 + 5 * sp) * (sp > 0.05 ? 1 : 0.25);
    let dyaw = yaw - this.lastYaw; if (dyaw > Math.PI) dyaw -= 2 * Math.PI; if (dyaw < -Math.PI) dyaw += 2 * Math.PI;
    this.swayX += (Math.max(-0.05, Math.min(0.05, dyaw * 0.6)) - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (Math.max(-0.05, Math.min(0.05, (pitch - this.lastPitch) * 0.6)) - this.swayY) * Math.min(1, dt * 10);
    this.lastYaw = yaw; this.lastPitch = pitch;
    const rf = this.view.reloadFrac, rdip = rf > 0 ? Math.sin(rf * Math.PI) : 0;
    const g = this.gun;
    g.position.set(this.swayX + Math.sin(this.bobT) * 0.012 * (sp + 0.15), -this.swayY + Math.abs(Math.cos(this.bobT)) * 0.012 * (sp + 0.15) - rdip * 0.12, this.recoil * 0.025);
    g.rotation.set(rdip * 0.5, this.swayX * 1.5, rdip * 0.6);
    this.gunRoot.visible = alive && this.zoom < 0.7;
    const fov = this.baseFov + (this.scopeFov - this.baseFov) * this.zoom;
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    if (this.flashLife > 0) { this.flashLife -= frameMs; if (this.flashLife <= 0) this.vmFlash.visible = false; }
    if (this.muzzleLight) this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - frameMs * 0.2);

    for (const t of this.tracerPool) {
      if (t.life <= 0) continue;
      t.life -= frameMs;
      (t.line.material as THREE.MeshBasicMaterial).opacity = Math.min(1, Math.max(0, t.life / t.max) / 0.6) * (t.line.userData.alpha ?? 0.85);
      if (t.life <= 0) t.line.visible = false;
    }
    for (const pf of this.puffs) {
      if (pf.life <= 0) continue;
      pf.life -= frameMs;
      pf.s.scale.multiplyScalar(1 + dt * 2.5); pf.s.material.opacity = Math.max(0, pf.life / 260);
      if (pf.life <= 0) pf.s.visible = false;
    }
    for (let i = 0; i < this.sparkLife.length; i++) {
      if (this.sparkLife[i] <= 0) continue;
      this.sparkLife[i] -= dt;
      if (this.sparkLife[i] <= 0) { this.sparkPos[i * 3 + 1] = -999; continue; }
      this.sparkVel[i * 3 + 1] -= 12 * dt;
      for (let a = 0; a < 3; a++) this.sparkPos[i * 3 + a] += this.sparkVel[i * 3 + a] * dt;
    }
    (this.sparkGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.updateBlood(dt, frameMs); this.updateBursts(frameMs);
    this.foamFx.update(frameMs);
    { // own foam on the launcher and sleeves
      const f = this.selfFoam; for (let i = 0; i < FOAM_MAX; i++) f.pops[i] = i < f.stacks || f.set > 0 ? (f.pops[i] < 0 ? 0 : f.pops[i] + frameMs) : -1;
      vmFoam(this.vmFoamMesh, f.stacks, f.set, f.frozen, f.pops, this.foamFx.time);
    }
    this.skyTime.value += dt;
    for (const c of this.casings) {
      if (c.life <= 0) continue; c.life -= frameMs;
      c.v.y -= 6 * dt; c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.x += c.r.x * dt; c.m.rotation.y += c.r.y * dt; c.m.rotation.z += c.r.z * dt;
      if (c.life <= 0) c.m.visible = false;
    }
    { // dust drifts slowly and wraps around the camera
      const a = this.dust.geometry.attributes.position as THREE.BufferAttribute, arr = a.array as Float32Array, cp = this.camera.position;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += dt * 0.12; arr[i + 1] += Math.sin(this.skyTime.value * 0.5 + i) * dt * 0.05;
        for (let k = 0; k < 3; k++) { const d = arr[i + k] - (k === 0 ? cp.x : k === 1 ? cp.y : cp.z); if (d > 8) arr[i + k] -= 16; else if (d < -8) arr[i + k] += 16; }
      }
      a.needsUpdate = true;
    }

    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (!this.tp) { this.renderer.clearDepth(); this.renderer.render(this.vmScene, this.vmCamera); } // third person: no first-person gun
  }
}
