// Comic-style story intro ("다시, 전선으로", from the owner's Reentry_v11 concept art): flipped one panel at a time
// (tap/click, swipe, arrow keys), skippable at any time, the last page holds the 전쟁 시작 button.
// Light by design: plain DOM + CSS transforms, panel images are separate compressed WebP files (intro/p1..p9.webp)
// that load only one or two pages ahead, nothing runs once it closes. Shown on the first visit; afterwards the menu's
// "스토리" button replays it.

interface Page { tag: [string, string]; text: string[]; c: string }
const PAGES: Page[] = [
  { tag: ['군 기지', '원격 조종실'], text: ['전쟁이 시작된 지 7년.', '이 방에서 수 없이 죽었다.'], c: '#5fe3d0' },
  { tag: ['전투 로봇', '접속 중'], text: ['인간은 조종실에서 안전하게 로봇을 조종한다.', '전장에 나간 로봇은 일반적인 총탄으로 파괴할 수 없다.'], c: '#5fe3d0' },
  { tag: ['화학탄 적중', '점착'], text: ['그래서 우린 화학탄을 쓴다.', '노란 화학액이 로봇 기체에 끈끈하게 달라붙는다.'], c: '#ffd21f' },
  { tag: ['보라색', '경화 완료'], text: ['산소와 만나면 거품처럼 부풀어 오른다.', '보라색으로 변하면 완전히 굳었다는 뜻이다.'], c: '#b57bff' },
  { tag: ['경화 후 한 발 더', '기체 파괴'], text: ['그때 한 발 더.', '굳은 화학액이 폭발하면서 기체가 파괴된다.'], c: '#b57bff' },
  { tag: ['잔해 수거', '재출격 +1'], text: ['저 잔해가 내 다음 몸이다.', '파괴된 로봇 잔해를 수거하면', '재조립해 한 번 더 출격할 수 있다.'], c: '#5fe3d0' },
  { tag: ['드론 출격', '자폭'], text: ['방금 내 기체도 당했다.', '폼수류탄(화학탄)을 달고 자폭한다.'], c: '#ffd21f' },
  { tag: ['현장 재조립', '접속 완료'], text: ['드론을 잔해 위에 착륙시키면 출격 가능한 로봇 기체로 재조립된다.', '접혀 있던 장갑판이 펼쳐져 새 몸에 맞물린다.'], c: '#5fe3d0' },
  { tag: ['작전 목표', '지역 점령'], text: ['최대한 파괴되지 않고 최대한 많은 적을 쓰러트려', '잔해를 수거하고 지역을 점령하자.'], c: '#4d8dff' },
];
const SEEN = 'aishot.introSeen';
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

/** show it automatically? first visit only; ?intro=1 forces it, ?intro=0 / automated test browsers skip it */
export function introWanted(): boolean {
  const q = new URLSearchParams(location.search).get('intro');
  if (q === '1') return true;
  if (q === '0' || navigator.webdriver) return false;
  try { return !localStorage.getItem(SEEN); } catch { return false; }
}

export interface IntroHooks { onFlip?: () => void; onStart: () => void }

