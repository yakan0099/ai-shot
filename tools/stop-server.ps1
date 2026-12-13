# AI SHOT 서버 끄기 (stop-server.bat 이 실행)
$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root 'logs'
$StateFile = Join-Path $LogDir 'running.txt'
Add-Type -AssemblyName System.Windows.Forms
$found = $false

# 1) 트레이 프로그램에게 정상 종료 요청 (아이콘까지 깔끔하게 사라짐)
if (Test-Path -LiteralPath $StateFile) {
  $found = $true
  [IO.File]::WriteAllText((Join-Path $LogDir 'stop.flag'), 'stop')
  for ($i = 0; $i -lt 40 -and (Test-Path -LiteralPath $StateFile); $i++) { Start-Sleep -Milliseconds 200 }
  # 응답이 없으면 기록된 프로세스를 강제로 종료
  if (Test-Path -LiteralPath $StateFile) {
    foreach ($line in [IO.File]::ReadAllLines($StateFile)) {
      $id = ($line -split '=')[1]
      if ($id -match '^\d+$') { & taskkill.exe /T /F /PID $id 2>&1 | Out-Null }
    }
    Remove-Item -LiteralPath $StateFile, (Join-Path $LogDir 'stop.flag')
  }
}

# 2) 남아 있는 AI SHOT 서버/터널(예전 검은 창 방식 포함)도 정리
$procs = Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'dist[\\/]server\.mjs') -or
  ($_.Name -eq 'cloudflared.exe' -and $_.CommandLine -match 'localhost:8080')
}
foreach ($p in $procs) { $found = $true; & taskkill.exe /T /F /PID $p.ProcessId 2>&1 | Out-Null }

if ($found) { $msg = 'AI SHOT 서버를 껐습니다.' } else { $msg = '켜져 있는 AI SHOT 서버가 없습니다.' }
[void][System.Windows.Forms.MessageBox]::Show($msg, 'AI SHOT 서버', 'OK', 'Information')
