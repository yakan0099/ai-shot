import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
await p.screenshot({ path: '/tmp/menu.png' });
await p.click('#setbtn'); await p.evaluate(() => document.getElementById('rangebtn').click()); await p.waitForTimeout(2000);
const info = await p.evaluate(() => { const a = window.__aishot; return { roster: [...a.net.roster.values()].map(r => r.name + (r.bot ? '' : '*')), me: [a.net.pred.x, a.net.pred.z], remotes: a.net.remotes().map(r => [r.x.toFixed(1), r.z.toFixed(1)]) }; });
console.log(JSON.stringify(info));
// shoot the targets for a while, aiming at their heads one by one
for (let i = 0; i < 30; i++) {
  await p.evaluate((i) => { const a = window.__aishot, me = a.net.pred; const ts = a.net.remotes().filter(r => r.alive).sort((x, y) => Math.hypot(x.x - me.x, x.z - me.z) - Math.hypot(y.x - me.x, y.z - me.z)); const t = ts[0]; if (!t) return;
    const dx = t.x - me.x, dz = t.z - me.z; a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.atan2(t.y + (i % 2 ? 1.0 : 1.63) - me.y - 1.6, Math.hypot(dx, dz)); a.input.mouseFire = true; }, i);
  await p.waitForTimeout(100);
}
await p.evaluate(() => { window.__aishot.input.mouseFire = false; });
await p.waitForTimeout(300);
console.log('stat', await p.evaluate(() => document.getElementById('rstat').innerText), 'foam', await p.evaluate(() => window.__aishot.net.self?.foam));
await p.screenshot({ path: '/tmp/range.png' });
// ESC menu: pause + live settings
await p.keyboard.press('Escape'); await p.waitForTimeout(300);
const s0 = await p.evaluate(() => window.__aishot.net.stats.snapshots); await p.waitForTimeout(600);
const s1 = await p.evaluate(() => window.__aishot.net.stats.snapshots);
console.log('pause shown', await p.evaluate(() => getComputedStyle(document.getElementById('pause')).display), 'snapshots during pause', s1 - s0);
await p.evaluate(() => { const i = document.querySelector('#pset input[type=range]'); i.value = '4'; i.dispatchEvent(new Event('input')); });
console.log('sens applied', await p.evaluate(() => window.__aishot.input.sens), 'saved', await p.evaluate(() => JSON.parse(localStorage.getItem('aishot.settings')).sens));
await p.screenshot({ path: '/tmp/pause.png' });
await p.click('#presume'); await p.waitForTimeout(700);
const s2 = await p.evaluate(() => window.__aishot.net.stats.snapshots); await p.waitForTimeout(500);
console.log('resumed', await p.evaluate(() => getComputedStyle(document.getElementById('pause')).display), 'snapshots after', (await p.evaluate(() => window.__aishot.net.stats.snapshots)) - s2, 'interp', await p.evaluate(() => (window.__aishot.net.interpDelay * 16.67).toFixed(0)));
console.log({ errs }); await b.close();
