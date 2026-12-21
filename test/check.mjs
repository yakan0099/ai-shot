// Standard pre-push checks: run before every push to main. Stops at the first failure.
//   build → netcode sim → map/foam rules → frame-rate cap (PC 120 fps can't be held at 60 by the game) →
//   start-up loading screen → browser smoke test (PC + mobile, no errors) → docs/index.html is the fresh build (what GitHub Pages serves)
// usage: node test/check.mjs        (starts dist/server.mjs on :8080 for the online browser test if none is running)
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const step = (name, cmd, args, ok = [0]) => {
  const t = Date.now(); console.log(`\n▶ ${name}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (!ok.includes(r.status)) { console.log(`✗ ${name} failed (exit ${r.status})`); process.exit(1); }
  console.log(`✓ ${name} (${((Date.now() - t) / 1000).toFixed(0)}s)`);
  return r.status;
};
step('build', 'node', ['build.mjs', 'all']);
step('netcode sim', 'node', ['dist/sim.mjs', '60']);
step('maps', 'node', ['dist/maps.mjs']);
step('foam rules', 'node', ['dist/foam.mjs']);
step('aim assist rules (incl. third person)', 'node', ['dist/aimassist.mjs']);
if (step('frame-rate cap (fpscap)', 'node', ['test/fpscap.mjs'], [0, 2]) === 2) console.log('  (machine too slow to judge the frame rate: run it on a faster machine before release)');
step('instant hit feedback (press -> marker, ping 80)', 'node', ['test/hitfeedback.mjs', '80', '5']);
step('start-up loading screen', 'node', ['test/loading.mjs', '/tmp']);
let server = null;
const up = await fetch('http://localhost:8080/').then(() => true, () => false);
if (!up) { server = spawn('node', ['dist/server.mjs'], { cwd: root, stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1500)); }
try { step('browser smoke (PC + mobile)', 'node', ['test/browser.mjs', '/tmp']); step('story intro (PC + mobile)', 'node', ['test/intro.mjs', '/tmp']); step('first/third person view (PC)', 'node', ['test/view.mjs', '/tmp']); step('first/third person view (mobile)', 'node', ['test/view.mjs', '/tmp', 'mobile']); } finally { server?.kill(); }
if (readFileSync(`${root}/docs/index.html`, 'utf8') !== readFileSync(`${root}/dist/standalone.html`, 'utf8')) { console.log('✗ docs/index.html is not the fresh build: cp dist/standalone.html docs/index.html'); process.exit(1); }
console.log('\n✓ all pre-push checks passed');
