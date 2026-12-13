// The arena look: sky, light, image-based environment (reflections), PBR surfaces, the skyline, floor contact shadows
// and glowing trims. Pure visuals: collision comes from shared/map (the boxes are drawn exactly where they collide).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Box } from '../shared/map';
import { barrierSet, buildingSet, carSet, cargoSet, facadeTex, floorSet, PbrSet, steelSet, wallSet } from './textures';

export interface Theme {
  skyTop: number; skyHor: number; sunDir: [number, number, number]; sunColor: number; sunI: number;
  hemiSky: number; hemiGround: number; hemiI: number; envI: number; fog: number; fogNear: number; fogFar: number;
  exposure: number; trim: number; cloud: number; outside: number; floorTint: number; cityLit: number;
}
/** default look: late-afternoon haze over a ruined industrial city, low warm sun, cool shadows */
export const THEME_DUSK: Theme = {
  skyTop: 0x41658f, skyHor: 0xe4bc9a, sunDir: [-0.55, 0.42, 0.45], sunColor: 0xffd2a0, sunI: 3.0,
  hemiSky: 0xa8bdd8, hemiGround: 0x3b342c, hemiI: 0.7, envI: 1.0, fog: 0x958f8a, fogNear: 40, fogFar: 170,
  exposure: 1.1, trim: 0x8fe3ff, cloud: 0xf2e0d0, outside: 0x4a4740, floorTint: 0xffffff, cityLit: 1,
};
export const THEMES: Record<string, Theme> = {
  dusk: THEME_DUSK,
  /** urban battle: smoke-filled overcast evening, dim orange sun through the haze */
  smoke: { skyTop: 0x3b4656, skyHor: 0x9a8a7c, sunDir: [0.5, 0.35, -0.55], sunColor: 0xffc48a, sunI: 2.4, hemiSky: 0x9aa6b8, hemiGround: 0x2e2a26, hemiI: 0.85,
    envI: 0.9, fog: 0x6f6a66, fogNear: 28, fogFar: 125, exposure: 1.15, trim: 0xffa040, cloud: 0x8d8580, outside: 0x34322f, floorTint: 0xd8d2c8, cityLit: 1.3 },
  /** desert refinery: high hot sun, pale sky, dusty haze */
  desert: { skyTop: 0x5f97d0, skyHor: 0xf1d9b4, sunDir: [-0.35, 0.78, 0.3], sunColor: 0xfff1da, sunI: 3.4, hemiSky: 0xbfd4ea, hemiGround: 0x7a6248, hemiI: 0.75,
    envI: 1.0, fog: 0xd2bfa2, fogNear: 50, fogFar: 210, exposure: 1.0, trim: 0x7fffd0, cloud: 0xffffff, outside: 0xb09068, floorTint: 0xf0dcc0, cityLit: 0.3 },
  /** night harbour: dark navy sky, cool floodlight from high up, amber lamps */
  night: { skyTop: 0x0a1222, skyHor: 0x2b3850, sunDir: [0.3, 0.85, -0.25], sunColor: 0xd4e2ff, sunI: 2.7, hemiSky: 0x6f84b0, hemiGround: 0x2a2b33, hemiI: 1.6,
    envI: 1.2, fog: 0x1c2333, fogNear: 34, fogFar: 140, exposure: 1.4, trim: 0xffb347, cloud: 0x3a4660, outside: 0x101318, floorTint: 0xc8ccd6, cityLit: 2.2 },
};

export type Kind = 'wall' | 'steel' | 'cargo' | 'barrier' | 'deck' | 'building' | 'car' | 'tank' | 'rubble';
/** surface kind of a map box when the map does not name one */
export function autoKind(b: Box): Kind {
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
  if (w > 10 || d > 10) return 'wall';
  if (h >= 3 && w >= 4) return 'steel';
  if (h <= 1.25 && Math.max(w, d) > 6) return 'deck';
  if (h <= 1.25) return 'barrier';
  if (Math.max(w, d) <= 6) return 'cargo';
  return 'wall';
}

function kindOf(b: Box): Kind { return (b.k as Kind | undefined) ?? autoKind(b); }

