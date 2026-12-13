@echo off
chcp 65001 >nul
title AI SHOT 서버
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
if not exist node_modules echo [1/3] 필요한 파일 설치 중... (처음 한 번만)
if not exist node_modules call npm install --no-audit --no-fund
if not exist node_modules\koffi if not exist node_modules\.aishot-koffi-tried (call npm install --no-audit --no-fund & echo tried> node_modules\.aishot-koffi-tried)
echo [2/3] 게임 빌드 중...
call node build.mjs all
start "AI SHOT 게임 서버 - 이 창을 닫으면 서버가 꺼집니다" cmd /k node dist/server.mjs

rem ---- find or install cloudflared (free Cloudflare quick tunnel) ----
set "PF86=%ProgramFiles(x86)%"
set "CF="
where cloudflared >nul 2>nul
if not errorlevel 1 set "CF=cloudflared"
if not defined CF if exist "%PF86%\cloudflared\cloudflared.exe" set "CF=%PF86%\cloudflared\cloudflared.exe"
if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
if defined CF goto tunnel
echo [3/3] 외부 접속용 Cloudflare 터널 프로그램 설치 중... (무료, 처음 한 번만)
winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
if exist "%PF86%\cloudflared\cloudflared.exe" set "CF=%PF86%\cloudflared\cloudflared.exe"
if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
if not defined CF set "CF=cloudflared"

:tunnel
echo.
echo ==================================================================
echo  잠시 뒤 아래에 https://xxxx.trycloudflare.com 주소가 나옵니다.
echo  그 주소를 친구에게 보내면 브라우저에서 바로 1대1 매칭이 됩니다.
echo  내 컴퓨터에서는 http://localhost:8080 으로 접속하면 가장 빠릅니다.
echo  이 창과 서버 창을 닫으면 서버가 꺼집니다.
echo ==================================================================
echo.
"%CF%" tunnel --url http://localhost:8080
pause
exit /b 0

:nonode
echo [!] Node.js 가 없습니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 이 파일을 다시 실행하세요.
pause
exit /b 1
