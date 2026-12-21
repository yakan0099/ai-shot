import { BUILD_TICKS, CHOICE_TICKS, NADE_FUSE, DEPLOY_DRONE_TICKS, DEPLOY_TICKS, DRONE_SPAWN_Y, DRONE_EYE, NADES, AIM_PAD, BREAK_TICKS, LIVES, BTN, EYE_HEIGHT, FOAM_MAX, HARDEN_TICKS, MAG_SIZE, MOVE_SPEED, RELOAD_TICKS, SCORE_TO_WIN, TICK_MS, WEAPON_RANGE } from '../shared/constants';
import { aimDir, breakReady, raycastMap, rayPlayer, stepNade, throwNade } from '../shared/physics';
let hzKey = -1; let crossState = ''; let reticleOff = '';
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
import { EV_BREAK, EV_BUILT, EV_HIT, EV_KILL, EV_PICKUP, EV_RAM, HIT_DOWN, HIT_NADE, HIT_RAM, KILL_CRASH, KILL_DRONE, HIT_HARDEN, hitStacks, GameEvent, PF_FROZEN, PF_HARD, PF_READY, pfStacks } from '../shared/protocol';
import { ClientNet, Transport } from './net';
import { HitPredictor } from './hitpredict';
import type { LinkParams } from './linksim';
import { InputState } from './input';
import { Renderer } from './render';
import { KillCam } from './replay';
import { AimAssist } from './aimassist';
import { Deploy } from './deploy';
import { currentMap, mapId, TEAM_SPAWNS } from '../shared/map';
import { setVolumes, sfxJump, sfxLand, sfxScope, sfxUi, sfxRespawn, sfxReloadDone, sfxImpact, sfxWhiz, sfxHeartbeat, sfxStreak, sfxWin, sfxLose, sfxWhoosh, sfxStepAt } from './audio';
import { settings, onSettings, buildSettingsUI, setSetting } from './settings';
import { tpCam } from './tpcam';
import { orientButton, applySavedOrientation } from './orient';
import { introWanted, showIntro } from './intro';
import { initAudio, sfxEmpty, sfxHeadshotKill, sfxReload, sfxShot, sfxStep, sfxFoamHit, sfxHarden, sfxBreak, sfxBreakReady, sfxExplode, sfxLockedPulse, sfxSignalLost, sfxPickup, sfxThrow, sfxNadeBurst, sfxRam, sfxDroneDown, sfxDroneLaunch, droneHum, driveHum, sfxArmorShift, sfxDeploy, sfxBuild, sfxBuilt, sfxLock, sfxSpareUp } from './audio';

const $ = (id: string) => document.getElementById(id)!;
declare global { interface Window { AI_SHOT_ONLINE?: boolean; AI_SHOT_WS?: string; __aishot?: any; } }

// Display refresh interval. Automatic quality aims for this rate, so it must be the DISPLAY's rate, never the rate the
// game happens to reach: if it read 60 Hz on a 120 Hz screen, the frame guard would call 60 fps "perfect", never lower
// quality, even raise the resolution, and the game would stay at 60 for good (the v1.9.x PC 60 fps bug).
// Measured from requestAnimationFrame timestamps only while frames are cheap: the idle menu after the scene is
// prepared, a short idle check at match start if the menu was skipped quickly, and game frames (which can only show the
// display is faster, never slower). Each estimate = 25th percentile of the last 90 intervals; the fastest one wins.
let refreshEst = 1000 / 60, refreshN = 0; // refreshN = clean samples behind the estimate
const rfIv: number[] = [];
function refreshSample(d: number) {
  if (!(d > 2 && d < 50)) return;
  rfIv.push(d); if (rfIv.length > 90) rfIv.shift(); refreshN++;
  if (rfIv.length >= 30 && refreshN % 10 === 0) { const a = rfIv.slice().sort((x, y) => x - y), e = a[Math.floor(a.length * 0.25)]; refreshEst = refreshN === 30 ? e : Math.min(refreshEst, e); }
}
{
  let l = 0;
  const probe = (t: number) => {
    if ((window as any).__gfxReady && document.getElementById('menu')!.style.display !== 'none') { if (l) refreshSample(t - l); l = t; } else l = 0;
    requestAnimationFrame(probe);
  };
  requestAnimationFrame(probe);
}
/** idle frames (nothing drawn) until the display rate is known; called at match start, costs ~0.3 s only if the menu was left very quickly */
function measureRefresh(need = 60): Promise<void> {
  if (refreshN >= need) return Promise.resolve();
  return new Promise(res => { let l = 0, k = 0; const f = (t: number) => { if (l) refreshSample(t - l); l = t; if (++k < 100 && refreshN < need) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); setTimeout(res, 1500); });
}
const refreshMs = () => refreshEst;
/** PC whose screen/browser shows only ~60 frames a second: 120 fps is impossible no matter what the game does */
const isTouchDev = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const displayCapped = () => !isTouchDev && refreshN >= 60 && refreshEst > 1000 / 85;
(window as any).__refresh = () => ({ hz: 1000 / refreshEst, n: refreshN, capped: displayCapped() });
// menu notice: says plainly when the cap is the screen/browser (the game cannot draw faster than the display shows)
setInterval(() => {
  const w = document.getElementById('hzwarn'); if (!w) return;
  const on = displayCapped(); w.style.display = on ? 'block' : 'none';
  if (on) w.querySelector('b')!.textContent = `${Math.round(1000 / refreshEst)}Hz`;
}, 500);

const PRESETS: Record<string, LinkParams> = {
  '0': { latencyMs: 0, jitterMs: 0, lossPct: 0 },
  '40': { latencyMs: 20, jitterMs: 5, lossPct: 0 },
  '80': { latencyMs: 40, jitterMs: 10, lossPct: 0 },
  '120': { latencyMs: 60, jitterMs: 25, lossPct: 1 },
  '200': { latencyMs: 100, jitterMs: 40, lossPct: 2 },
};

