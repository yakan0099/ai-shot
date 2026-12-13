import {
  LIVES, MAX_LIVES, MAX_SCRAPS, SCRAP_PICK_R, TEAM_SIZE, SCORE_TO_WIN, ROUND_END_TICKS, AIM_PAD, KNOCKBACK,
  BTN, EYE_HEIGHT, MAX_PLAYERS, MAX_REWIND_TICKS, RESPAWN_TICKS, SNAPSHOT_EVERY, WEAPON_RANGE,
} from '../shared/constants';
import { MAP_BOXES, TEAM_SPAWNS } from '../shared/map';
const SPAWN_PROTECT_TICKS = 120;
import { aimDir, applyFoamHit, breakReady, eyePos, foamTick, Input, newState, PState, raycastMap, rayPlayer, stepPlayer } from '../shared/physics';
import {
  C_HELLO, C_INPUT, C_PING, decodeC2S, encodePong, encodeRoster, encodeSnapshot, encodeWelcome, EV_BREAK, EV_HIT, EV_KILL, EV_PICKUP, Scrap,
  GameEvent, HIT_HARDEN, PF_FROZEN, PF_HARD, PF_READY, PlayerSnap, quantizeInput,
} from '../shared/protocol';
import { BotBrain } from './bot';

export interface SPlayer {
  id: number; name: string; bot: BotBrain | null; team: number;
  state: PState; yaw: number; pitch: number;
  alive: boolean; respawn: number;
  /** spare robots left this round */ lives: number; /** destroyed with no spare left: out until the round ends */ out: boolean;
  /** the current hardening came from a headshot (kill feed) */ frozeHead: boolean;
  /** ticks without any input processed (a stalled/hidden client still hardens and can be freed) */ starve: number;
  kills: number; deaths: number;
  queue: Input[]; lastSeq: number; protect: number; budget: number; fired: boolean;
  send: ((b: ArrayBuffer) => void) | null;
}

interface HistFrame { tick: number; pos: Map<number, { x: number; y: number; z: number; alive: boolean }>; }

export interface GameStats { tickMs: number[]; hits: number; shots: number; rewindTicks: number[]; bytesOut: number; snapshotsOut: number; }

export class Game {
  tick = 0;
  players = new Map<number, SPlayer>();
  private history: HistFrame[] = [];
  private pendingEvents: GameEvent[] = [];
  stats: GameStats = { tickMs: [], hits: 0, shots: 0, rewindTicks: [], bytesOut: 0, snapshotsOut: 0 };
  onShot: ((shooter: number, victim: number, head: boolean, rewind: number) => void) | null = null;
  onFireDebug: ((info: { shooter: number; seq: number; viewTick: number; vt: number; latest: number; found: number; hit: boolean; deadTarget: boolean; o: number[]; d: number[]; targets: any[] }) => void) | null = null;
  private spawnIdx = 0;
  /** wrecks on the ground (robot parts that can be recovered for a spare robot) */
  scraps: Scrap[] = []; private scrapId = 0; private scrapDirty = true;
  score: [number, number] = [0, 0];
  winner = 0; // 0 playing, 1 red won, 2 blue won (intermission)
  roundTimer = 0;
  private botNames = ['알파', '브라보', '찰리', '델타', '에코', '폭스', '골프', '호텔', '인디고', '줄리엣'];

  constructor(public now: () => number = () => performance.now()) {}

