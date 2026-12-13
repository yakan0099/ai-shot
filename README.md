# AI SHOT v1.2

웹 FPS (TypeScript + Three.js 클라이언트, Node 권한 서버, WebSocket 바이너리 프로토콜).

- `npm install && node build.mjs all`
- 온라인 서버(무료, 내 PC + Cloudflare 터널): Windows는 `start-server.bat` 더블클릭(창 없이 백그라운드 실행, 트레이 아이콘·`stop-server.bat` 으로 끄기). 자세한 방법은 [HOSTING.md](HOSTING.md). 수동: `npm install && npm run host` → http://localhost:8080
- 단일 파일 연습판: `dist/standalone.html` (브라우저 안에서 서버+봇+지연 시뮬레이션)
- 네트코드 검수(가상 시간, 5개 네트워크 시나리오): `node dist/sim.mjs 60`
- 실제 WebSocket 검수: 서버 실행 후 `node dist/ws-test.mjs` (`DELAY=40` 으로 편도 지연 추가)
- 브라우저 검수: `node test/browser.mjs /tmp`

## 전투 규칙 (폼탄)
미래 로봇 전쟁, 사람은 원격 조종. 총알은 화학 폼탄이라 맞아도 바로 죽지 않습니다.
- 몸통 1발 = 폼 1겹, 이동속도 10%씩 감소(화면 왼쪽 아래 5칸 게이지, 맞힐 때마다 효과음 음이 올라감)
- 5겹 또는 헤드샷 1발 = 폼이 굳기 시작 → 1초 뒤 전투불능(이동·사격 불가, 하얀 껍질)
- 굳은 상대를 한 번 더 맞히면 폭발 = 처치(조준점이 주황색 폭파 표시로 바뀜)
- 굳은 채 5초 버티면 점프(스페이스/점프 버튼)로 깨고 나옴
- 굳지 않은 폼은 마지막 피격 4초 뒤부터 1초에 1겹씩 녹음. 아군은 굳은 동료를 풀어줄 수 없음
- 로봇마다 예비 기체 5대. 파괴되면 1대를 써서 다시 출격하고, 예비가 없으면 라운드 끝까지 관전
- 파괴된 자리에 잔해(로봇 재료)가 남음. 아군·적 잔해 상관없이 밟으면 회수 → 예비 기체 +1 (개수 제한 없음)
- 승리: 30킬 먼저, 또는 상대 팀 기체 전멸. 굳은(보라) 로봇 위에는 아군/적 표시와 팀 색 바닥 링
- 규칙 검수: `node dist/foam.mjs`, 실제 화면 검수: `node test/foamfx.mjs /tmp`

구조: shared/(물리·맵·프로토콜, 서버·클라 공용 결정적 시뮬레이션), server/(60틱 게임 루프, 지연 보상, 봇), client/(예측·보정, 보간 지터 버퍼, 렌더링, PC/터치 입력).