const skyVert = 'varying vec3 vp; void main(){ vp = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
const skyFrag = `uniform vec3 top; uniform vec3 hor; uniform vec3 cloud; uniform vec3 sunCol; uniform vec3 sunDir; uniform float time; varying vec3 vp;
  float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < OCT; k++) { s += a * vn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
  void main(){
    float h = clamp(vp.y*1.4,0.0,1.0); vec3 col = mix(hor, top, pow(h,0.55));
    float sd = max(dot(vp, sunDir), 0.0);
    col += sunCol * pow(sd, 6.0) * 0.35 * (1.0 - h * 0.6);           // warm haze around the sun
    if (vp.y > 0.01) {
      vec2 uv = vp.xz / (vp.y + 0.1) * 1.1 + vec2(time * 0.006, time * 0.002);
      float n = fbm(uv), c = smoothstep(0.45, 0.8, n) * smoothstep(0.01, 0.22, vp.y);
      vec3 cc = mix(cloud * 0.55, cloud, smoothstep(0.5, 0.9, n)) + sunCol * pow(sd, 4.0) * 0.4; // lit rims toward the sun
      col = mix(col, cc, c * 0.8);
    }
    col += sunCol * (pow(sd, 900.0) * 4.0 + pow(sd, 40.0) * 0.25);
    col = mix(col, hor * 0.55, smoothstep(0.0, -0.25, vp.y));         // below the horizon: dark haze
    gl_FragColor = vec4(col, 1.0); }`;

function skyMesh(t: Theme, time: { value: number }, oct: number) {
  return new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, defines: { OCT: oct },
    uniforms: { top: { value: new THREE.Color(t.skyTop) }, hor: { value: new THREE.Color(t.skyHor) }, cloud: { value: new THREE.Color(t.cloud) }, sunCol: { value: new THREE.Color(t.sunColor) }, sunDir: { value: new THREE.Vector3(...t.sunDir).normalize() }, time },
    vertexShader: skyVert, fragmentShader: skyFrag,
  }));
}