  /** Shooting range: you alone vs. non-shooting targets at several distances (half of them strafe). */
  range = false;
  static RANGE_SPOT: [number, number] = [-28, 27];
  setupRange() {
    this.range = true;
    const [ex, ez] = Game.RANGE_SPOT;
    const face = Math.atan2(-(0 - ex), -(0 - ez)); // look toward the map centre
    const clear = (x: number, z: number) => {
      if (Math.abs(x) > 28.5 || Math.abs(z) > 28.5) return false;
      for (const b of MAP_BOXES) if (x > b.min[0] - 0.6 && x < b.max[0] + 0.6 && z > b.min[2] - 0.6 && z < b.max[2] + 0.6 && b.min[1] < 1.8) return false;
      const dx = x - ex, dz = z - ez, dy = 1.2 - EYE_HEIGHT, d = Math.hypot(dx, dy, dz);
      return raycastMap([ex, EYE_HEIGHT, ez], [dx / d, dy / d, dz / d], d) >= d - 0.05;
    };
    const plan: [number, number, boolean][] = [[9, -0.35, false], [14, 0.3, true], [20, -0.05, false], [27, 0.42, true], [35, -0.4, false], [44, 0.12, true]];
    const names = ['표적A', '표적B', '표적C', '표적D', '표적E', '표적F'];
    plan.forEach(([d, a0, strafe], i) => {
      for (let k = 0; k < 40; k++) {
        const a = face + a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.03;
        const x = ex - Math.sin(a) * d, z = ez - Math.cos(a) * d;
        const side = (o: number) => clear(x + Math.cos(a) * o, z - Math.sin(a) * o);
        if (clear(x, z) && (!strafe || (side(2.4) && side(-2.4)))) {
          const id = this.addPlayer(`${names[i]} ${d}m`, true, null, 1);
          const p = this.players.get(id)!; p.bot!.dummy = { ax: x, az: z, strafe }; this.spawn(p);
          break;
        }
      }
    });
    this.broadcastRoster();
  }

  private freeId(): number { for (let i = 1; i <= MAX_PLAYERS; i++) if (!this.players.has(i)) return i; return -1; }

  teamCount(t: number) { let n = 0; for (const p of this.players.values()) if (p.team === t) n++; return n; }

  addPlayer(name: string, isBot: boolean, send: ((b: ArrayBuffer) => void) | null, team?: number): number {
    const id = this.freeId(); if (id < 0) return -1;
    if (team === undefined) team = this.teamCount(0) <= this.teamCount(1) ? 0 : 1;
    const p: SPlayer = {
      id, name, team, bot: isBot ? new BotBrain() : null, state: newState(), yaw: 0, pitch: 0,
      alive: true, respawn: 0, lives: LIVES, out: false, frozeHead: false, starve: 0, kills: 0, deaths: 0,
      queue: [], lastSeq: 0, protect: 0, budget: 4, fired: false, send,
    };
    this.spawn(p);
    this.players.set(id, p);
    send?.(encodeWelcome(id, this.tick));
    this.broadcastRoster();
    return id;
  }
  removePlayer(id: number) { this.players.delete(id); this.broadcastRoster(); }

  /** Keep each team at TEAM_SIZE: humans take a slot from a bot of their team. */
  fillBots() {
    for (const t of [0, 1]) {
      while (this.teamCount(t) > TEAM_SIZE) {
        const b = [...this.players.values()].find(p => p.bot && p.team === t); if (!b) break; this.players.delete(b.id);
      }
      while (this.teamCount(t) < TEAM_SIZE) {
        const used = new Set([...this.players.values()].map(p => p.name));
        const nm = (this.botNames.find(n => !used.has(n + '봇')) ?? 'AI') + '봇';
        if (this.addPlayer(nm, true, null, t) < 0) break;
      }
    }
    this.broadcastRoster();
  }
  humanCount() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
  botIds() { return [...this.players.values()].filter(p => p.bot).map(p => p.id); }

  broadcastRoster() {
    const buf = encodeRoster([...this.players.values()].map(p => ({ id: p.id, bot: !!p.bot, team: p.team, name: p.name })));
    for (const p of this.players.values()) p.send?.(buf);
  }

