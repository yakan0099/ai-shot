import { BTN } from '../shared/constants';

export class InputState {
  yaw = 0; pitch = 0;
  keys = new Set<string>();
  mouseFire = false; touchFire = false; touchJump = false; touchReload = false;
  joyX = 0; joyY = 0; // -1..1
  sens = 0.0022; touchSens = 0.0055;
  locked = false; isTouch = false;
  scope = false; 
  /** look sensitivity multiplier (lower while zoomed so aim stays controllable) */
  zoomScale = 1;
  /** called synchronously on a fresh trigger press (mouse / touch fire button) for minimum click-to-shot latency */
  onFirePress: (() => void) | null = null;
  private dragLook = false;

  constructor(private el: HTMLElement, private ui: { joyBase: HTMLElement; joyKnob: HTMLElement; fireBtn: HTMLElement; jumpBtn: HTMLElement; reloadBtn: HTMLElement; scopeBtn: HTMLElement; touchLayer: HTMLElement }) {
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    const saved = Number(localStorage.getItem('aishot.sens'));
    if (saved > 0) this.sens = saved;
    const ts = Number(localStorage.getItem('aishot.tsens'));
    if (ts > 0) this.touchSens = ts;
    addEventListener('keydown', (e) => { this.keys.add(e.code); if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault(); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouseFire = false; this.scope = false; });
    el.addEventListener('mousedown', (e) => {
      if (this.isTouchEvent) return;
      if (!this.locked) {
        try { const p = (el as any).requestPointerLock?.({ unadjustedMovement: true }); p?.catch?.(() => (el as any).requestPointerLock?.()); } catch { /* sandboxed */ }
        this.dragLook = true;
      }
      if (e.button === 0) { this.mouseFire = true; this.onFirePress?.(); }
      if (e.button === 2) this.scope = true;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseFire = false; if (e.button === 2) this.scope = false; this.dragLook = false; });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === el; });
    // mouse look: 'pointerrawupdate' delivers movement as soon as the OS reports it (not batched to frames)
    const raw = 'onpointerrawupdate' in window;
    const onMove = (e: MouseEvent | PointerEvent) => {
      if (this.isTouchEvent || ((e as PointerEvent).pointerType && (e as PointerEvent).pointerType !== 'mouse')) return;
      if (this.locked || this.dragLook) this.look(e.movementX * this.sens, e.movementY * this.sens);
    };
    if (raw) addEventListener('pointerrawupdate' as any, onMove as any); else addEventListener('mousemove', onMove);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.setupTouch();
  }
  private isTouchEvent = false;

  look(dx: number, dy: number) {
    dx *= this.zoomScale; dy *= this.zoomScale;
    this.yaw -= dx; this.pitch -= dy;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch));
    if (this.yaw > Math.PI) this.yaw -= 2 * Math.PI; else if (this.yaw < -Math.PI) this.yaw += 2 * Math.PI;
  }

  private setupTouch() {
    const { joyBase, joyKnob, fireBtn, jumpBtn, reloadBtn, scopeBtn, touchLayer } = this.ui;
    // scope: tap to toggle on mobile
    scopeBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.scope = !this.scope; scopeBtn.classList.toggle('on', this.scope); });
    type T = { kind: 'joy' | 'look' | 'fire' | 'jump' | 'reload'; x: number; y: number; ox: number; oy: number };
    const active = new Map<number, T>();
    const R = 55;
    const start = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      this.isTouchEvent = true; this.isTouch = true;
      e.preventDefault();
      const tgt = e.target as HTMLElement;
      let kind: T['kind'];
      if (tgt === fireBtn || fireBtn.contains(tgt)) { kind = 'fire'; this.touchFire = true; fireBtn.classList.add('on'); this.onFirePress?.(); }
      else if (tgt === jumpBtn || jumpBtn.contains(tgt)) { kind = 'jump'; this.touchJump = true; jumpBtn.classList.add('on'); }
      else if (tgt === reloadBtn || reloadBtn.contains(tgt)) { kind = 'reload'; this.touchReload = true; reloadBtn.classList.add('on'); }
      else if (e.clientX < innerWidth * 0.4) {
        kind = 'joy';
        joyBase.style.display = 'block'; joyBase.style.left = e.clientX + 'px'; joyBase.style.top = e.clientY + 'px';
        joyKnob.style.transform = 'translate(-50%,-50%)';
      } else kind = 'look';
      active.set(e.pointerId, { kind, x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY });
      try { (e.target as Element).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    const move = (e: PointerEvent) => {
      const t = active.get(e.pointerId); if (!t) return;
      e.preventDefault();
      // use coalesced events for smooth high-rate touch aiming
      const evs = (e as any).getCoalescedEvents?.() ?? [e];
      for (const ev of evs.length ? evs : [e]) {
        const dx = ev.clientX - t.x, dy = ev.clientY - t.y;
        t.x = ev.clientX; t.y = ev.clientY;
        if (t.kind === 'look' || t.kind === 'fire') this.look(dx * this.touchSens, dy * this.touchSens);
      }
      if (t.kind === 'joy') {
        let jx = (t.x - t.ox) / R, jy = (t.y - t.oy) / R;
        const l = Math.hypot(jx, jy); if (l > 1) { jx /= l; jy /= l; }
        this.joyX = jx; this.joyY = jy;
        joyKnob.style.transform = `translate(calc(-50% + ${jx * R}px), calc(-50% + ${jy * R}px))`;
      }
    };
    const end = (e: PointerEvent) => {
      const t = active.get(e.pointerId); if (!t) return;
      active.delete(e.pointerId);
      if (t.kind === 'joy') { this.joyX = this.joyY = 0; joyBase.style.display = 'none'; }
      if (t.kind === 'fire') { this.touchFire = false; fireBtn.classList.remove('on'); }
      if (t.kind === 'jump') { this.touchJump = false; jumpBtn.classList.remove('on'); }
      if (t.kind === 'reload') { this.touchReload = false; reloadBtn.classList.remove('on'); }
    };
    for (const el of [touchLayer, fireBtn, jumpBtn, reloadBtn]) {
      el.addEventListener('pointerdown', start, { passive: false });
      el.addEventListener('pointermove', move, { passive: false });
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    }
  }

  buttons(): number {
    const k = this.keys; let b = 0;
    if (k.has('KeyW') || this.joyY < -0.35) b |= BTN.FWD;
    if (k.has('KeyS') || this.joyY > 0.35) b |= BTN.BACK;
    if (k.has('KeyA') || this.joyX < -0.35) b |= BTN.LEFT;
    if (k.has('KeyD') || this.joyX > 0.35) b |= BTN.RIGHT;
    if (k.has('Space') || this.touchJump) b |= BTN.JUMP;
    if (this.mouseFire || this.touchFire || k.has('KeyF')) b |= BTN.FIRE;
    if (k.has('KeyR') || this.touchReload) b |= BTN.RELOAD;
    return b;
  }

  /** keyboard look fallback (arrow keys) for sandboxed frames without pointer lock */
  frame(dtMs: number) {
    const r = 0.0028 * dtMs;
    if (this.keys.has('ArrowLeft')) this.look(-r, 0);
    if (this.keys.has('ArrowRight')) this.look(r, 0);
    if (this.keys.has('ArrowUp')) this.look(0, -r * 0.6);
    if (this.keys.has('ArrowDown')) this.look(0, r * 0.6);
  }
}
