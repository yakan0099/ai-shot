/** In-order link with latency + jitter (models WebSocket/TCP: packets never overtake each other). */
export interface LinkParams { latencyMs: number; jitterMs: number; lossPct: number; }

export class LinkSim {
  private q: { at: number; data: ArrayBuffer }[] = [];
  private lastAt = 0;
  constructor(public params: LinkParams, private now: () => number, private deliver: (b: ArrayBuffer) => void, private rand: () => number = Math.random) {}
  send(b: ArrayBuffer) {
    const p = this.params;
    let delay = p.latencyMs + (this.rand() * 2 - 1) * p.jitterMs;
    // TCP loss = retransmission after ~RTT (head-of-line blocking)
    if (this.rand() * 100 < p.lossPct) delay += Math.max(30, p.latencyMs * 2) + 10;
    const at = Math.max(this.lastAt, this.now() + Math.max(0, delay));
    this.lastAt = at;
    this.q.push({ at, data: b });
  }
  pump() {
    const t = this.now();
    while (this.q.length && this.q[0].at <= t) this.deliver(this.q.shift()!.data);
  }
}
