import { mapId, TEAM_SPAWNS, useMap } from '../shared/map';
import { DROP_FALL_TICKS, DROP_HEIGHT, NADE_FUSE, TICK_MS } from '../shared/constants';
import { copyInto, copyState, Input, NadeState, newState, PState, stepNade, stepPlayer, throwNade } from '../shared/physics';
import {
  EV_KILL, decodeS2C, encodeChoice, encodeHello, encodeInputs, encodePing, GameEvent, PlayerSnap, quantizeInput, RosterEntry, S_PONG, S_ROSTER, S_SNAP, S_WELCOME, SelfSnap, Snapshot,
} from '../shared/protocol';

export interface Transport {
  send(b: ArrayBuffer): void;
  onMessage: ((b: ArrayBuffer | Uint8Array) => void) | null;
  close(): void;
}

export interface RemoteView { team: number; id: number; x: number; y: number; z: number; yaw: number; pitch: number; alive: boolean; foam: number; ft: number; drone: boolean; build: number; /** dead robot in its drop-in fall (x/y/z = where it is in the air): 0..1 progress, 0 = not falling */ fall?: number; /** an ally has eyes on this enemy (server spotting): drawn through walls */ seen?: boolean; }

/** drop-in fall height curve (0..1 of the drop): accelerates, then a short retro brake before touchdown (same as the own-view drop-in) */
export function fallCurve(u: number) { return u < 0.85 ? 0.95 * (u / 0.85) ** 2 : 0.95 + 0.05 * (1 - (1 - (u - 0.85) / 0.15) ** 2); }

function lerpAngle(a: number, b: number, f: number) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * f; }

export interface NetStats {
  corrections: number; correctionSum: number; maxCorrection: number; snapshots: number;
  stallFrames: number; frames: number; lastCorrection: number;
}

export class ClientNet {
  id = -1;
  connected = false;
  // prediction
  pred: PState = newState(); prev: PState = newState();
  pending: Input[] = [];
  seq = 0;
  smoothX = 0; smoothY = 0; smoothZ = 0; // visual correction offset that decays
  self: SelfSnap | null = null;
  ack = 0;
  // interpolation
  snaps: Snapshot[] = [];
  offset = 0; jitter = 0; haveOffset = false; private arrivals: number[] = [];
  jitterPercentile = 0.95; maxInterpTicks = 8;
  renderTick = 0; interpDelay = 2;
  // ping
  rtt = 0; rttJitter = 0; private lastPing = -1e9;
  pongs = 0; pingEvery = 1000; // pings answered; ping period (the start-up loading screen pings faster to settle the estimate)
  /** snapshot arrivals behind the clock/jitter estimate (sync has converged once this window has filled for a moment) */
  get syncSamples() { return this.arrivals.length; }
  roster = new Map<number, RosterEntry>();
  scores = new Map<number, { kills: number; deaths: number; lives: number; out: boolean; team: number; alive: boolean; drone: boolean }>();
  /** foam grenades in flight (mine predicted from the throw, others' started from the first snapshot that shows them) */
  nades: { id: number; owner: number; mine: boolean; st: NadeState }[] = [];
  private nadeSeen = new Set<number>();
  onNadeBurst: ((x: number, y: number, z: number, mine: boolean) => void) | null = null;
  onThrow: (() => void) | null = null;
  /** wrecks on the ground (server list, refreshed when it changes) */
  scraps: import('../shared/protocol').Scrap[] = [];
  latestPlayers: PlayerSnap[] = [];
  score: [number, number] = [0, 0]; winner = 0; roundTimer = 0; myTeam = 0;
  stats: NetStats = { corrections: 0, correctionSum: 0, maxCorrection: 0, snapshots: 0, stallFrames: 0, frames: 0, lastCorrection: 0 };
  onEvent: ((e: GameEvent) => void) | null = null;
  onCorrection: ((info: any) => void) | null = null;
  predHist = new Map<number, any>();
  private wasAlive = true;
  onRemoteFire: ((id: number) => void) | null = null;
  onRespawn: ((yaw: number) => void) | null = null;
  onRoundEnd: ((kill: GameEvent, tick: number) => void) | null = null;
  replayBuf: Snapshot[] = [];
  private firstSnap = true;
  private lastFireTickSeen = new Map<number, number>();
  bytesIn = 0;

