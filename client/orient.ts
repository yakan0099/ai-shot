// Mobile portrait/landscape switch. Android browsers can lock the orientation once the page is fullscreen;
// iOS Safari (and anything else that refuses) gets a clear "rotate your phone" card instead.
const KEY = 'aishot.orient';
type O = 'landscape' | 'portrait';
const isLand = () => matchMedia('(orientation: landscape)').matches;
const labels: HTMLElement[] = [];

function refresh() {
  const land = isLand();
  for (const el of labels) {
    el.classList.toggle('land', land);
    const t = el.querySelector('.ol'); if (t) t.textContent = land ? '세로 화면' : '가로 화면';
    el.setAttribute('aria-label', land ? '세로 화면으로 전환' : '가로 화면으로 전환');
  }
  const h = document.getElementById('rotatehint');
  if (h && h.classList.contains('show') && (h.dataset.want === 'landscape') === land) h.classList.remove('show');
}

function hint(want: O) {
  const h = document.getElementById('rotatehint'); if (!h) return;
  h.dataset.want = want;
  h.querySelector('.rt')!.textContent = want === 'landscape' ? '휴대폰을 가로로 돌려주세요' : '휴대폰을 세로로 세워주세요';
  h.classList.toggle('toland', want === 'landscape');
  h.classList.add('show');
  clearTimeout((h as any)._t); (h as any)._t = setTimeout(() => h.classList.remove('show'), 6000);
}

async function lock(want: O): Promise<boolean> {
  const so = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  if (!so || typeof so.lock !== 'function') return false;
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
  } catch { /* some browsers lock without fullscreen */ }
  try { await so.lock(want); return true; } catch { return false; }
}

/** switch to the other orientation (button press) */
export async function toggleOrientation() {
  const want: O = isLand() ? 'portrait' : 'landscape';
  try { localStorage.setItem(KEY, want); } catch { /* ignore */ }
  if (!(await lock(want))) hint(want);
  setTimeout(refresh, 400);
}

/** re-apply the player's last choice when the game goes fullscreen (needs a user gesture, so call it from a click) */
export function applySavedOrientation() {
  const want = localStorage.getItem(KEY) as O | null;
  if (want === 'landscape' || want === 'portrait') void lock(want);
}

/** wire a button; it shows the orientation it will switch to */
export function orientButton(el: HTMLElement) {
  labels.push(el);
  // 'click' (not pointerdown): on touch only the release counts as a user gesture, which fullscreen and lock need
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); void toggleOrientation(); });
  refresh();
}

matchMedia('(orientation: landscape)').addEventListener?.('change', refresh);
addEventListener('resize', refresh);
document.getElementById('rotatehint')?.addEventListener('pointerdown', (e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).classList.remove('show'); });
