import { EYE_HEIGHT, SCORE_TO_WIN, TICK_MS } from '../shared/constants';
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
import { EV_HIT, EV_KILL } from '../shared/protocol';
import { Game } from '../server/game';
import { ClientNet, Transport } from './net';
import { LinkSim, LinkParams } from './linksim';
import { InputState } from './input';
import { Renderer } from './render';

const $ = (id: string) => document.getElementById(id)!;
declare global { interface Window { AI_SHOT_ONLINE?: boolean; AI_SHOT_WS?: string; __aishot?: any; } }

const PRESETS: Record<string, LinkParams> = {
  '0': { latencyMs: 0, jitterMs: 0, lossPct: 0 },
  '40': { latencyMs: 20, jitterMs: 5, lossPct: 0 },
  '80': { latencyMs: 40, jitterMs: 10, lossPct: 0 },
  '120': { latencyMs: 60, jitterMs: 25, lossPct: 1 },
  '200': { latencyMs: 100, jitterMs: 40, lossPct: 2 },
};

// ---------- audio ----------
let actx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
function audio() {
  if (!actx) {
    try {
      actx = new AudioContext();
      noise = actx.createBuffer(1, actx.sampleRate * 0.12, actx.sampleRate);
      const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    } catch { /* no audio */ }
  }
  return actx;
}
function playShot(vol = 0.35) {
  const a = audio(); if (!a || !noise) return;
  const s = a.createBufferSource(); s.buffer = noise;
  const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200;
  const g = a.createGain(); g.gain.value = vol;
  s.connect(f).connect(g).connect(a.destination); s.start();
}
function playBlip(freq: number, vol = 0.2) {
  const a = audio(); if (!a) return;
  const o = a.createOscillator(); o.frequency.value = freq; o.type = 'square';
  const g = a.createGain(); g.gain.setValueAtTime(vol, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.08);
  o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.09);
}

