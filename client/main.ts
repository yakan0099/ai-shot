import { AIM_PAD, BODY_DMG, BTN, EYE_HEIGHT, HEAD_DMG, MAG_SIZE, RELOAD_TICKS, SCORE_TO_WIN, TICK_MS, WEAPON_RANGE } from '../shared/constants';
import { aimDir, raycastMap, rayPlayer } from '../shared/physics';
let hzKey = -1;
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
import { EV_HIT, EV_KILL } from '../shared/protocol';
import { ClientNet, Transport } from './net';
import type { LinkParams } from './linksim';
import { InputState } from './input';
import { Renderer } from './render';
import { KillCam } from './replay';
import { AimAssist } from './aimassist';
import { initAudio, sfxEmpty, sfxHit, sfxDeath, sfxHeadshotKill, sfxHurt, sfxKill, sfxReload, sfxShot, sfxStep } from './audio';

const $ = (id: string) => document.getElementById(id)!;
declare global { interface Window { AI_SHOT_ONLINE?: boolean; AI_SHOT_WS?: string; __aishot?: any; } }

const PRESETS: Record<string, LinkParams> = {
  '0': { latencyMs: 0, jitterMs: 0, lossPct: 0 },
  '40': { latencyMs: 20, jitterMs: 5, lossPct: 0 },
  '80': { latencyMs: 40, jitterMs: 10, lossPct: 0 },
  '120': { latencyMs: 60, jitterMs: 25, lossPct: 1 },
  '200': { latencyMs: 100, jitterMs: 40, lossPct: 2 },
};

// ---------- transports ----------
declare const __WORKER_SRC__: string;
function localTransport(params: LinkParams, name: string) {
  const w = new Worker(URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' })));
  const t: Transport = { send: (b) => w.postMessage({ t: 'up', b }, [b]), onMessage: null, close() { w.terminate(); } };
  w.onmessage = (e) => t.onMessage?.(e.data as ArrayBuffer);
  w.postMessage({ t: 'init', params, name });
  return { t, pump: () => {}, setParams: (p: LinkParams) => w.postMessage({ t: 'params', params: p }), setScore: (sc: [number, number]) => w.postMessage({ t: 'score', score: sc }) };
}

function wsTransport(url: string): Promise<Transport> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
    const t: Transport = { send: (b) => { if (ws.readyState === 1) ws.send(b); }, onMessage: null, close: () => ws.close() };
    ws.onmessage = (e) => t.onMessage?.(e.data as ArrayBuffer);
    ws.onopen = () => res(t);
    ws.onerror = () => rej(new Error('연결 실패'));
    ws.onclose = () => { $('status').textContent = '서버 연결이 끊겼습니다. 새로고침 해주세요.'; };
  });
}

