// Virtual-time netcode test: authoritative server + networked headless clients over simulated links.
import { AIM_PAD, BTN, EYE_HEIGHT, TICK_MS, WEAPON_RANGE } from '../shared/constants';
import { aimDir, eyePos, raycastMap, rayPlayer } from '../shared/physics';
import { EV_HIT } from '../shared/protocol';
import { Game } from '../server/game';
import { ClientNet } from '../client/net';
import { LinkSim, LinkParams } from '../client/linksim';

function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

interface Result { name: string; rttMs: number; corrPerMin: number; corrPct: number; bigCorr: number; meanCorrCm: number; stallPct: number; interpMs: number; clientHits: number; serverHits: number; agreePct: number; deadMiss: number; tickP99: number; kbps: number; }

export function runScenario(name: string, link: LinkParams, seconds = 60, seed = 1, tune: { pct?: number; max?: number } = {}): Result {
  let t = 0;
  const now = () => t;
  const R = rng(seed);
  const game = new Game(() => performance.now());
  for (let i = 0; i < 4; i++) game.addPlayer('bot' + i, true, null);

  type C = { net: ClientNet; up: LinkSim; down: LinkSim; role: 'mover' | 'shooter'; frameMs: number; nextFrame: number; acc: number; buttons: number; changeAt: number; yaw: number; pitch: number; clientHits: number; serverHits: number; pid: number };
  const clients: C[] = [];
  for (let k = 0; k < 4; k++) {
    let pid = -1;
    const c = {} as C;
    c.down = new LinkSim(link, now, (b) => c.net.transport.onMessage?.(b), R);
    c.up = new LinkSim(link, now, (b) => game.onMessage(pid, b), R);
    const transport = { send: (b: ArrayBuffer) => c.up.send(b), onMessage: null as any, close() {} };
    pid = game.addPlayer('c' + k, false, (b) => c.down.send(b));
    c.pid = pid;
    c.net = new ClientNet(transport, now, 'c' + k);
    if (tune.pct) c.net.jitterPercentile = tune.pct; if (tune.max) c.net.maxInterpTicks = tune.max;
    c.role = k < 2 ? 'mover' : 'shooter';
    c.frameMs = [1000 / 60, 1000 / 144, 1000 / 90, 1000 / 120][k];
    c.nextFrame = R() * 10; c.acc = 0; c.buttons = 0; c.changeAt = 0; c.yaw = R() * 6; c.pitch = 0; c.clientHits = 0; c.serverHits = 0;
    c.net.onEvent = (e) => { if (e.type === EV_HIT && e.a === c.net.id) c.serverHits++; };
    c.net.onCorrection = (i) => { if (process.env.DBGC && i.err > 0.05) console.log('CORR', k, c.role, JSON.stringify({ err: i.err.toFixed(3), ack: i.ack, tick: i.tick, pending: i.pending, alive: i.self.alive, respawn: i.self.respawn, foam: i.self.foam, hard: i.self.hard, frozen: i.self.frozen, ft: i.self.foamT, t: i.now.toFixed(0) }), '\n   client@ack', JSON.stringify(i.atAck), '\n   prev', JSON.stringify(i.prevAck), '\n   server', JSON.stringify(i.self)); };
    clients.push(c);
  }
  const dbg = { shots: 0, clampedOld: 0, clampedNew: 0, miss: 0, lagSum: 0, deadTarget: 0, agree: 0, cHitSMiss: 0, cHitSMissDead: 0, cMissSHit: 0 };
  const verdict = new Map<string, boolean>(); const cinfo = new Map<string, any>(); let printed = 0;
  game.onFireDebug = (i) => { if (!measuring) return; if (!clients.some(c => c.pid === i.shooter)) return; dbg.shots++; if (i.viewTick < i.vt) dbg.clampedOld++; if (i.viewTick > i.vt) dbg.clampedNew++; if (!i.hit) { dbg.miss++; if (i.deadTarget) dbg.deadTarget++; } dbg.lagSum += i.latest - i.viewTick;
    const v = verdict.get(i.shooter + ':' + i.seq); if (v === undefined) return;
    if (v === i.hit) dbg.agree++; else if (v) { if (i.deadTarget) dbg.cHitSMissDead++; else { dbg.cHitSMiss++; if (process.env.DBG && printed++ < 3) console.log('MISMATCH', JSON.stringify({ server: { o: i.o, d: i.d, vt: i.vt, targets: i.targets }, client: cinfo.get(i.shooter + ':' + i.seq) })); } } else dbg.cMissSHit++; };
  let nextTick = 0;
  const end = seconds * 1000;
  const warm = 3000;
  let measuring = false;
  const base = { corr: 0, snaps: 0, stall: 0, frames: 0, big: 0, corrSum: 0, bytes: 0, tickLen: 0 };
  let bigCorr = 0;
  for (; t <= end; t += 0.5) {
    if (!measuring && t >= warm) {
      measuring = true;
      base.bytes = clients.reduce((s, c) => s + c.net.bytesIn, 0);
      for (const c of clients) { c.net.stats.corrections = 0; c.net.stats.snapshots = 0; c.net.stats.stallFrames = 0; c.net.stats.frames = 0; c.net.stats.correctionSum = 0; c.clientHits = 0; c.serverHits = 0; }
      game.stats.tickMs = [];
    }
    if (t >= nextTick) { game.step(); nextTick += TICK_MS + (R() * 2 - 1) * 0.8; }
    for (const c of clients) { c.up.pump(); c.down.pump(); }
    for (const c of clients) {
      if (t < c.nextFrame) continue;
      const fdt = c.frameMs * (0.9 + R() * 0.2);
      c.nextFrame = t + fdt;
      const net = c.net;
      net.update(fdt);
      const remotes = net.remotes();
      c.acc += fdt;
      while (c.acc >= TICK_MS) {
        c.acc -= TICK_MS;
        if (c.role === 'mover') {
          if (t >= c.changeAt) { c.buttons = Math.floor(R() * 32) & ~BTN.FIRE; c.changeAt = t + 200 + R() * 800; }
          c.yaw += (R() - 0.5) * 0.1;
          const before = net.stats.corrections;
          net.tickInput(c.buttons, c.yaw, 0);
          void before;
        } else {
          // aim at nearest visible remote as currently rendered (interpolated), then fire
          const me = net.pred;
          const e = eyePos(me);
          let best: any = null, bd = 1e9;
          for (const r of remotes) {
            if (!r.alive || r.team === net.myTeam) continue;
            const dx = r.x - e[0], dy = r.y + 1.0 - e[1], dz = r.z - e[2];
            const dist = Math.hypot(dx, dy, dz);
            if (dist > 40) continue;
            if (raycastMap(e, [dx / dist, dy / dist, dz / dist], dist) < dist) continue;
            if (dist < bd) { bd = dist; best = r; }
          }
          let buttons = 0;
          if (t >= c.changeAt) { c.buttons = R() < 0.5 ? BTN.LEFT : BTN.RIGHT; c.changeAt = t + 300 + R() * 600; }
          buttons |= c.buttons;
          if (best) {
            // predict our own eye after this tick's movement is applied (server shoots from post-move position)
            const dx = best.x - e[0], dy = best.y + 1.0 - e[1], dz = best.z - e[2];
            c.yaw = Math.atan2(-dx, -dz); c.pitch = Math.atan2(dy, Math.hypot(dx, dz));
            buttons |= BTN.FIRE;
          } else c.yaw += 0.03;
          const fired = net.tickInput(buttons, c.yaw, c.pitch);
          if (fired && measuring) {
            // client-side verdict using exactly what the server will use: post-move eye, quantized aim, interpolated targets
            const inp = net.pending[net.pending.length - 1];
            const o = eyePos(net.pred), d = aimDir(inp.yaw, inp.pitch);
            const wallT = raycastMap(o, d, WEAPON_RANGE);
            let hit = false;
            for (const r of remotes) { if (!r.alive || r.team === net.myTeam) continue; const h = rayPlayer(o, d, r.x, r.y, r.z, AIM_PAD); if (h && h.t < wallT) hit = true; }
            if (hit) c.clientHits++;
            verdict.set(c.pid + ':' + inp.seq, hit);
            cinfo.set(c.pid + ':' + inp.seq, { o, d, rt: net.renderTick, remotes, snapTicks: net.snaps.map(s => s.tick).slice(-6) });
          }
        }
      }
    }
  }
  if (process.env.DBG) console.log(name, JSON.stringify(dbg), 'avg lag ticks', (dbg.lagSum / dbg.shots).toFixed(1));
  const realAgree = 100 * dbg.agree / Math.max(1, dbg.agree + dbg.cHitSMiss + dbg.cMissSHit);
  const dur = (end - warm) / 60000;
  const movers = clients.filter(c => c.role === 'mover');
  const corr = clients.reduce((s, c) => s + c.net.stats.corrections, 0);
  const snaps = clients.reduce((s, c) => s + c.net.stats.snapshots, 0);
  const stall = clients.reduce((s, c) => s + c.net.stats.stallFrames, 0);
  const frames = clients.reduce((s, c) => s + c.net.stats.frames, 0);
  const corrSum = clients.reduce((s, c) => s + c.net.stats.correctionSum, 0);
  bigCorr = Math.max(...clients.map(c => c.net.stats.maxCorrection));
  const ch = clients.reduce((s, c) => s + c.clientHits, 0), sh = clients.reduce((s, c) => s + c.serverHits, 0);
  const tk = [...game.stats.tickMs].sort((a, b) => a - b);
  const bytes = clients.reduce((s, c) => s + c.net.bytesIn, 0) - base.bytes;
  void movers;
  return {
    name, rttMs: link.latencyMs * 2,
    corrPerMin: corr / dur / clients.length, corrPct: 100 * corr / Math.max(1, snaps), bigCorr,
    meanCorrCm: corr ? 100 * corrSum / corr : 0,
    stallPct: 100 * stall / Math.max(1, frames),
    interpMs: clients.reduce((s, c) => s + c.net.interpDelay, 0) / clients.length * TICK_MS,
    clientHits: ch, serverHits: sh, agreePct: realAgree, deadMiss: dbg.cHitSMissDead,
    tickP99: tk[Math.floor(tk.length * 0.99)] ?? 0,
    kbps: bytes / clients.length / ((end - warm) / 1000) / 1024,
  };
}