// ---------- transports ----------
function localTransport(params: LinkParams) {
  const now = () => performance.now();
  const game = new Game(now);
  let pid = -1;
  const t: Transport = { send: (b) => up.send(b), onMessage: null, close() { clearInterval(h); } };
  const down = new LinkSim(params, now, (b) => t.onMessage?.(b));
  const up = new LinkSim(params, now, (b) => game.onMessage(pid, b));
  pid = game.addPlayer('나', false, (b) => down.send(b), 0);
  game.fillBots(); // 5v5: me + 4 AI teammates vs 5 AI enemies
  let next = now();
  const h = setInterval(() => {
    const n = now();
    up.pump();
    let k = 0;
    while (n >= next && k++ < 5) { game.step(); next += TICK_MS; }
    if (n - next > 200) next = n;
    down.pump();
  }, 2);
  return { t, game, pump: () => { up.pump(); down.pump(); }, setParams: (p: LinkParams) => { up.params = p; down.params = p; } };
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
  audio()?.resume();
  $('menu').style.display = 'none';
  $('hud').style.display = 'block';
  const canvas = $('c') as HTMLCanvasElement;
  const input = new InputState(canvas, { joyBase: $('joy'), joyKnob: $('knob'), fireBtn: $('fire'), jumpBtn: $('jump'), touchLayer: $('touch') });
  if (input.isTouch) document.body.classList.add('touch');
  const r = new Renderer(canvas, input.isTouch);
  const onResize = () => r.resize(innerWidth, innerHeight);
  addEventListener('resize', onResize); onResize();

  let local: ReturnType<typeof localTransport> | null = null;
  let transport: Transport;
  const preset = ($('ping') as HTMLSelectElement).value;
  if (mode === 'local') { local = localTransport(PRESETS[preset]); transport = local.t; }
  else {
    const url = window.AI_SHOT_WS || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    transport = await wsTransport(url);
  }
  const net = new ClientNet(transport, () => performance.now(), name);
  if (input.isTouch && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});

  const nameOf = (id: number) => id === net.id ? '나' : (net.roster.get(id)?.name ?? `#${id}`);
  const feed = $('feed');
  net.onEvent = (e) => {
    if (e.type === EV_HIT) {
      if (e.a === net.id) { const hm = $('hitmark'); hm.className = e.c ? 'show head' : 'show'; void hm.offsetWidth; playBlip(e.c ? 1400 : 900, 0.12); setTimeout(() => (hm.className = ''), 120); }
      if (e.b === net.id) { const v = $('dmg'); v.style.opacity = '0.55'; setTimeout(() => (v.style.opacity = '0'), 150); }
    } else if (e.type === EV_KILL) {
      const div = document.createElement('div');
      const tc = (id: number) => (net.roster.get(id)?.team ?? 0) === 0 ? 'r' : 'b';
      div.innerHTML = `<b class="${tc(e.a)}">${esc(nameOf(e.a))}</b> ${e.c ? '◎' : '→'} <span class="${tc(e.b)}">${esc(nameOf(e.b))}</span>`;
      if (e.a === net.id) div.className = 'mine';
      feed.prepend(div); setTimeout(() => div.remove(), 5000);
      while (feed.children.length > 5) feed.lastChild!.remove();
    }
  };
  net.onRespawn = (yaw) => { input.yaw = yaw; input.pitch = 0; };
  let remotesNow = new Map<number, any>();
  net.onRemoteFire = (id) => { const p = remotesNow.get(id); if (p) { r.remoteShot(p); playShot(0.12); } };

  let acc = 0, last = performance.now();
  let fpsFrames = 0, fpsT = last, fps = 0, frameAvg = 16;
  let hudT = 0, lowT = 0, highT = 0;

  const frame = () => {
    requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min(100, now - last); last = now;
    local?.pump();
    input.frame(dt);
    net.update(dt);
    const remotes = net.remotes();
    remotesNow = new Map(remotes.map(p => [p.id, p]));

    acc += dt;
    let ticks = 0;
    while (acc >= TICK_MS && ticks < 6) {
      acc -= TICK_MS; ticks++;
      const fired = net.tickInput(input.buttons(), input.yaw, input.pitch);
      if (fired) {
        r.localShot({ x: net.pred.x, y: net.pred.y + EYE_HEIGHT, z: net.pred.z }, input.yaw, input.pitch);
        playShot();
      }
    }
    if (acc > TICK_MS * 6) acc = 0;
    const alive = net.self?.alive !== false;
    const p = net.selfRenderPos(acc / TICK_MS);
    r.updatePlayers(remotes, net.myTeam);
    r.render(dt, { x: p.x, y: p.y + EYE_HEIGHT, z: p.z }, input.yaw, input.pitch, alive);

    // fps + dynamic resolution
    fpsFrames++; frameAvg += (dt - frameAvg) * 0.05;
    if (now - fpsT >= 500) { fps = fpsFrames * 1000 / (now - fpsT); fpsFrames = 0; fpsT = now; }
    if (frameAvg > 19) { lowT += dt; highT = 0; } else if (frameAvg < 12) { highT += dt; lowT = 0; } else { lowT = highT = 0; }
    if (lowT > 2000 && r.pixelRatio > 0.6) { r.setPixelRatio(Math.max(0.6, r.pixelRatio - 0.2)); onResize(); lowT = 0; }
    if (highT > 5000 && r.pixelRatio < Math.min(devicePixelRatio, input.isTouch ? 1.5 : 2)) { r.setPixelRatio(r.pixelRatio + 0.1); onResize(); highT = 0; }

    hudT += dt;
    if (hudT > 100) {
      hudT = 0;
      const s = net.self;
      $('hp').textContent = s ? String(s.health) : '-';
      ($('hpbar') as HTMLElement).style.width = (s ? s.health : 100) + '%';
      const sc = net.scores.get(net.id);
      $('kd').textContent = sc ? `${sc.kills} 킬 / ${sc.deaths} 데스` : '';
      $('dead').style.display = s && !s.alive && !net.winner ? 'flex' : 'none';
      const mine = net.myTeam;
      $('score').innerHTML = `<span class="r${mine === 0 ? ' me' : ''}">레드 ${net.score[0]}</span> : <span class="b${mine === 1 ? ' me' : ''}">${net.score[1]} 블루</span><div class="goal">먼저 ${SCORE_TO_WIN}킬</div>`;
      if (net.winner) { $('banner').style.display = 'flex'; $('banner').textContent = (net.winner - 1 === mine ? '승리! ' : '패배 ') + `(${net.score[0]} : ${net.score[1]}) · ${(net.roundTimer / 60).toFixed(0)}초 후 새 라운드`; }
      else $('banner').style.display = 'none';
      if (s && !s.alive) $('respawn').textContent = (s.respawn / 60).toFixed(1);
      const pingLabel = local ? `${net.rtt.toFixed(0)}ms (시뮬 ${preset})` : `${net.rtt.toFixed(0)}ms`;
      $('stats').textContent = `FPS ${fps.toFixed(0)} · 핑 ${pingLabel} ±${net.rttJitter.toFixed(0)} · 보간 ${(net.interpDelay * TICK_MS).toFixed(0)}ms · 예측보정 ${net.stats.corrections} · 해상도 ${r.pixelRatio.toFixed(1)}x`;
      if (input.keys.has('Tab')) showBoard(); else $('board').style.display = 'none';
    }
  };
  const showBoard = () => {
    const rows = [...net.scores.entries()].sort((a, b) => b[1].kills - a[1].kills)
      .sort((a, b) => (net.roster.get(a[0])?.team ?? 0) - (net.roster.get(b[0])?.team ?? 0))
      .map(([id, s]) => `<tr class="${(net.roster.get(id)?.team ?? 0) ? 'b' : 'r'}${id === net.id ? ' mine' : ''}"><td>${esc(nameOf(id))}${net.roster.get(id)?.bot ? ' (AI)' : ''}</td><td>${s.kills}</td><td>${s.deaths}</td></tr>`).join('');
    $('board').innerHTML = `<table><tr><th>이름</th><th>킬</th><th>데스</th></tr>${rows}</table>`;
    $('board').style.display = 'block';
  };
  addEventListener('keydown', (e) => { if (e.code === 'Tab') e.preventDefault(); });
  $('boardbtn').addEventListener('click', () => { showBoard(); setTimeout(() => ($('board').style.display = 'none'), 2500); });
  window.__aishot = { net, r, input, local };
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
