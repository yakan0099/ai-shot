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
