# AI SHOT 서버: 창 없이 백그라운드 실행 + 작업 표시줄 트레이 아이콘 (Windows)
# start-server.bat 이 이 파일을 숨김 모드로 실행합니다.
param([string]$TestLog = '')

$ErrorActionPreference = 'Stop'
$Port = 8080
$LocalUrl = "http://localhost:$Port"
$Title = 'AI SHOT 서버'

# cloudflared 로그에서 친구에게 보낼 주소 찾기 (api.trycloudflare.com 은 제외)
function Find-TunnelUrl([string]$text) {
  $ms = [regex]::Matches($text, 'https://([a-z0-9-]+)\.trycloudflare\.com')
  foreach ($m in $ms) { if ($m.Groups[1].Value -ne 'api') { return $m.Value } }
  return $null
}
function Read-Shared([string]$path) {
  # 다른 프로세스가 쓰는 중인 로그 파일도 읽기
  try {
    $fs = New-Object System.IO.FileStream($path, 'Open', 'Read', 'ReadWrite, Delete')
    try { return (New-Object System.IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
  } catch { return '' }
}
if ($TestLog) { $u = Find-TunnelUrl (Read-Shared $TestLog); if ($u) { $u } else { 'NONE' }; exit 0 }

$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root
$LogDir = Join-Path $Root 'logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$StateFile = Join-Path $LogDir 'running.txt'
$StopFlag = Join-Path $LogDir 'stop.flag'
$ShowFlag = Join-Path $LogDir 'show.flag'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

function Show-Msg([string]$text, [string]$icon = 'Information') {
  [void][System.Windows.Forms.MessageBox]::Show($text, $Title, 'OK', $icon)
}

# ---- 이미 켜져 있으면 새로 켜지 않고 주소 창만 다시 띄우기 ----
$created = $false
$script:Mutex = [System.Threading.Mutex]::new($true, 'Local\AISHOT_SERVER_TRAY', [ref]$created)
if (-not $created) {
  [IO.File]::WriteAllText($ShowFlag, 'show')
  exit 0
}
Remove-Item -LiteralPath $StopFlag, $ShowFlag -ErrorAction SilentlyContinue

# ---- 트레이 아이콘 (조준점 모양) ----
$bmp = New-Object System.Drawing.Bitmap 32, 32
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.Clear([System.Drawing.Color]::FromArgb(255, 20, 24, 32))
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 255, 70, 70)), 3
$g.DrawEllipse($pen, 6, 6, 20, 20)
$g.DrawLine($pen, 16, 1, 16, 11); $g.DrawLine($pen, 16, 21, 16, 31)
$g.DrawLine($pen, 1, 16, 11, 16); $g.DrawLine($pen, 21, 16, 31, 16)
$g.Dispose()
$icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icon
$tray.Text = 'AI SHOT 서버 준비 중...'
$tray.Visible = $true

# ---- 준비 중 안내 창 ----
$prog = New-Object System.Windows.Forms.Form
$prog.Text = $Title
$prog.Icon = $icon
$prog.Size = New-Object System.Drawing.Size(420, 150)
$prog.StartPosition = 'CenterScreen'
$prog.FormBorderStyle = 'FixedDialog'
$prog.MaximizeBox = $false
$prog.TopMost = $true
$progLabel = New-Object System.Windows.Forms.Label
$progLabel.Dock = 'Fill'
$progLabel.TextAlign = 'MiddleCenter'
$progLabel.Font = New-Object System.Drawing.Font('Malgun Gothic', 11)
$prog.Controls.Add($progLabel)
$prog.Show()

function Pump { [System.Windows.Forms.Application]::DoEvents() }
function Set-Status([string]$text) { $progLabel.Text = $text; $tray.Text = 'AI SHOT 서버: ' + $text.Split("`n")[0].Substring(0, [Math]::Min(40, $text.Split("`n")[0].Length)); Pump }
function Wait-Ms([int]$ms) { $end = [DateTime]::Now.AddMilliseconds($ms); while ([DateTime]::Now -lt $end) { Pump; Start-Sleep -Milliseconds 50 } }