// ---------- game ----------
async function start(mode: 'local' | 'online') {
  const name = ($('name') as HTMLInputElement).value.trim() || '플레이어';
  localStorage.setItem('aishot.name', name);
  initAudio();
  $('menu').style.display = 'none';
  $('hud').style.display = 'block';
  const canvas = $('c') as HTMLCanvasElement;
  const input = new InputState(canvas, { joyBase: $('joy'), joyKnob: $('knob'), fireBtn: $('fire'), jumpBtn: $('jump'), reloadBtn: $('reload'), scopeBtn: $('scopebtn'), touchLayer: $('touch') });
  if (input.isTouch) document.body.classList.add('touch');
  const r = new Renderer(canvas, input.isTouch);
  const onResize = () => r.resize(innerWidth, innerHeight);
  addEventListener('resize', onResize); onResize();

  let local: ReturnType<typeof localTransport> | null = null;
  let transport: Transport;
  const preset = ($('ping') as HTMLSelectElement).value;
  if (mode === 'local') { local = localTransport(PRESETS[preset], name); transport = local.t; }
  else {
    const url = window.AI_SHOT_WS || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    transport = await wsTransport(url);
  }
  const net = new ClientNet(transport, () => performance.now(), name);
  if (input.isTouch && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});

  const nameOf = (id: number) => id === net.id ? '나' : (net.roster.get(id)?.name ?? `#${id}`);
  const feed = $('feed');
  const killNote = (text: string, cls: string) => {
    const k = $('killnote'); k.textContent = text; k.className = 'show ' + cls; void k.offsetWidth;
    clearTimeout((k as any)._t); (k as any)._t = setTimeout(() => (k.className = ''), 1400);
  };
  const SKULL_SVG = $('skull').querySelector('svg')!.outerHTML;
  const skulls: { el: HTMLElement; id: number; t: number }[] = [];
  /** headshot kill: big skull + "HEADSHOT!" in the middle, a skull over the victim's head, and the voice line */
  const headshotFx = (victim: number) => {
    const k = $('skull'); k.className = ''; void k.offsetWidth; k.className = 'show';
    const el = document.createElement('div'); el.className = 'skw'; el.innerHTML = SKULL_SVG; $('hud').appendChild(el); skulls.push({ el, id: victim, t: 0 });
    sfxHeadshotKill();
  };
  net.onEvent = (e) => {
    if (e.type === EV_HIT) {
      if (e.a === net.id) {
        const hm = $('hitmark'); hm.className = ''; void hm.offsetWidth; hm.className = e.c ? 'show head' : 'show';
        sfxHit(!!e.c);
        dmgNumber(e.b, e.c ? HEAD_DMG : BODY_DMG, !!e.c);
      }
      { const sh = e.a === net.id ? net.pred : remotesNow.get(e.a); r.hitPuff(e.b, !!e.c, sh); }
      if (e.b === net.id) {
        const v = $('dmg'); v.style.opacity = '0.6'; setTimeout(() => (v.style.opacity = '0'), 180);
        sfxHurt();
        hurtBy(e.a, !!e.c);
      }
    } else if (e.type === EV_KILL) {
      const div = document.createElement('div');
      const tc = (id: number) => (net.roster.get(id)?.team ?? -1) === net.myTeam ? 'b' : 'r'; // my team blue, enemy red
      div.innerHTML = `<b class="${tc(e.a)}">${esc(nameOf(e.a))}</b> <i>${e.c ? '💀 헤드샷' : '처치'}</i> <span class="${tc(e.b)}">${esc(nameOf(e.b))}</span>`;
      if (e.a === net.id || e.b === net.id) div.className = 'mine';
      feed.prepend(div); setTimeout(() => div.remove(), 6000);
      while (feed.children.length > 5) feed.lastChild!.remove();
      if (e.a === net.id) { if (e.c) headshotFx(e.b); else sfxKill(); streak++; killNote(e.c ? `헤드샷 처치 · ${nameOf(e.b)}` : `처치 · ${nameOf(e.b)}`, e.c ? 'head' : ''); if (streak >= 2) setTimeout(() => killNote(`${streak}연속 처치!`, 'streak'), 700); }
      if (e.b === net.id) { streak = 0; if (!killcam) startDeath(); $('killer').textContent = `${nameOf(e.a)}에게 ${e.c ? '헤드샷으로 ' : ''}당했습니다`; }
    }
  };
  let streak = 0; let lastScoreKey = '';
  // ---- own death sequence: slow motion, colour drains, camera lifts out of the body, big title ----
  let death: { t: number; x: number; y: number; z: number; yaw: number } | null = null;
  const canvasEl = document.querySelector('canvas') as HTMLCanvasElement;
  const startDeath = () => {
    const p = net.pred; death = { t: 0, x: p.x, y: p.y, z: p.z, yaw: input.yaw };
    canvasEl.classList.add('dying'); document.body.classList.add('dying'); const d = $('dead'); d.classList.remove('go'); void d.offsetWidth; d.classList.add('go');
    sfxDeath();
  };
  const endDeath = () => { death = null; canvasEl.classList.remove('dying'); document.body.classList.remove('dying'); canvasEl.style.setProperty('--gs', '0'); $('dead').classList.remove('go'); };
  // ---- kill-cam of the round-deciding kill ----
  let killcam: KillCam | null = null;
  const endKillcam = () => { killcam = null; r.zoom = 0; document.body.classList.remove('killcam'); $('kc').style.display = 'none'; };
  net.onRoundEnd = (k, tick) => {
    endDeath();
    const kt = net.roster.get(k.a)?.team ?? 0;
    killcam = new KillCam(net.replayBuf, k.a, k.b, tick, !!k.c, {
      shot: (v, isKiller) => {
        if (!killcam) return;
        if (isKiller) { r.localShot({ x: v.x, y: v.y + EYE_HEIGHT, z: v.z }, v.yaw, v.pitch); sfxShot(0, 0.15); }
        else {
          r.remoteShot(v);
          const kv = killcam.view().find(q => q.id === killcam!.killer);
          if (kv) { const dx = v.x - kv.x, dz = v.z - kv.z; const rel = Math.atan2(-dx, -dz) - kv.yaw; sfxShot(Math.hypot(dx, dz), -Math.sin(rel)); }
        }
      },
      hit: (e) => {
        { const sh = killcam?.view().find(q => q.id === e.a); r.hitPuff(e.b, !!e.c, sh); }
        if (killcam && e.a === killcam.killer) { const hm = $('hitmark'); hm.className = ''; void hm.offsetWidth; hm.className = e.c ? 'show head' : 'show'; sfxHit(!!e.c); dmgNumber(e.b, e.c ? HEAD_DMG : BODY_DMG, !!e.c); }
      },
      finalKill: (e) => { if (e.c) headshotFx(e.b); else sfxKill(); killNote(e.c ? '헤드샷 결정타!' : '결정타!', 'streak'); const f = $('kcflash'); f.className = ''; void f.offsetWidth; f.className = 'show'; },
    });
    document.body.classList.add('killcam');
    $('kc').style.display = 'block';
    const rc = (id: number) => (net.roster.get(id)?.team ?? -1) === net.myTeam ? 'b' : 'r';
    $('kcname').innerHTML = `<b class="${rc(k.a)}">${esc(nameOf(k.a))}</b> → <span class="${rc(k.b)}">${esc(nameOf(k.b))}</span>`;
    $('kcteam').textContent = kt === net.myTeam ? '아군 승리 결정타' : '상대 팀 승리 결정타';
  };
  addEventListener('keydown', (e) => { if (killcam && (e.code === 'Space' || e.code === 'Escape')) endKillcam(); });
  $('kcskip').addEventListener('pointerdown', (e) => { e.stopPropagation(); endKillcam(); });
  // ---- damage numbers that float up from the victim ----
  const nums: { el: HTMLElement; id: number; t: number; dx: number }[] = [];
  const dmgNumber = (id: number, dmg: number, head: boolean) => {
    const el = document.createElement('div'); el.className = 'dnum' + (head ? ' head' : ''); el.textContent = String(dmg);
    $('hud').appendChild(el); nums.push({ el, id, t: 0, dx: (Math.random() - 0.5) * 30 });
  };
  // ---- directional damage: arcs that keep pointing at the attacker while you turn ----
  type Hurt = { id: number; x: number; z: number; t: number; el: HTMLElement; head: boolean };
  const hurts: Hurt[] = [];
  const hurtBy = (id: number, head: boolean) => {
    const att = remotesNow.get(id); if (!att) return;
    let h = hurts.find(q => q.id === id);
    if (!h) { const el = document.createElement('div'); el.className = 'arc'; $('hud').appendChild(el); h = { id, x: att.x, z: att.z, t: 0, el, head }; hurts.push(h); }
    h.x = att.x; h.z = att.z; h.t = 0; h.head = head; h.el.classList.toggle('head', head);
    h.el.classList.remove('pulse'); void h.el.offsetWidth; h.el.classList.add('pulse');
  };
  const updateHurt = (dt: number) => {
    const me = net.pred; let edge = '';
    for (let i = hurts.length - 1; i >= 0; i--) {
      const h = hurts[i]; h.t += dt;
      const live = remotesNow.get(h.id); if (live && live.alive) { h.x = live.x; h.z = live.z; }
      if (h.t > 2200) { h.el.remove(); hurts.splice(i, 1); continue; }
      // angle of attacker relative to view: 0 = in front, +90deg = right
      let a = Math.atan2(-(h.x - me.x), -(h.z - me.z)) - input.yaw;
      a = -Math.atan2(Math.sin(a), Math.cos(a));
      const op = h.t < 900 ? 1 : 1 - (h.t - 900) / 1300;
      h.el.style.transform = `translate(-50%,-50%) rotate(${a}rad)`; h.el.style.opacity = String(op);
      const ex = 50 + Math.sin(a) * 60, ey = 50 - Math.cos(a) * 60;
      edge += `${edge ? ',' : ''}radial-gradient(circle at ${ex}% ${ey}%, rgba(255,20,10,${0.55 * op}) 0, rgba(255,20,10,0) 45%)`;
    }
    ($('dmgedge') as HTMLElement).style.background = edge;
    for (let i = nums.length - 1; i >= 0; i--) {
      const n = nums[i]; n.t += dt;
      const pos = r.playerPos(n.id);
      if (!pos || n.t > 700) { n.el.remove(); nums.splice(i, 1); continue; }
      const sp = r.project(pos.x, pos.y + 1.85, pos.z); // top of the head; the number sits fully above it
      n.el.style.display = sp.behind ? 'none' : 'block';
      n.el.style.transform = `translate(${sp.x + n.dx}px, ${sp.y - 16 - n.t * 0.06}px) translate(-50%, -100%) scale(${n.t < 80 ? 1.5 - n.t / 160 : 1})`;
      n.el.style.opacity = String(n.t < 450 ? 1 : 1 - (n.t - 450) / 250);
    }
    for (let i = skulls.length - 1; i >= 0; i--) {
      const q = skulls[i]; q.t += dt;
      const pos = r.playerPos(q.id);
      if (!pos || q.t > 1400) { q.el.remove(); skulls.splice(i, 1); continue; }
      const sp = r.project(pos.x, pos.y + 1.85, pos.z);
      q.el.style.display = sp.behind ? 'none' : 'block';
      const sc = q.t < 120 ? 1.8 - q.t / 150 : 1;
      q.el.style.transform = `translate(${sp.x}px, ${sp.y - 58 - q.t * 0.03}px) translate(-50%, -100%) scale(${sc})`;
      q.el.style.opacity = String(q.t < 1000 ? 1 : 1 - (q.t - 1000) / 400);
    }
    const hp = net.self?.health ?? 100;
    ($('lowhp') as HTMLElement).style.opacity = net.self?.alive !== false && hp <= 30 ? String(0.35 + 0.25 * Math.sin(performance.now() / 180)) : '0';
  };
  let remotesNow = new Map<number, any>();
  net.onRemoteFire = (id) => {
    const p = remotesNow.get(id); if (!p) return;
    r.remoteShot(p);
    const me = net.pred, dx = p.x - me.x, dz = p.z - me.z;
    const rel = Math.atan2(-dx, -dz) - input.yaw;
    sfxShot(Math.hypot(dx, dz), -Math.sin(rel));
  };
  let lastReload = 0, stepAcc = 0, wasEmptyClick = 0;

  let acc = 0, last = performance.now();
  let fpsFrames = 0, fpsT = last, fps = 0, frameAvg = 16;
  let hudT = 0, lowT = 0, highT = 0;

  const alive0 = () => net.self?.alive !== false;
  const assist = new AimAssist();
  let prevReload = 0;
  const frame = () => {
    requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min(100, now - last); last = now;
    local?.pump();
    input.frame(dt);
    net.update(dt);
    const remotes = net.remotes();
    remotesNow = new Map(remotes.map(p => [p.id, p]));

    // fire-held aim assist (tracks the enemy nearest the crosshair)
    if (!killcam && alive0() && (input.buttons() & BTN.FIRE) && net.pred.reload === 0) {
      const sp = net.selfRenderPos(acc / TICK_MS);
      const a = assist.update(dt, sp, input.yaw, input.pitch, remotes.filter(q => q.team !== net.myTeam));
      if (a) { input.yaw = a.yaw; input.pitch = a.pitch; }
    } else assist.reset();
    acc += dt;
    let ticks = 0;
    while (acc >= TICK_MS && ticks < 6) {
      acc -= TICK_MS; ticks++;
      const fired = net.tickInput(killcam ? 0 : input.buttons(), input.yaw, input.pitch);
      if (fired) {
        r.localShot({ x: net.pred.x, y: net.pred.y + EYE_HEIGHT, z: net.pred.z }, input.yaw, input.pitch);
        sfxShot(0, 0.15);
      }
      const rl = net.pred.reload;
      if (rl === RELOAD_TICKS - 1 && lastReload !== rl) sfxReload();
      if (rl === 0 && net.pred.ammo === 0 && (input.buttons() & BTN.FIRE) && performance.now() - wasEmptyClick > 300) { sfxEmpty(); wasEmptyClick = performance.now(); }
      lastReload = rl;
      // footsteps
      const hs = Math.hypot(net.pred.vx, net.pred.vz);
      if (net.pred.onGround && hs > 2 && alive0()) { stepAcc += hs * TICK_MS / 1000; if (stepAcc > 2.3) { stepAcc = 0; sfxStep(); } }
    }
    if (acc > TICK_MS * 6) acc = 0;
    const alive = net.self?.alive !== false;
    const p = net.selfRenderPos(acc / TICK_MS);
    if (killcam) {
      killcam.update(dt / TICK_MS);
      const sp = killcam.speed();
      const all = killcam.view();
      const kv = all.find(q => q.id === killcam!.killer);
      $('kcslow').style.opacity = killcam.slow ? '1' : '0';
      if (killcam.done || !kv) endKillcam();
      else {
        r.zoom += ((killcam.slow ? 0.55 : 0) - r.zoom) * Math.min(1, dt / 250); // push in on the final shot
        r.setSleeves(kv.team === net.myTeam);
        r.view.speed = 0; r.view.onGround = true; r.view.reloadFrac = 0;
        r.updatePlayers(all.filter(q => q.id !== kv.id), kv.team, dt * sp);
        updateHurt(dt * sp);
        r.render(dt * sp, { x: kv.x, y: kv.y + EYE_HEIGHT, z: kv.z }, kv.yaw, kv.pitch, true);
      }
    }
    if (!killcam) {
    // scope: smooth zoom; can't stay scoped while reloading or dead
      const wantScope = input.scope && alive && net.pred.reload === 0;
      r.zoom += ((wantScope ? 1 : 0) - r.zoom) * Math.min(1, dt / 70);
      if (r.zoom < 0.002) r.zoom = 0;
      const fovNow = r.baseFov + (r.scopeFov - r.baseFov) * r.zoom;
      input.zoomScale = Math.tan(fovNow * Math.PI / 360) / Math.tan(r.baseFov * Math.PI / 360); // same on-screen feel at any zoom
      $('scope').style.opacity = String(Math.max(0, (r.zoom - 0.6) / 0.4));
      $('cross').style.opacity = r.zoom > 0.6 ? '0' : '1';
      if (!alive || net.pred.reload > 0) { $('scopebtn').classList.remove('on'); if (input.isTouch) input.scope = false; }
      r.view.speed = Math.hypot(net.pred.vx, net.pred.vz); r.view.onGround = net.pred.onGround;
      r.view.reloadFrac = net.pred.reload > 0 ? 1 - net.pred.reload / RELOAD_TICKS : 0;
      r.setSleeves(true);
      if (death && alive) endDeath();
      if (death) {
        death.t += dt;
        const T = death.t / 1000;
        const slow = T < 1.3 ? 0.3 : Math.min(1, 0.3 + (T - 1.3) * 1.2); // slow motion, then back to normal
        const gs = Math.min(1, T / 0.45); canvasEl.style.setProperty('--gs', gs.toFixed(3));
        const self = { id: net.id, team: net.myTeam, x: death.x, y: death.y, z: death.z, yaw: death.yaw, pitch: 0, alive: false, health: 0 };
        r.updatePlayers([...remotes, self], net.myTeam, dt * slow);
        updateHurt(dt * slow);
        // camera leaves the body: rises and pulls back while slowly circling it
        const e = 1 - Math.pow(1 - Math.min(1, T / 1.6), 3);
        const ang = death.yaw + T * 0.35, dist = 0.2 + e * 4.3, hgt = EYE_HEIGHT + e * 2.2;
        const tgt = [death.x, death.y + 0.45, death.z];
        let dir = [Math.sin(ang) * dist, hgt - 0.45, Math.cos(ang) * dist]; const len = Math.hypot(dir[0], dir[1], dir[2]);
        const free = raycastMap(tgt, [dir[0] / len, dir[1] / len, dir[2] / len], len); // keep the camera out of walls
        const k = Math.max(0.1, Math.min(len, free - 0.3)) / len;
        const cam = { x: tgt[0] + dir[0] * k, y: tgt[1] + dir[1] * k, z: tgt[2] + dir[2] * k };
        const lx = tgt[0] - cam.x, ly = tgt[1] - cam.y, lz = tgt[2] - cam.z;
        const lookYaw = Math.atan2(-lx, -lz), lookPitch = Math.atan2(ly, Math.hypot(lx, lz));
        const blend = Math.min(1, T / 0.5); // start from the first-person view
        const dyw = Math.atan2(Math.sin(lookYaw - input.yaw), Math.cos(lookYaw - input.yaw));
        r.render(dt * slow, cam, input.yaw + dyw * blend, input.pitch + (lookPitch - input.pitch) * blend, false);
      } else {
        r.updatePlayers(remotes, net.myTeam, dt);
        updateHurt(dt);
        r.render(dt, { x: p.x, y: p.y + EYE_HEIGHT, z: p.z }, input.yaw, input.pitch, alive);
      }

    }
    // hit-zone ring: exactly the on-screen size of the widened hit area (AIM_PAD) at the distance the crosshair points to
    {
      const hz = $('hz');
      if (killcam || !alive0()) hz.style.display = 'none';
      else {
        const p = net.pred, o = [p.x, p.y + EYE_HEIGHT, p.z], d = aimDir(input.yaw, input.pitch);
        let t = raycastMap(o, d, WEAPON_RANGE);
        for (const q of net.remotes()) if (q.alive && q.team !== net.myTeam) { const h = rayPlayer(o, d, q.x, q.y, q.z, AIM_PAD); if (h && h.t < t) t = h.t; }
        const rad = AIM_PAD / (Math.max(0.5, t) * Math.tan(r.camera.fov * Math.PI / 360)) * (innerHeight / 2);
        const size = Math.max(4, rad * 2);
        const key = Math.round(size * 2);
        if (key !== hzKey) { hzKey = key; hz.style.width = hz.style.height = size + 'px'; hz.style.margin = (-size / 2) + 'px 0 0 ' + (-size / 2) + 'px'; $('cross').style.setProperty('--g', Math.max(6, size / 2 + 4) + 'px'); }
        hz.style.display = '';
      }
    }
    // reload indicator around the crosshair (every frame so the ring moves smoothly)
    {
      const rl = killcam ? 0 : net.pred.reload;
      const el = $('rl');
      if (rl > 0 && alive0()) {
        const frac = 1 - (rl - acc / TICK_MS) / RELOAD_TICKS;
        el.style.display = 'block';
        ($('rlfg') as unknown as SVGElement).style.strokeDashoffset = String(276.5 * (1 - Math.max(0, Math.min(1, frac))));
        $('rltxt').textContent = `재장전 ${(Math.max(0, rl - acc / TICK_MS) * TICK_MS / 1000).toFixed(1)}초`;
      } else el.style.display = 'none';
      if (prevReload > 0 && rl === 0 && alive0() && net.pred.ammo > 0) { const d = $('rldone'); d.className = ''; void d.offsetWidth; d.className = 'show'; }
      prevReload = rl;
    }
    // fps + dynamic resolution
    fpsFrames++; frameAvg += (dt - frameAvg) * 0.05;
    if (now - fpsT >= 500) { fps = fpsFrames * 1000 / (now - fpsT); fpsFrames = 0; fpsT = now; }
    if (frameAvg > 19) { lowT += dt; highT = 0; } else if (frameAvg < 12) { highT += dt; lowT = 0; } else { lowT = highT = 0; }
    if (lowT > 1500 && r.shadows) { r.disableShadows(); lowT = 0; } // drop shadows first, then resolution
    else if (lowT > 2000 && r.pixelRatio > 0.6) { r.setPixelRatio(Math.max(0.6, r.pixelRatio - 0.2)); onResize(); lowT = 0; }
    if (highT > 5000 && r.pixelRatio < Math.min(devicePixelRatio, input.isTouch ? 1.5 : 2)) { r.setPixelRatio(r.pixelRatio + 0.1); onResize(); highT = 0; }

    hudT += dt;
    if (hudT > 100) {
      hudT = 0;
      const s = net.self;
      $('hp').textContent = s ? String(s.health) : '-';
      const pr = net.pred;
      $('ammo').innerHTML = pr.reload > 0 ? `<small>재장전</small>` : `${pr.ammo}<small> / ${MAG_SIZE}</small>`;
      ($('ammo') as HTMLElement).className = pr.ammo <= 5 && pr.reload === 0 ? 'low' : '';
      ($('reloadbar') as HTMLElement).style.width = pr.reload > 0 ? `${100 * (1 - pr.reload / RELOAD_TICKS)}%` : '0';
      ($('hpbar') as HTMLElement).style.background = s && s.health <= 30 ? '#ff453a' : '#4cd964';
      ($('hpbar') as HTMLElement).style.width = (s ? s.health : 100) + '%';
      const sc = net.scores.get(net.id);
      $('kd').textContent = sc ? `${sc.kills} 킬 / ${sc.deaths} 데스` : '';
      $('dead').style.display = s && !s.alive && !net.winner ? 'flex' : 'none';
      const mine = net.myTeam;
      const scoreKey = `${net.score[mine]}:${net.score[1 - mine]}`;
      if (scoreKey !== lastScoreKey) { lastScoreKey = scoreKey; $('score').innerHTML = `<div class="t b num me">${net.score[mine]}</div><div class="mid"><b>${SCORE_TO_WIN}킬 선승</b><span>아군 · 상대</span></div><div class="t r num">${net.score[1 - mine]}</div>`; }
      if (net.winner && !killcam) { const won = net.winner - 1 === mine; const bn = $('banner'); bn.style.display = 'flex'; bn.className = won ? 'win' : 'lose'; bn.innerHTML = `${won ? '승리' : '패배'}<div class="s">아군 ${net.score[mine]} : ${net.score[1 - mine]} 상대 · ${(net.roundTimer / 60).toFixed(0)}초 후 새 라운드</div>`; }
      else $('banner').style.display = 'none';
      if (killcam) $('banner').style.display = 'none';
      if (s && !s.alive) $('respawn').textContent = (s.respawn / 60).toFixed(1);
      const pingLabel = local ? `${net.rtt.toFixed(0)}ms (시뮬 ${preset})` : `${net.rtt.toFixed(0)}ms`;
      $('stats').textContent = `FPS ${fps.toFixed(0)} · 핑 ${pingLabel} ±${net.rttJitter.toFixed(0)} · 보간 ${(net.interpDelay * TICK_MS).toFixed(0)}ms · 예측보정 ${net.stats.corrections} · 해상도 ${r.pixelRatio.toFixed(1)}x`;
      if (input.keys.has('Tab')) showBoard(); else $('board').style.display = 'none';
    }
  };
  const showBoard = () => {
    const rows = [...net.scores.entries()].sort((a, b) => b[1].kills - a[1].kills)
      .sort((a, b) => Number((net.roster.get(b[0])?.team ?? -1) === net.myTeam) - Number((net.roster.get(a[0])?.team ?? -1) === net.myTeam))
      .map(([id, s]) => `<tr class="${(net.roster.get(id)?.team ?? -1) === net.myTeam ? 'b' : 'r'}${id === net.id ? ' mine' : ''}"><td>${esc(nameOf(id))}${net.roster.get(id)?.bot ? ' (AI)' : ''}</td><td>${s.kills}</td><td>${s.deaths}</td></tr>`).join('');
    $('board').innerHTML = `<table><tr><th>이름</th><th>킬</th><th>데스</th></tr>${rows}</table>`;
    $('board').style.display = 'block';
  };
  addEventListener('keydown', (e) => { if (e.code === 'Tab') e.preventDefault(); });
  $('boardbtn').addEventListener('click', () => { showBoard(); setTimeout(() => ($('board').style.display = 'none'), 2500); });
  window.__aishot = { net, r, input, local, assist };
  requestAnimationFrame(frame);
}

// ---------- menu ----------
($('name') as HTMLInputElement).value = localStorage.getItem('aishot.name') ?? '';
const sens = $('sens') as HTMLInputElement;
sens.value = String(Number(localStorage.getItem('aishot.sens') || 0.0022) * 1000);
sens.oninput = () => localStorage.setItem('aishot.sens', String(Number(sens.value) / 1000));
$('play').onclick = () => start('local');
if (window.AI_SHOT_ONLINE || window.AI_SHOT_WS) {
  $('online').style.display = 'block';
  $('online').onclick = () => start('online').catch(e => { $('status').textContent = String(e.message || e); });
}