const scenarios: [string, LinkParams][] = [
  ['LAN 0ms', { latencyMs: 0, jitterMs: 0, lossPct: 0 }],
  ['좋음 RTT40 ±5', { latencyMs: 20, jitterMs: 5, lossPct: 0 }],
  ['보통 RTT80 ±10', { latencyMs: 40, jitterMs: 10, lossPct: 0 }],
  ['모바일 RTT120 ±25 손실1%', { latencyMs: 60, jitterMs: 25, lossPct: 1 }],
  ['나쁨 RTT200 ±40 손실2%', { latencyMs: 100, jitterMs: 40, lossPct: 2 }],
];
const secs = Number(process.argv[2] ?? 60);
const tune = { pct: Number(process.env.PCT || 0) || undefined, max: Number(process.env.MAXI || 0) || undefined };
const rows = scenarios.map(([n, l], i) => runScenario(n, l, secs, 7 + i, tune));
console.table(rows.map(r => ({
  시나리오: r.name, '보정/분': r.corrPerMin.toFixed(1), '보정%': r.corrPct.toFixed(2), '최대보정cm': (r.bigCorr*100).toFixed(2),
  '끊김%': r.stallPct.toFixed(2), '보간ms': r.interpMs.toFixed(0), '명중일치%': r.agreePct.toFixed(1), '이미사망': r.deadMiss,
  '틱p99ms': r.tickP99.toFixed(3), 'KB/s': r.kbps.toFixed(1),
})));
