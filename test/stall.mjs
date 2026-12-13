import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('file:///root/ai-shot/dist/standalone.html'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play');
const snap = () => p.evaluate(() => { const s = window.__aishot.net.stats; return { st: s.stallFrames, fr: s.frames, txt: document.getElementById('stats').textContent }; });
for (let i = 0; i < 4; i++) { const a = await snap(); await p.waitForTimeout(3000); const c = await snap(); console.log(`t=${i*3}-${i*3+3}s stall ${(100*(c.st-a.st)/(c.fr-a.fr)).toFixed(1)}%`, c.txt); }
await b.close();
