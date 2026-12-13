// Wreck recovery feedback for me: big +1 popup, edge flash, spare counter jumps (+1, new icon), kill feed line, no errors.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 40000 });
await p.waitForTimeout(600);
const before = await p.evaluate(() => document.getElementById('lives').innerText);
await p.evaluate(() => window.__aishot.local.hook({ t: 'scrapme' }));
await p.waitForTimeout(280); await p.screenshot({ path: `${out}/pickup1${mobile ? '-m' : ''}.png` });
const mid = await p.evaluate(() => ({ pop: document.getElementById('pickpop').className, lives: document.getElementById('lives').innerText.replace(/\n/g, ' '), newIcon: !!document.querySelector('#lives i.new'), feed: document.getElementById('feed').innerText.split('\n')[0] }));
await p.waitForTimeout(1800);
const end = await p.evaluate(() => ({ popVisible: getComputedStyle(document.getElementById('pickpop')).opacity, lives: document.getElementById('lives').innerText.replace(/\n/g, ' ') }));
// drone: nearest wreck marker shows distance
await p.evaluate(() => window.__aishot.local.hook({ t: 'droneme' })); await p.waitForTimeout(500);
await p.evaluate(() => { const y = window.__aishot.input.yaw; window.__aishot.local.hook({ t: 'scrapat', dx: -Math.sin(y) * 12, dz: -Math.cos(y) * 12 }); }); await p.waitForTimeout(500);
const mark = await p.evaluate(() => { const e = document.getElementById('scrapmark'); return { vis: getComputedStyle(e).display !== 'none' && e.style.display !== 'none', text: e.innerText.replace(/\n/g, ' ') }; });
await p.screenshot({ path: `${out}/scrapmark${mobile ? '-m' : ''}.png` });
console.log(JSON.stringify({ before, mid, end, mark }), errs); await b.close();
