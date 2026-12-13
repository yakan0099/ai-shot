// Reticle look: hit-zone ring (true size) + ticks crossing its edge + center dot; near target, far wall, while firing. Saves center crops.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.evaluate(() => document.getElementById('rangebtn').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && window.__aishot.net.remotes().length > 3, null, { timeout: 30000 });
await p.waitForTimeout(800); await p.mouse.move(640, 360);
const aimAt = (k) => p.evaluate((k) => { const a = window.__aishot, me = a.net.pred; const l = a.net.remotes().filter(q => q.alive).map(q => ({ q, d: Math.hypot(q.x - me.x, q.z - me.z) })).sort((x, y) => x.d - y.d); const t = l[k].q;
  a.input.yaw = Math.atan2(-(t.x - me.x), -(t.z - me.z)); a.input.pitch = Math.atan2(t.y + 1.0 - me.y - 1.6, l[k].d); return l[k].d.toFixed(1); }, k);
const shot = async (name) => { await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${name}.png`, clip: { x: 580, y: 300, width: 120, height: 120 } }); };
const near = await aimAt(0); await shot('ret-near');
await p.evaluate(() => { window.__aishot.input.pitch = 0.25; }); await shot('ret-far');
await aimAt(0); await p.mouse.down(); await shot('ret-firing'); await p.mouse.up();
console.log(JSON.stringify({ near }), errs); await b.close();