  constructor(public transport: Transport, public now: () => number, name = 'Player') {
    transport.onMessage = (b) => this.handle(b);
    transport.send(encodeHello(name));
  }

  /** forget clock/jitter history (after a pause) so the render clock re-syncs without a delay spike */
  resync() { this.arrivals.length = 0; this.haveOffset = false; }

  private nowTicks() { return this.now() / TICK_MS; }

  private handle(b: ArrayBuffer | Uint8Array) {
    this.bytesIn += b.byteLength;
    const m = decodeS2C(b); if (!m) return;
    if (m.t === S_WELCOME) { this.id = m.id; this.connected = true; }
    else if (m.t === S_PONG) {
      const r = this.now() - m.time;
      if (this.rtt === 0) this.rtt = r;
      this.rttJitter += (Math.abs(r - this.rtt) - this.rttJitter) * 0.2;
      this.rtt += (r - this.rtt) * 0.2; this.pongs++;
    } else if (m.t === S_ROSTER) {
      this.roster.clear(); for (const e of m.list) this.roster.set(e.id, e);
    } else if (m.t === S_SNAP) this.onSnapshot(m.snap);
  }

  /** the arena changed (switch the scene) */
  onMap: ((id: number) => void) | null = null;
  private onSnapshot(s: Snapshot) {
    this.stats.snapshots++;
    if (s.map !== mapId) { useMap(s.map); this.onMap?.(s.map); } // new arena (round start / join): prediction runs on it from now on
    if (this.firstSnap && this.id >= 0) { const me = s.players.find(p => p.id === this.id); if (me) { this.firstSnap = false; this.onRespawn?.(me.yaw); } }
    // --- clock / jitter estimation (arrival-time based, percentile of lateness over a 3s window) ---
    const d = s.tick - this.nowTicks();
    this.arrivals.push(d); if (this.arrivals.length > 180) this.arrivals.shift();
    let ref = -Infinity; for (const v of this.arrivals) if (v > ref) ref = v; // fastest delivery seen
    const late = this.arrivals.map(v => ref - v).sort((a, b) => a - b);
    this.jitter = late[Math.min(late.length - 1, Math.floor(late.length * this.jitterPercentile))];
    this.offset = ref;
    if (!this.haveOffset) { this.haveOffset = true; this.renderTick = s.tick - this.interpDelayTarget(); this.interpDelay = this.interpDelayTarget(); }
    // keep snapshots ordered by tick
    if (!this.snaps.length || s.tick > this.snaps[this.snaps.length - 1].tick) this.snaps.push(s);
    while (this.snaps.length > 2 && this.snaps[1].tick < this.renderTick - 2) this.snaps.shift();
    if (this.snaps.length > 240) this.snaps.shift();
    this.latestPlayers = s.players;
    // replay recording: last 5s of snapshots
    this.replayBuf.push(s); while (this.replayBuf.length > 300) this.replayBuf.shift();
    if (s.winner && !this.winner) {
      const k = [...s.events].reverse().find(e => e.type === EV_KILL && (this.roster.get(e.a)?.team ?? -1) === s.winner - 1);
      if (k) this.onRoundEnd?.(k, s.tick);
    }
    this.score = s.score; this.winner = s.winner; this.roundTimer = s.roundTimer;
    const meP = s.players.find(p => p.id === this.id); if (meP) this.myTeam = meP.team;
    for (const p of s.players) this.scores.set(p.id, { kills: p.kills, deaths: p.deaths, lives: p.lives, out: p.out, team: p.team, alive: p.alive, drone: p.drone });
    { const ids = new Set<number>();
      for (const n of s.nades) { ids.add(n.id); if (n.owner === this.id || this.nadeSeen.has(n.id)) continue; this.nadeSeen.add(n.id); this.nades.push({ id: n.id, owner: n.owner, mine: false, st: { x: n.x, y: n.y, z: n.z, vx: n.vx, vy: n.vy, vz: n.vz, t: n.t } }); }
      for (const id of this.nadeSeen) if (!ids.has(id)) this.nadeSeen.delete(id); }
    if (s.scraps) this.scraps = s.scraps;
    for (const e of s.events) this.onEvent?.(e);

    // --- reconciliation ---
    this.self = s.self;
    if (s.ack < this.ack) return;
    this.ack = s.ack;
    while (this.pending.length && this.pending[0].seq <= s.ack) this.pending.shift();
    const old = copyState(this.pred);
    const st = this.pred;
    st.x = s.self.x; st.y = s.self.y; st.z = s.self.z; st.vx = s.self.vx; st.vy = s.self.vy; st.vz = s.self.vz;
    st.onGround = s.self.onGround; st.fireCd = s.self.fireCd; st.ammo = s.self.ammo; st.reload = s.self.reload;
    st.foam = s.self.foam; st.hard = s.self.hard; st.frozen = s.self.frozen; st.foamT = s.self.foamT;
    st.drone = s.self.drone; st.nades = s.self.nades; st.nadeCd = s.self.nadeCd; st.build = s.self.build;
    if (s.self.alive) for (const i of this.pending) stepPlayer(st, i);
    const respawned = s.self.alive && !this.wasAlive;
    const ex = old.x - st.x, ey = old.y - st.y, ez = old.z - st.z;
    const err = Math.hypot(ex, ey, ez);
    this.stats.lastCorrection = err;
    void respawned;
    if (err > 1e-4) {
      const teleport = err > 2.5 || !s.self.alive || !this.wasAlive || old.drone !== st.drone;
      if (!teleport) this.onCorrection?.({ err, ack: s.ack, tick: s.tick, pending: this.pending.length, old, self: s.self, now: this.now(), atAck: this.predHist.get(s.ack), prevAck: this.predHist.get(s.ack - 1) });
      if (!teleport) { this.stats.corrections++; this.stats.correctionSum += err; this.stats.maxCorrection = Math.max(this.stats.maxCorrection, err); }
      if (teleport) { // teleport / respawn: snap
        this.smoothX = this.smoothY = this.smoothZ = 0; copyInto(this.prev, st);
      } else {
        this.smoothX += ex; this.smoothY += ey; this.smoothZ += ez;
        this.prev.x -= ex; this.prev.y -= ey; this.prev.z -= ez;
      }
    }
    if (s.self.alive && !this.wasAlive) { const me = s.players.find(p => p.id === this.id); if (me) this.onRespawn?.(me.yaw); }
    this.wasAlive = s.self.alive;
  }