  private spawn(p: SPlayer) {
    if (this.range) {
      if (p.bot?.dummy) { p.state = newState(p.bot.dummy.ax, 0, p.bot.dummy.az); p.alive = true; p.protect = 0; return; }
      if (!p.bot) { const [x, z] = Game.RANGE_SPOT; p.state = newState(x, 0, z); p.yaw = Math.atan2(x, z); p.alive = true; p.protect = 0; return; }
    }
    // pick spawn farthest from living enemies among a few candidates
    const SP = TEAM_SPAWNS[p.team];
    let best = SP[0], bestD = -1;
    for (let k = 0; k < SP.length; k++) {
      const s = SP[(this.spawnIdx + k) % SP.length];
      let dmin = 1e9; // stay away from enemies and avoid stacking on teammates
      for (const o of this.players.values()) if (o !== p && o.alive) dmin = Math.min(dmin, Math.hypot(o.state.x - s[0], o.state.z - s[2]) * (o.team === p.team ? 3 : 1));
      if (dmin > bestD) { bestD = dmin; best = s; }
    }
    this.spawnIdx = (this.spawnIdx + 1) % SP.length;
    p.state = newState(best[0], best[1], best[2]);
    p.yaw = p.team === 0 ? -Math.PI / 2 : Math.PI / 2; // face the enemy side
    p.alive = true; p.protect = SPAWN_PROTECT_TICKS;
  }

