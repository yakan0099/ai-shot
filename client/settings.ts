// Player settings, saved in localStorage and applied live (menu, ESC pause menu and the shooting range share them).
export interface Settings {
  sens: number;       // mouse sensitivity (x1000 rad per pixel)
  touchSens: number;  // touch look sensitivity (x1000)
  scopeSens: number;  // multiplier while scoped
  volume: number;     // master 0..1
  sfx: number;        // effects 0..1
  voice: boolean;     // announcer voice (headshot)
  fov: number;        // degrees
  stats: boolean;     // network/fps line
  assist: boolean;    // fire-held aim assist
  deploy: boolean;    // drop-in scene while waiting to respawn
  view: 'fp' | 'tp';  // first / third person (V key, 시점 button)
}
const DEF: Settings = { sens: 2.2, touchSens: 5.5, scopeSens: 1, volume: 0.8, sfx: 1, voice: true, fov: 90, stats: true, assist: true, deploy: true, view: 'fp' };
const KEY = 'aishot.settings';

function load(): Settings {
  let s: Partial<Settings> = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignore */ }
  const old = Number(localStorage.getItem('aishot.sens')); // migrate the earlier single slider
  if (s.sens === undefined && old > 0) s.sens = old * 1000;
  delete (s as any).quality; // graphics quality is automatic now (the option was removed): ignore an old saved choice
  return { ...DEF, ...s };
}
export const settings: Settings = load();
const listeners: ((s: Settings) => void)[] = [];
export function onSettings(f: (s: Settings) => void) { listeners.push(f); f(settings); }
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  settings[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  for (const f of listeners) f(settings);
}

type Row = { k: keyof Settings; label: string; min?: number; max?: number; step?: number; fmt?: (v: number) => string; opts?: [string, string][]; touchOnly?: boolean; pcOnly?: boolean };
const ROWS: Row[] = [
  { k: 'sens', label: '마우스 감도', min: 0.3, max: 8, step: 0.05, fmt: v => v.toFixed(2), pcOnly: true },
  { k: 'touchSens', label: '터치 감도', min: 1, max: 14, step: 0.1, fmt: v => v.toFixed(1), touchOnly: true },
  { k: 'scopeSens', label: '스코프 감도 배율', min: 0.3, max: 1.5, step: 0.05, fmt: v => v.toFixed(2) + 'x' },
  { k: 'fov', label: '시야각 (FOV)', min: 70, max: 110, step: 1, fmt: v => v.toFixed(0) + '°' },
  { k: 'volume', label: '전체 음량', min: 0, max: 1, step: 0.05, fmt: v => Math.round(v * 100) + '%' },
  { k: 'sfx', label: '효과음', min: 0, max: 1, step: 0.05, fmt: v => Math.round(v * 100) + '%' },
  { k: 'voice', label: '헤드샷 음성' },
  { k: 'view', label: '시점 (V)', opts: [['fp', '1인칭'], ['tp', '3인칭']] },
  { k: 'assist', label: '연사 에임 보정' },
  { k: 'deploy', label: '투입 연출' },
  { k: 'stats', label: '핑/FPS 표시' },
];

/** Build the settings controls into a container. */
export function buildSettingsUI(root: HTMLElement, isTouch: boolean, only?: (keyof Settings)[]) {
  root.innerHTML = '';
  for (const r of ROWS) {
    if (only && !only.includes(r.k)) continue;
    if (r.touchOnly && !isTouch) continue;
    if (r.pcOnly && isTouch) continue;
    const row = document.createElement('div'); row.className = 'srow';
    const lab = document.createElement('label'); lab.textContent = r.label; row.appendChild(lab);
    const v = settings[r.k];
    if (typeof v === 'boolean') {
      const b = document.createElement('button'); b.className = 'tog' + (v ? ' on' : ''); b.textContent = v ? '켜짐' : '꺼짐';
      b.onclick = () => { const nv = !settings[r.k]; setSetting(r.k, nv as never); b.className = 'tog' + (nv ? ' on' : ''); b.textContent = nv ? '켜짐' : '꺼짐'; };
      row.appendChild(b);
    } else if (r.opts) {
      const sel = document.createElement('div'); sel.className = 'seg';
      for (const [val, txt] of r.opts) {
        const b = document.createElement('button'); b.textContent = txt; if ((settings[r.k] as unknown) === val) b.className = 'on';
        b.onclick = () => { setSetting(r.k, val as never); for (const c of sel.children) c.className = ''; b.className = 'on'; };
        sel.appendChild(b);
      }
      row.appendChild(sel);
    } else {
      const inp = document.createElement('input'); inp.type = 'range'; inp.min = String(r.min); inp.max = String(r.max); inp.step = String(r.step); inp.value = String(v);
      const out = document.createElement('span'); out.className = 'sval num'; out.textContent = r.fmt!(Number(v));
      inp.oninput = () => { setSetting(r.k, Number(inp.value) as never); out.textContent = r.fmt!(Number(inp.value)); };
      row.appendChild(inp); row.appendChild(out);
    }
    root.appendChild(row);
  }
}
