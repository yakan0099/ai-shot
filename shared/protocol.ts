import { Input } from './physics';

export const C_INPUT = 1, C_PING = 2, C_HELLO = 3, C_CHOICE = 4;
export const S_WELCOME = 10, S_SNAP = 11, S_PONG = 12, S_ROSTER = 13;
/** EV_HIT: a=shooter b=victim c=hit bits (HIT_*). EV_KILL (explosion): a=killer b=victim c=1 if the freeze came from a headshot. EV_BREAK: a=player broke out of hardened foam. */
export const EV_HIT = 1, EV_KILL = 2, EV_BREAK = 3, EV_PICKUP = 4; // EV_PICKUP: a=player b=scrap id (c=1: a drone rebuilt into a robot)
/** EV_RAM: drone a slammed into robot b and burst (c=1: b was already set and exploded). EV_NADE: grenade b of player a burst. */
export const EV_RAM = 5, EV_NADE = 6;
/** EV_BUILT: player a finished rebuilding a robot from a wreck */
export const EV_BUILT = 7;
/** EV_KILL c bits: 1 = froze from a headshot, 2 = the victim was a drone (no score) */
export const KILL_DRONE = 2;
/** a downed drone burst on the ground: foam-grenade blast at its spot (same radius, 5 foam) */
export const KILL_CRASH = 4;
export const HIT_HEAD = 1, HIT_HARDEN = 16, HIT_RAM = 32, HIT_DOWN = 64, HIT_NADE = 128;
export const hitStacks = (c: number) => (c >> 1) & 7;
/** packed remote foam byte (PlayerSnap.foam) */
export const PF_HARD = 8, PF_FROZEN = 16, PF_READY = 32;
export const pfStacks = (f: number) => f & 7;

export class Writer {
  buf = new ArrayBuffer(256); dv = new DataView(this.buf); o = 0;
  private ensure(n: number) {
    if (this.o + n <= this.buf.byteLength) return;
    const nb = new ArrayBuffer(Math.max(this.buf.byteLength * 2, this.o + n));
    new Uint8Array(nb).set(new Uint8Array(this.buf)); this.buf = nb; this.dv = new DataView(nb);
  }
  u8(v: number) { this.ensure(1); this.dv.setUint8(this.o, v); this.o += 1; return this; }
  u16(v: number) { this.ensure(2); this.dv.setUint16(this.o, v); this.o += 2; return this; }
  i16(v: number) { this.ensure(2); this.dv.setInt16(this.o, v); this.o += 2; return this; }
  u32(v: number) { this.ensure(4); this.dv.setUint32(this.o, v >>> 0); this.o += 4; return this; }
  f32(v: number) { this.ensure(4); this.dv.setFloat32(this.o, v); this.o += 4; return this; }
  f64(v: number) { this.ensure(8); this.dv.setFloat64(this.o, v); this.o += 8; return this; }
  str(s: string) { const b = new TextEncoder().encode(s.slice(0, 24)); this.u8(b.length); this.ensure(b.length); new Uint8Array(this.buf, this.o, b.length).set(b); this.o += b.length; return this; }
  finish(): ArrayBuffer { return this.buf.slice(0, this.o); }
}
export class Reader {
  dv: DataView; o = 0;
  constructor(data: ArrayBuffer | Uint8Array) {
    const u = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  }
  get left() { return this.dv.byteLength - this.o; }
  u8() { const v = this.dv.getUint8(this.o); this.o += 1; return v; }
  u16() { const v = this.dv.getUint16(this.o); this.o += 2; return v; }
  i16() { const v = this.dv.getInt16(this.o); this.o += 2; return v; }
  u32() { const v = this.dv.getUint32(this.o); this.o += 4; return v; }
  f32() { const v = this.dv.getFloat32(this.o); this.o += 4; return v; }
  f64() { const v = this.dv.getFloat64(this.o); this.o += 8; return v; }
  str() { const n = this.u8(); const b = new Uint8Array(this.dv.buffer, this.dv.byteOffset + this.o, n); this.o += n; return new TextDecoder().decode(b); }
}

// Inputs are sent as f32 for angles; quantize on both sides so prediction matches the server exactly.
export const fround = Math.fround;
export function quantizeInput(i: Input): Input {
  return { seq: i.seq >>> 0, buttons: i.buttons & 0xff, yaw: fround(i.yaw), pitch: fround(i.pitch), viewTick: fround(i.viewTick) };
}

export function encodeInputs(inputs: Input[]): ArrayBuffer {
  const w = new Writer(); w.u8(C_INPUT).u8(inputs.length);
  for (const i of inputs) w.u32(i.seq).u8(i.buttons).f32(i.yaw).f32(i.pitch).f32(i.viewTick);
  return w.finish();
}
export function encodePing(t: number) { return new Writer().u8(C_PING).f64(t).finish(); }
export function encodeHello(name: string) { return new Writer().u8(C_HELLO).str(name).finish(); }
/** respawn choice while waiting: 1 = robot, 2 = drone */
export function encodeChoice(drone: boolean) { return new Writer().u8(C_CHOICE).u8(drone ? 2 : 1).finish(); }