# 명령을 검은 창 없이 실행하고 출력은 로그 파일로
function Start-Hidden([string]$cmdline, [string]$log) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $env:ComSpec
  $psi.Arguments = '/d /s /c "' + $cmdline + ' > "' + $log + '" 2>&1"'
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WorkingDirectory = $Root
  return [System.Diagnostics.Process]::Start($psi)
}
function Wait-Proc($p) { while (-not $p.HasExited) { Pump; Start-Sleep -Milliseconds 100 }; $p.WaitForExit(); return $p.ExitCode }
function Kill-Tree($p) {
  if ($p -and -not $p.HasExited) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'taskkill.exe'
    $psi.Arguments = '/T /F /PID ' + $p.Id
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    try { [void][System.Diagnostics.Process]::Start($psi).WaitForExit(5000) } catch {}
  }
}
function Log-Tail([string]$path) {
  $t = (Read-Shared $path).Trim()
  if ($t.Length -gt 600) { $t = '...' + $t.Substring($t.Length - 600) }
  return $t
}
function Fail([string]$text) {
  $prog.Hide()
  Show-Msg $text 'Error'
  Kill-Tree $script:ServerProc; Kill-Tree $script:TunnelProc
  $tray.Visible = $false; $tray.Dispose()
  Remove-Item -LiteralPath $StateFile -ErrorAction SilentlyContinue
  exit 1
}
function Test-PortBusy {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $ar = $c.BeginConnect('127.0.0.1', $Port, $null, $null); $ok = $ar.AsyncWaitHandle.WaitOne(400); if ($ok) { $c.EndConnect($ar) }; return ($ok -and $c.Connected) }
  catch { return $false } finally { $c.Close() }
}

$script:ServerProc = $null
$script:TunnelProc = $null
$script:Url = $null

# ---- 1. Node.js 확인 ----
Set-Status '서버를 준비하고 있습니다...'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $prog.Hide()
  $r = [System.Windows.Forms.MessageBox]::Show("Node.js 가 설치되어 있지 않습니다.`n`n설치 페이지를 열까요? LTS 버전을 설치한 뒤 start-server.bat 을 다시 실행하세요.", $Title, 'YesNo', 'Warning')
  if ($r -eq 'Yes') { Start-Process 'https://nodejs.org/ko' }
  $tray.Visible = $false; exit 1
}

# ---- 2. 필요한 파일 설치 (처음 한 번만) ----
$need = @('ws', 'three', 'esbuild') | Where-Object { -not (Test-Path -LiteralPath (Join-Path $Root "node_modules\$_\package.json")) }
# koffi (선택): Windows 1ms 타이머로 서버 틱을 고르게. 설치 실패해도 서버는 동작하므로 한 번만 시도
$koffiMark = Join-Path $Root 'node_modules\.aishot-koffi-tried'
if (-not $need -and -not (Test-Path -LiteralPath (Join-Path $Root 'node_modules\koffi\package.json')) -and -not (Test-Path -LiteralPath $koffiMark)) { $need = @('koffi') }
if ($need) {
  Set-Status "필요한 파일을 설치하고 있습니다.`n(처음 한 번만, 1~2분 걸릴 수 있어요)"
  $log = Join-Path $LogDir 'install.log'
  if ((Wait-Proc (Start-Hidden 'npm install --no-audit --no-fund' $log)) -ne 0) {
    Fail ("필요한 파일 설치에 실패했습니다. 인터넷 연결을 확인하고 다시 실행해 주세요.`n`n" + (Log-Tail $log))
  }
  try { Set-Content -LiteralPath $koffiMark -Value 'tried' } catch {}
}

# ---- 3. 게임 빌드 ----
Set-Status '게임을 준비하고 있습니다...'
$log = Join-Path $LogDir 'build.log'
if ((Wait-Proc (Start-Hidden 'node build.mjs all' $log)) -ne 0) { Fail ("게임 빌드에 실패했습니다.`n`n" + (Log-Tail $log)) }

# ---- 4. 게임 서버 켜기 ----
if (Test-PortBusy) {
  Fail "$Port 번 포트를 이미 다른 프로그램이 쓰고 있습니다.`n예전 방식으로 켠 검은 서버 창이 남아 있다면 그 창을 닫거나, stop-server.bat 을 실행한 뒤 다시 켜 주세요."
}
Set-Status '게임 서버를 켜고 있습니다...'
$serverLog = Join-Path $LogDir 'server.log'
$script:ServerProc = Start-Hidden 'node dist/server.mjs' $serverLog
$deadline = [DateTime]::Now.AddSeconds(20)
while (-not ((Read-Shared $serverLog) -match 'AI SHOT server on')) {
  if ($script:ServerProc.HasExited) { Fail ("게임 서버가 켜지지 않았습니다.`n`n" + (Log-Tail $serverLog)) }
  if ([DateTime]::Now -gt $deadline) { Fail ("게임 서버가 20초 안에 켜지지 않았습니다.`n`n" + (Log-Tail $serverLog)) }
  Wait-Ms 200
}

