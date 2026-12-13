@echo off
rem Stops the AI SHOT server started by start-server.bat
cd /d "%~dp0"
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0tools\stop-server.ps1"
exit /b 0