export type C2S =
  | { t: typeof C_INPUT; inputs: Input[] }
  | { t: typeof C_PING; time: number }
  | { t: typeof C_HELLO; name: string }
  | { t: typeof C_CHOICE; drone: boolean };

export function decodeC2S(data: ArrayBuffer | Uint8Array): C2S | null {
  try {
    const r = new Reader(data); const t = r.u8();
    if (t === C_INPUT) {
      const n = Math.min(r.u8(), 16); const inputs: Input[] = [];
      for (let k = 0; k < n; k++) inputs.push({ seq: r.u32(), buttons: r.u8(), yaw: r.f32(), pitch: r.f32(), viewTick: r.f32() });
      return { t, inputs };
    }
    if (t === C_PING) return { t, time: r.f64() };
    if (t === C_HELLO) return { t, name: r.str() };
    if (t === C_CHOICE) return { t, drone: r.u8() === 2 };
  } catch { /* malformed */ }
  return null;
}

export interface SelfSnap { x: number; y: number; z: number; vx: number; vy: number; vz: number; onGround: boolean; fireCd: number; ammo: number; reload: number; foam: number; hard: number; frozen: number; foamT: number; drone: number; nades: number; nadeCd: number; build: number; alive: boolean; respawn: number; /** pre-picked landing spot while waiting to respawn: TEAM_SPAWNS[team] index + 1 (0 = not yet) */ spawn: number; /** ticks left to choose robot/drone (0 = chosen) */ choice: number; /** coming back as a drone (chosen, or no spare left) */ asDrone: boolean; /** a robot can be chosen (spare left) */ canRobot: boolean; }
export interface PlayerSnap { team: number; id: number; x: number; y: number; z: number; yaw: number; pitch: number; foam: number; ft: number; alive: boolean; fired: boolean; kills: number; deaths: number; lives: number; out: boolean; drone: boolean; /** ticks of robot assembly left (0 = not building) */ build: number; /** dead robot dropping in: ticks until it lands (0 = none) */ inc?: number; /** its landing spot: TEAM_SPAWNS[team] index + 1 */ spot?: number; /** team spotting: bit 0 = team 0 has eyes on it, bit 1 = team 1 (server line-of-sight, lingers briefly) */ seen?: number; }
export interface GameEvent { type: number; a: number; b: number; c: number; }
export interface Scrap { id: number; x: number; y: number; z: number; }
/** a grenade in flight: clients run the same simulation from the state they first see */
export interface NadeSnap { id: number; owner: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; }
export interface Snapshot { /** arena id (shared/map MAPS) */ map: number; nades: NadeSnap[]; scraps?: Scrap[]; score: [number, number]; winner: number; roundTimer: number; tick: number; ack: number; self: SelfSnap; players: PlayerSnap[]; events: GameEvent[]; }
export interface RosterEntry { id: number; bot: boolean; team: number; name: string; }

export function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const w = new Writer();
  w.u8(S_SNAP).u32(s.tick).u32(s.ack).u16(s.score[0]).u16(s.score[1]).u8(s.winner).u16(s.roundTimer).u8(s.map);
  const m = s.self;
  // self state as f64 for position/velocity so reconciliation is exact
  w.f64(m.x).f64(m.y).f64(m.z).f64(m.vx).f64(m.vy).f64(m.vz);
  w.u8((m.onGround ? 1 : 0) | (m.alive ? 2 : 0) | (m.drone ? 4 : 0) | (m.asDrone ? 8 : 0) | (m.canRobot ? 16 : 0)).u8(m.nades).u8(m.nadeCd).u8(m.build).u8(m.fireCd).u8(m.ammo).u8(m.reload).u8(m.foam).u8(m.hard).u16(m.frozen).u16(m.foamT).u16(m.respawn).u8(m.spawn).u8(m.choice);
  w.u8(s.players.length);
  for (const p of s.players) {
    w.u8(p.id).f32(p.x).f32(p.y).f32(p.z).f32(p.yaw).i16(Math.round(p.pitch * 10000)).u8(p.foam).u8(p.ft)
      .u8((p.alive ? 1 : 0) | (p.fired ? 2 : 0) | (p.team ? 4 : 0) | (p.out ? 8 : 0) | (p.drone ? 16 : 0) | ((p.seen ?? 0) << 5)).u16(p.kills).u16(p.deaths).u16(p.lives).u8(p.build);
    const inc = p.inc ? Math.min(255, p.inc) : 0; w.u8(inc); if (inc) w.u8(p.spot ?? 0);
  }
  // scrap piles: only when the list changed (plus a periodic refresh), 7 bytes each
  if (s.scraps) { w.u8(1).u8(s.scraps.length); for (const c of s.scraps) w.u8(c.id).i16(Math.round(c.x * 50)).i16(Math.round(c.y * 50)).i16(Math.round(c.z * 50)); }
  else w.u8(0);
  w.u8(s.nades.length);
  for (const n of s.nades) w.u8(n.id).u8(n.owner).f32(n.x).f32(n.y).f32(n.z).f32(n.vx).f32(n.vy).f32(n.vz).u8(n.t);
  w.u8(s.events.length);
  for (const e of s.events) w.u8(e.type).u8(e.a).u8(e.b).u8(e.c);
  return w.finish();
}
export function encodeWelcome(id: number, tick: number) { return new Writer().u8(S_WELCOME).u8(id).u32(tick).finish(); }
export function encodePong(time: number, tick: number) { return new Writer().u8(S_PONG).f64(time).u32(tick).finish(); }
export function encodeRoster(list: RosterEntry[]) {
  const w = new Writer(); w.u8(S_ROSTER).u8(list.length);
  for (const e of list) w.u8(e.id).u8((e.bot ? 1 : 0) | (e.team ? 2 : 0)).str(e.name);
  return w.finish();
}

