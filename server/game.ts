import {
  BUILD_TICKS, DRONE_HEIGHT, DRONE_RAM_R, DRONE_SPAWN_Y, NADE_FUSE, NADE_R, PLAYER_HALF_W, PLAYER_HEIGHT,
  LIVES, MAX_SCRAPS, SCRAP_PICK_R, SCRAP_DRONE_R, SCRAP_DRONE_H, TEAM_SIZE, SCORE_TO_WIN, ROUND_END_TICKS, AIM_PAD, KNOCKBACK,
  SPOT_EVERY, SPOT_LINGER, SPOT_RANGE, DRONE_EYE,
  BTN, CHOICE_TICKS, DEPLOY_DRONE_TICKS, DEPLOY_PICK_TICKS, DEPLOY_TICKS, EYE_HEIGHT, MAX_PLAYERS, MAX_REWIND_TICKS, SNAPSHOT_EVERY, SPAWN_PROTECT_TICKS, BUILT_PROTECT_TICKS, WEAPON_RANGE,
} from '../shared/constants';
import { MAP_BOXES, MAPS, TEAM_SPAWNS, useMap } from '../shared/map';
import { aimDir, applyFoamHit, breakReady, eyePos, foamTick, Input, NadeState, newState, PState, raycastMap, rayPlayer, stepNade, stepPlayer, throwNade } from '../shared/physics';
import {
  C_CHOICE, C_HELLO, C_INPUT, C_PING, decodeC2S, encodePong, encodeRoster, encodeSnapshot, encodeWelcome, EV_BREAK, EV_BUILT, EV_HIT, EV_KILL, EV_NADE, EV_PICKUP, EV_RAM, HIT_DOWN, HIT_HEAD, HIT_NADE, HIT_RAM, KILL_CRASH, KILL_DRONE, NadeSnap, Scrap,
  GameEvent, HIT_HARDEN, PF_FROZEN, PF_HARD, PF_READY, PlayerSnap, quantizeInput,
} from '../shared/protocol';
import { BotBrain } from './bot';

export interface SPlayer {
  id: number; name: string; bot: BotBrain | null; team: number;
  state: PState; yaw: number; pitch: number;
  alive: boolean; respawn: number; /** landing spot picked for the coming respawn (TEAM_SPAWNS index + 1, 0 = none) */ next: number;
  /** ticks left to pick robot/drone after a loss */ choice: number; /** the pick (forced true with no spare) */ wantDrone: boolean; /** the coming spawn is a drone */ asDrone: boolean; /** last explicit pick: preselected next time (user request) */ prefDrone: boolean;
  /** spare robots left this round */ lives: number; /** no spare robot left: respawns as a kamikaze drone (until it recovers a wreck) */ out: boolean;
  /** who shot this drone down (credited when it bursts on the ground) */ downBy: number; /** team spotting: last tick each team had line of sight to this player */ seenAt: [number, number]; /** view tick of the last processed input (ramming uses what the pilot saw) */ viewTick: number;
  /** the current hardening came from a headshot (kill feed) */ frozeHead: boolean;
  /** ticks without any input processed (a stalled/hidden client still hardens and can be freed) */ starve: number;
  kills: number; deaths: number;
  queue: Input[]; lastSeq: number; protect: number; budget: number; fired: boolean;
  send: ((b: ArrayBuffer) => void) | null;
}

