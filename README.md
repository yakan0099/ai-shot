# AI SHOT v0.1

웹 FPS (TypeScript + Three.js 클라이언트, Node 권한 서버, WebSocket 바이너리 프로토콜).

- `npm install && node build.mjs all`
- 온라인 서버: `cd dist && node server.mjs` → http://localhost:8080 (PORT, MIN_PLAYERS 환경변수)
- 단일 파일 연습판: `dist/standalone.html` (브라우저 안에서 서버+봇+지연 시뮬레이션)
- 네트코드 검수(가상 시간, 5개 네트워크 시나리오): `node dist/sim.mjs 60`
- 실제 WebSocket 검수: 서버 실행 후 `node dist/ws-test.mjs` (`DELAY=40` 으로 편도 지연 추가)
- 브라우저 검수: `node test/browser.mjs /tmp`

구조: shared/(물리·맵·프로토콜, 서버·클라 공용 결정적 시뮬레이션), server/(60틱 게임 루프, 지연 보상, 봇), client/(예측·보정, 보간 지터 버퍼, 렌더링, PC/터치 입력).
