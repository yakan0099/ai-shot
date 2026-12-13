@echo off
rem AI SHOT server: runs hidden in the background (tray icon near the clock).
rem To see the logs in console windows instead, run start-server-console.bat
cd /d "%~dp0"
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0tools\server-tray.ps1"
exit /b 0