  /** Run one fixed 60Hz client tick: sample input, predict, send. Returns true if the local weapon fired. */
  /** respawn choice during the window after a loss (robot / drone) */
  sendChoice(drone: boolean) { this.transport.send(encodeChoice(drone)); }
  tickInput(buttons: number, yaw: number, pitch: number): boolean {
    const now = this.now();
    if (now - this.lastPing > this.pingEvery) { this.lastPing = now; this.transport.send(encodePing(now)); }
    if (!this.connected) return false;
    const inp = quantizeInput({ seq: ++this.seq, buttons, yaw, pitch, viewTick: this.renderTick });
    copyInto(this.prev, this.pred);
    let fired = false;
    const nb = this.pred.nades;
    if (this.self?.alive !== false) fired = stepPlayer(this.pred, inp);
    if (this.pred.nades < nb) { this.nades.push({ id: -1, owner: this.id, mine: true, st: throwNade(this.pred, inp.yaw, inp.pitch, NADE_FUSE) }); this.onThrow?.(); }
    for (let k = this.nades.length - 1; k >= 0; k--) { const n = this.nades[k]; if (stepNade(n.st)) { this.nades.splice(k, 1); this.onNadeBurst?.(n.st.x, n.st.y, n.st.z, n.mine); } }
    this.pending.push(inp);
    if (this.onCorrection) { this.predHist.set(inp.seq, { ...copyState(this.pred), stepped: this.self?.alive !== false, btn: inp.buttons }); if (this.predHist.size > 300) this.predHist.delete(this.predHist.keys().next().value!); }
    if (this.pending.length > 120) this.pending.shift();
    // send newest input plus 2 redundant copies (survives loss on unreliable transports)
    this.transport.send(encodeInputs(this.pending.slice(-3)));
    return fired;
  }

