// Online smoothness: play 12 s against the running server while moving/turning; report corrections,
// interpolation delay and snapshot arrival gaps.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 640, height: 360 } });
await p.addInitScript(() => { window.__iv = []; const OW = WebSocket; window.WebSocket = class extends OW { constructor(u, pr) { super(u, pr); let l = 0; this.addEventListener('message', () => { const n = performance.now(); if (l) window.__iv.push(n - l); l = n; }); } }; });
await p.goto((process.argv[2] ?? 'http://localhost:8080/') + '?noshadow'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(12900) /* + drop-in at match start (10s) */;
await p.evaluate(() => { window.__iv.length = 0; window.__aishot.net.stats.corrections = 0; });
for (let i = 0; i < 6; i++) { await p.keyboard.down(i % 2 ? 'a' : 'd'); await p.keyboard.down('w'); await p.waitForTimeout(1000); await p.keyboard.up(i % 2 ? 'a' : 'd'); await p.keyboard.up('w'); await p.waitForTimeout(1000); }
const r = await p.evaluate(() => { const a = [...window.__iv].sort((x, y) => x - y), q = k => a[Math.floor(a.length * k)].toFixed(1); const n = window.__aishot.net; return { corrections: n.stats.corrections, interpMs: (n.interpDelay * 16.67).toFixed(0), gapP50: q(0.5), gapP90: q(0.9), gapP99: q(0.99), bursts: a.filter(x => x < 3).length + '/' + a.length }; });
console.log(process.argv[3] ?? '', JSON.stringify(r)); await b.close();