# ---- 5. 외부 접속용 Cloudflare 터널 프로그램 찾기 / 설치 ----
function Find-Cloudflared {
  $c = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $cands = @(
    (Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe'),
    (Join-Path $env:ProgramFiles 'cloudflared\cloudflared.exe'),
    (Join-Path $Root 'tools\cloudflared.exe')
  )
  foreach ($p in $cands) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
  return $null
}
$script:cf = Find-Cloudflared
if (-not $script:cf -and (Get-Command winget -ErrorAction SilentlyContinue)) {
  Set-Status "외부 접속용 터널 프로그램을 설치하고 있습니다.`n(무료, 처음 한 번만. 설치 허용 창이 뜨면 '예'를 눌러 주세요)"
  [void](Wait-Proc (Start-Hidden 'winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements' (Join-Path $LogDir 'cloudflared-install.log')))
  $script:cf = Find-Cloudflared
}
if (-not $script:cf) {
  Set-Status "외부 접속용 터널 프로그램을 내려받고 있습니다.`n(무료, 처음 한 번만)"
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $dest = Join-Path $Root 'tools\cloudflared.exe'
    $tmp = $dest + '.download'
    $wc = New-Object System.Net.WebClient
    $task = $wc.DownloadFileTaskAsync('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe', $tmp)
    while (-not $task.IsCompleted) { Pump; Start-Sleep -Milliseconds 100 }
    if ($task.IsFaulted -or -not (Test-Path -LiteralPath $tmp) -or (Get-Item -LiteralPath $tmp).Length -lt 1000000) { throw 'download failed' }
    Move-Item -LiteralPath $tmp -Destination $dest -Force
    $script:cf = $dest
  } catch { $script:cf = $null }
}

# ---- 6. 터널 켜기 ----
$tunnelLog = Join-Path $LogDir 'tunnel.log'
function Start-Tunnel {
  $script:Url = $null
  $script:UrlSeenAt = $null
  Remove-Item -LiteralPath $tunnelLog -ErrorAction SilentlyContinue
  $script:TunnelProc = Start-Hidden ('"' + $script:cf + '" tunnel --no-autoupdate --url ' + $LocalUrl) $tunnelLog
  Save-State
}
function Save-State {
  $lines = @("tray=$PID", "server=$($script:ServerProc.Id)")
  if ($script:TunnelProc) { $lines += "tunnel=$($script:TunnelProc.Id)" }
  [IO.File]::WriteAllLines($StateFile, $lines)
}
Save-State

# ---- 주소 안내 창 ----
$form = New-Object System.Windows.Forms.Form
$form.Text = 'AI SHOT 서버 켜짐'
$form.Icon = $icon
$form.Size = New-Object System.Drawing.Size(520, 260)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.Font = New-Object System.Drawing.Font('Malgun Gothic', 10)
$lbl = New-Object System.Windows.Forms.Label
$lbl.SetBounds(16, 12, 480, 44)
$form.Controls.Add($lbl)
$box = New-Object System.Windows.Forms.TextBox
$box.SetBounds(16, 60, 472, 28)
$box.ReadOnly = $true
$box.Font = New-Object System.Drawing.Font('Consolas', 11)
$form.Controls.Add($box)
$bCopy = New-Object System.Windows.Forms.Button; $bCopy.Text = '주소 복사'; $bCopy.SetBounds(16, 100, 110, 34)
$bOpen = New-Object System.Windows.Forms.Button; $bOpen.Text = '내 컴퓨터로 게임 열기'; $bOpen.SetBounds(134, 100, 190, 34)
$bStop = New-Object System.Windows.Forms.Button; $bStop.Text = '서버 끄기'; $bStop.SetBounds(332, 100, 156, 34)
$bStop.ForeColor = [System.Drawing.Color]::FromArgb(200, 30, 30)
$form.Controls.AddRange(@($bCopy, $bOpen, $bStop))
$hint = New-Object System.Windows.Forms.Label
$hint.SetBounds(16, 146, 480, 64)
$hint.ForeColor = [System.Drawing.Color]::DimGray
$hint.Text = "이 창을 닫아도 서버는 계속 켜져 있습니다.`n화면 오른쪽 아래(시계 옆, 안 보이면 ^ 버튼) 빨간 조준점 아이콘을 누르면 이 창을 다시 열거나 서버를 끌 수 있습니다."
$form.Controls.Add($hint)

