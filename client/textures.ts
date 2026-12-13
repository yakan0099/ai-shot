import * as THREE from 'three';

function rand(seed: number) { return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, r: () => number) => void, seed = 7) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!; draw(g, rand(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function noise(g: CanvasRenderingContext2D, r: () => number, size: number, n: number, alpha: number, light = false) {
  for (let i = 0; i < n; i++) {
    const v = light ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${r() * alpha})`;
    const s = 1 + r() * 3; g.fillRect(r() * size, r() * size, s, s);
  }
}

export function concreteTex() {
  return canvasTex(256, (g, r) => {
    g.fillStyle = '#b9b2a5'; g.fillRect(0, 0, 256, 256);
    noise(g, r, 256, 5000, 0.12); noise(g, r, 256, 2500, 0.1, true);
    for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(80,70,60,${r() * 0.08})`; g.beginPath(); g.arc(r() * 256, r() * 256, 10 + r() * 40, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(60,55,48,.55)'; g.lineWidth = 2;
    g.strokeRect(1, 1, 254, 254); g.beginPath(); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke();
    g.fillStyle = 'rgba(60,55,48,.5)'; for (const [x, y] of [[16, 16], [240, 16], [16, 240], [240, 240], [16, 112], [240, 112]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
  }, 3);
}
export function crateTex() {
  return canvasTex(256, (g, r) => {
    g.fillStyle = '#a8743c'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32) {
      g.fillStyle = `hsl(30,${45 + r() * 10}%,${36 + r() * 8}%)`; g.fillRect(0, y, 256, 31);
      for (let k = 0; k < 40; k++) { g.strokeStyle = `rgba(60,35,15,${r() * 0.25})`; g.beginPath(); const yy = y + r() * 31; g.moveTo(0, yy); g.lineTo(256, yy + (r() - 0.5) * 4); g.stroke(); }
      g.fillStyle = 'rgba(40,22,8,.6)'; g.fillRect(0, y + 30, 256, 2);
    }
    g.strokeStyle = '#5a3a18'; g.lineWidth = 18; g.strokeRect(9, 9, 238, 238);
    g.lineWidth = 14; g.beginPath(); g.moveTo(16, 16); g.lineTo(240, 240); g.stroke();
    g.fillStyle = '#3a3a3a'; for (const [x, y] of [[9, 9], [247, 9], [9, 247], [247, 247]]) g.fillRect(x - 6, y - 6, 12, 12);
  }, 11);
}
export function metalTex() {
  return canvasTex(256, (g, r) => {
    g.fillStyle = '#5d6b78'; g.fillRect(0, 0, 256, 256);
    noise(g, r, 256, 3000, 0.12); noise(g, r, 256, 1500, 0.08, true);
    g.strokeStyle = 'rgba(20,28,36,.6)'; g.lineWidth = 3;
    for (let x = 0; x <= 256; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
    g.fillStyle = '#c9a227'; for (let x = 0; x < 256; x += 32) { g.beginPath(); g.moveTo(x, 236); g.lineTo(x + 16, 236); g.lineTo(x + 32, 256); g.lineTo(x + 16, 256); g.fill(); }
    g.fillStyle = '#222'; for (let x = 16; x < 256; x += 32) { g.beginPath(); g.moveTo(x, 236); g.lineTo(x + 16, 236); g.lineTo(x + 32, 256); g.lineTo(x + 16, 256); g.fill(); }
  }, 5);
}
export function groundTex() {
  return canvasTex(512, (g, r) => {
    g.fillStyle = '#8a8676'; g.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 128) for (let x = 0; x < 512; x += 128) {
      g.fillStyle = `hsl(45,${8 + r() * 6}%,${44 + r() * 8}%)`; g.fillRect(x + 2, y + 2, 124, 124);
    }
    noise(g, r, 512, 14000, 0.1); noise(g, r, 512, 6000, 0.07, true);
    for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(50,45,30,${0.05 + r() * 0.08})`; g.beginPath(); g.ellipse(r() * 512, r() * 512, 20 + r() * 60, 10 + r() * 30, r() * 3, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(40,38,30,.55)'; g.lineWidth = 3;
    for (let k = 0; k <= 512; k += 128) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 512); g.stroke(); g.beginPath(); g.moveTo(0, k); g.lineTo(512, k); g.stroke(); }
  }, 21);
}
export function radialTex(inner: string, outer: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner); gr.addColorStop(0.35, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
export function flashTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!; g.translate(64, 64);
  for (let i = 0; i < 7; i++) {
    g.rotate((Math.PI * 2) / 7 + Math.random() * 0.3);
    const gr = g.createLinearGradient(0, 0, 0, 60); gr.addColorStop(0, 'rgba(255,240,180,1)'); gr.addColorStop(1, 'rgba(255,140,20,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(-7, 0); g.lineTo(0, 30 + Math.random() * 30); g.lineTo(7, 0); g.fill();
  }
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 26); gr.addColorStop(0, 'rgba(255,255,230,1)'); gr.addColorStop(1, 'rgba(255,180,60,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 26, 0, 7); g.fill();
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------- PBR surface sets (albedo + normal + roughness)
// Drawn procedurally at load (no downloads): an albedo canvas, a height canvas (grey 128 = flush, darker = recessed)
// turned into a normal map, and a roughness canvas (white = rough). One set per surface kind, shared by every map.
export interface PbrSet { map: THREE.Texture; normalMap: THREE.Texture | null; roughnessMap: THREE.Texture | null; emissiveMap?: THREE.Texture; }
type Ctx = CanvasRenderingContext2D;
function pbrTex(size: number, seed: number, normals: boolean, strength: number, draw: (a: Ctx, h: Ctx, ro: Ctx, r: () => number) => void): PbrSet {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const ca = mk(), ch = mk(), cr = mk();
  const a = ca.getContext('2d')!, h = ch.getContext('2d', { willReadFrequently: true })!, ro = cr.getContext('2d')!;
  h.fillStyle = '#808080'; h.fillRect(0, 0, size, size); ro.fillStyle = '#b0b0b0'; ro.fillRect(0, 0, size, size);
  draw(a, h, ro, rand(seed));
  const tex = (c: HTMLCanvasElement, srgb: boolean) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  let normalMap: THREE.Texture | null = null;
  if (normals) { // Sobel on the height map (wraps around so tiles stay seamless)
    const src = h.getImageData(0, 0, size, size).data, cn = mk(), n = cn.getContext('2d')!, out = n.createImageData(size, size), d = out.data;
    const H = (x: number, y: number) => src[(((y + size) % size) * size + ((x + size) % size)) * 4] / 255;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x - 1, y) - H(x - 1, y + 1)) * strength;
      const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x, y - 1) - H(x + 1, y - 1)) * strength;
      const l = 1 / Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
      d[i] = (-dx * l * 0.5 + 0.5) * 255; d[i + 1] = (dy * l * 0.5 + 0.5) * 255; d[i + 2] = (l * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
    n.putImageData(out, 0, 0); normalMap = tex(cn, false);
  }
  return { map: tex(ca, true), normalMap, roughnessMap: normals ? tex(cr, false) : null };
}
function speckle(g: Ctx, r: () => number, size: number, n: number, col: string, amax: number, smax = 3) {
  for (let i = 0; i < n; i++) { g.fillStyle = col.replace('A', (r() * amax).toFixed(3)); const s = 1 + r() * smax; g.fillRect(r() * size, r() * size, s, s); }
}
function blot(g: Ctx, r: () => number, size: number, n: number, col: string, amax: number, rmin: number, rmax: number) {
  for (let i = 0; i < n; i++) { g.fillStyle = col.replace('A', (r() * amax).toFixed(3)); g.beginPath(); g.ellipse(r() * size, r() * size, rmin + r() * (rmax - rmin), rmin + r() * (rmax - rmin) * 0.6, r() * 3, 0, 7); g.fill(); }
}
function crack(g: Ctx, r: () => number, x: number, y: number, len: number) {
  g.beginPath(); g.moveTo(x, y); let a = r() * 6.28;
  for (let k = 0; k < len; k++) { a += (r() - 0.5) * 1.2; x += Math.cos(a) * 6; y += Math.sin(a) * 6; g.lineTo(x, y); }
  g.stroke();
}
/** arena floor: poured concrete slabs (2 m) with sealed seams, tyre/oil stains and hairline cracks. One tile = 4 m. */
export function floorSet(normals: boolean) {
  return pbrTex(512, 21, normals, 2.2, (a, h, ro, r) => {
    a.fillStyle = '#5f5e5a'; a.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) { const l = 34 + r() * 7; a.fillStyle = `hsl(35,${4 + r() * 4}%,${l}%)`; a.fillRect(x * 256, y * 256, 256, 256); }
    speckle(a, r, 512, 9000, 'rgba(0,0,0,A)', 0.09, 2); speckle(a, r, 512, 5000, 'rgba(255,250,240,A)', 0.06, 2);
    blot(a, r, 512, 22, 'rgba(25,22,18,A)', 0.14, 14, 70);
    speckle(h, r, 512, 6000, 'rgba(0,0,0,A)', 0.2, 2); speckle(h, r, 512, 3000, 'rgba(255,255,255,A)', 0.15, 2);
    speckle(ro, r, 512, 9000, 'rgba(255,255,255,A)', 0.2);
    a.strokeStyle = 'rgba(20,18,15,.35)'; h.strokeStyle = 'rgba(0,0,0,.6)'; a.lineWidth = h.lineWidth = 1;
    for (let i = 0; i < 5; i++) { const x = r() * 512, y = r() * 512, l = 6 + r() * 14; const s = r; crack(a, s, x, y, l); }
    for (const g of [a, h]) { g.fillStyle = g === a ? 'rgba(18,16,14,.75)' : '#303030'; g.fillRect(0, 0, 512, 4); g.fillRect(0, 254, 512, 4); g.fillRect(0, 0, 4, 512); g.fillRect(254, 0, 4, 512); }
    a.fillStyle = 'rgba(210,170,40,.55)'; a.fillRect(40, 500, 140, 6); // worn paint marking
  });
}
/** tall walls: precast concrete panels (2 m) with tie-rod holes, rain streaks and grime at the foot. One tile = 4 m. */
export function wallSet(normals: boolean) {
  return pbrTex(512, 33, normals, 2.5, (a, h, ro, r) => {
    a.fillStyle = '#86837d'; a.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) { a.fillStyle = `hsl(40,${3 + r() * 3}%,${46 + r() * 8}%)`; a.fillRect(x * 256, y * 256, 256, 256); }
    speckle(a, r, 512, 14000, 'rgba(0,0,0,A)', 0.14); speckle(a, r, 512, 6000, 'rgba(255,255,255,A)', 0.08);
    blot(a, r, 512, 16, 'rgba(60,55,50,A)', 0.1, 20, 60);
    for (let i = 0; i < 60; i++) { const x = r() * 512, w = 2 + r() * 6, l = 40 + r() * 200; const gr = a.createLinearGradient(0, 0, 0, l); gr.addColorStop(0, 'rgba(40,36,32,.18)'); gr.addColorStop(1, 'rgba(40,36,32,0)'); a.fillStyle = gr; a.fillRect(x, 0, w, l); }
    { const gr = a.createLinearGradient(0, 512, 0, 400); gr.addColorStop(0, 'rgba(30,26,22,.55)'); gr.addColorStop(1, 'rgba(30,26,22,0)'); a.fillStyle = gr; a.fillRect(0, 400, 512, 112); }
    speckle(h, r, 512, 8000, 'rgba(0,0,0,A)', 0.3, 2); speckle(ro, r, 512, 6000, 'rgba(255,255,255,A)', 0.2);
    for (const g of [a, h]) {
      g.fillStyle = g === a ? 'rgba(25,22,20,.7)' : '#202020';
      g.fillRect(0, 0, 512, 5); g.fillRect(0, 254, 512, 5); g.fillRect(0, 0, 5, 512); g.fillRect(254, 0, 5, 512);
      for (const x of [64, 192, 320, 448]) for (const y of [64, 192, 320, 448]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    }
  });
}
/** towers / platforms: painted steel plates with seams, rivets and worn edges. One tile = 2 m. */
export function steelSet(normals: boolean) {
  return pbrTex(512, 5, normals, 3, (a, h, ro, r) => {
    a.fillStyle = '#3f4650'; a.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 2; x++) for (let y = 0; y < 4; y++) { a.fillStyle = `hsl(212,${8 + r() * 5}%,${33 + r() * 6}%)`; a.fillRect(x * 256, y * 128, 256, 128); }
    speckle(a, r, 512, 9000, 'rgba(0,0,0,A)', 0.15); speckle(a, r, 512, 3000, 'rgba(200,210,220,A)', 0.08);
    for (let i = 0; i < 120; i++) { a.strokeStyle = `rgba(170,180,190,${r() * 0.18})`; a.lineWidth = 1; a.beginPath(); const x = r() * 512, y = r() * 512; a.moveTo(x, y); a.lineTo(x + (r() - 0.5) * 40, y + (r() - 0.5) * 8); a.stroke(); } // scratches
    speckle(ro, r, 512, 6000, 'rgba(0,0,0,A)', 0.3); blot(ro, r, 512, 20, 'rgba(255,255,255,A)', 0.2, 10, 40);
    for (const g of [a, h]) {
      g.fillStyle = g === a ? 'rgba(10,12,14,.8)' : '#282828';
      for (let y = 0; y <= 512; y += 128) g.fillRect(0, y - 2, 512, 4);
      g.fillRect(254, 0, 4, 512); g.fillRect(0, 0, 3, 512);
      g.fillStyle = g === a ? 'rgba(150,158,168,.9)' : '#c8c8c8';
      for (let y = 0; y < 512; y += 128) for (let x = 0; x < 512; x += 32) { g.beginPath(); g.arc(x + 16, y + 10, 3, 0, 7); g.fill(); g.beginPath(); g.arc(x + 16, y + 118, 3, 0, 7); g.fill(); }
    }
    if (0) for (let x = 0; x < 512; x += 64) { a.fillStyle = '#c9a227'; a.beginPath(); a.moveTo(x, 470); a.lineTo(x + 32, 470); a.lineTo(x + 64, 512); a.lineTo(x + 32, 512); a.fill(); }
    if (0) for (let x = 32; x < 512; x += 64) { a.fillStyle = '#1b1b1b'; a.beginPath(); a.moveTo(x, 470); a.lineTo(x + 32, 470); a.lineTo(x + 64, 512); a.lineTo(x + 32, 512); a.fill(); }
  });
}
/** crates: armoured cargo pods with corrugated sides, a frame and stencilled markings. One tile = 2 m (the whole side). */
export function cargoSet(normals: boolean, hue = 205) {
  return pbrTex(512, 9 + hue, normals, 3.2, (a, h, ro, r) => {
    a.fillStyle = hue < 0 ? '#8e8e8e' : `hsl(${hue},16%,37%)`; a.fillRect(0, 0, 512, 512); // hue < 0: neutral grey, tinted per box
    for (let x = 24; x < 488; x += 22) { // corrugation ribs
      const gr = h.createLinearGradient(x, 0, x + 22, 0); gr.addColorStop(0, '#606060'); gr.addColorStop(0.5, '#b0b0b0'); gr.addColorStop(1, '#606060'); h.fillStyle = gr; h.fillRect(x, 24, 22, 464);
      a.fillStyle = `rgba(255,255,255,${0.02 + r() * 0.03})`; a.fillRect(x + 6, 24, 8, 464);
    }
    speckle(a, r, 512, 8000, 'rgba(0,0,0,A)', 0.18); blot(a, r, 512, 12, 'rgba(70,50,30,A)', 0.15, 10, 40); // rust/dirt
    for (let i = 0; i < 80; i++) { a.fillStyle = `rgba(160,165,170,${r() * 0.25})`; a.fillRect(r() * 512, r() * 512, 1 + r() * 10, 1 + r() * 2); }
    speckle(ro, r, 512, 5000, 'rgba(255,255,255,A)', 0.2);
    a.fillStyle = hue < 0 ? '#5a5a5a' : `hsl(${hue},12%,26%)`; h.fillStyle = '#d0d0d0';
    for (const g of [a, h]) { g.fillRect(0, 0, 512, 24); g.fillRect(0, 488, 512, 24); g.fillRect(0, 0, 24, 512); g.fillRect(488, 0, 24, 512); }
    a.fillStyle = 'rgba(230,230,220,.55)'; a.font = 'bold 44px monospace'; a.fillText(`AX-${10 + Math.floor(r() * 89)}`, 60, 110);
    a.fillStyle = 'rgba(220,170,40,.7)'; a.fillRect(60, 124, 120, 10);
  });
}
/** low cover: concrete barrier blocks with a hazard band along the top. One tile = 1 m vertical. */
export function barrierSet(normals: boolean) {
  return pbrTex(256, 41, normals, 2.2, (a, h, ro, r) => {
    a.fillStyle = '#9a968e'; a.fillRect(0, 0, 256, 256);
    speckle(a, r, 256, 5000, 'rgba(0,0,0,A)', 0.16); speckle(a, r, 256, 2000, 'rgba(255,255,255,A)', 0.1);
    blot(a, r, 256, 8, 'rgba(50,45,40,A)', 0.12, 8, 30); speckle(h, r, 256, 4000, 'rgba(0,0,0,A)', 0.3, 2);
    for (let x = -32; x < 256; x += 32) { a.fillStyle = (x / 32) % 2 ? '#1c1c1c' : '#d8a520'; a.beginPath(); a.moveTo(x, 0); a.lineTo(x + 32, 0); a.lineTo(x + 52, 30); a.lineTo(x + 20, 30); a.fill(); }
    a.fillStyle = 'rgba(0,0,0,.25)'; a.fillRect(0, 30, 256, 3); h.fillStyle = '#404040'; h.fillRect(0, 30, 256, 3);
    { const gr = a.createLinearGradient(0, 256, 0, 200); gr.addColorStop(0, 'rgba(30,26,22,.5)'); gr.addColorStop(1, 'rgba(30,26,22,0)'); a.fillStyle = gr; a.fillRect(0, 200, 256, 56); }
    speckle(ro, r, 256, 3000, 'rgba(255,255,255,A)', 0.2);
  });
}
/** distant towers: dark facades with a grid of windows, some lit (baked in: drawn unlit) */
export function facadeTex() {
  const c = document.createElement('canvas'), e = document.createElement('canvas'); c.width = c.height = e.width = e.height = 256;
  const a = c.getContext('2d')!, g = e.getContext('2d')!, r = rand(77);
  a.fillStyle = '#3a4048'; a.fillRect(0, 0, 256, 256); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
  for (let y = 4; y < 256; y += 16) for (let x = 4; x < 256; x += 12) {
    a.fillStyle = `rgba(120,140,160,${0.15 + r() * 0.2})`; a.fillRect(x, y, 8, 10);
    if (r() < 0.1) { const warm = r() < 0.6; g.fillStyle = warm ? `rgba(255,${190 + r() * 40},${120 + r() * 40},${0.5 + r() * 0.5})` : `rgba(150,${200 + r() * 40},255,${0.5 + r() * 0.5})`; g.fillRect(x, y, 8, 10); }
  }
  a.globalCompositeOperation = 'lighter'; a.drawImage(e, 0, 0); a.globalCompositeOperation = 'source-over';
  const x = new THREE.CanvasTexture(c); x.wrapS = x.wrapT = THREE.RepeatWrapping; x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 4;
  return x;
}

/** apartment / office facades: concrete frame, 2 m window bays (dark glass, some shattered, a few lit), one floor = 4 m tile.
 *  Lit windows go into an emissive map so they glow at dusk and night. */
export function buildingSet(normals: boolean) {
  const em = document.createElement('canvas'); em.width = em.height = 512; const e = em.getContext('2d')!; e.fillStyle = '#000'; e.fillRect(0, 0, 512, 512);
  const set = pbrTex(512, 61, normals, 2.6, (a, h, ro, r) => {
    a.fillStyle = '#7d7871'; a.fillRect(0, 0, 512, 512);
    speckle(a, r, 512, 9000, 'rgba(0,0,0,A)', 0.14); blot(a, r, 512, 14, 'rgba(40,35,30,A)', 0.14, 20, 70);
    for (let i = 0; i < 50; i++) { const x = r() * 512, l = 60 + r() * 250; const gr = a.createLinearGradient(0, 0, 0, l); gr.addColorStop(0, 'rgba(30,26,22,.22)'); gr.addColorStop(1, 'rgba(30,26,22,0)'); a.fillStyle = gr; a.fillRect(x, 0, 2 + r() * 5, l); }
    speckle(h, r, 512, 6000, 'rgba(0,0,0,A)', 0.25, 2);
    a.fillStyle = 'rgba(35,32,30,.8)'; h.fillStyle = '#585858'; a.fillRect(0, 0, 512, 14); h.fillRect(0, 0, 512, 14); // floor slab line
    for (const x0 of [0, 256]) {
      const x = x0 + 44, y = 80, w = 168, hh = 230, v = r();
      h.fillStyle = '#2a2a2a'; h.fillRect(x - 8, y - 8, w + 16, hh + 16); h.fillStyle = '#404040'; h.fillRect(x, y, w, hh);
      a.fillStyle = '#3e3a36'; a.fillRect(x - 8, y - 8, w + 16, hh + 16); // recessed frame
      if (v < 0.22) { a.fillStyle = '#0c0d0f'; a.fillRect(x, y, w, hh); ro.fillStyle = '#ffffff'; ro.fillRect(x, y, w, hh); } // blown out: black hole
      else {
        const gr = a.createLinearGradient(x, y, x + w, y + hh); gr.addColorStop(0, '#2b3644'); gr.addColorStop(1, '#151a22'); a.fillStyle = gr; a.fillRect(x, y, w, hh);
        ro.fillStyle = '#202020'; ro.fillRect(x, y, w, hh); // glass is glossy
        a.fillStyle = '#3e3a36'; a.fillRect(x + w / 2 - 3, y, 6, hh); a.fillRect(x, y + 90, w, 6); // mullions
        if (v > 0.8) { e.fillStyle = r() < 0.5 ? 'rgba(255,190,120,0.85)' : 'rgba(170,210,255,0.7)'; e.fillRect(x, y, w / 2 - 3, hh); }
        if (v > 0.5 && v < 0.6) { a.fillStyle = 'rgba(200,210,220,.25)'; a.beginPath(); a.moveTo(x + 20, y + 20); a.lineTo(x + 90, y + 130); a.lineTo(x + 30, y + 200); a.fill(); } // cracked pane
      }
      a.fillStyle = '#5c5751'; a.fillRect(x - 12, y + hh + 8, w + 24, 12); h.fillStyle = '#b0b0b0'; h.fillRect(x - 12, y + hh + 8, w + 24, 12); // sill
    }
  });
  const t = new THREE.CanvasTexture(em); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  set.emissiveMap = t; return set;
}
/** wrecked cars: neutral paint (tinted per car), dirt, rust and scorch marks */
export function carSet(normals: boolean) {
  return pbrTex(256, 71, normals, 2.4, (a, h, ro, r) => {
    a.fillStyle = '#bfbfbf'; a.fillRect(0, 0, 256, 256);
    blot(a, r, 256, 18, 'rgba(110,60,25,A)', 0.4, 4, 22); blot(a, r, 256, 8, 'rgba(15,12,10,A)', 0.5, 10, 40);
    speckle(a, r, 256, 4000, 'rgba(0,0,0,A)', 0.2); speckle(h, r, 256, 3000, 'rgba(0,0,0,A)', 0.4, 3); blot(h, r, 256, 10, 'rgba(0,0,0,A)', 0.3, 6, 24); // dents
    ro.fillStyle = '#707070'; ro.fillRect(0, 0, 256, 256); blot(ro, r, 256, 18, 'rgba(255,255,255,A)', 0.5, 4, 22);
    a.fillStyle = 'rgba(20,20,22,.8)'; a.fillRect(0, 200, 256, 56); // dark lower trim / wheel arches
  });
}