  /** Advance the interpolation clock. Call once per rendered frame. */
  update(frameMs: number) {
    if (!this.haveOffset) return;
    const target = this.nowTicks() + this.offset - this.interpDelayTarget();
    this.interpDelay += (this.interpDelayTarget() - this.interpDelay) * 0.05;
    this.renderTick += frameMs / TICK_MS;
    const e = target - this.renderTick;
    if (Math.abs(e) > 10) this.renderTick = target;
    else this.renderTick += e * Math.min(1, frameMs / 400); // gentle time-scaling, no visible jumps
    // decay visual correction: ~70ms for small errors; bigger ones (a foam hit slowing you at high ping) glide out
    // over up to ~150ms so they read as a stagger instead of a snap
    const mag = Math.hypot(this.smoothX, this.smoothY, this.smoothZ);
    const k = Math.exp(-frameMs / (70 + Math.min(80, mag * 400)));
    this.smoothX *= k; this.smoothY *= k; this.smoothZ *= k;
    this.stats.frames++;
    const newest = this.snaps.length ? this.snaps[this.snaps.length - 1].tick : 0;
    if (this.renderTick > newest) this.stats.stallFrames++;
  }

  /** ticks behind the newest expected snapshot: one snapshot interval + 97th percentile lateness + small margin */
  interpDelayTarget() { return Math.min(this.maxInterpTicks, 1.0 + this.jitter + 0.3); }

  /** Predicted local position for rendering, alpha = fraction into the next tick. */
  selfRenderPos(alpha: number) {
    const a = this.prev, b = this.pred;
    return {
      x: a.x + (b.x - a.x) * alpha + this.smoothX,
      y: a.y + (b.y - a.y) * alpha + this.smoothY,
      z: a.z + (b.z - a.z) * alpha + this.smoothZ,
    };
  }

  /** Interpolated remote players at the current render tick. */
  remotes(): RemoteView[] {
    const out: RemoteView[] = [];
    const sn = this.snaps; if (!sn.length) return out;
    const rt = this.renderTick;
    let i = sn.length - 1;
    while (i > 0 && sn[i].tick > rt) i--;
    const a = sn[i], b = sn[Math.min(i + 1, sn.length - 1)];
    const f = b.tick > a.tick ? Math.max(0, Math.min(1, (rt - a.tick) / (b.tick - a.tick))) : 0;
    const bm = new Map(b.players.map(p => [p.id, p]));
    for (const pa of a.players) {
      if (pa.id === this.id) continue;
      const pb = bm.get(pa.id) ?? pa;
      const teleport = pa.alive !== pb.alive || pa.drone !== pb.drone || Math.hypot(pb.x - pa.x, pb.z - pa.z) > 3;
      const ff = teleport ? 0 : f; // must match server rewind rules (server/game.ts rewound())
      const src = pa;
      if (!pa.alive && pa.inc && pa.spot) { // dropping in: falls onto its spot, landing on the tick it spawns there
        const rem = a.tick + pa.inc - rt, sp = TEAM_SPAWNS[pa.team]?.[pa.spot - 1];
        if (sp && rem > 0 && rem <= DROP_FALL_TICKS) {
          const u = 1 - rem / DROP_FALL_TICKS;
          out.push({ team: pa.team, id: pa.id, x: sp[0], y: sp[1] + DROP_HEIGHT * (1 - fallCurve(u)), z: sp[2], yaw: pa.team === 0 ? -Math.PI / 2 : Math.PI / 2, pitch: 0,
            alive: false, foam: 0, ft: 0, drone: false, build: 0, fall: Math.max(0.001, u) });
          continue;
        }
      }
      out.push({
        team: pa.team, id: pa.id, x: pa.x + (pb.x - pa.x) * ff, y: pa.y + (pb.y - pa.y) * ff, z: pa.z + (pb.z - pa.z) * ff,
        yaw: lerpAngle(pa.yaw, pb.yaw, ff), pitch: pa.pitch + (pb.pitch - pa.pitch) * ff, alive: src.alive, foam: src.foam, ft: src.ft, drone: src.drone, build: src.build, fall: 0,
        seen: pa.team !== this.myTeam && !!((pb.seen ?? 0) & (1 << this.myTeam)),
      });
    }
    // remote fire effects when the render clock passes a snapshot with fired flag
    for (let k = 0; k <= i; k++) {
      for (const p of sn[k].players) {
        if (!p.fired || p.id === this.id) continue;
        if ((this.lastFireTickSeen.get(p.id) ?? 0) >= sn[k].tick) continue;
        this.lastFireTickSeen.set(p.id, sn[k].tick);
        this.onRemoteFire?.(p.id);
      }
    }
    return out;
  }
}
