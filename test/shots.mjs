import { chromium, devices } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('file:///root/ai-shot/dist/standalone.html'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.waitForTimeout(800);
await p.screenshot({ path: '/tmp/q-menu.png' });
await p.click('#play'); await p.waitForTimeout(12900) /* + drop-in at match start (10s) */;
// walk toward middle and shoot, then look around
await p.keyboard.down('w'); await p.waitForTimeout(1800); await p.keyboard.up('w');
await p.evaluate(() => { const a = window.__aishot; a.input.yaw = -1.3; a.input.pitch = -0.05; });
await p.mouse.move(640, 360); await p.mouse.down(); await p.waitForTimeout(350); await p.screenshot({ path: '/tmp/q-fire.png' }); await p.mouse.up();
await p.waitForTimeout(4000);
await p.screenshot({ path: '/tmp/q-play.png' });
const m = await b.newPage({ ...devices['Pixel 7'], viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
await m.goto('file:///root/ai-shot/dist/standalone.html'); await m.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await m.screenshot({ path: '/tmp/q-mmenu.png' });
await m.click('#play'); await m.waitForTimeout(13400) /* + drop-in at match start (10s) */; await m.screenshot({ path: '/tmp/q-mplay.png' });
await b.close();