let open = false;
export function showIntro(root: HTMLElement, h: IntroHooks) {
  if (open) return; open = true;
  const n = PAGES.length;
  root.innerHTML = `<div class="ihead"><span class="ititle">◆ 다시, 전선으로</span><span class="inum num"></span><button class="iskip" type="button">건너뛰기 ▸▸</button></div>
    <div class="istage">${PAGES.map((p, i) => `<figure class="ipg" data-i="${i}"><div class="iimg"><img alt="" decoding="async" draggable="false"></div>
      <figcaption><div class="itag" style="color:${p.c}">${esc(p.tag[0])}<i>／</i>${esc(p.tag[1])}</div>${p.text.map(t => `<p>${esc(t)}</p>`).join('')}
      ${i === n - 1 ? '<div class="iend"><button class="igo" type="button"><span>전쟁 시작</span></button><button class="imenu ghost" type="button">메뉴로</button></div>' : ''}</figcaption></figure>`).join('')}</div>
    <div class="ibar">${PAGES.map(() => '<i></i>').join('')}</div><div class="ihint">화면을 누르거나 밀어서 넘기기</div>`;
  const figs = [...root.querySelectorAll<HTMLElement>('.ipg')], segs = [...root.querySelectorAll<HTMLElement>('.ibar i')];
  const imgs = figs.map(f => f.querySelector('img')!), num = root.querySelector<HTMLElement>('.inum')!;
  imgs.forEach((im, i) => { im.onerror = () => figs[i].classList.add('noimg'); });
  let cur = -1;
  // only the current page and the next one (plus the previous on the way back) ever start a download
  const want = (i: number) => { if (i >= 0 && i < n && !imgs[i].getAttribute('src')) imgs[i].src = `intro/p${i + 1}.webp`; };
  const go = (i: number) => {
    i = Math.max(0, Math.min(n - 1, i)); if (i === cur) return;
    // pages behind the current one wait off to the left ('past'), pages ahead to the right
    if (cur >= 0) { figs[cur].classList.remove('on'); figs[cur].classList.toggle('past', i > cur); }
    cur = i; want(i); want(i + 1); want(i - 1);
    const f = figs[i]; void f.offsetWidth; f.classList.add('on');
    num.textContent = `${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}`;
    segs.forEach((s, k) => { s.classList.toggle('done', k <= i); s.style.background = k <= i ? PAGES[i].c : ''; });
    root.classList.toggle('last', i === n - 1);
    if (i > 0) root.classList.add('moved');
  };
  const close = (start: boolean) => {
    if (!open) return; open = false;
    try { localStorage.setItem(SEEN, '1'); } catch { /* private mode */ }
    removeEventListener('keydown', onKey, true);
    root.classList.add('out');
    if (start) h.onStart(); // inside the click: keeps the user gesture for audio / pointer lock
    setTimeout(() => { root.style.display = 'none'; root.classList.remove('out', 'last', 'moved'); root.innerHTML = ''; }, 320);
  };
  const flip = (d: number) => { const t = cur + d; if (t < 0 || t >= n) return; h.onFlip?.(); go(t); };
  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); return; }
    if (e.code === 'ArrowRight' || e.code === 'Space' || e.code === 'PageDown' || (e.code === 'Enter' && cur < n - 1)) { e.preventDefault(); flip(1); }
    else if (e.code === 'ArrowLeft' || e.code === 'PageUp' || e.code === 'Backspace') { e.preventDefault(); flip(-1); }
    else if (e.code === 'Enter' && cur === n - 1) { e.preventDefault(); close(true); }
  };
  addEventListener('keydown', onKey, true);
  root.querySelector<HTMLElement>('.iskip')!.onclick = (e) => { e.stopPropagation(); close(false); };
  root.querySelector<HTMLElement>('.igo')!.onclick = (e) => { e.stopPropagation(); close(true); };
  root.querySelector<HTMLElement>('.imenu')!.onclick = (e) => { e.stopPropagation(); close(false); };
  // tap: right 70% = next, left 30% = previous; swipe left/right; buttons handle themselves
  let sx = 0, sy = 0, st = 0, down = false;
  const stage = root.querySelector<HTMLElement>('.istage')!;
  stage.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button')) return; down = true; sx = e.clientX; sy = e.clientY; st = performance.now(); });
  stage.addEventListener('pointerup', (e) => {
    if (!down) return; down = false;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) { flip(dx < 0 ? 1 : -1); return; }
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && performance.now() - st < 600) flip(e.clientX < innerWidth * 0.3 ? -1 : 1);
  });
  stage.addEventListener('pointercancel', () => { down = false; });
  root.style.display = 'block';
  go(0);
}
