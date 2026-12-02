@echo off
setlocal
chcp 65001 >nul
title Cap nhat Polyglot Studio (giu nguyen du lieu cu)
set "UPD_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = [System.IO.File]::ReadAllText($env:UPD_SELF, [System.Text.Encoding]::UTF8); $m = '###_PS_START_' + '###'; $idx = $c.IndexOf($m); Invoke-Expression ($c.Substring($idx + $m.Length))"
set "RC=%ERRORLEVEL%"
echo.
if %RC% neq 0 (
  echo [LOI] Cap nhat chua thanh cong. Nhan phim bat ky de dong...
  pause >nul
) else (
  timeout /t 3 >nul
)
exit /b %RC%

###_PS_START_###
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RepoApi = 'https://api.github.com/repos/Comm90021/polyglot-studio/releases/tags/latest-dev'
$ScriptDir = Split-Path -Parent $env:UPD_SELF

function Find-InstalledDir {
  $candidates = New-Object System.Collections.Generic.List[string]
  if ($env:LOCALAPPDATA) {
    $candidates.Add((Join-Path $env:LOCALAPPDATA 'Polyglot Studio'))
    $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Polyglot Studio'))
  }
  if ($env:ProgramFiles) {
    $candidates.Add((Join-Path $env:ProgramFiles 'Polyglot Studio'))
  }
  if (${env:ProgramFiles(x86)}) {
    $candidates.Add((Join-Path ${env:ProgramFiles(x86)} 'Polyglot Studio'))
  }

  $regRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($rk in $regRoots) {
    Get-ItemProperty $rk -ErrorAction SilentlyContinue | Where-Object {
      $_.DisplayName -like '*Polyglot Studio*' -and $_.InstallLocation
    } | ForEach-Object {
      $candidates.Add($_.InstallLocation.TrimEnd('\'))
    }
  }

  foreach ($dir in ($candidates | Select-Object -Unique)) {
    if ($dir -and (Test-Path (Join-Path $dir 'polyglot-studio.exe'))) {
      return $dir
    }
  }
  return $null
}

function Test-DirWritable([string]$DirPath) {
  try {
    $probe = Join-Path $DirPath ('.write_test_' + [Guid]::NewGuid().ToString('N'))
    [System.IO.File]::WriteAllText($probe, 'ok')
    Remove-Item $probe -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    return $false
  }
}

Write-Host '=== CAP NHAT POLYGLOT STUDIO (GIU NGUYEN BAN CU & DU LIEU HOC) ===' -ForegroundColor Cyan

$targetDir = Find-InstalledDir
if (-not $targetDir) {
  Write-Host 'Khong tu dong tim thay thu muc Polyglot Studio da cai dat.' -ForegroundColor Yellow
  $manual = Read-Host 'Nhap duong dan thu muc chua polyglot-studio.exe (hoac nhan Enter de tai bo cai setup.exe moi nhat)'
  if ($manual -and (Test-Path (Join-Path $manual.Trim('" ') 'polyglot-studio.exe'))) {
    $targetDir = $manual.Trim('" ')
  }
}

$localNewExe = Join-Path $ScriptDir 'polyglot-studio.exe'
$useLocalExe = (Test-Path $localNewExe) -and ($targetDir -ne $ScriptDir)

if (-not $targetDir) {
  Write-Host 'Dang tai bo cai dat day du moi nhat tu GitHub...' -ForegroundColor Cyan
  $rel = Invoke-RestMethod -Uri $RepoApi -Headers @{ 'User-Agent' = 'PolyglotUpdater/1.0' }
  $setupAsset = $rel.assets | Where-Object { $_.name -match 'x64-setup\.exe$' } | Sort-Object updated_at -Descending | Select-Object -First 1
  if (-not $setupAsset) { throw 'Khong tim thay file setup.exe tren GitHub Release.' }
  $tmpSetup = Join-Path $env:TEMP $setupAsset.name
  Write-Host "Dang tai $($setupAsset.name)..."
  Invoke-WebRequest -Uri $setupAsset.browser_download_url -OutFile $tmpSetup
  Write-Host 'Dang mo trinh cai dat nang cap de (du lieu progress.sqlite duoc giu nguyen)...'
  Start-Process -FilePath $tmpSetup
  exit 0
}

Write-Host "Thu muc da cai dat: $targetDir" -ForegroundColor Green

$workDir = Join-Path $env:TEMP ('polyglot_update_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $workDir | Out-Null

try {
  $newExePath = $null
  $newVerLabel = 'moi nhat'

  if ($useLocalExe) {
    Write-Host "Su dung file polyglot-studio.exe di kem trong goi cap nhat..."
    $newExePath = $localNewExe
  } else {
    Write-Host 'Dang kiem tra ban cap nhat nhe (~15 MB) tren GitHub...'
    $rel = Invoke-RestMethod -Uri $RepoApi -Headers @{ 'User-Agent' = 'PolyglotUpdater/1.0' }
    $patchAsset = $rel.assets | Where-Object { $_.name -match 'win64-update\.zip$' } | Sort-Object updated_at -Descending | Select-Object -First 1
    if ($patchAsset) {
      $newVerLabel = $patchAsset.name
      $zipPath = Join-Path $workDir $patchAsset.name
      $mb = [Math]::Round(($patchAsset.size / 1MB), 1)
      Write-Host "Dang tai $($patchAsset.name) ($mb MB)..." -ForegroundColor Cyan
      Invoke-WebRequest -Uri $patchAsset.browser_download_url -OutFile $zipPath
      Expand-Archive -Path $zipPath -DestinationPath $workDir -Force
      $foundExe = Get-ChildItem -Path $workDir -Filter 'polyglot-studio.exe' -Recurse | Select-Object -First 1
      if (-not $foundExe) { throw 'Goi zip cap nhat khong chua polyglot-studio.exe.' }
      $newExePath = $foundExe.FullName
    } else {
      $setupAsset = $rel.assets | Where-Object { $_.name -match 'x64-setup\.exe$' } | Sort-Object updated_at -Descending | Select-Object -First 1
      if (-not $setupAsset) { throw 'Khong tim thay goi cap nhat nao tren GitHub.' }
      $tmpSetup = Join-Path $workDir $setupAsset.name
      Write-Host "Dang tai bo cai nang cap $($setupAsset.name)..." -ForegroundColor Cyan
      Invoke-WebRequest -Uri $setupAsset.browser_download_url -OutFile $tmpSetup
      Start-Process -FilePath $tmpSetup -Wait
      exit 0
    }
  }

  $destExe = Join-Path $targetDir 'polyglot-studio.exe'
  $backupExe = Join-Path $targetDir 'polyglot-studio.exe.bak'

  $applyScript = @"
`$ErrorActionPreference = 'Stop'
Get-Process -Name 'polyglot-studio' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 800
if (Test-Path '$destExe') { Copy-Item '$destExe' '$backupExe' -Force }
Copy-Item '$newExePath' '$destExe' -Force
"@

  if (Test-DirWritable $targetDir) {
    Invoke-Expression $applyScript
  } else {
    Write-Host 'Thu muc cai dat can quyen Administrator de ghi de. Vui long bam Yes tren hop thoai UAC...' -ForegroundColor Yellow
    $enc = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($applyScript))
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -ArgumentList "-NoProfile -ExecutionPolicy Bypass -EncodedCommand $enc"
  }

  Write-Host "Cap nhat thanh cong ($newVerLabel)! Toan bo goi am thanh (packs) va du lieu hoc tap duoc giu nguyen." -ForegroundColor Green
  Start-Process -FilePath $destExe
} finally {
  Remove-Item $workDir -Recurse -Force -ErrorAction SilentlyContinue
}