  onMessage(id: number, data: ArrayBuffer | Uint8Array) {
    const p = this.players.get(id); if (!p) return;
    const m = decodeC2S(data); if (!m) return;
    if (m.t === C_INPUT) {
      for (const raw of m.inputs) {
        const i = quantizeInput(raw);
        if (i.seq <= p.lastSeq) continue; // redundant copy already received
        if (p.queue.length && i.seq <= p.queue[p.queue.length - 1].seq) continue;
        if (!Number.isFinite(i.yaw) || !Number.isFinite(i.pitch) || !Number.isFinite(i.viewTick)) continue;
        p.queue.push(i);
      }
      if (p.queue.length > 120) p.queue.splice(0, p.queue.length - 120); // only drop after a >2s stall
    } else if (m.t === C_PING) {
      p.send?.(encodePong(m.time, this.tick));
    } else if (m.t === C_HELLO) {
      p.name = m.name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 16) || p.name;
      this.broadcastRoster();
    }
  }

  private resetRound() {
    this.score = [0, 0]; this.winner = 0; this.scraps.length = 0; this.scrapDirty = true;
    for (const p of this.players.values()) { p.kills = 0; p.deaths = 0; p.lives = LIVES; p.out = false; p.queue.length = 0; this.spawn(p); }
  }

  step() {
    const t0 = this.now();
    this.tick++;
    if (this.winner && --this.roundTimer <= 0) this.resetRound();
    for (const p of this.players.values()) {
      p.fired = false;
      if (p.bot) { p.queue.push(p.bot.think(this, p)); }
      // Input budget: 1 input per tick on average, bursts allowed after network jitter (anti speed-hack).
      p.budget = Math.min(p.budget + 1, 60);
      let n = 0;
      while (p.queue.length && p.budget >= 1 && n < 12) {
        const inp = p.queue.shift()!;
        p.budget -= 1; n++;
        p.lastSeq = inp.seq;
        if (!p.alive) continue;
        p.yaw = inp.yaw; p.pitch = Math.max(-1.5, Math.min(1.5, inp.pitch));
        const wasFrozen = p.state.frozen > 0;
        const fired = stepPlayer(p.state, inp);
        if (wasFrozen && p.state.frozen === 0) this.pendingEvents.push({ type: EV_BREAK, a: p.id, b: 0, c: 0 });
        if (fired) { p.fired = true; p.protect = 0; this.fire(p, inp); }
      }
      // a client that stops sending (hidden tab, stall) still hardens on time: no frozen-forever statues
      if (n === 0 && p.alive && ++p.starve > 30) foamTick(p.state, 0); else if (n) p.starve = 0;
      if (p.protect > 0) p.protect--;
      if (!p.alive && !p.out && --p.respawn <= 0) this.spawn(p);
    }
    // recover wrecks: walk over one = +1 spare robot (either team's wreck)
    if (this.scraps.length) for (const p of this.players.values()) {
      if (!p.alive || p.lives >= MAX_LIVES || (p.bot?.dummy)) continue;
      for (let i = 0; i < this.scraps.length; i++) {
        const c = this.scraps[i];
        if (Math.hypot(c.x - p.state.x, c.z - p.state.z) < SCRAP_PICK_R && Math.abs(c.y - p.state.y) < 1.6) {
          p.lives++; this.scraps.splice(i, 1); this.scrapDirty = true;
          this.pendingEvents.push({ type: EV_PICKUP, a: p.id, b: c.id, c: 0 }); break;
        }
      }
    }
    // record lag-compensation history (positions as clients will see them for this tick)
    const pos = new Map<number, { x: number; y: number; z: number; alive: boolean }>();
    for (const p of this.players.values()) pos.set(p.id, { x: Math.fround(p.state.x), y: Math.fround(p.state.y), z: Math.fround(p.state.z), alive: p.alive });
    this.history.push({ tick: this.tick, pos });
    if (this.history.length > MAX_REWIND_TICKS + 8) this.history.shift();

    if (this.tick % SNAPSHOT_EVERY === 0) this.sendSnapshots();
    this.stats.tickMs.push(this.now() - t0);
    if (this.stats.tickMs.length > 20000) this.stats.tickMs.splice(0, 10000);
  }

  /** Position of player id as the shooter saw it at fractional tick vt. */
  private rewound(id: number, vt: number) {
    const h = this.history;
    if (!h.length) return null;
    const lo = Math.floor(vt), f = vt - lo;
    let a: HistFrame | undefined, b: HistFrame | undefined;
    for (let k = h.length - 1; k >= 0; k--) { if (h[k].tick === lo) { a = h[k]; b = h[k + 1]; break; } }
    if (!a) return null;
    const pa = a.pos.get(id); if (!pa) return null;
    const pb = b?.pos.get(id);
    // must match client interpolation rules exactly (client/net.ts remotes())
    if (!pb || f === 0 || pb.alive !== pa.alive || Math.hypot(pb.x - pa.x, pb.z - pa.z) > 3) return pa;
    return { x: pa.x + (pb.x - pa.x) * f, y: pa.y + (pb.y - pa.y) * f, z: pa.z + (pb.z - pa.z) * f, alive: pa.alive };
  }

  private fire(p: SPlayer, inp: Input) {
    this.stats.shots++;
    const o = eyePos(p.state), d = aimDir(p.yaw, p.pitch);
    const wallT = raycastMap(o, d, WEAPON_RANGE);
    const latest = this.tick - 1; // newest tick in history
    const vt = Math.max(latest - MAX_REWIND_TICKS, Math.min(latest, inp.viewTick));
    let best: { id: number; t: number; head: boolean } | null = null;
    for (const v of this.players.values()) {
      if (v === p || !v.alive || v.team === p.team) continue; // no friendly fire: shots pass through teammates
      const rp = this.rewound(v.id, vt) ?? { ...v.state, alive: true };
      if (!rp.alive) continue;
      const hit = rayPlayer(o, d, rp.x, rp.y, rp.z, p.bot ? 0 : AIM_PAD);
      if (hit && hit.t < wallT && (!best || hit.t < best.t)) best = { id: v.id, t: hit.t, head: hit.head };
    }
    if (this.onFireDebug) {
      let found = 0, deadTarget = false; const targets: any[] = [];
      for (const v of this.players.values()) {
        if (v === p || v.team === p.team) continue; const rp = this.rewound(v.id, vt); if (rp) found++; targets.push({ id: v.id, rp, aliveNow: v.alive });
        if (rp && rp.alive && (!v.alive || v.protect > 0)) { const h = rayPlayer(o, d, rp.x, rp.y, rp.z); if (h && h.t < wallT) deadTarget = true; }
      }
      this.onFireDebug({ shooter: p.id, seq: inp.seq, viewTick: inp.viewTick, vt, latest, found, hit: !!best, deadTarget, o, d, targets });
    }
    if (!best) return;
    this.stats.hits++; this.stats.rewindTicks.push(this.tick - vt);
    const v = this.players.get(best.id)!;
    if (v.protect > 0 || this.winner) return;
    if (this.range && !v.bot) return; // you can't be hurt in the range // spawn protection / intermission (ends early when the player fires)
    const res = applyFoamHit(v.state, best.head);
    if (res === 'explode') { // hit on hardened foam: it detonates
      this.pendingEvents.push({ type: EV_HIT, a: p.id, b: v.id, c: best.head ? 1 : 0 });
      this.onShot?.(p.id, v.id, best.head, this.tick - vt);
      v.alive = false; v.respawn = this.range ? 45 : RESPAWN_TICKS; v.deaths++; p.kills++;
      if (!this.range) {
        // a spare robot is used for the respawn; with none left the player is out for the round
        if (v.lives > 0) v.lives--; else v.out = true;
        // the wreck stays where it fell: parts anyone can recover
        this.scraps.push({ id: this.scrapId = (this.scrapId + 1) % 250, x: v.state.x, y: v.state.y, z: v.state.z });
        if (this.scraps.length > MAX_SCRAPS) this.scraps.shift();
        this.scrapDirty = true;
        const wiped = [...this.players.values()].every(o => o.team !== v.team || o.out);
        if ((++this.score[p.team] >= SCORE_TO_WIN || wiped) && !this.winner) { this.winner = p.team + 1; this.roundTimer = ROUND_END_TICKS; }
      }
      v.state.vx = v.state.vz = 0; v.state.foam = v.state.hard = v.state.frozen = v.state.foamT = 0;
      this.pendingEvents.push({ type: EV_KILL, a: p.id, b: v.id, c: v.frozeHead ? 1 : 0 });
      return;
    }
    if (res === 'harden') v.frozeHead = best.head;
    // small push back along the shot (server-authoritative; the victim's client gets it via normal reconciliation)
    { const h = Math.hypot(d[0], d[2]) || 1, nx = d[0] / h, nz = d[2] / h; const kb = v.state.onGround ? KNOCKBACK : KNOCKBACK * 0.3; const add = Math.max(0, kb - Math.max(0, v.state.vx * nx + v.state.vz * nz)); v.state.vx += nx * add; v.state.vz += nz * add; } // never stacks beyond one push
    this.pendingEvents.push({ type: EV_HIT, a: p.id, b: v.id, c: (best.head ? 1 : 0) | (v.state.foam << 1) | (res === 'harden' ? HIT_HARDEN : 0) });
    this.onShot?.(p.id, v.id, best.head, this.tick - vt);
  }

  private sendSnapshots() {
    const players: PlayerSnap[] = [];
    for (const p of this.players.values()) {
      players.push({ team: p.team, id: p.id, x: p.state.x, y: p.state.y, z: p.state.z, yaw: p.yaw, pitch: p.pitch, foam: packFoam(p.state), ft: p.state.hard > 0 ? p.state.hard : p.state.frozen > 0 ? Math.min(255, Math.ceil(p.state.frozen / 2)) : 0, alive: p.alive, fired: p.fired, kills: p.kills, deaths: p.deaths, lives: p.lives, out: p.out });
    }
    const events = this.pendingEvents.splice(0, 60);
    const scraps = this.scrapDirty || this.tick % 30 === 0 ? this.scraps : undefined; this.scrapDirty = false;
    for (const p of this.players.values()) {
      if (!p.send) continue;
      const s = p.state;
      const buf = encodeSnapshot({
        scraps, score: this.score, winner: this.winner, roundTimer: Math.max(0, this.roundTimer),
        tick: this.tick, ack: p.lastSeq,
        self: { x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, onGround: s.onGround, fireCd: s.fireCd, ammo: s.ammo, reload: s.reload, foam: s.foam, hard: s.hard, frozen: s.frozen, foamT: s.foamT, alive: p.alive, respawn: Math.max(0, p.respawn) },
        players, events,
      });
      this.stats.bytesOut += buf.byteLength; this.stats.snapshotsOut++;
      p.send(buf);
    }
  }
}

export function packFoam(s: PState) { return s.foam | (s.hard > 0 ? PF_HARD : 0) | (s.frozen > 0 ? PF_FROZEN : 0) | (breakReady(s) ? PF_READY : 0); }

export { BTN };
