# 공고함 바탕화면 아이콘 만들기 (한 번만 실행)
#   powershell -ExecutionPolicy Bypass -File tools\make_shortcut.ps1
# 앱 창에 필요한 pywebview를 설치하고, 바탕화면에 '공고함' 아이콘을 만들어요. 아이콘을 누르면 app.pyw가 서버를 켜고 창을 띄워요.
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot

$py = $null
$cmd = Get-Command python -ErrorAction SilentlyContinue
if ($cmd -and $cmd.Source -notlike "*WindowsApps*") { $py = $cmd.Source }
if (-not $py) {
  $guess = Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\python.exe"
  if (Test-Path $guess) { $py = $guess } else { throw "python.exe를 찾지 못했어요" }
}
$pyw = Join-Path (Split-Path $py) "pythonw.exe"
if (-not (Test-Path $pyw)) { throw "pythonw.exe를 찾지 못했어요: $pyw" }

& $py -m pip install --quiet -r (Join-Path $repo "requirements-app.txt")

$lnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "공고함.lnk"
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = $pyw
$s.Arguments = '"' + (Join-Path $repo "app.pyw") + '"'
$s.WorkingDirectory = $repo
$s.IconLocation = (Join-Path $repo "tools\app.ico") + ",0"
$s.Description = "공고함"
$s.Save()
Write-Host "바탕화면에 공고함 아이콘을 만들었어요: $lnk"