export type S2C =
  | { t: typeof S_WELCOME; id: number; tick: number }
  | { t: typeof S_SNAP; snap: Snapshot }
  | { t: typeof S_PONG; time: number; tick: number }
  | { t: typeof S_ROSTER; list: RosterEntry[] };

export function decodeS2C(data: ArrayBuffer | Uint8Array): S2C | null {
  const r = new Reader(data); const t = r.u8();
  if (t === S_WELCOME) return { t, id: r.u8(), tick: r.u32() };
  if (t === S_PONG) return { t, time: r.f64(), tick: r.u32() };
  if (t === S_ROSTER) {
    const n = r.u8(); const list: RosterEntry[] = [];
    for (let k = 0; k < n; k++) { const id = r.u8(), f = r.u8(); list.push({ id, bot: !!(f & 1), team: f & 2 ? 1 : 0, name: r.str() }); }
    return { t, list };
  }
  if (t === S_SNAP) {
    const tick = r.u32(), ack = r.u32(); const score: [number, number] = [r.u16(), r.u16()]; const winner = r.u8(), roundTimer = r.u16(), map = r.u8();
    const x = r.f64(), y = r.f64(), z = r.f64(), vx = r.f64(), vy = r.f64(), vz = r.f64();
    const fl = r.u8(); const nades = r.u8(), nadeCd = r.u8(), build = r.u8(); const fireCd = r.u8(), ammo = r.u8(), reload = r.u8(), foam = r.u8(), hard = r.u8(), frozen = r.u16(), foamT = r.u16(), respawn = r.u16(), spawn = r.u8(), choice = r.u8();
    const self: SelfSnap = { x, y, z, vx, vy, vz, onGround: !!(fl & 1), alive: !!(fl & 2), drone: fl & 4 ? 1 : 0, nades, nadeCd, build, fireCd, ammo, reload, foam, hard, frozen, foamT, respawn, spawn, choice, asDrone: !!(fl & 8), canRobot: !!(fl & 16) };
    const n = r.u8(); const players: PlayerSnap[] = [];
    for (let k = 0; k < n; k++) {
      const id = r.u8(), px = r.f32(), py = r.f32(), pz = r.f32(), yaw = r.f32(), pitch = r.i16() / 10000, foam = r.u8(), ft = r.u8(), f = r.u8(), kills = r.u16(), deaths = r.u16(), lives = r.u16(), pbuild = r.u8(), inc = r.u8(), spot = inc ? r.u8() : 0;
      players.push({ team: f & 4 ? 1 : 0, id, x: px, y: py, z: pz, yaw, pitch, foam, ft, alive: !!(f & 1), fired: !!(f & 2), kills, deaths, lives, out: !!(f & 8), drone: !!(f & 16), build: pbuild, inc, spot, seen: (f >> 5) & 3 });
    }
    let scraps: Scrap[] | undefined;
    if (r.u8()) { scraps = []; const nc = r.u8(); for (let k = 0; k < nc; k++) scraps.push({ id: r.u8(), x: r.i16() / 50, y: r.i16() / 50, z: r.i16() / 50 }); }
    const nn = r.u8(); const nadeList: NadeSnap[] = [];
    for (let k = 0; k < nn; k++) nadeList.push({ id: r.u8(), owner: r.u8(), x: r.f32(), y: r.f32(), z: r.f32(), vx: r.f32(), vy: r.f32(), vz: r.f32(), t: r.u8() });
    const ne = r.u8(); const events: GameEvent[] = [];
    for (let k = 0; k < ne; k++) events.push({ type: r.u8(), a: r.u8(), b: r.u8(), c: r.u8() });
    return { t, snap: { map, nades: nadeList, scraps, score, winner, roundTimer, tick, ack, self, players, events } };
  }
  return null;
}