interface HistFrame { tick: number; pos: Map<number, { x: number; y: number; z: number; alive: boolean; drone: boolean }>; }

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
  /** foam grenades in flight */
  nades: { id: number; owner: number; team: number; st: NadeState }[] = []; private nadeId = 0;
  score: [number, number] = [0, 0];
  winner = 0; // 0 playing, 1 red won, 2 blue won (intermission)
  roundTimer = 0;
  private botNames = ['알파', '브라보', '찰리', '델타', '에코', '폭스', '골프', '호텔', '인디고', '줄리엣'];

  /** arena of this room; every room switches the shared physics map to its own at the start of each step */
  mapId = 0;
  /** rotate to another arena at every new round (off for the shooting range and fixed-map tests) */
  rotateMaps = false;
  constructor(public now: () => number = () => performance.now()) {}
  /** pick the arena (also used by the server for a random first map) */
  setMap(id: number) { this.mapId = MAPS[id] ? id : 0; useMap(this.mapId); }

  /** Shooting range: you alone vs. non-shooting targets at several distances (half of them strafe). */
  range = false;
  static RANGE_SPOT: [number, number] = [-28, 27];
  setupRange() {
    this.range = true; this.setMap(0); // the range targets are laid out on the rooftop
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
      alive: true, respawn: 0, next: 0, choice: 0, wantDrone: false, asDrone: false, prefDrone: false, lives: LIVES, out: false, downBy: -1, seenAt: [-1e9, -1e9], viewTick: 0, frozeHead: false, starve: 0, kills: 0, deaths: 0,
      queue: [], lastSeq: 0, protect: 0, budget: 4, fired: false, send,
    };
    this.players.set(id, p);
    if (this.range) this.spawn(p); else this.deploy(p); // joining mid-match: drop in like a respawn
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

  /** start the drop-in: dead for DEPLOY_TICKS with the landing spot picked now (round start / join) */
  private deploy(p: SPlayer) { p.alive = false; p.choice = 0; p.asDrone = false; p.respawn = DEPLOY_TICKS; p.next = 0; p.state.vx = p.state.vy = p.state.vz = 0; }
  /** lost the robot/drone: a short window to choose how to come back, then the drop-in (or drone launch) */
  private down(p: SPlayer) {
    p.alive = false; p.next = 0; p.state.vx = p.state.vy = p.state.vz = 0;
    if (this.range) { p.choice = 0; p.asDrone = false; p.respawn = 45; return; }
    p.choice = CHOICE_TICKS; p.wantDrone = p.prefDrone || p.lives === 0; p.respawn = 0; // the last pick stays selected
  }
  /** the choice is final: a robot uses a spare; with none left it is a drone */
  private beginDeploy(p: SPlayer) {
    p.asDrone = p.wantDrone || p.lives === 0;
    if (!p.asDrone) { p.lives--; p.out = false; }
    p.respawn = p.asDrone ? DEPLOY_DRONE_TICKS : DEPLOY_TICKS;
  }
  /** landing spot: farthest from living enemies among the team's spawns, avoiding teammates and spots already promised to others */
  private pickSpawn(p: SPlayer): number {
    const SP = TEAM_SPAWNS[p.team];
    let best = 0, bestD = -1;
    for (let k = 0; k < SP.length; k++) {
      const i = (this.spawnIdx + k) % SP.length, s = SP[i];
      let dmin = 1e9; // stay away from enemies and avoid stacking on teammates
      for (const o of this.players.values()) {
        if (o === p) continue;
        if (o.alive) dmin = Math.min(dmin, Math.hypot(o.state.x - s[0], o.state.z - s[2]) * (o.team === p.team ? 3 : 1));
        else if (o.next && o.team === p.team) { const q = SP[o.next - 1]; dmin = Math.min(dmin, Math.hypot(q[0] - s[0], q[2] - s[2]) * 3); }
      }
      if (dmin > bestD) { bestD = dmin; best = i; }
    }
    this.spawnIdx = (this.spawnIdx + 1) % SP.length;
    return best;
  }

  private spawn(p: SPlayer) {
    if (this.range) {
      if (p.bot?.dummy) { p.state = newState(p.bot.dummy.ax, 0, p.bot.dummy.az); p.alive = true; p.protect = 0; return; }
      if (!p.bot) { const [x, z] = Game.RANGE_SPOT; p.state = newState(x, 0, z); p.yaw = Math.atan2(x, z); p.alive = true; p.protect = 0; return; }
    }
    const best = TEAM_SPAWNS[p.team][p.next ? p.next - 1 : this.pickSpawn(p)]; p.next = 0;
    p.state = newState(best[0], best[1], best[2]); p.downBy = -1; p.seenAt = [-1e9, -1e9];
    if (p.asDrone && !this.range) { // chose (or was left with) a kamikaze drone: launch it from the base
      p.state.y = Math.max(best[1], 0) + DRONE_SPAWN_Y; p.state.drone = 1; p.state.nades = 0; p.state.onGround = false;
      p.yaw = p.team === 0 ? -Math.PI / 2 : Math.PI / 2; p.alive = true; p.protect = 0; return;
    }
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
    } else if (m.t === C_CHOICE) {
      if (!p.alive && p.choice > 0) { p.prefDrone = m.drone; p.wantDrone = m.drone || p.lives === 0; }
    } else if (m.t === C_HELLO) {
      p.name = m.name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 16) || p.name;
      this.broadcastRoster();
    }
  }

  private resetRound() {
    if (this.rotateMaps && !this.range) this.setMap((this.mapId + 1 + Math.floor(Math.random() * (MAPS.length - 1))) % MAPS.length); // a different arena each round
    this.score = [0, 0]; this.winner = 0; this.scraps.length = 0; this.scrapDirty = true; this.nades.length = 0;
    for (const p of this.players.values()) { p.kills = 0; p.deaths = 0; p.lives = LIVES; p.out = false; p.queue.length = 0; this.deploy(p); }
  }

  step() {
    const t0 = this.now();
    useMap(this.mapId); // rooms share one process: physics, bots and hit checks below run on this room's arena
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
        p.yaw = inp.yaw; p.pitch = Math.max(-1.5, Math.min(1.5, inp.pitch)); p.viewTick = inp.viewTick;
        const wasFrozen = p.state.frozen > 0, nadesBefore = p.state.nades, wasBuild = p.state.build > 0;
        const fired = stepPlayer(p.state, inp);
        if (wasFrozen && p.state.frozen === 0) this.pendingEvents.push({ type: EV_BREAK, a: p.id, b: 0, c: 0 });
        if (wasBuild && p.state.build === 0 && !p.state.drone) { p.out = false; p.protect = BUILT_PROTECT_TICKS; p.downBy = -1; this.pendingEvents.push({ type: EV_BUILT, a: p.id, b: 0, c: 0 }); }
        if (fired) { p.fired = true; p.protect = 0; this.fire(p, inp); }
        if (p.state.nades < nadesBefore) { // grenade out: same launch the thrower's client predicted
          p.protect = 0;
          this.nades.push({ id: this.nadeId = (this.nadeId + 1) % 250, owner: p.id, team: p.team, st: throwNade(p.state, p.yaw, p.pitch, NADE_FUSE) });
        }
        if (p.state.drone && p.alive) { this.droneCheck(p); if (!p.alive) break; }
      }
      // a client that stops sending (hidden tab, stall) still hardens on time: no frozen-forever statues
      if (n === 0 && p.alive && ++p.starve > 30) { foamTick(p.state, 0); if (p.state.drone && p.state.frozen > 90) this.crash(p); } else if (n) p.starve = 0;
      if (p.protect > 0) p.protect--;
      if (!p.alive) {
        // pick the landing spot early: the client plays the drop-in toward it during the rest of the wait
        if (p.choice > 0) { if (--p.choice === 0) this.beginDeploy(p); }
        else {
          if (!p.next && !this.range && p.respawn <= DEPLOY_PICK_TICKS) p.next = this.pickSpawn(p) + 1;
          if (--p.respawn <= 0) this.spawn(p);
        }
      }
    }
    // foam grenades: fly, bounce, burst
    for (let i = this.nades.length - 1; i >= 0; i--) { const g = this.nades[i]; if (stepNade(g.st)) { this.nades.splice(i, 1); this.burst(g); } }
    if (this.tick % SPOT_EVERY === 0) this.spot();
    // recover wrecks: walk over one = +1 spare robot (either team's wreck); a drone that dives onto one rebuilds into a robot there
    if (this.scraps.length) for (const p of this.players.values()) {
      if (!p.alive || (p.bot?.dummy) || (p.state.drone && (p.state.frozen > 0 || p.state.build > 0))) continue;
      for (let i = 0; i < this.scraps.length; i++) {
        const c = this.scraps[i];
        const dy = p.state.y - c.y;
        const hd = Math.hypot(c.x - p.state.x, c.z - p.state.z);
        if (p.state.drone ? hd < SCRAP_DRONE_R && dy > -0.5 && dy < SCRAP_DRONE_H : hd < SCRAP_PICK_R && Math.abs(dy) < 1.6) {
          this.scraps.splice(i, 1); this.scrapDirty = true;
          const rebuilt = !!p.state.drone;
          if (rebuilt) {
            // settle on the wreck and assemble for 2s (stuck, and one foam hit wrecks the half-built robot)
            const s = p.state; s.x = c.x; s.y = c.y; s.z = c.z; s.vx = s.vy = s.vz = 0; s.onGround = true; s.build = BUILD_TICKS;
          } else p.lives = Math.min(65535, p.lives + 1);
          this.pendingEvents.push({ type: EV_PICKUP, a: p.id, b: c.id, c: rebuilt ? 1 : 0 }); break;
        }
      }
    }
    // record lag-compensation history (positions as clients will see them for this tick)
    const pos = new Map<number, { x: number; y: number; z: number; alive: boolean; drone: boolean }>();
    for (const p of this.players.values()) pos.set(p.id, { x: Math.fround(p.state.x), y: Math.fround(p.state.y), z: Math.fround(p.state.z), alive: p.alive, drone: !!p.state.drone && !p.state.build });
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
    if (!pb || f === 0 || pb.alive !== pa.alive || pb.drone !== pa.drone || Math.hypot(pb.x - pa.x, pb.z - pa.z) > 3) return pa;
    return { x: pa.x + (pb.x - pa.x) * f, y: pa.y + (pb.y - pa.y) * f, z: pa.z + (pb.z - pa.z) * f, alive: pa.alive, drone: pa.drone };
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
      const rp = this.rewound(v.id, vt) ?? { ...v.state, alive: true, drone: !!v.state.drone && !v.state.build };
      if (!rp.alive) continue;
      const hit = rayPlayer(o, d, rp.x, rp.y, rp.z, p.bot ? 0 : AIM_PAD, rp.drone);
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
    const res = applyFoamHit(v.state, best.head && !v.state.drone);
    if (res === 'down') { // drone shot down: it drops and bursts when it hits the ground
      v.downBy = p.id;
      this.pendingEvents.push({ type: EV_HIT, a: p.id, b: v.id, c: HIT_DOWN });
      this.onShot?.(p.id, v.id, false, this.tick - vt);
      return;
    }
    if (res === 'none' && v.state.drone) return;
    if (res === 'explode') { // hit on hardened foam: it detonates
      this.pendingEvents.push({ type: EV_HIT, a: p.id, b: v.id, c: best.head ? 1 : 0 });
      this.onShot?.(p.id, v.id, best.head, this.tick - vt);
      this.kill(p, v);
      return;
    }
    if (res === 'harden') v.frozeHead = best.head;
    // small push back along the shot (server-authoritative; the victim's client gets it via normal reconciliation)
    { const h = Math.hypot(d[0], d[2]) || 1, nx = d[0] / h, nz = d[2] / h; const kb = v.state.onGround ? KNOCKBACK : KNOCKBACK * 0.3; const add = Math.max(0, kb - Math.max(0, v.state.vx * nx + v.state.vz * nz)); v.state.vx += nx * add; v.state.vz += nz * add; } // never stacks beyond one push
    this.pendingEvents.push({ type: EV_HIT, a: p.id, b: v.id, c: (best.head ? 1 : 0) | (v.state.foam << 1) | (res === 'harden' ? HIT_HARDEN : 0) });
    this.onShot?.(p.id, v.id, best.head, this.tick - vt);
  }

  /** Destroy v (k = who gets the credit). Robots leave a wreck and count for the team score; drones do neither. */
  private kill(k: SPlayer | null, v: SPlayer, flags = 0) {
    if (!v.alive) return;
    const drone = !!v.state.drone;
    this.down(v);
    if (!drone) v.deaths++;
    if (this.range) { if (k) k.kills++; }
    else {
      // a spare robot is used for the respawn; with none left the player comes back as a drone
      v.out = v.lives === 0; // no spare left: the next life is a drone (a spare is only used when a robot is chosen)
      if (!drone) {
        // the wreck stays where it fell: parts anyone can recover
        this.scraps.push({ id: this.scrapId = (this.scrapId + 1) % 250, x: v.state.x, y: v.state.y, z: v.state.z });
        if (this.scraps.length > MAX_SCRAPS) this.scraps.shift();
        this.scrapDirty = true;
        if (k && k.team !== v.team) k.kills++;
        // a team whose every member is down to drones has no robots left: it loses
        const wiped = [...this.players.values()].every(o => o.team !== v.team || o.out);
        const scorer = k && k.team !== v.team ? k.team : 1 - v.team;
        if (k && k.team !== v.team) this.score[k.team]++;
        if ((this.score[scorer] >= SCORE_TO_WIN || wiped) && !this.winner) { this.winner = scorer + 1; this.roundTimer = ROUND_END_TICKS; }
      }
    }
    this.pendingEvents.push({ type: EV_KILL, a: k ? k.id : v.id, b: v.id, c: (v.frozeHead && !drone ? 1 : 0) | (drone ? KILL_DRONE : 0) | flags });
    v.state.vx = v.state.vz = 0; v.state.foam = v.state.hard = v.state.frozen = v.state.foamT = 0; v.frozeHead = false;
  }

  /** drone: crash after being shot down, or slam into an enemy robot (= a headshot's worth of foam) and burst */
  private droneCheck(p: SPlayer) {
    const s = p.state;
    if (s.frozen > 0) {
      if (s.onGround || s.frozen > 240) this.crash(p);
      return;
    }
    if (this.winner || s.build > 0) return;
    const cx = s.x, cy = s.y + DRONE_HEIGHT / 2, cz = s.z;
    const latest = this.tick - 1, vt = Math.max(latest - MAX_REWIND_TICKS, Math.min(latest, p.viewTick));
    for (const v of this.players.values()) {
      if (v === p || !v.alive || v.team === p.team || v.state.drone || v.protect > 0 || v.state.hard > 0) continue;
      if (this.range && !v.bot) continue;
      // where the pilot saw the robot (same lag compensation as shots), or where it is now: either counts
      const spots = [v.state, this.rewound(v.id, vt)];
      let hit = false;
      for (const q of spots) {
        if (!q) continue;
        const dx = Math.max(Math.abs(cx - q.x) - PLAYER_HALF_W, 0), dz = Math.max(Math.abs(cz - q.z) - PLAYER_HALF_W, 0);
        const dy = Math.max(q.y - cy, 0, cy - (q.y + PLAYER_HEIGHT));
        if (Math.hypot(dx, dy, dz) < DRONE_RAM_R) { hit = true; break; }
      }
      if (!hit) continue;
      const res = applyFoamHit(v.state, true);
      if (res === 'explode') { this.pendingEvents.push({ type: EV_RAM, a: p.id, b: v.id, c: 1 }); this.kill(p, v); }
      else {
        v.frozeHead = true;
        this.pendingEvents.push({ type: EV_HIT, a: p.id, b: v.id, c: HIT_HEAD | (v.state.foam << 1) | (res === 'harden' ? HIT_HARDEN : 0) | HIT_RAM });
        this.pendingEvents.push({ type: EV_RAM, a: p.id, b: v.id, c: 0 });
      }
      // the drone is spent
      this.down(p);
      return;
    }
  }

  /** a downed drone hits the ground: it bursts like a foam grenade (same radius, 5 foam to enemies in the open; the shooter gets the drone kill, the pilot the blast) */
  private crash(p: SPlayer) {
    const s = p.state, x = s.x, y = s.y, z = s.z;
    this.kill(this.players.get(p.downBy) ?? null, p, KILL_CRASH);
    this.burst({ id: 0, owner: p.id, team: p.team, st: { x, y, z, vx: 0, vy: 0, vz: 0, t: 0 } }, false);
  }

  /** grenade burst: every enemy in range with a clear line gets a full load of foam (5 hits: instant hardening) */
  private burst(g: { id: number; owner: number; team: number; st: NadeState }, ev = true) {
    if (ev) this.pendingEvents.push({ type: EV_NADE, a: g.owner, b: g.id, c: 0 });
    if (this.winner) return;
    const k = this.players.get(g.owner) ?? null;
    const o = [g.st.x, g.st.y + 0.05, g.st.z];
    for (const v of this.players.values()) {
      if (!v.alive || v.team === g.team || v.protect > 0) continue;
      if (this.range && !v.bot) continue;
      const tx = v.state.x, ty = v.state.y + (v.state.drone ? DRONE_HEIGHT / 2 : 0.9), tz = v.state.z;
      const dx = tx - o[0], dy = ty - o[1], dz = tz - o[2], dist = Math.hypot(dx, dy, dz);
      if (dist > NADE_R + 0.3) continue;
      if (dist > 0.3 && raycastMap(o, [dx / dist, dy / dist, dz / dist], dist) < dist - 0.35) continue; // behind cover
      const res = applyFoamHit(v.state, true);
      if (res === 'explode') { this.pendingEvents.push({ type: EV_HIT, a: g.owner, b: v.id, c: HIT_NADE }); this.kill(k, v); }
      else if (res === 'down') { v.downBy = g.owner; this.pendingEvents.push({ type: EV_HIT, a: g.owner, b: v.id, c: HIT_DOWN | HIT_NADE }); }
      else if (res !== 'none') { v.frozeHead = false; this.pendingEvents.push({ type: EV_HIT, a: g.owner, b: v.id, c: (v.state.foam << 1) | (res === 'harden' ? HIT_HARDEN : 0) | HIT_NADE }); }
    }
  }

  /** team spotting: an enemy any living ally has a clear line to (eye -> head or chest, within SPOT_RANGE) is marked for that whole team.
   *  ~50 pairs x 2 rays at 10 Hz; the mark lingers SPOT_LINGER ticks so it doesn't flicker at corners. */
  private spot() {
    const ps = [...this.players.values()].filter(p => p.alive && !p.state.build);
    for (const v of ps) {
      for (const t of [0, 1]) {
        if (t === v.team || this.tick - v.seenAt[t] < SPOT_EVERY) continue;
        const pts: [number, number, number][] = v.state.drone ? [[v.state.x, v.state.y + DRONE_HEIGHT / 2, v.state.z]] : [[v.state.x, v.state.y + 1.7, v.state.z], [v.state.x, v.state.y + 1.0, v.state.z]];
        outer: for (const a of ps) {
          if (a.team !== t) continue;
          const ex = a.state.x, ey = a.state.y + (a.state.drone ? DRONE_EYE : EYE_HEIGHT), ez = a.state.z;
          for (const q of pts) {
            const dx = q[0] - ex, dy = q[1] - ey, dz = q[2] - ez, d = Math.hypot(dx, dy, dz);
            if (d > SPOT_RANGE) break;
            if (d < 0.5 || raycastMap([ex, ey, ez], [dx / d, dy / d, dz / d], d) >= d - 0.05) { v.seenAt[t] = this.tick; break outer; }
          }
        }
      }
    }
  }

  private sendSnapshots() {
    const players: PlayerSnap[] = [];
    for (const p of this.players.values()) {
      players.push({ team: p.team, id: p.id, x: p.state.x, y: p.state.y, z: p.state.z, yaw: p.yaw, pitch: p.pitch, foam: packFoam(p.state), ft: p.state.hard > 0 ? p.state.hard : p.state.frozen > 0 ? Math.min(255, Math.ceil(p.state.frozen / 2)) : 0, alive: p.alive, fired: p.fired, kills: p.kills, deaths: p.deaths, lives: p.lives, out: p.out, drone: !!p.state.drone && !p.state.build, build: p.state.build, seen: (this.tick - p.seenAt[0] <= SPOT_LINGER ? 1 : 0) | (this.tick - p.seenAt[1] <= SPOT_LINGER ? 2 : 0),
        // a robot dropping in (spot already picked): everyone sees it fall onto that spot; it can't be hit or act before it lands
        inc: !p.alive && !this.range && p.choice === 0 && !p.asDrone && p.next > 0 ? p.respawn : 0, spot: p.next });
    }
    const events = this.pendingEvents.splice(0, 60);
    const nades: NadeSnap[] = this.nades.map(g => ({ id: g.id, owner: g.owner, ...g.st }));
    const scraps = this.scrapDirty || this.tick % 30 === 0 ? this.scraps : undefined; this.scrapDirty = false;
    for (const p of this.players.values()) {
      if (!p.send) continue;
      const s = p.state;
      const buf = encodeSnapshot({
        map: this.mapId, nades, scraps, score: this.score, winner: this.winner, roundTimer: Math.max(0, this.roundTimer),
        tick: this.tick, ack: p.lastSeq,
        self: { x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, onGround: s.onGround, fireCd: s.fireCd, ammo: s.ammo, reload: s.reload, foam: s.foam, hard: s.hard, frozen: s.frozen, foamT: s.foamT, drone: s.drone, nades: s.nades, nadeCd: s.nadeCd, build: s.build, alive: p.alive, respawn: Math.max(0, p.respawn), spawn: p.alive ? 0 : p.next, choice: p.alive ? 0 : p.choice, asDrone: p.choice > 0 ? p.wantDrone || p.lives === 0 : p.asDrone, canRobot: p.lives > 0 },
        players, events,
      });
      this.stats.bytesOut += buf.byteLength; this.stats.snapshotsOut++;
      p.send(buf);
    }
  }
}

export function packFoam(s: PState) { return s.foam | (s.hard > 0 ? PF_HARD : 0) | (s.frozen > 0 ? PF_FROZEN : 0) | (breakReady(s) ? PF_READY : 0); }

export { BTN };