/** Box with UVs scaled to world size (constant texel density) and a vertex-colour darkening near its foot (ambient occlusion). */
function worldBox(b: Box, density: number, vDensity = density) {
  const tint = new THREE.Color(b.t ?? (kindOf(b) === 'cargo' ? 0x7d8ca0 : 0xffffff));
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
  const geo = new THREE.BoxGeometry(w, h, d, 1, Math.max(1, Math.ceil(h / 0.8)), 1);
  const uv = geo.attributes.uv as THREE.BufferAttribute, pos = geo.attributes.position as THREE.BufferAttribute, nrm = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
    const fw = nx > 0.5 ? d : w, fh = ny > 0.5 ? d : h;
    uv.setXY(i, uv.getX(i) * fw * density, uv.getY(i) * fh * (ny > 0.5 ? density : vDensity));
  }
  geo.translate((b.max[0] + b.min[0]) / 2, (b.max[1] + b.min[1]) / 2, (b.max[2] + b.min[2]) / 2);
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { // the floor's contact shadow continues up the wall: darker at the foot
    const y = pos.getY(i), k = b.min[1] > 0.05 ? 1 : 0.55 + 0.45 * Math.min(1, Math.max(0, y / 1.4)) ** 0.8;
    col[i * 3] = k * tint.r; col[i * 3 + 1] = k * tint.g; col[i * 3 + 2] = k * tint.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

export interface World { root: THREE.Group; sun: THREE.DirectionalLight; zones: THREE.Mesh[]; envTex: THREE.Texture | null; fog: THREE.Fog; exposure: number; envI: number; }
/** show a built world: its group in the scene plus the scene-wide fog/sky colour/reflections/exposure it was made with */
export function showWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, w: World) {
  if (w.root.parent !== scene) scene.add(w.root);
  scene.fog = w.fog; scene.background = w.fog.color; scene.environment = w.envTex; scene.environmentIntensity = w.envI;
  renderer.toneMappingExposure = w.exposure;
}
const texCache = new Map<string, THREE.Texture>();
function cachedTex(key: string, make: () => THREE.Texture) { let v = texCache.get(key); if (!v) texCache.set(key, v = make()); return v; }
/** surface sets are drawn once per session and shared by every map */
const setCache = new Map<string, PbrSet>();
function cached(key: string, make: () => PbrSet) { let v = setCache.get(key); if (!v) setCache.set(key, v = make()); return v; }
/** free a world built by buildWorld (geometry, per-map textures; shared surface sets stay) */
export function disposeWorld(w: World) {
  w.root.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); const mat = m.material as THREE.Material | undefined; if (mat) mat.dispose(); });
}
/** reflection maps per theme: rendered once, shared by both surface tiers of a map */
const envCache = new Map<Theme, THREE.Texture>();

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, boxes: Box[], opts: { mobile: boolean; pbr: boolean; env: boolean; shadows: boolean; theme?: Theme; time: { value: number } }): World {
  const t = opts.theme ?? THEME_DUSK, pbr = opts.pbr;
  const root = new THREE.Group(); scene.add(root);
  const sceneAdd = scene; scene = root as unknown as THREE.Scene; // everything below goes into the map's group
  renderer.toneMappingExposure = t.exposure;
  const fogColor = new THREE.Color(t.fog);
  sceneAdd.fog = new THREE.Fog(fogColor, t.fogNear, t.fogFar);
  sceneAdd.background = fogColor;
  const sky = skyMesh(t, opts.time, opts.mobile ? 3 : 4);
  sky.renderOrder = 1; scene.add(sky); // drawn after the opaque scene: the cloud shader only runs where sky is visible

  // image-based lighting: the sky (and a dark ground) pre-filtered once into an environment map. This is what gives the
  // metal its reflections and the shadows their soft sky fill. Built once per map load, costs nothing per frame.
  let envTex: THREE.Texture | null = null;
  if (opts.env && envCache.has(t)) envTex = envCache.get(t)!;
  else if (opts.env) {
    const es = new THREE.Scene(); es.add(skyMesh(t, { value: 0 }, 3));
    const gnd = new THREE.Mesh(new THREE.CircleGeometry(250, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(t.hemiGround).multiplyScalar(0.8) })); gnd.rotation.x = -Math.PI / 2; gnd.position.y = -2; es.add(gnd);
    const pm = new THREE.PMREMGenerator(renderer); envTex = pm.fromScene(es, 0.02, 0.1, 500).texture; pm.dispose(); envCache.set(t, envTex);
  }
  if (envTex) { sceneAdd.environment = envTex; sceneAdd.environmentIntensity = t.envI; }

  scene.add(new THREE.HemisphereLight(t.hemiSky, t.hemiGround, opts.env ? t.hemiI : t.hemiI * 2.2));
  const sun = new THREE.DirectionalLight(t.sunColor, t.sunI);
  sun.position.set(...t.sunDir).normalize().multiplyScalar(60);
  if (opts.shadows) {
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 160;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  }
  scene.add(sun);

  const mk = (s: PbrSet, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => pbr
    ? new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughnessMap: s.roughnessMap, roughness: 1, metalness: 0, vertexColors: true, ...extra })
    : new THREE.MeshLambertMaterial({ map: s.map, vertexColors: true, emissive: extra.emissive ?? 0, emissiveIntensity: extra.emissiveIntensity ?? 1, emissiveMap: extra.emissiveMap ?? null });

  // ---- floor: concrete slabs + baked contact shadows around every box standing on it
  const half = 31;
  const fs = cached('floor' + pbr, () => floorSet(pbr)); fs.map.repeat.set(62 / 4, 62 / 4); fs.normalMap?.repeat.set(62 / 4, 62 / 4); fs.roughnessMap?.repeat.set(62 / 4, 62 / 4);
  const ao = (() => {
    const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, N, N);
    const px = (v: number) => (v + half) / (2 * half) * N;
    const pass = (blur: number, grow: number, a: number) => {
      g.filter = `blur(${blur}px)`; g.fillStyle = `rgba(0,0,0,${a})`;
      for (const b of boxes) if (b.min[1] < 0.05) { const gr = Math.min(grow, (b.max[1] - b.min[1]) * 0.5); g.fillRect(px(b.min[0] - gr), px(b.min[2] - gr), px(b.max[0] + gr) - px(b.min[0] - gr), px(b.max[2] + gr) - px(b.min[2] - gr)); }
    };
    pass(10, 0.9, 0.35); pass(3, 0.15, 0.45); g.filter = 'none';
    const tx = new THREE.CanvasTexture(c); tx.flipY = false; return tx;
  })();
  const floorMat = pbr
    ? new THREE.MeshStandardMaterial({ color: t.floorTint, map: fs.map, normalMap: fs.normalMap, roughnessMap: fs.roughnessMap, roughness: 1, metalness: 0, aoMap: ao, aoMapIntensity: 1 })
    : new THREE.MeshLambertMaterial({ color: t.floorTint, map: fs.map, aoMap: ao, aoMapIntensity: 1 });
  // AO multiplies only ambient light; the colour map is darkened a bit too so the contact shadow shows in full sun
  floorMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', '#include <aomap_fragment>\n  #ifdef USE_AOMAP\n  reflectedLight.directDiffuse *= mix(1.0, texture2D(aoMap, vAoMapUv).r, 0.55);\n  #endif'); };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2 * half, 2 * half), floorMat);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  // the AO texture spans the whole floor once (its own transform, independent of the tiled slabs); world z maps to v
  ao.repeat.set(1, 1);
  { const uv = ground.geometry.attributes.uv as THREE.BufferAttribute; const pos = ground.geometry.attributes.position as THREE.BufferAttribute;
    const uv1 = new Float32Array(uv.count * 2); for (let i = 0; i < uv.count; i++) { uv1[i * 2] = (pos.getX(i) + half) / (2 * half); uv1[i * 2 + 1] = (-pos.getY(i) + half) / (2 * half); }
    ground.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2)); ao.channel = 1; }
  // outside terrain so the arena doesn't float
  const outside = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshLambertMaterial({ color: t.outside }));
  outside.rotation.x = -Math.PI / 2; outside.position.y = -0.3; scene.add(outside); // below the floor: no z-fighting

  { // distant city: dark towers with lit windows (one draw call), fading into the haze
    const ft = cachedTex('facade', facadeTex); const geos: THREE.BufferGeometry[] = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 80; i++) {
      const a = (i / 80) * Math.PI * 2 + rnd() * 0.05, d = 78 + rnd() * 80;
      const w = 8 + rnd() * 14, h = 14 + rnd() * 60 * (d / 120), dd = 7 + rnd() * 10;
      const g = new THREE.BoxGeometry(w, h, dd); const uv = g.attributes.uv as THREE.BufferAttribute, nr = g.attributes.normal as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) { const fw = Math.abs(nr.getX(k)) > 0.5 ? dd : w; uv.setXY(k, uv.getX(k) * fw / 12 + i * 0.37, uv.getY(k) * h / 16); }
      { const n = g.attributes.position.count, col = new Float32Array(n * 3), sd = new THREE.Vector3(...t.sunDir).normalize(), nn = new THREE.Vector3(); // faces toward the sun a little brighter
        g.rotateY(-a); for (let k = 0; k < n; k++) { nn.fromBufferAttribute(g.attributes.normal as THREE.BufferAttribute, k); const l = 0.5 + 0.3 * Math.max(0, nn.dot(sd)) + (nn.y > 0.5 ? 0.08 : 0); col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = l; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
      g.translate(Math.cos(a) * d, h / 2, Math.sin(a) * d); geos.push(g);
      if (rnd() < 0.3) { const sp = new THREE.BoxGeometry(0.6, 8, 0.6); sp.translate(Math.cos(a) * d, h + 4, Math.sin(a) * d); sp.setAttribute('color', new THREE.BufferAttribute(new Float32Array(sp.attributes.position.count * 3).fill(0.6), 3)); geos.push(sp); } // antenna masts
    }
    const city = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshBasicMaterial({ map: ft, vertexColors: true, color: new THREE.Color(1, 1, 1).multiplyScalar(0.45 + 0.25 * t.cityLit) }));
    scene.add(city);
  }

  // spawn-zone boundary lines painted on the floor (tinted blue/red relative to me once my team is known)
  const zones: THREE.Mesh[] = [];
  for (const side of [0, 1]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 58), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    line.rotation.x = -Math.PI / 2; line.position.set(side === 0 ? -24.9 : 24.9, 0.012, 0); scene.add(line); zones.push(line);
  }

  // ---- map boxes, one draw call per surface kind
  const sets: Record<Kind, () => THREE.Material> = {
    wall: () => mk(cached('wall' + pbr, () => wallSet(pbr))),
    rubble: () => mk(cached('wall' + pbr, () => wallSet(pbr))),
    steel: () => mk(cached('steel' + pbr, () => steelSet(pbr)), { metalness: 0.3 }),
    tank: () => mk(cached('steel' + pbr, () => steelSet(pbr)), { metalness: 0.35 }),
    deck: () => mk(cached('barrier' + pbr, () => barrierSet(pbr))),
    cargo: () => mk(cached('cargo' + pbr, () => cargoSet(pbr, -1)), { metalness: 0.25 }),
    barrier: () => mk(cached('barrier' + pbr, () => barrierSet(pbr))),
    building: () => mk(cached('building' + pbr, () => buildingSet(pbr)), { emissive: 0xffffff, emissiveIntensity: 0.9 * t.cityLit, emissiveMap: cached('building' + pbr, () => buildingSet(pbr)).emissiveMap ?? null }),
    car: () => mk(cached('car' + pbr, () => carSet(pbr)), { metalness: 0.45 }),
  };
  const dens: Record<Kind, [number, number]> = { wall: [0.25, 0.25], rubble: [0.5, 0.5], steel: [0.5, 0.5], tank: [0.25, 0.5], cargo: [0.5, 0.5], barrier: [0.5, 1], deck: [0.25, 1], building: [0.25, 0.25], car: [0.25, 1] };
  const groups = new Map<Kind, THREE.BufferGeometry[]>(), trims: THREE.BufferGeometry[] = [];
  boxes.forEach((b) => {
    const k = kindOf(b);
    const h = b.max[1] - b.min[1];
    let geo: THREE.BufferGeometry;
    if (k === 'cargo') { // every side shows the whole container face once
      const w = b.max[0] - b.min[0], d = b.max[2] - b.min[2];
      geo = worldBox(b, 1, 1);
      const uv = geo.attributes.uv as THREE.BufferAttribute, nr = geo.attributes.normal as THREE.BufferAttribute;
      for (let j = 0; j < uv.count; j++) { const nx = Math.abs(nr.getX(j)), ny = Math.abs(nr.getY(j)); const fw = nx > 0.5 ? d : w, fh = ny > 0.5 ? d : h; uv.setXY(j, uv.getX(j) / fw * Math.max(1, Math.round(fw / 3)), uv.getY(j) / fh); }
    } else geo = worldBox(b, dens[k][0], dens[k][1]);
    if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(geo);
    if ((k === 'wall' || k === 'steel') && h >= 2.5 && h < 8) { // thin light strip just under the top edge, on all four sides
      const w = b.max[0] - b.min[0], d = b.max[2] - b.min[2], y = b.max[1] - 0.22, cx = (b.max[0] + b.min[0]) / 2, cz = (b.max[2] + b.min[2]) / 2;
      for (const [sx, sz, lw, ld] of [[0, -d / 2 - 0.006, w * 0.96, 0.01], [0, d / 2 + 0.006, w * 0.96, 0.01], [-w / 2 - 0.006, 0, 0.01, d * 0.96], [w / 2 + 0.006, 0, 0.01, d * 0.96]] as const) {
        const g = new THREE.BoxGeometry(lw, 0.035, ld); g.translate(cx + sx, y, cz + sz); trims.push(g);
      }
    }
  });
  for (const [k, geos] of groups) {
    const m = new THREE.Mesh(mergeGeometries(geos), sets[k]()); m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  if (trims.length) scene.add(new THREE.Mesh(mergeGeometries(trims), new THREE.MeshBasicMaterial({ color: t.trim, toneMapped: false })));
  return { root, sun, zones, envTex, fog: sceneAdd.fog as THREE.Fog, exposure: t.exposure, envI: t.envI };
}
