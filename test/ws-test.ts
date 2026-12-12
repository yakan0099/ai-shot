// Real-time test over real WebSockets against the running server (localhost), optional artificial delay.
import { AIM_PAD, BTN, TICK_MS, WEAPON_RANGE } from '../shared/constants';
import { aimDir, eyePos, raycastMap, rayPlayer } from '../shared/physics';
import { EV_HIT } from '../shared/protocol';
import { ClientNet, Transport } from '../client/net';

const URL = process.env.URL || 'ws://localhost:8080/ws';
const DELAY = Number(process.env.DELAY || 0); // one-way ms added in each direction
const SECS = Number(process.env.SECS || 20);

function connect(): Promise<Transport> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(URL); ws.binaryType = 'arraybuffer';
    const t: Transport = {
      send: (b) => { if (DELAY) setTimeout(() => ws.readyState === 1 && ws.send(b), DELAY); else ws.send(b); },
      onMessage: null, close: () => ws.close(),
    };
    ws.onmessage = (e) => { const d = e.data as ArrayBuffer; if (DELAY) setTimeout(() => t.onMessage?.(d), DELAY); else t.onMessage?.(d); };
    ws.onopen = () => res(t); ws.onerror = rej;
  });
}

const clients: { net: ClientNet; role: string; ch: number; sh: number; yaw: number; pitch: number; btn: number; chg: number }[] = [];
for (let k = 0; k < 4; k++) {
  const t = await connect();
  const net = new ClientNet(t, () => performance.now(), 'ws' + k);
  const c = { net, role: k < 2 ? 'mover' : 'shooter', ch: 0, sh: 0, yaw: k, pitch: 0, btn: 0, chg: 0 };
  net.onEvent = (e) => { if (e.type === EV_HIT && e.a === net.id) c.sh++; };
  clients.push(c);
}
let last = performance.now(); const acc = clients.map(() => 0);
const start = performance.now();
const frameIv = setInterval(() => {
  const now = performance.now(); const dt = now - last; last = now;
  clients.forEach((c, i) => {
    const net = c.net; net.update(dt); const remotes = net.remotes();
    acc[i] += dt;
    while (acc[i] >= TICK_MS) {
      acc[i] -= TICK_MS;
      if (c.role === 'mover') {
        if (now > c.chg) { c.btn = Math.floor(Math.random() * 32) & ~BTN.FIRE; c.chg = now + 300 + Math.random() * 700; }
        c.yaw += 0.02; net.tickInput(c.btn, c.yaw, 0);
      } else {
        const e = eyePos(net.pred); let best: any = null, bd = 1e9;
        for (const r of remotes) { if (!r.alive || r.team === net.myTeam) continue; const dx = r.x - e[0], dy = r.y + 1 - e[1], dz = r.z - e[2]; const d = Math.hypot(dx, dy, dz); if (d > 40 || raycastMap(e, [dx / d, dy / d, dz / d], d) < d) continue; if (d < bd) { bd = d; best = r; } }
        let b = now % 1000 < 500 ? BTN.LEFT : BTN.RIGHT;
        if (best) { const dx = best.x - e[0], dy = best.y + 1 - e[1], dz = best.z - e[2]; c.yaw = Math.atan2(-dx, -dz); c.pitch = Math.atan2(dy, Math.hypot(dx, dz)); b |= BTN.FIRE; } else c.yaw += 0.03;
        if (net.tickInput(b, c.yaw, c.pitch) && now - start > 3000) {
          const inp = net.pending[net.pending.length - 1]; const o = eyePos(net.pred), d = aimDir(inp.yaw, inp.pitch); const w = raycastMap(o, d, WEAPON_RANGE);
          if (remotes.some(r => r.alive && r.team !== net.myTeam && (rayPlayer(o, d, r.x, r.y, r.z, AIM_PAD)?.t ?? Infinity) < w)) c.ch++;
        }
      }
    }
  });
}, 4);
await new Promise(r => setTimeout(r, SECS * 1000));
clearInterval(frameIv);
const health = await (await fetch(URL.replace('ws', 'http').replace('/ws', '/health'))).json();
for (const c of clients) {
  const s = c.net.stats;
  console.log(c.role, `rtt=${c.net.rtt.toFixed(1)}ms jitter=${c.net.rttJitter.toFixed(1)} interp=${(c.net.interpDelay * TICK_MS).toFixed(0)}ms corrections=${s.corrections} maxCorr=${(s.maxCorrection * 100).toFixed(2)}cm stall=${(100 * s.stallFrames / s.frames).toFixed(2)}% snaps/s=${(s.snapshots / SECS).toFixed(1)} KB/s=${(c.net.bytesIn / SECS / 1024).toFixed(1)}` + (c.role === 'shooter' ? ` clientHits=${c.ch} serverHits=${c.sh}` : ''));
}
console.log('server', JSON.stringify(health));
process.exit(0);