function Copy-Url { if ($script:Url) { try { [System.Windows.Forms.Clipboard]::SetText($script:Url) } catch {} } }
function Update-Form {
  if ($script:Url) {
    $lbl.Text = "친구에게 이 주소를 보내세요. (이미 복사되어 있어 붙여넣기만 하면 됩니다)`n둘 다 접속해서 [게임 시작]을 누르면 1대1로 매칭됩니다."
    $box.Text = $script:Url; $bCopy.Enabled = $true
  } elseif ($script:cf) {
    $lbl.Text = "친구용 주소를 만드는 중입니다... (보통 10초 안쪽)`n그동안 내 컴퓨터에서는 바로 게임할 수 있습니다."
    $box.Text = ''; $bCopy.Enabled = $false
  } else {
    $lbl.Text = "친구용 주소를 만들지 못했습니다(터널 프로그램 설치 실패, 인터넷 확인).`n내 컴퓨터에서는 아래 주소로 게임할 수 있습니다."
    $box.Text = $LocalUrl; $bCopy.Enabled = $false
  }
}
function Show-Form { Update-Form; $form.Show(); $form.WindowState = 'Normal'; $form.Activate() }
$script:Quitting = $false
function Stop-All {
  if ($script:Quitting) { return }
  $script:Quitting = $true
  $timer.Stop()
  Kill-Tree $script:TunnelProc
  Kill-Tree $script:ServerProc
  $tray.Visible = $false
  $tray.Dispose()
  Remove-Item -LiteralPath $StateFile, $StopFlag, $ShowFlag -ErrorAction SilentlyContinue
  try { $script:Mutex.ReleaseMutex() } catch {}
  [System.Windows.Forms.Application]::Exit()
}

$bCopy.Add_Click({ Copy-Url; $bCopy.Text = '복사됨!' })
$bOpen.Add_Click({ Start-Process $LocalUrl })
$bStop.Add_Click({ Stop-All })
$form.Add_FormClosing({ param($s, $e) if (-not $script:Quitting) { $e.Cancel = $true; $form.Hide() } })

$menu = New-Object System.Windows.Forms.ContextMenuStrip
[void]$menu.Items.Add('주소 보기 / 복사', $null, { Show-Form; Copy-Url })
[void]$menu.Items.Add('내 컴퓨터로 게임 열기', $null, { Start-Process $LocalUrl })
[void]$menu.Items.Add('-')
[void]$menu.Items.Add('서버 끄기', $null, { Stop-All })
$tray.ContextMenuStrip = $menu
$tray.Add_MouseClick({ param($s, $e) if ($e.Button -eq 'Left') { Show-Form } })
$tray.Add_BalloonTipClicked({ Show-Form })

$prog.Close()
$tray.Text = 'AI SHOT 서버 켜짐'
if ($script:cf) { Start-Tunnel }
Show-Form
$script:Restarts = 0

# ---- 0.5초마다 상태 확인 ----
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$timer.Add_Tick({
  if (Test-Path -LiteralPath $StopFlag) { Stop-All; return }
  if (Test-Path -LiteralPath $ShowFlag) { Remove-Item -LiteralPath $ShowFlag -ErrorAction SilentlyContinue; Show-Form }
  if ($script:ServerProc.HasExited) {
    $timer.Stop()
    $t = Log-Tail $serverLog
    Kill-Tree $script:TunnelProc
    $tray.Visible = $false
    Show-Msg ("게임 서버가 꺼졌습니다. start-server.bat 으로 다시 켜 주세요.`n`n" + $t) 'Warning'
    Stop-All
    return
  }
  if (-not $script:TunnelProc) { return }
  if (-not $script:Url) {
    $txt = Read-Shared $tunnelLog
    $u = Find-TunnelUrl $txt
    if ($u -and -not $script:UrlSeenAt) { $script:UrlSeenAt = [DateTime]::Now }
    # 주소가 나오고 연결 등록까지 끝나면(또는 8초 지나면) 알려주기
    if ($u -and (($txt -match 'Registered tunnel connection') -or ([DateTime]::Now - $script:UrlSeenAt).TotalSeconds -gt 8)) {
      $script:Url = $u
      Copy-Url
      $tray.Text = 'AI SHOT 서버 켜짐 (주소 복사됨)'
      Update-Form
      $tray.ShowBalloonTip(5000, 'AI SHOT 서버 켜짐', "친구용 주소가 복사되었습니다.`n$u", 'Info')
    }
  }
  if ($script:TunnelProc.HasExited) {
    if ($script:Restarts -lt 3) {
      $script:Restarts++
      $tray.ShowBalloonTip(5000, 'AI SHOT 서버', '친구용 연결이 끊겨 다시 연결합니다. 주소가 바뀌니 새 주소를 보내 주세요.', 'Warning')
      Start-Tunnel
      Update-Form
    } else {
      $script:TunnelProc = $null; $script:cf = $null; $script:Url = $null
      Update-Form
      $tray.ShowBalloonTip(5000, 'AI SHOT 서버', '친구용 연결을 다시 만들지 못했습니다. 내 컴퓨터에서는 계속 게임할 수 있습니다.', 'Warning')
    }
  }
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
