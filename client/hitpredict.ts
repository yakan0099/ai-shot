// Instant hit feedback: the shooter's client judges its own shot the moment it fires, with exactly the rules the
// server will use (post-move eye, quantized aim, targets interpolated at the input's viewTick = server rewind, walls,
// AIM_PAD), and shows the hit marker / headshot right away instead of a full round trip later. The server stays
// authoritative: its EV_HIT confirms the prediction (no second marker) or, on the rare disagreement, plays its own.
import { AIM_PAD, BUILT_PROTECT_TICKS, HARDEN_TICKS, SPAWN_PROTECT_TICKS, TICK_MS, WEAPON_RANGE } from '../shared/constants';
import { aimDir, applyFoamHit, eyePos, newState, raycastMap, rayPlayer } from '../shared/physics';
import { EV_HIT, GameEvent, HIT_DOWN, HIT_HARDEN, PF_FROZEN, PF_HARD, pfStacks } from '../shared/protocol';
import type { ClientNet, RemoteView } from './net';

/** what the shot did, as the server's EV_HIT for it will say (same c bits) */
export interface ShotPrediction { victim: number; head: boolean; c: number; explode: boolean; at: number }

/** ray test only: who the shot hits (same as server/game.ts fire()), or null */
export function traceShot(net: ClientNet, remotes: RemoteView[]): { id: number; head: boolean; t: number } | null {
  const inp = net.pending[net.pending.length - 1]; if (!inp) return null;
  const o = eyePos(net.pred), d = aimDir(inp.yaw, inp.pitch);
  const wallT = raycastMap(o, d, WEAPON_RANGE);
  let best: { id: number; head: boolean; t: number } | null = null;
  for (const r of remotes) {
    if (!r.alive || r.fall || r.team === net.myTeam) continue;
    const h = rayPlayer(o, d, r.x, r.y, r.z, AIM_PAD, r.drone);
    if (h && h.t < wallT && (!best || h.t < best.t)) best = { id: r.id, head: h.head && !r.drone, t: h.t };
  }
  return best;
}

export class HitPredictor {
  /** my predicted hits the server has not answered yet (oldest first) */
  open: ShotPrediction[] = [];
  /** remote id -> render tick it (re)appeared: spawn protection makes the server ignore hits for a while */
  private shield = new Map<number, number>(); private was = new Map<number, string>();
  stats = { predicted: 0, confirmed: 0, mismatched: 0, unconfirmed: 0, serverOnly: 0 };
  onLost: ((p: ShotPrediction) => void) | null = null;
  /** shooting range: targets have no spawn protection */
  noShield = false;
  constructor(private net: ClientNet, private now: () => number) {}

  /** call each frame with the rendered remotes (tracks fresh spawns) */
  observe(remotes: RemoteView[]) {
    for (const r of remotes) {
      const now = (r.alive ? 'a' : 'd') + (r.drone ? 'D' : r.build ? 'B' : 'R'), was = this.was.get(r.id);
      if (was !== undefined && now !== was && r.alive) {
        if (was[0] === 'd') this.shield.set(r.id, this.net.renderTick + SPAWN_PROTECT_TICKS);      // (re)spawned
        else if (now === 'aR' && was !== 'aR') this.shield.set(r.id, this.net.renderTick + BUILT_PROTECT_TICKS); // rebuilt from a wreck
      }
      this.was.set(r.id, now);
    }
    // forget predictions the server never confirmed (it judged a miss): only stats, the feedback already played
    const late = this.now() - (this.net.rtt + 400);
    while (this.open.length && this.open[0].at < late) { const o = this.open.shift()!; this.stats.unconfirmed++; this.onLost?.(o); }
  }

  /** the shot that was just fired (call right after tickInput returned true). Returns the hit to show now, or null. */
  predict(): ShotPrediction | null {
    const net = this.net;
    if (net.winner) return null; // intermission: the server ignores hits
    const remotes = net.remotes();
    const hit = traceShot(net, remotes); if (!hit) return null;
    if (!this.noShield && net.renderTick < (this.shield.get(hit.id) ?? 0)) return null; // spawn-protected (counted from what I see, so never shorter than the server's): the server will ignore it
    const rv = remotes.find(q => q.id === hit.id)!;
    // foam state: the newest snapshot (the server applies the hit to its current state, not the rewound one) plus my own
    // hits on this target that are still on their way back
    const lp = net.latestPlayers.find(p => p.id === hit.id); const pf = lp?.foam ?? rv.foam;
    const st = newState(); st.drone = (lp ? lp.drone || lp.build > 0 : rv.drone || rv.build > 0) ? 1 : 0; st.foam = pfStacks(pf);
    st.frozen = pf & PF_FROZEN ? 1 : 0; st.hard = pf & PF_HARD ? Math.max(1, lp?.ft ?? 1) : 0;
    // the server judges against the target as it is when my shot reaches it (about one round trip after this
    // snapshot): foam that is setting right now may have hardened by then
    if (st.hard > 0 && !st.drone && st.hard <= Math.round(net.rtt / TICK_MS) + 1) { st.hard = 0; st.frozen = 1; }
    const head = hit.head && !st.drone; // assembling on a wreck is still a drone to the foam rules (and has no head)
    for (const o of this.open) if (o.victim === hit.id) {
      if (o.c & HIT_DOWN) { st.frozen = 1; continue; }
      if (o.explode) return null; // my earlier shot already blew it up: the server ignores the rest
      if (o.c & HIT_HARDEN) { st.foam = 5; st.hard = HARDEN_TICKS; } else st.foam = Math.max(st.foam, (o.c >> 1) & 7);
    }
    const res = applyFoamHit(st, head);
    if (res === 'none' && st.drone) return null; // already falling: the server sends nothing
    const c = res === 'down' ? HIT_DOWN : res === 'explode' ? (head ? 1 : 0) : (head ? 1 : 0) | (st.foam << 1) | (res === 'harden' ? HIT_HARDEN : 0);
    const p: ShotPrediction = { victim: hit.id, head, c, explode: res === 'explode', at: this.now() };
    this.open.push(p); this.stats.predicted++;
    return p;
  }

  /** a remote fired: that ends its spawn protection */
  remoteFired(id: number) { this.shield.delete(id); }

  /** a server EV_HIT by me: 'same' = already shown, 'differs' = shown, but the server's outcome adds something
   *  (play the server's version), 'new' = not predicted (play it) */
  confirm(e: GameEvent): { kind: 'same' | 'differs' | 'new'; pred?: ShotPrediction } {
    if (e.type !== EV_HIT || e.a !== this.net.id) return { kind: 'new' };
    const i = this.open.findIndex(o => o.victim === e.b); if (i < 0) { this.stats.serverOnly++; return { kind: 'new' }; }
    const pred = this.open.splice(i, 1)[0];
    const key = (c: number) => c & (1 | HIT_HARDEN | HIT_DOWN);
    const same = key(pred.c) === key(e.c) && pred.explode === (((e.c >> 1) & 7) === 0 && !(e.c & HIT_DOWN));
    if (same) { this.stats.confirmed++; return { kind: 'same', pred }; }
    this.stats.mismatched++; return { kind: 'differs', pred };
  }
}
