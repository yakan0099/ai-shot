# 서버 띄우기 (무료)

사람끼리 1대1 매칭을 하려면 게임 서버가 하나 켜져 있어야 합니다. 비용 없이 쓸 수 있는 방법 중 한국에서 핑이 가장 낮은 순서입니다.

## 1. 내 컴퓨터 + Cloudflare 무료 터널 (지금 바로, 추천)

1. https://nodejs.org 에서 **LTS** 버전을 설치합니다.
2. 이 저장소를 내려받습니다: GitHub 저장소 페이지의 **Code → Download ZIP** 후 압축 해제 (또는 `git clone https://github.com/yakan0099/ai-shot`).
3. Windows: 폴더 안의 **`start-server.bat`** 을 더블클릭합니다. (macOS/Linux: `bash start-server.sh`)
   - 처음 한 번은 필요한 파일과 Cloudflare 터널 프로그램(cloudflared)을 자동 설치합니다.
4. 창에 `https://xxxx.trycloudflare.com` 주소가 나오면 그 주소를 친구에게 보냅니다. 둘 다 그 주소로 접속해서 **게임 시작**을 누르면 1대1로 매칭됩니다.
   - 서버를 켠 내 컴퓨터에서는 `http://localhost:8080` 으로 들어가면 가장 빠릅니다.
   - GitHub Pages 링크로 들어가려면 `https://yakan0099.github.io/ai-shot/?server=https://xxxx.trycloudflare.com` 처럼 붙이거나, 메뉴의 "온라인 서버 주소"에 넣으면 됩니다.
5. 창을 닫으면 서버가 꺼집니다. 다시 켜면 주소가 바뀝니다.

핑: 한국 안에서는 보통 10~30ms 정도입니다(Cloudflare 서울 거점 경유). 컴퓨터가 켜져 있는 동안만 서버가 동작합니다.

더 빠르게: 공유기에서 TCP 8080 포트를 내 컴퓨터로 포트포워딩하면 터널 없이 `http://내공인IP:8080` 으로 직접 접속할 수 있어 핑이 조금 더 낮아집니다. (보안상 게임할 때만 열어 두세요.)

## 2. 24시간 켜 두기: Oracle Cloud 무료 서버 (서울/춘천 리전)

Oracle Cloud "Always Free"는 한국 리전에서 무료 서버(ARM 4코어, 24GB 메모리)를 줍니다. 가입할 때 카드 인증이 필요하고(무료 범위에서는 청구 없음), 지역 재고가 없으면 생성이 잠시 안 될 수 있습니다.
1. https://www.oracle.com/kr/cloud/free/ 에서 가입, 홈 리전을 **South Korea Central (Seoul)** 또는 **North (Chuncheon)** 으로 선택.
2. Compute → Instance 생성: Ubuntu, Ampere(ARM) A1, 공인 IP 할당. 보안 목록에서 TCP 8080 인바운드 허용.
3. 서버에 SSH로 접속해서 차례로 실행:
   ```
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs git
   sudo iptables -I INPUT -p tcp --dport 8080 -j ACCEPT
   git clone https://github.com/yakan0099/ai-shot && cd ai-shot && npm install
   nohup npm run host > server.log 2>&1 &
   ```
4. 접속 주소: `http://공인IP:8080` (HTTPS가 필요하면 같은 서버에서 `cloudflared tunnel --url http://localhost:8080`).

## 설정
- `PORT` (기본 8080), `MATCH_WAIT_MS` (상대를 기다리는 시간, 기본 10000 = 10초), `HUMANS_PER_ROOM` (기본 2).
