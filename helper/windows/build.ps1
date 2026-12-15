# Build the Astro Plan Sender installer for Windows (x64). Runs on Windows;
# needs Inno Setup 6 (installed with Chocolatey if missing). Mirrors the Astro
# Rig Monitor's Windows build: a pinned standalone Python with cryptography, the
# sendwin package, and a per-user Inno Setup installer.
#
#   powershell -ExecutionPolicy Bypass -File windows\build.ps1
#
# Result: windows\build\Astro-Plan-Sender-Setup.exe
param([string]$Build = "", [switch]$NoInstaller)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Here  = $PSScriptRoot
$Out   = Join-Path $Here "build"
$Stage = Join-Path $Out "stage"
$Cache = Join-Path $env:LOCALAPPDATA "asiair-plan-sender-build"

# Standalone Python (astral-sh/python-build-standalone), pinned by checksum —
# the same release the Astro Rig Monitor Windows app uses.
$PbsTag = "20261110"
$PbsPy  = "3.12.16"
$PbsSha = "e23fe5b16926de1d81661b1a97352e89fb167549c55a6825796ccd0f32ec7f1b"
$PbsName = "cpython-$PbsPy+$PbsTag-x86_64-pc-windows-msvc-install_only.tar.gz"

if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
New-Item -ItemType Directory -Force -Path $Stage, $Cache | Out-Null

Write-Host "Python $PbsPy"
$Tarball = Join-Path $Cache $PbsName
if (-not (Test-Path $Tarball)) {
    $Url = "https://github.com/astral-sh/python-build-standalone/releases/download/$PbsTag/" + $PbsName.Replace("+", "%2B")
    Invoke-WebRequest -Uri $Url -OutFile "$Tarball.part"
    Move-Item "$Tarball.part" $Tarball
}
if ((Get-FileHash -Algorithm SHA256 $Tarball).Hash.ToLower() -ne $PbsSha) {
    Remove-Item $Tarball
    throw "checksum mismatch: $PbsName"
}
tar -xzf $Tarball -C $Stage                 # gives $Stage\python
$Py = Join-Path $Stage "python\python.exe"

Write-Host "Packages"
& $Py -m pip install --quiet --disable-pip-version-check --no-warn-script-location `
    -r (Join-Path $Here "requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "pip failed" }

Write-Host "The app"
$App = Join-Path $Stage "app"
New-Item -ItemType Directory -Force -Path $App | Out-Null
Copy-Item -Recurse (Join-Path $Here "sendwin") (Join-Path $App "sendwin")
Get-ChildItem -Path $App -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force
# Python finds app\ through a .pth file (a shortcut can't set PYTHONPATH).
Set-Content -Path (Join-Path $Stage "python\Lib\site-packages\asiair-plan-sender.pth") -Value "..\..\..\app" -Encoding ascii
& $Py -m compileall -q $App | Out-Null

$Version = (Get-Content (Join-Path $Here "VERSION")).Trim()
if (-not $Build) {
    try { $Build = (git -C (Split-Path -Parent $Here) rev-list --count HEAD 2>$null).Trim() } catch { }
    if (-not $Build) { $Build = "0" }
}
Set-Content -Path (Join-Path $Stage "VERSION") -Value $Version -Encoding ascii
Set-Content -Path (Join-Path $Stage "BUILD") -Value $Build -Encoding ascii
Copy-Item (Join-Path $Here "icon.ico") (Join-Path $Stage "icon.ico")
# The licence and the third-party notices go beside the program (installer and Store copy).
$Root = Split-Path (Split-Path $Here)
Copy-Item (Join-Path $Root "LICENSE"), (Join-Path $Root "THIRD-PARTY-NOTICES.md") $Stage

# Check the bundle runs before packing it: imports, then an offline self-test
# (parse a plan, build the import_plan calls, match a filter to a wheel slot).
& $Py -s -B -m sendwin._selftest
if ($LASTEXITCODE -ne 0) { throw "the bundled Python failed its self-test" }

if ($NoInstaller) {
    Write-Host "Staged (no installer): $Stage"
    return
}

Write-Host "Installer"
$Iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (-not (Test-Path $Iscc)) {
    choco install innosetup -y --no-progress | Out-Null
}
& $Iscc /Q "/DAppVersion=$Version" "/DStage=$Stage" "/O$Out" (Join-Path $Here "installer.iss")
if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed" }
$Exe = Join-Path $Out "Astro-Plan-Sender-Setup.exe"
$Hash = (Get-FileHash -Algorithm SHA256 $Exe).Hash.ToLower()
Write-Host "Built $Exe ($([math]::Round((Get-Item $Exe).Length / 1MB)) MB), version $Version build $Build, SHA-256 $Hash"