// ---------- transports ----------
declare const __WORKER_SRC__: string;
function localTransport(params: LinkParams, name: string, range = false) {
  const w = new Worker(URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' })));
  const t: Transport = { send: (b) => w.postMessage({ t: 'up', b }, [b]), onMessage: null, close() { w.terminate(); } };
  w.onmessage = (e) => t.onMessage?.(e.data as ArrayBuffer);
  const mq = /[?&]map=(\d+)/.exec(location.search); // ?map=N: fixed arena (tests); otherwise random, new arena each round
  w.postMessage({ t: 'init', params, name, range, map: mq ? Number(mq[1]) : -1 });
  return { t, pump: () => {}, setParams: (p: LinkParams) => w.postMessage({ t: 'params', params: p }), setScore: (sc: [number, number]) => w.postMessage({ t: 'score', score: sc }), pause: (on: boolean) => w.postMessage({ t: 'pause', on }), foamMe: (head: boolean) => w.postMessage({ t: 'foamme', head }), hook: (m: any) => w.postMessage(m) };
}

function wsTransport(url: string, timeoutMs = 4000): Promise<Transport> {
  return new Promise((res, rej) => {
    let ws: WebSocket; try { ws = new WebSocket(url); } catch (e) { rej(e); return; }
    ws.binaryType = 'arraybuffer';
    const to = setTimeout(() => { rej(new Error('연결 시간 초과')); try { ws.close(); } catch { /* ignore */ } }, timeoutMs);
    const t: Transport = { send: (b) => { if (ws.readyState === 1) ws.send(b); }, onMessage: null, close: () => ws.close() };
    ws.onmessage = (e) => t.onMessage?.(e.data as ArrayBuffer);
    ws.onopen = () => { clearTimeout(to); res(t); };
    ws.onerror = () => { clearTimeout(to); rej(new Error('연결 실패')); };
    ws.onclose = () => { $('status').textContent = '서버 연결이 끊겼습니다. 새로고침 해주세요.'; };
  });
}

// ---------- game ----------
// The 3D scene is built while the menu is open: textures, lighting and every shader compile in the background, so the
// match starts without a hitch (PBR shaders can take a moment to compile on some GPUs).
let prepared: Promise<Renderer> | null = null;
function prepareRenderer() {
  return prepared ??= (async () => {
    const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    const r = new Renderer($('c') as HTMLCanvasElement, touch);
    await r.warmup();
    (window as any).__gfxReady = true; // tests wait for this before pressing play
    return r;
  })();
}
setTimeout(prepareRenderer, 30);

// ---------- start-up loading screen ----------
// Play starts only once everything is steady: graphics/shaders ready, display rate known, frames holding the target,
// connection settled (ping + clock sync). Deliberately shown for at least LOAD_MIN_MS; every wait has a cap, so it never
// hangs (a step that runs out of time is marked and play starts anyway). Automated browser tests skip the deliberate
// wait (navigator.webdriver) unless the URL has load=1; test/loading.mjs checks the full flow.
const LOAD_MIN_MS = 2500;
const loadFull = !navigator.webdriver || /[?&]load=1\b/.test(location.search);
const loadUI = {
  t0: 0,
  show() { this.t0 = performance.now(); $('loading').style.display = 'flex'; for (const li of $('lsteps').querySelectorAll('li')) { li.className = ''; li.querySelector('span')!.textContent = ''; } this.bar(0); },
  step(k: string, state: 'run' | 'ok' | 'warn', text = '') { const li = $('lsteps').querySelector(`li[data-k="${k}"]`) as HTMLElement; li.className = state; li.querySelector('span')!.textContent = text; },
  bar(f: number) { ($('lbar') as HTMLElement).style.width = `${Math.round(100 * Math.min(1, f))}%`; },
  hide() { $('loading').style.display = 'none'; },
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function start(mode: 'local' | 'online' | 'range', note = '', wsT: Transport | null = null) {
  const name = ($('name') as HTMLInputElement).value.trim() || '플레이어';
  localStorage.setItem('aishot.name', name);
  initAudio();
  $('menu').style.display = 'none';
  $('hud').style.display = 'block';
  loadUI.show(); loadUI.step('gfx', 'run'); (window as any).__loaded = false;
  const canvas = $('c') as HTMLCanvasElement;
  const input = new InputState(canvas, { joyBase: $('joy'), joyKnob: $('knob'), fireBtn: $('fire'), jumpBtn: $('jump'), reloadBtn: $('reload'), scopeBtn: $('scopebtn'), touchLayer: $('touch') });
  if (input.isTouch) document.body.classList.add('touch');
  // foam grenade: hold Q (or the touch button) to aim with the predicted arc and blast area, release to throw; G = quick throw
  let nadeHeld = false, nadeTapAt = -1e9;
  {
    const nb = $('nadebtn'); let on = false;
    const release = () => { if (nadeHeld) nadeTapAt = performance.now(); nadeHeld = false; };
    const down = (e: Event) => { e.preventDefault(); e.stopPropagation(); on = true; nadeHeld = true; nb.classList.add('on'); };
    const up = () => { if (!on) return; on = false; nb.classList.remove('on'); release(); };
    nb.addEventListener('pointerdown', down, { passive: false }); nb.addEventListener('pointerup', up); nb.addEventListener('pointercancel', up);
    addEventListener('keydown', (e) => { if (e.repeat) return; if (e.code === 'KeyQ') nadeHeld = true; if (e.code === 'KeyG') nadeTapAt = performance.now(); });
    addEventListener('keyup', (e) => { if (e.code === 'KeyQ') release(); });
    addEventListener('blur', () => { nadeHeld = false; });
    const base = input.buttons.bind(input);
    // the release counts for a few ticks so even a very short tap throws exactly once (cooldown blocks a second one)
    input.buttons = () => base() | (performance.now() - nadeTapAt < 120 ? BTN.NADE : 0);
  }
  const r = await prepareRenderer();
  loadUI.step('gfx', 'ok', '완료'); loadUI.bar(0.2); loadUI.step('hz', 'run');
  await measureRefresh(loadFull ? 60 : 0);
  loadUI.step('hz', displayCapped() ? 'warn' : 'ok', `${Math.round(1000 / refreshMs())}Hz${displayCapped() ? ' · 모니터/브라우저가 60Hz' : ''}`); loadUI.bar(0.35);
  // drop-in scene: plays inside the respawn wait toward the landing spot the server picked; never delays the spawn
  const dep = new Deploy(r.scene, r.renderer, r.camera);
  let landed = false; // the hero landing already played its impact (sound + dust) before the spawn
  dep.onCue = (c) => { if (c === 'impact') { landed = true; sfxDeploy('land'); const s = dep.spot; r.landDust(s.x, s.y, s.z); r.landDust(s.x, s.y, s.z); } else sfxDeploy(c); };
  const stopDeploy = () => { dep.stop(); document.body.classList.remove('deploying'); };
  let cineKey = '';
  // ---- respawn choice (3s after a loss): robot (uses a spare, 10s drop-in) or drone (4s launch) ----
  let myPick: boolean | null = null;
  // the last pick is remembered (also across matches): drone picked last time = drone preselected next time
  const PICK_KEY = 'aishot.pickDrone';
  let prefDrone = (() => { try { return localStorage.getItem(PICK_KEY) === '1'; } catch { return false; } })();
  let prefSent = false; // a new server (match/reconnect) doesn't know the remembered pick yet: tell it once per choice window
  const choose = (drone: boolean) => {
    const s = net.self; if (!s || s.alive || !(s.choice > 0)) return;
    if (!drone && !s.canRobot) return;
    myPick = drone; net.sendChoice(drone); sfxUi(); prefSent = true;
    prefDrone = drone; try { localStorage.setItem(PICK_KEY, drone ? '1' : '0'); } catch { /* ignore */ }
  };
  addEventListener('keydown', (e) => {
    if (e.code === 'Digit1' || e.code === 'Numpad1') choose(false);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') choose(true);
  });
  for (const [id, d] of [['chrobot', false], ['chdrone', true]] as const) $(id).addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); choose(d); });
  // first / third person: V key or the 시점 button (saved like any setting; the settings screens have it too)
  const toggleView = () => { setSetting('view', settings.view === 'tp' ? 'fp' : 'tp'); sfxUi(); };
  addEventListener('keydown', (e) => { if (e.code === 'KeyV' && !e.repeat && !(e.target instanceof HTMLInputElement)) toggleView(); });
  $('viewbtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); toggleView(); });
  onSettings((st) => { $('viewbtn').textContent = st.view === 'tp' ? '3인칭' : '1인칭'; });
  const onResize = () => r.resize(innerWidth, innerHeight);
  addEventListener('resize', onResize); onResize();

  let local: ReturnType<typeof localTransport> | null = null;
  let transport: Transport;
  const preset = ($('ping') as HTMLSelectElement).value;
  if (mode !== 'online') { local = localTransport(mode === 'range' ? PRESETS['0'] : PRESETS[preset], name, mode === 'range'); transport = local.t; }
  else {
    transport = wsT ?? await wsTransport(serverUrl() ?? '');
  }
  const range = mode === 'range';
  if (range) document.body.classList.add('range');
  const net = new ClientNet(transport, () => performance.now(), name);
  const showNote = (t: string) => { const m = $('mnote'); m.textContent = t; m.style.display = 'block'; setTimeout(() => (m.style.display = 'none'), 3500); };
  if (note) showNote(note);
  if (mode === 'online') { // matchmaking screen until the server places us in a room (≤10 s)
    const mEl = $('matching'); mEl.style.display = 'flex'; const t0 = performance.now();
    const iv = setInterval(() => {
      $('mcount').textContent = String(Math.max(0, Math.ceil(10 - (performance.now() - t0) / 1000)));
      if (net.connected && net.roster.size) {
        clearInterval(iv); mEl.style.display = 'none';
        const humans = [...net.roster.values()].filter(e => !e.bot).length;
        showNote(humans >= 2 ? '상대 플레이어와 매칭됐습니다 · 1대1 (+ 팀마다 AI 4명)' : '상대가 없어 봇전으로 시작합니다 · 게임 중 상대가 들어오면 합류합니다');
      }
    }, 100);
  }
  // ---- settings (applied live) ----
  onSettings((st) => {
    input.sens = st.sens / 1000; input.touchSens = st.touchSens / 1000;
    setVolumes(st.volume, st.sfx, st.voice);
    r.baseFov = st.fov;
    $('stats').style.display = st.stats ? '' : 'none';
  });
  // ---- ESC pause / settings menu ----
  let paused = false, wasLocked = false;
  const openPause = () => {
    if (paused) return; paused = true; sfxUi('open');
    input.mouseFire = false; input.scope = false; input.keys.clear();
    if (local) local.pause(true);
    buildSettingsUI($('pset'), input.isTouch);
    $('pnote').textContent = local ? (range ? '사격장 · 일시 정지됨' : '연습 게임 · 일시 정지됨') : '온라인 게임은 계속 진행 중입니다';
    $('prange').textContent = range ? '메뉴로 (게임 시작하기)' : '사격장에서 감도 맞추기';
    $('pause').style.display = 'flex';
    if (document.pointerLockElement) document.exitPointerLock();
  };
  const closePause = () => {
    if (!paused) return; paused = false; sfxUi('close');
    $('pause').style.display = 'none';
    if (local) { local.pause(false); net.resync(); }
    if (!input.isTouch) { try { (canvas as any).requestPointerLock?.({ unadjustedMovement: true })?.catch?.(() => (canvas as any).requestPointerLock?.()); } catch { /* ignore */ } }
  };
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (wasLocked && !locked && !killcam && !paused) openPause(); // ESC releases the mouse: show the menu
    wasLocked = locked;
  });
  addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || killcam) return;
    if (paused) closePause(); else if (!document.pointerLockElement) openPause();
  });
  $('presume').onclick = closePause;
  $('menubtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); openPause(); });
  $('pquit').onclick = () => { sessionStorage.removeItem('aishot.next'); location.reload(); };
  $('prange').onclick = () => { if (range) sessionStorage.removeItem('aishot.next'); else sessionStorage.setItem('aishot.next', 'range'); location.reload(); };
  // ---- shooting range panel ----
  const rs = { shots: 0, hits: 0, heads: 0, kills: 0 };
  const rangeStats = () => { $('rstat').innerHTML = `사격 <b>${rs.shots}</b> · 명중률 <b>${rs.shots ? Math.round(100 * rs.hits / rs.shots) : 0}%</b> · 헤드샷 <b>${rs.hits ? Math.round(100 * rs.heads / rs.hits) : 0}%</b> · 처치 <b>${rs.kills}</b>`; };
  if (range) {
    buildSettingsUI($('rset'), input.isTouch, ['sens', 'touchSens', 'scopeSens', 'fov', 'view', 'assist']);
    $('rangehud').querySelector('h3')!.addEventListener('click', () => $('rangehud').classList.toggle('open'));
    $('rreset').onclick = () => { rs.shots = rs.hits = rs.heads = rs.kills = 0; rangeStats(); };
    $('rgo').onclick = () => { sessionStorage.removeItem('aishot.next'); location.reload(); };
    rangeStats();
  }
  if (input.isTouch && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().then(applySavedOrientation, () => {});

  const nameOf = (id: number) => id === net.id ? '나' : (net.roster.get(id)?.name ?? `#${id}`);
  const feed = $('feed');
  const killNote = (text: string, cls: string) => {
    const k = $('killnote'); k.textContent = text; k.className = 'show ' + cls; void k.offsetWidth;
    clearTimeout((k as any)._t); (k as any)._t = setTimeout(() => (k.className = ''), 1400);
  };
  /** headshot = instant hardening: big icon + "HEADSHOT!" in the middle and the voice line */
  const headshotFx = () => {
    const k = $('skull'); k.className = ''; void k.offsetWidth; k.className = 'show';
    sfxHeadshotKill();
  };
  const hitMark = (cls: string) => { const hm = $('hitmark'); hm.className = ''; void hm.offsetWidth; hm.className = cls; };
  /** distance and stereo pan of a world point relative to me */
  const placeOf = (id: number) => {
    const q = id === net.id ? net.pred : remotesNow.get(id); if (!q || id === net.id) return { dist: 0, pan: 0 };
    const me = net.pred, dx = q.x - me.x, dz = q.z - me.z;
    return { dist: Math.hypot(dx, dz), pan: -Math.sin(Math.atan2(-dx, -dz) - input.yaw) };
  };
  const tc = (id: number) => (net.roster.get(id)?.team ?? -1) === net.myTeam ? 'b' : 'r'; // my team blue, enemy red
  // my own shots are judged on this client the moment they fire (same rules as the server) so the hit marker,
  // headshot and foam show with zero delay; the server's EV_HIT then only confirms (see client/hitpredict.ts)
  const hitPred = new HitPredictor(net, () => performance.now()); hitPred.noShield = range; (window as any).__hitPred = hitPred;
  /** my shot hit (predicted now, or the server's word when it disagreed / wasn't predicted): marker, sounds, victim foam */
  const myHitFx = (e: GameEvent) => {
    if (e.c & HIT_DOWN) { hitMark('show lock'); sfxFoamHit(5, false); killNote(`드론 격추 · ${nameOf(e.b)}`, 'lock'); return; }
    const head = !!(e.c & 1), stacks = hitStacks(e.c), harden = !!(e.c & HIT_HARDEN), detonate = stacks === 0;
    if (!detonate) {
      hitMark(harden ? 'show lock' : head ? 'show head' : 'show');
      sfxFoamHit(stacks, head);
      if (harden && head) headshotFx();
      if (harden) killNote(head ? `헤드샷 경화 · ${nameOf(e.b)}` : `경화 · ${nameOf(e.b)}`, 'lock');
    } else hitMark(head ? 'show head' : 'show'); // hit on a hardened robot: it blows up (the explosion itself is the server's)
    r.hitPuff(e.b, head, net.pred, stacks, harden);
    if (harden) { const pl = placeOf(e.b); sfxHarden(Math.max(1, pl.dist), pl.pan); }
  };
  (window as any).__hitLog = [] as any[];
  net.onEvent = (e) => {
    if (e.type === EV_HIT && e.a === net.id && !(e.c & (HIT_NADE | HIT_RAM))) { // my shot: shown already if predicted
      const m = hitPred.confirm(e), w = window as any;
      if (m.pred) { w.__hitLog.push({ ms: performance.now() - m.pred.at, kind: m.kind, head: !!(e.c & 1) }); if (w.__hitLog.length > 200) w.__hitLog.shift(); }
      rs.hits++; if (e.c & 1) rs.heads++; if (range) rangeStats();
      if (m.kind !== 'same') myHitFx(e);
      if (!(e.c & HIT_DOWN)) return;
      // a drone shot down: the fall and its sound are the server's
      const q = remotesNow.get(e.b); if (q) r.puff({ x: q.x, y: q.y + 0.2, z: q.z }, 0xffd21f, 0.9);
      const pl = placeOf(e.b); sfxDroneDown(pl.dist, pl.pan); return;
    }
    if (e.type === EV_HIT && (e.c & HIT_DOWN)) { // a drone was shot down
      if (e.a === net.id) { rs.hits++; hitMark('show lock'); sfxFoamHit(5, false); killNote(`드론 격추 · ${nameOf(e.b)}`, 'lock'); }
      const q = e.b === net.id ? net.pred : remotesNow.get(e.b); if (q) r.puff({ x: q.x, y: q.y + 0.2, z: q.z }, 0xffd21f, 0.9);
      if (e.b === net.id) sfxDroneDown(0, 0); else { const pl = placeOf(e.b); sfxDroneDown(pl.dist, pl.pan); }
      return;
    }
    if (e.type === EV_RAM) { // drone slammed into a robot and burst
      const q = e.a === net.id ? net.pred : remotesNow.get(e.a);
      if (q && e.a !== net.id) r.explodeAt(q.x, q.y, q.z);
      if (e.a === net.id) { killNote(e.c ? `💥 돌진 폭파 · ${nameOf(e.b)}` : `돌진 성공 · ${nameOf(e.b)} 경화`, 'ram'); if (!killcam) startDeath('돌진 성공', '드론이 소모되었습니다'); }
      else { const pl = placeOf(e.a); sfxRam(pl.dist, pl.pan); }
      if (e.b === net.id) { const v = $('dmg'); v.style.opacity = '0.8'; setTimeout(() => (v.style.opacity = '0'), 220); hurtBy(e.a, true); }
      return;
    }
    if (e.type === EV_HIT) {
      const head = !!(e.c & 1), stacks = hitStacks(e.c), harden = !!(e.c & HIT_HARDEN), detonate = stacks === 0;
      const area = !!(e.c & (HIT_NADE | HIT_RAM)); // grenade burst / drone ram: no shot, no tracer
      if (e.a === net.id) {
        rs.hits++; if (head) rs.heads++; if (range) rangeStats();
        if (!detonate) {
          hitMark(harden ? 'show lock' : head ? 'show head' : 'show');
          sfxFoamHit(stacks, head);
          if (harden && head && !area) headshotFx();
          if (harden) killNote(e.c & HIT_NADE ? `수류탄 경화 · ${nameOf(e.b)}` : e.c & HIT_RAM ? `돌진 경화 · ${nameOf(e.b)}` : head ? `헤드샷 경화 · ${nameOf(e.b)}` : `경화 · ${nameOf(e.b)}`, 'lock');
        }
      }
      { const sh = area ? undefined : e.a === net.id ? net.pred : remotesNow.get(e.a); r.hitPuff(e.b, head, sh, stacks, harden); }
      if (e.b === net.id && !detonate) {
        const v = $('dmg'); v.style.opacity = '0.6'; setTimeout(() => (v.style.opacity = '0'), 180);
        sfxFoamHit(stacks, head, 0, 0.7);
        hurtBy(e.a, head);
      }
      if (harden && e.b !== net.id) { const pl = placeOf(e.b); sfxHarden(Math.max(1, pl.dist), pl.pan); }
    } else if (e.type === EV_KILL) {
      const div = document.createElement('div');
      const dr = !!(e.c & KILL_DRONE);
      div.innerHTML = e.a === e.b ? `<span class="${tc(e.b)}">${esc(nameOf(e.b))}</span> <i>${dr ? '드론 추락' : '💥 폭파'}</i>`
        : `<b class="${tc(e.a)}">${esc(nameOf(e.a))}</b> <i>${dr ? (e.c & KILL_CRASH ? '🛸 드론 격추 · 💥 추락 폭발' : '🛸 드론 격추') : e.c & 1 ? '🎯💥 헤드샷 폭파' : '💥 폭파'}</i> <span class="${tc(e.b)}">${esc(nameOf(e.b))}</span>${!dr && net.scores.get(e.b)?.out ? ' <i>· 드론 전환</i>' : ''}`;
      if (e.a === net.id || e.b === net.id) div.className = 'mine';
      feed.prepend(div); setTimeout(() => div.remove(), 6000);
      while (feed.children.length > 5) feed.lastChild!.remove();
      if (e.b !== net.id) { const pl = placeOf(e.b); sfxExplode(e.a === net.id ? Math.min(pl.dist, 8) : pl.dist, pl.pan, e.a === net.id); }
      if (dr && (e.c & KILL_CRASH)) { // the crash bursts like a foam grenade (same blast, same sound)
        const q = e.b === net.id ? net.pred : remotesNow.get(e.b);
        if (q) { r.nadeBurst(q.x, q.y, q.z); const me = net.pred, dx = q.x - me.x, dz = q.z - me.z; sfxNadeBurst(Math.hypot(dx, dz), e.b === net.id ? 0 : -Math.sin(Math.atan2(-dx, -dz) - input.yaw)); }
      }
      if (dr) { if (e.b === net.id && !killcam) startDeath('드론 격추', `${e.a !== e.b ? nameOf(e.a) + '에게 ' : ''}격추되었습니다`); if (e.b !== net.id) { const pl = placeOf(e.b); sfxExplode(pl.dist * 1.5 + 5, pl.pan); } return; }
      if (e.a === net.id) { rs.kills++; if (range) rangeStats(); streak++; if (streak >= 2) setTimeout(() => sfxStreak(streak), 700); killNote(`💥 폭파 · ${nameOf(e.b)}`, e.c ? 'head' : ''); if (streak >= 2) setTimeout(() => killNote(`${streak}연속 폭파!`, 'streak'), 700); }
      if (e.b === net.id) { streak = 0; if (!killcam) startDeath('기체 파괴', ''); $('killer').textContent = `${nameOf(e.a)}에게 ${e.c ? '헤드샷으로 굳은 뒤 ' : ''}폭파당했습니다`; }
    } else if (e.type === EV_PICKUP) {
      const c = net.scraps.find(q => q.id === e.b);
      if (c) r.pickupFx(c.x, c.y, c.z);
      if (e.c) { if (e.a === net.id) sfxBuild(0, 0); else { const pl = placeOf(e.a); sfxBuild(pl.dist, pl.pan); } }
      if (e.a === net.id) {
        if (e.c) { sfxPickup(0, 0); killNote('잔해 확보 · 로봇 재조립 시작', 'pickup'); }
        else spareUp();
      } else { const pl = placeOf(e.a); sfxPickup(Math.max(2, pl.dist), pl.pan); }
      { // everyone sees who recovered parts (an enemy stocking up is worth knowing)
        const div = document.createElement('div'); div.className = e.a === net.id ? 'mine' : '';
        div.innerHTML = `<span class="${tc(e.a)}">${esc(nameOf(e.a))}</span> <i class="rc">♻ ${e.c ? '잔해로 로봇 재조립' : '잔해 회수 +1'}</i>`;
        feed.prepend(div); setTimeout(() => div.remove(), 5000); while (feed.children.length > 5) feed.lastChild!.remove();
      }
    } else if (e.type === EV_BUILT) {
      if (e.a === net.id) { sfxBuilt(0, 0); killNote('로봇 재조립 완료!', 'pickup'); }
      else { const pl = placeOf(e.a); sfxBuilt(pl.dist, pl.pan); }
    } else if (e.type === EV_BREAK && e.a !== net.id) {
      const pl = placeOf(e.a); sfxBreak(Math.max(1, pl.dist), pl.pan);
    }
  };
  let streak = 0; let lastScoreKey = '';
  /** +1 spare robot: big popup in the middle, teal edge flash, the spare counter jumps and glows, the new icon drops in */
  const spareUp = () => {
    sfxSpareUp();
    const n = net.scores.get(net.id)?.lives ?? 0; // the snapshot carrying this event already counted the new spare
    $('pickn').textContent = `예비 기체 ${n}대`;
    for (const id of ['pickpop', 'pickflash']) { const el = $(id); el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); }
    const l = $('lives'); l.classList.remove('pop', 'glow'); void l.offsetWidth; l.classList.add('pop', 'glow');
    (window as any).__spareNew = performance.now();
    r.pickupFx(net.pred.x, net.pred.y, net.pred.z);
  };
  // ---- own death sequence: slow motion, colour drains, camera lifts out of the body, big title ----
  let death: { t: number; x: number; y: number; z: number; yaw: number } | null = null;
  const canvasEl = document.querySelector('canvas') as HTMLCanvasElement;
  const startDeath = (title: string, line: string) => {
    const p = net.pred; death = { t: 0, x: p.x, y: p.y, z: p.z, yaw: input.yaw };
    ($('dead').querySelector('.big') as HTMLElement).textContent = title; $('killer').textContent = line;
    canvasEl.classList.add('dying'); document.body.classList.add('dying'); const d = $('dead'); d.classList.remove('go'); void d.offsetWidth; d.classList.add('go');
    r.explodeAt(p.x, p.y, p.z); sfxSignalLost();
  };
  const endDeath = () => { death = null; canvasEl.classList.remove('dying'); document.body.classList.remove('dying'); canvasEl.style.setProperty('--gs', '0'); $('dead').classList.remove('go'); };
  // ---- kill-cam of the round-deciding kill ----
  let killcam: KillCam | null = null;
  const endKillcam = () => { killcam = null; r.zoom = 0; document.body.classList.remove('killcam'); $('kc').style.display = 'none'; };
  net.onRoundEnd = (k, tick) => {
    endDeath(); stopDeploy();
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
        const head = !!(e.c & 1), stacks = hitStacks(e.c), harden = !!(e.c & HIT_HARDEN);
        { const sh = killcam?.view().find(q => q.id === e.a); r.hitPuff(e.b, head, sh, stacks, harden); }
        if (killcam && e.a === killcam.killer && stacks) { hitMark(harden ? 'show lock' : head ? 'show head' : 'show'); sfxFoamHit(stacks, head); if (harden && head) headshotFx(); if (harden) sfxHarden(4, 0); }
      },
      finalKill: (e) => { sfxExplode(3, 0, true); killNote(e.c ? '헤드샷 경화 · 결정타 폭파!' : '결정타 폭파!', 'streak'); const f = $('kcflash'); f.className = ''; void f.offsetWidth; f.className = 'show'; },
    });
    document.body.classList.add('killcam'); sfxWhoosh();
    $('kc').style.display = 'block';
    const rc = (id: number) => (net.roster.get(id)?.team ?? -1) === net.myTeam ? 'b' : 'r';
    $('kcname').innerHTML = `<b class="${rc(k.a)}">${esc(nameOf(k.a))}</b> → <span class="${rc(k.b)}">${esc(nameOf(k.b))}</span>`;
    $('kcteam').textContent = kt === net.myTeam ? '아군 승리 결정타' : '상대 팀 승리 결정타';
  };
  addEventListener('keydown', (e) => { if (killcam && (e.code === 'Space' || e.code === 'Escape')) endKillcam(); });
  $('kcskip').addEventListener('pointerdown', (e) => { e.stopPropagation(); endKillcam(); });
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
  };
  // ---- my own foam: gauge, speed, screen-edge foam, hardening/immobilized ring, break-out prompt ----
  const foamEdge = (wet: boolean) => { // procedural foam crust around the screen edges
    const c = document.createElement('canvas'); c.width = 640; c.height = 360; const g = c.getContext('2d')!;
    let seed = wet ? 11 : 29; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = wet ? 140 : 260;
    for (let i = 0; i < n; i++) {
      const side = rnd(); let x: number, y: number;
      if (side < 0.3) { x = rnd() * 640; y = rnd() < 0.5 ? rnd() * (wet ? 40 : 90) : 360 - rnd() * (wet ? 40 : 90); }
      else { x = rnd() < 0.5 ? rnd() * (wet ? 60 : 150) : 640 - rnd() * (wet ? 60 : 150); y = rnd() * 360; }
      const rad = (wet ? 10 : 16) + rnd() * (wet ? 26 : 38);
      const gr = g.createRadialGradient(x - rad * 0.3, y - rad * 0.3, rad * 0.1, x, y, rad);
      if (wet) { gr.addColorStop(0, 'rgba(255,248,190,.95)'); gr.addColorStop(0.6, 'rgba(255,210,31,.9)'); gr.addColorStop(1, 'rgba(200,140,0,0)'); }
      else { gr.addColorStop(0, 'rgba(214,180,255,1)'); gr.addColorStop(0.7, 'rgba(138,61,255,1)'); gr.addColorStop(1, 'rgba(70,20,140,0)'); }
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
    }
    if (!wet) { // cracks
      g.strokeStyle = 'rgba(40,10,80,.6)'; g.lineWidth = 1.5;
      for (let i = 0; i < 26; i++) { let x = rnd() < 0.5 ? rnd() * 120 : 640 - rnd() * 120, y = rnd() * 360; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; g.lineTo(x, y); } g.stroke(); }
    }
    return `url(${c.toDataURL()})`;
  };
  $('foamwet').style.backgroundImage = foamEdge(true); $('foamhard').style.backgroundImage = foamEdge(false);
  $('fkeyb').textContent = input.isTouch ? '점프' : 'SPACE';
  if (input.isTouch) $('dronekeys').textContent = '사격 버튼: 적/잔해 고정 · 조이스틱 전진만 해도 목표로 돌진';
  const pipEls = [...document.querySelectorAll('#fpips i')] as HTMLElement[];
  const prevF = { foam: 0, hard: 0, frozen: 0, ready: false, key: '' };
  const selfFoamHud = (dt: number) => {
    void dt;
    const st = net.pred, live = alive0() && !killcam && !st.drone;
    const foam = live ? st.foam : 0, hard = live ? st.hard : 0, frozen = live ? st.frozen : 0, ready = live && breakReady(st);
    // transitions (prediction: break-out shows the instant you press jump)
    if (live) {
      if (foam > prevF.foam) for (let i = prevF.foam; i < foam; i++) { const el = pipEls[i]; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
      if (hard > 0 && prevF.hard === 0 && !prevF.frozen) sfxHarden(0, 0);
      if (frozen > 0 && !prevF.frozen) { const f = $('foamflash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
      if (ready && !prevF.ready) sfxBreakReady();
      if (prevF.frozen > 0 && frozen === 0) { sfxBreak(0, 0); const h = $('foamhard'); h.classList.remove('burst', 'ready'); void h.offsetWidth; h.classList.add('burst'); const f = $('foamflash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
    }
    const broke = prevF.frozen > 0 && frozen === 0 && live;
    prevF.foam = foam; prevF.hard = hard; prevF.frozen = frozen; prevF.ready = ready;
    const set = frozen ? 1 : hard ? 1 - hard / HARDEN_TICKS : 0;
    r.selfFoam.stacks = foam; r.selfFoam.set = set; r.selfFoam.frozen = frozen > 0;
    const key = `${foam}|${hard > 0}|${frozen > 0}|${ready}`;
    if (key !== prevF.key) {
      prevF.key = key;
      pipEls.forEach((p, i) => p.classList.toggle('on', i < foam));
      $('foambox').className = frozen ? 'frozen' : hard ? 'hard' : '';
      const spd = frozen ? 0 : Math.round(100 - 10 * foam);
      $('fspdv').textContent = String(spd); $('fspd').className = frozen ? 'stop' : foam ? 'slow' : '';
      $('freeze').className = frozen ? (ready ? 'ready' : '') : 'hardening';
      document.body.classList.toggle('frozenready', ready);
      $('foamhard').classList.toggle('ready', ready);
    }
    $('foamwet').style.opacity = String(frozen || hard ? 0 : Math.min(0.75, foam * 0.15));
    const fh = $('foamhard');
    if (!broke && !fh.classList.contains('burst')) fh.style.opacity = String(frozen ? 1 : hard ? set * 0.9 : 0);
    if (fh.classList.contains('burst') && (frozen || hard)) fh.classList.remove('burst');
    if (fh.classList.contains('burst') && fh.getAnimations().length === 0) { fh.classList.remove('burst'); fh.style.opacity = '0'; }
    // centre ring: fills while the foam sets (1s), then fills again over the 5s you must hold out; full + key prompt = break out now
    const fr = $('freeze');
    if (hard || frozen) {
      fr.style.display = 'block';
      const sub = Math.max(0, acc) / TICK_MS;
      const k = hard ? 1 - (hard - sub) / HARDEN_TICKS : ready ? 1 : Math.min(1, (frozen + sub) / BREAK_TICKS);
      ($('frfg') as unknown as SVGElement).style.strokeDashoffset = String(439.8 * (1 - Math.max(0, Math.min(1, k))));
      $('ficon').textContent = hard ? '🔒' : ready ? '' : ((BREAK_TICKS - frozen) * TICK_MS / 1000).toFixed(1);
    } else fr.style.display = 'none';
    ($('lowhp') as HTMLElement).style.opacity = frozen && !ready ? '0.28' : '0';
  };
  let remotesNow = new Map<number, any>();
  net.onRemoteFire = (id) => {
    hitPred.remoteFired(id);
    const p = remotesNow.get(id); if (!p) return;
    r.remoteShot(p);
    const me = net.pred, dx = p.x - me.x, dz = p.z - me.z;
    const rel = Math.atan2(-dx, -dz) - input.yaw;
    sfxShot(Math.hypot(dx, dz), -Math.sin(rel));
    // enemy bullet passing close to my head: whiz
    if (p.team !== net.myTeam && alive0()) {
      const o = [p.x, p.y + EYE_HEIGHT, p.z], d = aimDir(p.yaw, p.pitch), h = [me.x - o[0], me.y + EYE_HEIGHT - o[1], me.z - o[2]];
      const t = h[0] * d[0] + h[1] * d[1] + h[2] * d[2];
      if (t > 2) { const miss = Math.hypot(h[0] - d[0] * t, h[1] - d[1] * t, h[2] - d[2] * t); if (miss < 1.6 && miss > 0.25 && raycastMap(o, d, t) >= t) sfxWhiz(-Math.sin(rel)); }
    }
  };
  // remote footsteps (positioned), respawn, round result sounds
  const stepMem = new Map<number, { x: number; z: number; acc: number }>(); let driveYaw = 0, driveTurning = false, driveClackAt = 0;
  const remoteSteps = (list: { id: number; x: number; y: number; z: number; alive: boolean; drone: boolean }[]) => {
    const me = net.pred;
    // rotor buzz: my own drone, or the nearest one around me (you hear an incoming drone before you see it)
    { let lv = 0, pan = 0, sp = 0;
      if (alive0() && net.pred.drone && !killcam) { lv = net.pred.frozen ? 0.3 : 0.55; sp = Math.hypot(net.pred.vx, net.pred.vy, net.pred.vz); }
      else for (const q of list) { if (!q.alive || !q.drone) continue; const dx = q.x - me.x, dz = q.z - me.z, d = Math.hypot(dx, q.y - me.y, dz); const l = Math.max(0, 1 - d / 28); if (l > lv) { lv = l; pan = -Math.sin(Math.atan2(-dx, -dz) - input.yaw); sp = 11; } }
      droneHum(paused ? 0 : lv, pan, sp); }
    { // my robot's drive train: servos/gears hum while walking or turning on foot
      const pr = net.pred, hs = Math.hypot(pr.vx, pr.vz), on = alive0() && !pr.drone && !killcam && !paused && pr.frozen === 0 && pr.build === 0;
      let dy = input.yaw - driveYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); driveYaw = input.yaw;
      const turn = Math.min(1, Math.abs(dy) * 25), mv = pr.onGround ? Math.min(1, hs / MOVE_SPEED) : 0.3 * Math.min(1, hs / MOVE_SPEED);
      driveHum(on && mv < 0.3 ? turn : on ? turn * 0.4 : 0, turn);
      const turning = on && turn > 0.5; if (turning !== driveTurning && on && performance.now() - driveClackAt > 350) { sfxArmorShift(turning ? 1 : 0.7); driveClackAt = performance.now(); } driveTurning = turning; } // walking is voiced by the per-step gear whine
    for (const q of list) {
      if (q.drone) continue;
      const m = stepMem.get(q.id); if (!m) { stepMem.set(q.id, { x: q.x, z: q.z, acc: 0 }); continue; }
      const mv = Math.hypot(q.x - m.x, q.z - m.z); m.x = q.x; m.z = q.z;
      if (!q.alive || mv > 1) continue;
      m.acc += mv; if (m.acc > 2.3) { m.acc = 0; const dx = q.x - me.x, dz = q.z - me.z; sfxStepAt(Math.hypot(dx, dz), -Math.sin(Math.atan2(-dx, -dz) - input.yaw)); }
    }
  };
  net.onMap = (id) => r.setMap(id);
  net.onRespawn = (yaw) => {
    input.yaw = yaw; input.pitch = 0; prefSent = false;
    if (dep.active) { // touchdown: control is back this very frame
      if (!net.pred.drone) { tpK = 1; landTp = LAND_TP_MS; } // the landing was shown from behind the shoulder: hold it, then go to the chosen view
      stopDeploy();
      if (net.pred.drone) sfxDroneLaunch(); else if (!landed) { sfxDeploy('land'); r.landDust(net.pred.x, net.pred.y, net.pred.z); }
      landed = false;
    } else if (started) { if (net.pred.drone) sfxDroneLaunch(); else sfxRespawn(); }
    started = true;
  };
  net.onThrow = () => sfxThrow();
  net.onNadeBurst = (x, y, z, mine) => { r.nadeBurst(x, y, z); const me = net.pred, dx = x - me.x, dz = z - me.z; sfxNadeBurst(mine ? Math.min(6, Math.hypot(dx, dz)) : Math.hypot(dx, dz), -Math.sin(Math.atan2(-dx, -dz) - input.yaw)); };
  let started = false, lastWinner = 0, hbT = 0, wasGround = true, lastVy = 0, wantScopePrev = false;
  let lastReload = 0, stepAcc = 0, wasEmptyClick = 0;

  let acc = 0, last = performance.now();
  let fpsFrames = 0, fpsT = last, fps = 0;
  let hudT = 0, raisedAt = -1e9, prCeil = Math.min(devicePixelRatio, input.isTouch ? 1.5 : 2);
  // frame pacing: last 240 frame intervals (p50/p99 on the stats line) and a 2 s window of missed refreshes
  const ftRing = new Float32Array(240), ftSort = new Float32Array(240); let ftN = 0, ftP50 = 0, ftP99 = 0;
  const pace = { t: 0, n: 0, miss: 0, skip: 1500, good: 0 };

  let loading = true; const loadDts: number[] = []; // start-up loading screen up: no input reaches the game
  const alive0 = () => net.self?.alive !== false;
  const assist = input.isTouch ? new AimAssist().forTouch() : new AimAssist(); // touch: wider pick-up cone (user request)
  // third-person blend (0 = eye .. 1 = behind the shoulder) and the short third-person hold after a drop-in landing
  let tpK = settings.view === 'tp' ? 1 : 0, landTp = 0; const LAND_TP_MS = 650;
  let prevReload = 0;
  /** one simulation tick of local input: predict, send, and play the immediate feedback */
  const doTick = () => {
      if (paused && local) return; // practice/range: simulation is paused too
      const fired = net.tickInput(killcam || paused || loading ? 0 : input.buttons(), input.yaw, input.pitch);
      if (fired) {
        const dist = r.localShot({ x: net.pred.x, y: net.pred.y + EYE_HEIGHT, z: net.pred.z }, input.yaw, input.pitch);
        sfxShot(0, 0.15); sfxImpact(dist); rs.shots++; if (range) rangeStats();
        const hp = hitPred.predict(); // instant hit feedback (server confirms later)
        if (hp) myHitFx({ type: EV_HIT, a: net.id, b: hp.victim, c: hp.c });
      }
      // jump / land
      const g = net.pred.onGround;
      if (wasGround && !g && net.pred.vy > 1 && alive0() && !net.pred.drone) sfxJump();
      if (!wasGround && g && alive0() && !net.pred.drone) sfxLand(Math.min(1, -lastVy / 12));
      wasGround = g; lastVy = net.pred.vy;
      const rl = net.pred.reload;
      if (rl === RELOAD_TICKS - 1 && lastReload !== rl) sfxReload();
      if (rl === 0 && net.pred.ammo === 0 && (input.buttons() & BTN.FIRE) && performance.now() - wasEmptyClick > 300) { sfxEmpty(); wasEmptyClick = performance.now(); }
      lastReload = rl;
      // footsteps
      const hs = Math.hypot(net.pred.vx, net.pred.vz);
      if (net.pred.onGround && hs > 2 && alive0() && !net.pred.drone) { stepAcc += hs * TICK_MS / 1000; if (stepAcc > 2.3) { stepAcc = 0; sfxStep(); } }
  };
  /** Click-to-shot latency: on a fresh trigger press, run the next tick right away instead of waiting for the
   *  next frame/tick boundary. The tick is borrowed from the future (acc goes negative), so the input rate stays 60/s. */
  // ---- drone target lock: fire picks the enemy robot nearest the crosshair; then just fly forward, the drone homes in ----
  // lock keys: 'r<id>' = enemy robot, 's<id>' = wreck (homing onto a wreck lands the drone on it -> robot rebuild)
  let lockId = ''; const lockVel = { id: '', x: 0, z: 0, vx: 0, vz: 0 };
  type LockT = { key: string; x: number; y: number; z: number; ay: number; name: string; scrap: boolean };
  const lockTarget = (key: string): LockT | undefined => {
    if (!key) return undefined; const id = +key.slice(1);
    if (key[0] === 's') { const c = net.scraps.find(q => q.id === id); return c ? { key, x: c.x, y: c.y, z: c.z, ay: 0.3, name: '♻ 잔해', scrap: true } : undefined; }
    const q = remotesNow.get(id); return q && q.alive && !q.drone && q.team !== net.myTeam ? { key, x: q.x, y: q.y, z: q.z, ay: 1.0, name: nameOf(id), scrap: false } : undefined;
  };
  const lockCands = () => {
    const pr = net.pred, ex = pr.x, ey = pr.y + DRONE_EYE, ez = pr.z; const out: { key: string; ang: number }[] = [];
    const keys: string[] = []; for (const q of remotesNow.values()) keys.push('r' + q.id); for (const c of net.scraps) keys.push('s' + c.id);
    for (const key of keys) {
      const t = lockTarget(key); if (!t) continue;
      const tx = t.x - ex, ty = t.y + t.ay - ey, tz = t.z - ez, d = Math.hypot(tx, ty, tz); if (d < 0.5 || d > 60) continue;
      let dy = Math.atan2(-tx, -tz) - input.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const ang = Math.hypot(dy * Math.cos(input.pitch), Math.atan2(ty, Math.hypot(tx, tz)) - input.pitch) * 180 / Math.PI;
      if (ang > 25) continue;
      if (raycastMap([ex, ey, ez], [tx / d, ty / d, tz / d], d) < d - 0.4) continue; // must be in sight to lock
      out.push({ key, ang });
    }
    return out.sort((a, b) => a.ang - b.ang);
  };
  const toggleLock = () => {
    const c = lockCands().filter(q => q.key !== lockId);
    if (c.length) { lockId = c[0].key; sfxLock(true); } else if (lockId) { lockId = ''; sfxLock(false); }
  };
  input.onFirePress = () => {
    if (loading) return;
    if (alive0() && net.pred.drone && !net.pred.build && !net.pred.frozen && !paused && !killcam) { toggleLock(); return; }
    if (paused || killcam || !alive0() || net.pred.drone || net.pred.frozen > 0 || net.pred.fireCd > 0 || net.pred.reload > 0 || acc < 0) return;
    acc -= TICK_MS; doTick();
  };
  const frame = (vsync?: number) => {
    requestAnimationFrame(frame);
    // Step everything by the display's frame timestamp (when this frame's refresh began), not by when this callback
    // happened to run: callback start jitters by a millisecond or two, the refresh does not, so motion advances by
    // exactly one refresh per shown frame (even spacing = no micro-stutter).
    const now = vsync && vsync > last - 50 ? vsync : performance.now();
    const rawDt = now - last, dt = Math.max(0, Math.min(100, rawDt)); last = now;
    if (loading) { loadDts.push(rawDt); if (loadDts.length > 240) loadDts.shift(); input.keys.clear(); input.mouseFire = false; input.scope = false; }
    local?.pump();
    input.frame(dt);
    net.update(dt);
    const remotes = net.remotes();
    remotesNow.clear(); for (const q of remotes) remotesNow.set(q.id, q);
    hitPred.observe(remotes);

    document.body.classList.toggle('firing', !paused && !killcam && alive0() && !net.pred.drone && !!(input.buttons() & BTN.FIRE));
    // fire-held aim assist (tracks the enemy nearest the crosshair)
    remoteSteps(remotes);
    r.setScraps(net.scraps, dt); r.setNades(net.nades);
    { // grenade aim: the exact arc the throw will take from here (shared simulation), and where it bursts
      const pr = net.pred;
      const aiming = nadeHeld && alive0() && !killcam && !paused && !pr.drone && pr.frozen === 0 && pr.nades > 0 && !document.body.classList.contains('deploying');
      document.body.classList.toggle('nadeaim', aiming);
      if (aiming) {
        const g = throwNade(pr, input.yaw, input.pitch, NADE_FUSE), pts: number[] = [];
        for (let i = 0; i < NADE_FUSE; i++) { if (i % 2 === 0 && i >= 6) pts.push(g.x, g.y, g.z); if (stepNade(g)) break; } // first dots skipped: too close to the eye
        r.setNadePreview(pts, g, now); (window as any).__nadeAimEnd = { x: g.x, y: g.y, z: g.z };
      } else r.setNadePreview(null);
    }
    { const bl = alive0() && net.pred.build > 0 && !killcam, dr = alive0() && !!net.pred.drone && !killcam && !bl;
      document.body.classList.toggle('drone', dr); document.body.classList.toggle('dronedown', dr && net.pred.frozen > 0); document.body.classList.toggle('building', bl);
      if (bl) { const k = 1 - Math.max(0, net.pred.build - Math.max(0, acc) / TICK_MS) / BUILD_TICKS; ($('buildbar') as HTMLElement).style.width = `${(100 * k).toFixed(1)}%`; $('buildpct').textContent = `${Math.min(100, Math.round(100 * k))}%`; } }
    if (net.winner !== lastWinner) { if (!net.winner && lastWinner) r.quietDeaths(600); if (net.winner && !range) (net.winner - 1 === net.myTeam ? sfxWin : sfxLose)(); lastWinner = net.winner; }
    hbT -= dt; if (alive0() && !net.pred.drone && net.pred.frozen > 0 && !breakReady(net.pred) && hbT <= 0 && !killcam) { sfxLockedPulse(); hbT = 700; }
    if (settings.assist && !net.pred.drone && !paused && !killcam && alive0() && (input.buttons() & BTN.FIRE) && net.pred.reload === 0) {
      const sp = net.selfRenderPos(Math.max(0, acc) / TICK_MS);
      const a = assist.update(dt, sp, input.yaw, input.pitch, remotes.filter(q => q.team !== net.myTeam), r.tp ? r.camera.position : null); // third person: cone judged from the camera
      if (a) { input.yaw = a.yaw; input.pitch = a.pitch; }
    } else assist.reset();
    { // drone homing: while locked, the view (= flight direction) turns onto the target; flying forward alone reaches it
      const pr = net.pred, flying = alive0() && !!pr.drone && !pr.build && !pr.frozen && !killcam && !paused;
      const t = flying ? lockTarget(lockId) : undefined;
      if (!t) { if (lockId && flying) sfxLock(false); lockId = ''; }
      const lm = $('lockmark'), cm = $('lockcand');
      lm.classList.toggle('scrap', !!t?.scrap);
      if (t) {
        const sp = net.selfRenderPos(Math.max(0, acc) / TICK_MS), ex = sp.x, ey = sp.y + DRONE_EYE, ez = sp.z;
        // lead the target: aim where it will be when the drone arrives (its velocity from the last frames)
        const lv = lockVel; if (lv.id !== t.key) { lv.id = t.key; lv.x = t.x; lv.z = t.z; lv.vx = lv.vz = 0; }
        const fdt = Math.max(1, dt) / 1000; lv.vx += ((t.x - lv.x) / fdt - lv.vx) * Math.min(1, dt / 120); lv.vz += ((t.z - lv.z) / fdt - lv.vz) * Math.min(1, dt / 120); lv.x = t.x; lv.z = t.z;
        const d0 = Math.hypot(t.x - ex, t.y + t.ay - ey, t.z - ez), lead = t.scrap ? 0 : Math.min(1.2, d0 / 11);
        const tx = t.x + lv.vx * lead - ex, ty = t.y + t.ay - ey, tz = t.z + lv.vz * lead - ez;
        const wantYaw = Math.atan2(-tx, -tz); let wantPitch = Math.atan2(ty, Math.hypot(tx, tz));
        { // cover in the way (checked at the top and bottom of the drone): climb over it, then dive
          const d = Math.hypot(tx, ty, tz), dir = [tx / d, ty / d, tz / d];
          const blocked = d > 1.5 && (raycastMap([ex, ey, ez], dir, d) < d - 0.6 || raycastMap([ex, sp.y + 0.03, ez], [tx / d, (ty + DRONE_EYE - 0.03) / d, tz / d], d) < d - 0.6);
          if (blocked) wantPitch = Math.max(wantPitch, 0.65);
        }
        const k = 1 - Math.exp(-((input.buttons() & BTN.FWD) ? (d0 < 8 ? 16 : 10) : 4) * dt / 1000); // tighter in the final approach
        let dyw = wantYaw - input.yaw; dyw = Math.atan2(Math.sin(dyw), Math.cos(dyw));
        input.yaw += dyw * k; input.pitch = Math.max(-1.5, Math.min(1.5, input.pitch + (wantPitch - input.pitch) * k));
        if (input.yaw > Math.PI) input.yaw -= 2 * Math.PI; else if (input.yaw < -Math.PI) input.yaw += 2 * Math.PI;
        const sc = r.project(t.x, t.y + t.ay + (t.scrap ? 0.3 : 0), t.z);
        lm.style.display = sc.behind ? 'none' : 'block'; if (!sc.behind) { lm.style.left = sc.x + 'px'; lm.style.top = sc.y + 'px'; }
        $('lockname').textContent = `${t.name} · ${Math.hypot(tx, ty, tz).toFixed(0)}m${t.scrap ? ' · 전진하면 착지·재조립' : ''}`;
        cm.style.display = 'none';
      } else {
        lm.style.display = 'none';
        const c = flying ? lockCands()[0] : undefined, q = c ? lockTarget(c.key) : undefined;
        cm.classList.toggle('scrap', !!q?.scrap);
        const sc = q ? r.project(q.x, q.y + q.ay + (q.scrap ? 0.3 : 0), q.z) : null;
        cm.style.display = sc && !sc.behind ? 'block' : 'none'; if (sc && !sc.behind) { cm.style.left = sc.x + 'px'; cm.style.top = sc.y + 'px'; }
      }
    }
    { // drone: point out the nearest wreck (landing on it rebuilds a robot)
      const pr = net.pred, flying = alive0() && !!pr.drone && !pr.build && !pr.frozen && !killcam && !paused;
      const sm = $('scrapmark'); let best: { x: number; y: number; z: number } | null = null, bd = 40;
      if (flying && !lockId.startsWith('s')) for (const c of net.scraps) { const d = Math.hypot(c.x - pr.x, c.y - pr.y, c.z - pr.z); if (d < bd) { bd = d; best = c; } }
      const sc = best ? r.project(best.x, best.y + 0.6, best.z) : null;
      if (best && sc && !sc.behind) { sm.style.display = 'block'; sm.style.left = sc.x + 'px'; sm.style.top = sc.y + 'px'; $('scrapd').textContent = `${bd.toFixed(0)}m`; }
      else sm.style.display = 'none';
    }
    acc += dt;
    let ticks = 0;
    while (acc >= TICK_MS && ticks < 6) { acc -= TICK_MS; ticks++; doTick(); }
    if (acc > TICK_MS * 6) acc = 0;
    const alive = net.self?.alive !== false;
    const p = net.selfRenderPos(Math.max(0, acc) / TICK_MS);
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
        r.tp = false;
        r.render(dt * sp, { x: kv.x, y: kv.y + EYE_HEIGHT, z: kv.z }, kv.yaw, kv.pitch, true);
      }
    }
    if (!killcam) {
    // scope: smooth zoom; can't stay scoped while reloading or dead
      const wantScope = input.scope && alive && !net.pred.drone && net.pred.reload === 0 && !paused;
      if (wantScope !== wantScopePrev) { sfxScope(wantScope); wantScopePrev = wantScope; }
      r.zoom += ((wantScope ? 1 : 0) - r.zoom) * Math.min(1, dt / 70);
      if (r.zoom < 0.002) r.zoom = 0;
      const fovNow = r.baseFov + (r.scopeFov - r.baseFov) * r.zoom;
      input.zoomScale = Math.tan(fovNow * Math.PI / 360) / Math.tan(r.baseFov * Math.PI / 360) * (1 + (settings.scopeSens - 1) * r.zoom); // same feel at any zoom, times the scope multiplier
      $('scope').style.opacity = String(Math.max(0, (r.zoom - 0.6) / 0.4));
      $('cross').style.opacity = $('cdot').style.opacity = r.zoom > 0.6 ? '0' : '1';
      if (!alive || net.pred.reload > 0) { $('scopebtn').classList.remove('on'); if (input.isTouch) input.scope = false; }
      r.view.speed = Math.hypot(net.pred.vx, net.pred.vz); r.view.onGround = net.pred.onGround;
      r.view.reloadFrac = net.pred.reload > 0 ? 1 - net.pred.reload / RELOAD_TICKS : 0;
      r.setSleeves(true);
      if (death && alive) endDeath();
      { // drop-in: from the carrier bay to the landing spot (first-person view at the spawn on the last frame)
        const sf = net.self;
        // after the robot/drone choice window; the landing spot arrives a few seconds in (inside the closed bay)
        const want = settings.deploy && !range && !alive && !!sf && sf.choice === 0 && sf.respawn > 0 && !net.winner;
        const SP = TEAM_SPAWNS[net.myTeam] ?? TEAM_SPAWNS[0];
        const spot = (drone: boolean) => { const s = sf && sf.spawn > 0 ? SP[sf.spawn - 1] : null; return s ? [s[0], drone ? Math.max(s[1], 0) + DRONE_SPAWN_Y : s[1], s[2]] : null; };
        if (want && !dep.active) {
          const drone = sf!.asDrone, s = spot(drone), prov = SP[2];
          const lead = drone ? DEPLOY_DRONE_TICKS : DEPLOY_TICKS;
          dep.start(s ? s[0] : prov[0], s ? s[1] : drone ? DRONE_SPAWN_Y : 0, s ? s[2] : prov[2], net.myTeam === 0 ? -Math.PI / 2 : Math.PI / 2, drone, (lead - sf!.respawn) * TICK_MS / 1000, !!s);
          endDeath(); document.body.classList.add('deploying'); cineKey = ''; landed = false;
        } else if (dep.active && !want) stopDeploy();
        if (dep.active) { const s = spot(sf!.asDrone); if (s) dep.setSpot(s[0], s[1], s[2]); }
      }
      if (dep.active) {
        { // captions: phase, assembly %, system check lines, countdown
          const h = dep.hud(), key = `${h.cap}|${h.sub}|${h.lines.length}|${h.count}|${mapId}`;
          if (key !== cineKey) {
            cineKey = key; $('cinecap').textContent = h.cap; $('cinesub').textContent = h.sub;
            const cm = currentMap(); // which arena this drop goes into
            $('cinelines').innerHTML = `<div>작전 지역 · ${esc(cm.name)} (${cm.sub})</div>` + h.lines.map(l => `<div>${esc(l)}</div>`).join('');
            const c = $('cinecount'); c.textContent = h.count; c.classList.remove('pop'); if (h.count) { void c.offsetWidth; c.classList.add('pop'); }
          }
        }
        const pose = dep.update(dt);
        r.updatePlayers(remotes, net.myTeam, dt);
        updateHurt(dt);
        r.tp = false;
        r.render(dt, pose, pose.yaw, pose.pitch, false, pose.roll);
      } else if (death) {
        death.t += dt;
        const T = death.t / 1000;
        const slow = T < 1.3 ? 0.3 : Math.min(1, 0.3 + (T - 1.3) * 1.2); // slow motion, then back to normal
        const gs = Math.min(1, T / 0.45); canvasEl.style.setProperty('--gs', gs.toFixed(3));
        const self = { id: net.id, team: net.myTeam, x: death.x, y: death.y, z: death.z, yaw: death.yaw, pitch: 0, alive: false, foam: 0, ft: 0, drone: false, build: 0 };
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
        r.tp = false;
        r.render(dt * slow, cam, input.yaw + dyw * blend, input.pitch + (lookPitch - input.pitch) * blend, false);
      } else {
        // eye: drone camera; while rebuilding it rides the build head up to the new robot's eye height
        const bk = net.pred.build > 0 ? 1 - net.pred.build / BUILD_TICKS : 0;
        const eyeH = net.pred.build > 0 ? DRONE_EYE + (EYE_HEIGHT - DRONE_EYE) * bk : net.pred.drone ? DRONE_EYE : EYE_HEIGHT;
        const eye = { x: p.x, y: p.y + eyeH, z: p.z };
        // third person (robot only; scoping pulls the camera back into the eye). Picture only: aim, shots and hits stay on the eye ray.
        const robotUp = alive && !net.pred.drone && net.pred.build === 0;
        landTp = Math.max(0, landTp - dt);
        const tpWant = robotUp && (settings.view === 'tp' || landTp > 0) ? 1 - r.zoom : 0;
        tpK = robotUp ? tpK + (tpWant - tpK) * Math.min(1, dt / 90) : 0;
        if (tpK < 0.002) tpK = 0;
        const cam = tpK > 0 ? tpCam(eye, input.yaw, input.pitch, tpK) : eye;
        r.tp = Math.hypot(cam.x - eye.x, cam.y - eye.y, cam.z - eye.z) > 0.8; // far enough back to see my robot instead of the gun
        r.selfId = net.id;
        if (r.tp) {
          const pr = net.pred;
          r.updatePlayers([...remotes, { id: net.id, team: net.myTeam, x: p.x, y: p.y, z: p.z, yaw: input.yaw, pitch: input.pitch, alive: true,
            foam: pr.foam | (pr.hard > 0 ? PF_HARD : 0) | (pr.frozen > 0 ? PF_FROZEN : 0) | (breakReady(pr) ? PF_READY : 0),
            ft: pr.hard > 0 ? pr.hard : pr.frozen > 0 ? Math.min(255, Math.ceil(pr.frozen / 2)) : 0, drone: false, build: 0 }], net.myTeam, dt);
        } else r.updatePlayers(remotes, net.myTeam, dt);
        updateHurt(dt);
        r.render(dt, cam, input.yaw, input.pitch, alive && !net.pred.drone && !r.tp);
      }

    }
    // hit-zone ring: exactly the on-screen size of the widened hit area (AIM_PAD) at the distance the crosshair points to
    {
      const hz = $('hz');
      if (killcam || !alive0() || net.pred.drone) hz.style.display = 'none';
      else {
        const p = net.pred, o = [p.x, p.y + EYE_HEIGHT, p.z], d = aimDir(input.yaw, input.pitch);
        let t = raycastMap(o, d, WEAPON_RANGE); let aimed: (typeof remotes)[number] | null = null;
        for (const q of remotes) if (q.alive && q.team !== net.myTeam) { const h = rayPlayer(o, d, q.x, q.y, q.z, AIM_PAD, q.drone); if (h && h.t < t) { t = h.t; aimed = q; } }
        // aiming at a set (immobilized) enemy: crosshair turns into a pulsing orange detonate mark; still-setting foam: pale (wait)
        const cs = aimed && (aimed.foam & PF_FROZEN) ? 'det' : aimed && (aimed.foam & PF_HARD) ? 'hold' : '';
        if (cs !== crossState) { crossState = cs; $('cross').className = cs; }
        // third person: the reticle sits where the eye ray (the real shot) lands, seen from the shoulder camera
        let camD = t, off = '';
        if (r.tp) {
          const hx = o[0] + d[0] * t, hy = o[1] + d[1] * t, hz3 = o[2] + d[2] * t, cp = r.camera.position, sc = r.project(hx, hy, hz3);
          camD = Math.hypot(hx - cp.x, hy - cp.y, hz3 - cp.z);
          if (!sc.behind) off = `translate(${(sc.x - innerWidth / 2).toFixed(1)}px,${(sc.y - innerHeight / 2).toFixed(1)}px)`;
        }
        if (off !== reticleOff) { reticleOff = off; hz.style.transform = $('cross').style.transform = $('cdot').style.transform = off; }
        const rad = AIM_PAD / (Math.max(0.5, camD) * Math.tan(r.camera.fov * Math.PI / 360)) * (innerHeight / 2);
        const size = Math.max(4, rad * 2);
        const key = Math.round(size * 2);
        if (key !== hzKey) { hzKey = key; hz.style.width = hz.style.height = size + 'px'; hz.style.margin = (-size / 2) + 'px 0 0 ' + (-size / 2) + 'px'; $('cross').style.setProperty('--g', Math.max(3, size / 2 - 2) + 'px'); }
        hz.style.display = '';
      }
    }
    selfFoamHud(dt);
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
      if (prevReload > 0 && rl === 0 && alive0() && net.pred.ammo > 0) { const d = $('rldone'); d.className = ''; void d.offsetWidth; d.className = 'show'; sfxReloadDone(); }
      prevReload = rl;
    }
    // fps + frame pacing
    fpsFrames++; ftRing[ftN++ % 240] = dt;
    if (!paused && rawDt < 1000) refreshSample(rawDt); // a faster display shows up here too (e.g. window moved to a 144 Hz screen)
    if (now - fpsT >= 500) {
      fps = fpsFrames * 1000 / (now - fpsT); fpsFrames = 0; fpsT = now;
      const n = Math.min(ftN, 240); ftSort.set(ftRing); const a = ftSort.subarray(0, n).sort(); ftP50 = a[n >> 1] ?? 0; ftP99 = a[Math.floor(n * 0.99)] ?? 0;
    }
    // Frame-rate guard (always on): smoothness = every refresh gets a new frame. Judged on missed refreshes, not the
    // average (an average can look fine while every few frames slip to half rate, which reads as stutter).
    // >4% missed over 2 s: one step down (resolution > 1x, shadows, cheap surfaces, resolution to 0.6x).
    // Resolution goes back up only after 12 s with no misses, one small step at a time, and never again above a level
    // that missed within 10 s of being raised: no up/down oscillation (every resolution change is itself a hitch).
    {
      const budget = Math.max(refreshMs(), 1000 / (input.isTouch ? 60 : 144));
      if (paused || rawDt > 1000) { // paused, or the tab was hidden: not a frame-rate sample
        pace.t = pace.n = pace.miss = 0; pace.good = 0; }
      else if (pace.skip > 0) pace.skip -= dt; // right after a change: let the new level settle before judging it
      else {
        pace.t += dt; pace.n++; if (dt > budget * 1.5) pace.miss++;
        if (pace.t >= 2000) {
          const rate = pace.miss / pace.n; pace.t = pace.n = pace.miss = 0;
          if (rate > 0.04) {
            pace.good = 0; pace.skip = 1500;
            if (now - raisedAt < 10000) prCeil = Math.max(0.6, r.pixelRatio - 0.1); // that last step up was too much
            if (r.pixelRatio > 1) { r.setPixelRatio(Math.max(1, r.pixelRatio - 0.25)); onResize(); }
            else if (r.shadows) r.disableShadows();
            else if (r.worldPbr) r.cheapWorld(); // physically based surfaces -> the light mobile look (robots stay PBR)
            else if (r.pixelRatio > 0.6) { r.setPixelRatio(Math.max(0.6, r.pixelRatio - 0.1)); onResize(); }
            else { // already at the lightest level and still missing: the screen itself is slower than the estimate
              // (window moved to a slower monitor): re-learn the rate so quality can climb back instead of sitting at the bottom
              const n = Math.min(ftN, 240), q = Array.from(ftRing.subarray(0, n)).sort((x, y) => x - y)[Math.floor(n * 0.25)];
              if (q > refreshEst * 1.6) { refreshEst = q; rfIv.length = 0; }
            }
          } else if (rate < 0.005) pace.good += 2000; else pace.good = 0;
          if (pace.good >= 12000 && r.pixelRatio + 0.05 < prCeil) { pace.good = 0; pace.skip = 1500; r.setPixelRatio(Math.min(prCeil, r.pixelRatio + 0.1)); onResize(); raisedAt = now; }
        }
      }
    }

    hudT += dt;
    if (hudT > 100) {
      hudT = 0;
      const s = net.self;
      const pr = net.pred;
      $('ammo').innerHTML = pr.reload > 0 ? `<small>재장전</small>` : `${pr.ammo}<small> / ${MAG_SIZE}</small>`;
      ($('ammo') as HTMLElement).className = pr.ammo <= 5 && pr.reload === 0 ? 'low' : '';
      ($('reloadbar') as HTMLElement).style.width = pr.reload > 0 ? `${100 * (1 - pr.reload / RELOAD_TICKS)}%` : '0';
      const sc = net.scores.get(net.id);
      $('kd').textContent = sc ? `${sc.kills} 킬 / ${sc.deaths} 데스` : '';
      $('dead').style.display = s && !s.alive && !net.winner ? 'flex' : 'none';
      const mine = net.myTeam;
      // robots left per side = spare robots + robots still on the field
      const left = [0, 0]; for (const q of net.scores.values()) { if (q.team !== 0 && q.team !== 1) continue; left[q.team === mine ? 0 : 1] += q.lives + (q.alive ? (q.drone ? 0 : 1) : (q.out ? 0 : 1)); } // a dead robot with spares is already dropping in
      const scoreKey = `${net.score[mine]}:${net.score[1 - mine]}:${left[0]}:${left[1]}`;
      if (scoreKey !== lastScoreKey) { lastScoreKey = scoreKey; $('score').innerHTML = `<div class="t b num me">${net.score[mine]}</div><div class="mid"><b>${SCORE_TO_WIN}킬 또는 전멸</b><span>아군 · 상대</span><span class="spare">남은 기체 <b style="color:#5aa8ff">${left[0]}</b> : <b style="color:#ff6b61">${left[1]}</b></span></div><div class="t r num">${net.score[1 - mine]}</div>`; }
      { const me = net.scores.get(net.id); const n = me ? me.lives : LIVES; const key = `${n}|${me?.out}|${performance.now() - ((window as any).__spareNew ?? -1e9) < 1500}`;
        if ((window as any).__livesKey !== key) { (window as any).__livesKey = key;
          const fresh = performance.now() - ((window as any).__spareNew ?? -1e9) < 1500 && !me?.out, shown = Math.min(9, n);
          $('lives').innerHTML = me?.out ? '<span>예비 기체 0 · 드론 출격 중</span>'
            : `${'<i></i>'.repeat(Math.max(0, shown - (fresh ? 1 : 0)))}${fresh && shown ? '<i class="new"></i>' : ''}${n < LIVES ? '<i class="x"></i>'.repeat(LIVES - n) : ''}<span>예비 기체 <b>${n}</b></span>${fresh ? '<em class="plus">+1</em>' : ''}`; } }
      { const k = `${pr.nades}`; if ((window as any).__nadeKey !== k) { (window as any).__nadeKey = k; $('nadeicons').innerHTML = '<i></i>'.repeat(pr.nades) + '<i class="x"></i>'.repeat(Math.max(0, NADES - pr.nades)); $('nadebtn').classList.toggle('empty', pr.nades === 0); } }
      if (net.winner && !killcam) { const won = net.winner - 1 === mine; const bn = $('banner'); bn.style.display = 'flex'; bn.className = won ? 'win' : 'lose'; const wiped = [...net.scores.values()].filter(q => q.team === (won ? 1 - mine : mine)).every(q => q.out);
        bn.innerHTML = `${won ? '승리' : '패배'}<div class="s">${wiped ? (won ? '상대 기체 전멸 · ' : '아군 기체 전멸 · ') : ''}아군 ${net.score[mine]} : ${net.score[1 - mine]} 상대 · ${(net.roundTimer / 60).toFixed(0)}초 후 새 라운드</div>`; }
      else $('banner').style.display = 'none';
      if (killcam) $('banner').style.display = 'none';
      if (s && !s.alive) {
        const me = net.scores.get(net.id), out = !!me?.out;
        const choosing = s.choice > 0;
        $('respline').innerHTML = choosing ? `출격 방식 선택 <span class="num">${(s.choice / 60).toFixed(1)}</span>초` : `${s.asDrone ? '드론 출격까지' : '리스폰까지'} <span class="num">${(s.respawn / 60).toFixed(1)}</span>초`;
        $('spareline').textContent = choosing ? '' : out ? '예비 기체가 없어 자폭 드론으로 출격합니다 · 잔해에 내려앉으면 로봇 재조립' : `예비 기체 ${me?.lives ?? 0}대 남음 · 잔해를 회수하면 +1`;
        $('dead').classList.toggle('outall', out);
        const ch = $('choice'); ch.style.display = choosing ? 'flex' : 'none';
        if (choosing && !prefSent) { prefSent = true; if (prefDrone && !s.asDrone && s.canRobot) { myPick = true; net.sendChoice(true); } }
        if (!choosing) prefSent = false;
        if (choosing) {
          if (myPick !== null && myPick !== s.asDrone && s.canRobot) { /* waiting for the server to confirm */ } else myPick = null;
          const pickDrone = myPick ?? s.asDrone;
          $('chrobot').className = `opt${!pickDrone ? ' on' : ''}${s.canRobot ? '' : ' off'}`; $('chdrone').className = `opt${pickDrone ? ' on' : ''}`;
          $('chrobotsub').textContent = s.canRobot ? `예비 기체 ${me?.lives ?? 0}대 · 강하 ${DEPLOY_TICKS / 60}초` : '예비 기체 없음';
          ($('chbar') as HTMLElement).style.width = `${(100 * s.choice / CHOICE_TICKS).toFixed(1)}%`;
        } else myPick = null;
      }
      const pingLabel = local ? `${net.rtt.toFixed(0)}ms (시뮬 ${preset})` : `${net.rtt.toFixed(0)}ms`;
      $('stats').textContent = `FPS ${fps.toFixed(0)} · 핑 ${pingLabel} ±${net.rttJitter.toFixed(0)} · 보간 ${(net.interpDelay * TICK_MS).toFixed(0)}ms · 예측보정 ${net.stats.corrections} · 프레임 ${ftP50.toFixed(1)}/${ftP99.toFixed(1)}ms · 해상도 ${r.pixelRatio.toFixed(1)}x${r.shadows ? '' : ' 그림자off'}${r.worldPbr ? '' : ' 경량'} · 화면 ${Math.round(1000 / refreshMs())}Hz${displayCapped() ? '(모니터·브라우저 한도)' : !input.isTouch && fps > 0 && fps < 0.8 * 1000 / refreshMs() ? ' 렌더부하' : ''}`;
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
  window.__aishot = { net, r, input, local, assist, dep }; (window as any).__ray = (o: number[], d: number[]) => raycastMap(o, d, 40);
  requestAnimationFrame(frame);

  // ---- start-up loading: frames steady at the target, connection settled, then play ----
  {
    const rep: Record<string, any> = {}; (window as any).__loadReport = rep;
    const until = async (cond: () => boolean, maxMs: number, tick?: () => void) => { const t = performance.now(); while (!cond()) { if (performance.now() - t > maxMs) return false; tick?.(); await sleep(50); } return true; };
    net.pingEvery = 150; // settle the ping estimate quickly
    loadUI.step('net', 'run', mode === 'online' ? '상대 찾는 중' : '연결 중');
    // first world state (online: after matchmaking, which has its own screen on top of this one)
    await until(() => net.connected && net.roster.size > 0 && net.syncSamples > 0, mode === 'online' ? 20000 : 4000);
    loadUI.bar(0.45);
    // frames: the real scene renders behind this screen; steady = ≤2% of the last 90 frames miss a refresh
    // (the automatic quality guard keeps working meanwhile, so a slow GPU gets its lighter level here, not in play)
    if (local && !range) local.pause(true); // practice: the world waits for us (bots don't start without the player)
    loadUI.step('frame', 'run', '측정 중');
    const budget = () => Math.max(refreshMs(), 1000 / (input.isTouch ? 60 : 144));
    const frameStat = () => { const a = loadDts.slice(-90); const miss = a.filter(d => d > budget() * 1.5).length / Math.max(1, a.length); const so = [...a].sort((x, y) => x - y); return { n: a.length, miss, p50: so[so.length >> 1] ?? 0 }; };
    loadDts.length = 0;
    const fOk = !loadFull || await until(() => { const f = frameStat(); return f.n >= 90 && f.miss <= 0.02; }, 6000, () => { const f = frameStat(); loadUI.bar(0.45 + 0.3 * Math.min(1, f.n / 90)); loadUI.step('frame', 'run', `${f.n ? (1000 / f.p50).toFixed(0) : '-'}fps 측정 중`); });
    { const f = frameStat(); rep.frame = { ok: fOk, fps: f.p50 ? 1000 / f.p50 : 0, miss: f.miss };
      loadUI.step('frame', fOk ? 'ok' : 'warn', `${f.p50 ? (1000 / f.p50).toFixed(0) : '-'}fps${fOk ? ' 안정' : ' · 시간 초과, 자동 품질 조정 계속'}`); }
    loadUI.bar(0.75);
    if (local && !range) { local.pause(false); net.resync(); }
    // connection: enough answered pings with a steady round trip, and the clock/jitter estimate filled
    // settled = the round-trip estimate stopped moving (≤10% change over the last 0.5 s) and its spread is moderate
    const p0 = net.pongs, hist: number[] = [];
    const nOk = !loadFull || await until(() => { hist.push(net.rtt); const prev = hist[hist.length - 11];
      return net.pongs - p0 >= 5 && net.syncSamples >= 30 && prev !== undefined && Math.abs(net.rtt - prev) <= Math.max(3, net.rtt * 0.1) && net.rttJitter <= Math.max(15, net.rtt * 0.5); }, 4000,
      () => loadUI.step('net', 'run', `핑 ${net.rtt.toFixed(0)}ms ±${net.rttJitter.toFixed(0)} · 동기화 ${Math.min(100, Math.round(100 * net.syncSamples / 30))}%`));
    rep.net = { ok: nOk, rtt: net.rtt, jitter: net.rttJitter, pongs: net.pongs - p0, sync: net.syncSamples };
    loadUI.step('net', nOk ? 'ok' : 'warn', `핑 ${net.rtt.toFixed(0)}ms ±${net.rttJitter.toFixed(0)}${nOk ? ' 안정' : ' · 불안정, 그대로 시작'}`);
    net.pingEvery = 1000;
    if (loadFull) { const left = LOAD_MIN_MS - (performance.now() - loadUI.t0); if (left > 0) { loadUI.bar(0.9); await sleep(left); } }
    loadUI.bar(1); $('ltip').textContent = '준비 완료 · 출격합니다';
    if (loadFull) await sleep(350);
    rep.ms = Math.round(performance.now() - loadUI.t0);
    loading = false; loadUI.hide(); $('ltip').textContent = '게임이 안정된 상태에서 시작되도록 준비하고 있어요';
    (window as any).__loaded = true;
  }
}

// ---------- menu ----------
($('name') as HTMLInputElement).value = localStorage.getItem('aishot.name') ?? '';
buildSettingsUI($('msens'), matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
// portrait/landscape switch for phones and tablets (menu corner, pause menu, and next to ⚙ in game)
if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) document.body.classList.add('tdev');
for (const id of ['orientm', 'orientp', 'orienth']) orientButton($(id));
// main screen has two choices: 전쟁 시작 (#play) and 설정; everything else lives in the settings view
let setOpen = false;
function showSettings(on: boolean, fromHistory = false) {
  if (setOpen === on) return; setOpen = on;
  $('menu').classList.toggle('settings', on);
  if (on) { $('setview').scrollTop = 0; if (!fromHistory) try { history.pushState({ aishotSet: 1 }, ''); } catch { /* file:// etc */ } }
  else if (!fromHistory && history.state?.aishotSet) history.back();
}
$('setbtn').onclick = () => showSettings(true);
$('setback').onclick = () => showSettings(false);
addEventListener('popstate', () => showSettings(false, true)); // Android back button closes settings
addEventListener('keydown', (e) => { if (e.code === 'Escape' && setOpen && $('menu').style.display !== 'none') showSettings(false); });
($('name') as HTMLInputElement).addEventListener('change', (e) => localStorage.setItem('aishot.name', (e.target as HTMLInputElement).value.trim()));
/** online server: ?server=..., the menu field, the last one used, or the page's own server */
function serverUrl(): string | null {
  const q = new URLSearchParams(location.search).get('server');
  let v = (q || ($('srv') as HTMLInputElement).value || '').trim();
  if (v) localStorage.setItem('aishot.server', v); else v = localStorage.getItem('aishot.server') || '';
  if (v) {
    if (!/^wss?:\/\//.test(v)) v = v.replace(/^http/, 'ws').replace(/^(?!ws)/, 'wss://');
    return /\/ws$/.test(v) ? v : v.replace(/\/$/, '') + '/ws';
  }
  if (window.AI_SHOT_WS) return window.AI_SHOT_WS;
  if (window.AI_SHOT_ONLINE) return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  return null;
}
($('srv') as HTMLInputElement).value = new URLSearchParams(location.search).get('server') || localStorage.getItem('aishot.server') || '';
let starting = false;
$('play').onclick = async () => {
  if (starting) return; starting = true; initAudio();
  const url = serverUrl();
  if (!url) { start('local', '온라인 서버가 연결되어 있지 않아 바로 봇전을 시작합니다'); return; }
  $('status').textContent = '서버에 연결 중...';
  try { const t = await wsTransport(url, 4000); start('online', '', t); }
  catch { start('local', '서버에 연결할 수 없어 봇전으로 시작합니다'); }
};
$('online').onclick = () => { if (!starting) { starting = true; start('local'); } };
// comic-style story intro: first visit only (skip any time); the menu's 스토리 button replays it; its last page starts the war
const story = () => showIntro($('intro'), { onFlip: () => { initAudio(); sfxUi('click'); }, onStart: () => { initAudio(); $('play').click(); } });
$('storybtn').onclick = story;
$('rangebtn').onclick = () => start('range');
// UI sounds for every button (menu, pause, range panel)
document.addEventListener('pointerdown', (e) => { const b = (e.target as HTMLElement).closest?.('button'); if (b) { initAudio(); sfxUi('click'); } }, true);
document.addEventListener('pointerover', (e) => { const b = (e.target as HTMLElement).closest?.('button'); if (b && (e as PointerEvent).pointerType === 'mouse') sfxUi('hover'); });
// came back from the pause menu's "shooting range" button: highlight it (audio and mouse lock need a click to start)
if (sessionStorage.getItem('aishot.next') === 'range') { sessionStorage.removeItem('aishot.next'); showSettings(true); $('rangebtn').classList.add('pulse'); }
else if (introWanted()) story();
if (window.AI_SHOT_ONLINE || window.AI_SHOT_WS) {
  void 0;
}
