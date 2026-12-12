#!/usr/bin/env bash
# AI SHOT server on this computer + free Cloudflare quick tunnel (macOS / Linux)
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js 가 필요합니다: https://nodejs.org (LTS)"; exit 1; }
[ -d node_modules ] || npm install --no-audit --no-fund
node build.mjs all
node dist/server.mjs & SERVER=$!
trap 'kill $SERVER' EXIT
if ! command -v cloudflared >/dev/null; then
  if command -v brew >/dev/null; then brew install cloudflared; else echo "cloudflared 설치: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"; wait $SERVER; fi
fi
echo "잠시 뒤 나오는 https://xxxx.trycloudflare.com 주소를 친구에게 보내세요. (내 컴퓨터: http://localhost:8080)"
cloudflared tunnel --url http://localhost:8080
