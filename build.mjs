import * as esbuild from 'esbuild';
import fs from 'node:fs';
const what = process.argv[2] ?? 'all';
fs.mkdirSync('dist/public', { recursive: true });
if (what === 'test' || what === 'all') {
  await esbuild.build({ entryPoints: ['test/sim.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/sim.mjs', logLevel: 'warning' });
  await esbuild.build({ entryPoints: ['test/foam.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/foam.mjs', logLevel: 'warning' });
  await esbuild.build({ entryPoints: ['test/aimassist.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/aimassist.mjs', logLevel: 'warning' });
  await esbuild.build({ entryPoints: ['test/maps.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/maps.mjs', logLevel: 'warning' });
  await esbuild.build({ entryPoints: ['test/ws-test.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/ws-test.mjs', logLevel: 'warning' });
}
if (what === 'client' || what === 'all') {
  const wk = await esbuild.build({ entryPoints: ['client/local-worker.ts'], bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15'], write: false, logLevel: 'warning' });
  const r = await esbuild.build({ entryPoints: ['client/main.ts'], bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15'], write: false, logLevel: 'warning', define: { __WORKER_SRC__: JSON.stringify(wk.outputFiles[0].text) } });
  const js = r.outputFiles[0].text;
  const html = fs.readFileSync('client/index.html', 'utf8');
  fs.writeFileSync('dist/public/app.js', js);
  fs.writeFileSync('dist/public/index.html', html.replace('<!--APP-->', '<!--ONLINE--><script src="app.js"></script>'));
  // single-file build (offline practice; works without a server)
  fs.writeFileSync('dist/standalone.html', html.replace('<!--APP-->', () => `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`));
  // story intro panels: separate compressed images next to every page that can show them (loaded lazily, never inlined)
  for (const d of ['dist/public/intro', 'dist/intro', 'docs/intro']) { fs.mkdirSync(d, { recursive: true }); for (const f of fs.readdirSync('client/intro')) fs.copyFileSync(`client/intro/${f}`, `${d}/${f}`); }
  console.log('client', (js.length / 1024).toFixed(0), 'KB');
}
if (what === 'server' || what === 'all') {
  await esbuild.build({ entryPoints: ['server/main.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/server.mjs', packages: 'external', logLevel: 'warning' });
}
