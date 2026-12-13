// Renders the drop-in scene at fixed times (deterministic, independent of the test machine's frame rate) and saves each frame.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const out = process.argv[2] || '/tmp';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.click('#online'); await p.waitForTimeout(10500);
for (const [drone, times] of [[false, [0.5, 1.2, 2.2, 3.2, 4.4, 5.1, 5.5, 5.9, 6.5, 6.78, 6.85, 6.95, 7.1, 7.3, 7.5, 7.7, 7.9, 8.0]], [true, [0.4, 1.8, 2.3, 3.9]]]) {
  for (const T of times) {
    const url = await p.evaluate(([T, drone]) => {
      const { dep, r } = window.__aishot;
      dep.start(-26, drone ? 3 : 0, -8, -Math.PI / 2, drone, 0, true); dep.t = 0; let pose;
      // step up to T in 1/60 s steps so cues/streaks behave like a real run
      const n = Math.round(T * 60); for (let i = 0; i < n; i++) pose = dep.update(1000 / 60);
      pose = pose || dep.update(0);
      r.render(0, pose, pose.yaw, pose.pitch, false, pose.roll);
      const u = r.renderer.domElement.toDataURL('image/jpeg', 0.8); dep.stop(); return u;
    }, [T, drone]);
    fs.writeFileSync(`${out}/f-${drone ? 'drone' : 'robot'}-${T.toFixed(2)}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
  }
}
console.log('errors:', errs.length ? errs : 'none');
await b.close();
