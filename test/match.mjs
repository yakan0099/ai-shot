// Matchmaking: two players arriving together are paired at once (1v1 + bots); a lone player starts a bot game after the wait.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const open = async () => { const p = await b.newPage({ viewport: { width: 640, height: 360 } }); const errs = []; p.on('pageerror', e => errs.push(String(e))); await p.goto('http://localhost:8080/?noshadow'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); p.errs = errs; return p; };
const placed = (p) => p.waitForFunction(() => window.__aishot?.net.connected && window.__aishot.net.roster.size > 0, null, { timeout: 20000 }).then(() => performance.now());
const humans = (p) => p.evaluate(() => [...window.__aishot.net.roster.values()].filter(e => !e.bot).length);
const t0 = performance.now();
const a = await open(), c = await open();
await Promise.all([a.click('#play'), c.click('#play')]);
const [ta, tc] = await Promise.all([placed(a), placed(c)]);
console.log('pair: placed after', ((ta - t0) / 1000).toFixed(1), ((tc - t0) / 1000).toFixed(1), 's; humans in room', await humans(a), await humans(c), 'note:', await a.evaluate(() => document.getElementById('mnote').textContent));
const t1 = performance.now(); const d = await open(); await d.click('#play');
console.log('countdown visible', await d.evaluate(() => getComputedStyle(document.getElementById('matching')).display), await d.evaluate(() => document.getElementById('mcount').textContent));
const td = await placed(d);
console.log('lone: placed after', ((td - t1) / 1000).toFixed(1), 's; humans', await humans(d), 'players', await d.evaluate(() => window.__aishot.net.roster.size), 'note:', await d.evaluate(() => document.getElementById('mnote').textContent));
// a 4th player arriving now joins the lone player's running game
const e = await open(); const t2 = performance.now(); await e.click('#play'); const te = await placed(e);
console.log('late joiner placed after', ((te - t2) / 1000).toFixed(1), 's; humans', await humans(e), 'same room as lone player?', (await d.evaluate(() => window.__aishot.net.roster.size)) === 10 && (await humans(d)) === 2);
console.log('errors', [a, c, d, e].flatMap(p => p.errs));
await b.close();
