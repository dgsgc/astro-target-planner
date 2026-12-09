# CI: install the built Windows app silently, check it, and uninstall it.
# Touches no rig — it only runs the offline self-test from the installed bundle
# and checks the registry/shortcut the installer writes.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Exe = Join-Path $PSScriptRoot "build\Astro-Plan-Sender-Setup.exe"
$App = Join-Path $env:LOCALAPPDATA "Programs\Astro Plan Sender"
$Py  = Join-Path $App "python\python.exe"

Write-Host "== install silently"
Start-Process $Exe -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
if (-not (Test-Path (Join-Path $App "python\pythonw.exe"))) { throw "not installed" }

Write-Host "== the installed bundle passes its self-test"
& $Py -s -B -m sendwin._selftest
if ($LASTEXITCODE -ne 0) { throw "self-test failed in the installed bundle" }

Write-Host "== the asiairplan:// link is registered to this app"
$cmd = (Get-ItemProperty "HKCU:\Software\Classes\asiairplan\shell\open\command" -ErrorAction Stop)."(default)"
if ($cmd -notmatch "sendwin") { throw "asiairplan command doesn't point at the app: $cmd" }
if (-not (Get-ItemProperty "HKCU:\Software\Classes\.asiairplan" -ErrorAction SilentlyContinue)) { throw ".asiairplan type not registered" }
$lnk = Join-Path ([Environment]::GetFolderPath("Programs")) "Astro Plan Sender.lnk"
if (-not (Test-Path $lnk)) { throw "no Start-menu shortcut" }

Write-Host "== serve the page headlessly and read it back"
& $Py -s -B -c "import json,urllib.request;from sendwin import core,server,_selftest;u,h,s=server.serve(core.parse_plan_file(json.dumps(_selftest.SAMPLE).encode()));print('heading' if 'Send direct to ASIAIR' in urllib.request.urlopen(u).read().decode() else 'NO HEADING');h.shutdown()"
if ($LASTEXITCODE -ne 0) { throw "server check failed" }

Write-Host "== uninstall"
Start-Process (Join-Path $App "unins000.exe") -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
# The uninstaller hands over to a copy of itself and returns at once: wait until it has finished
# (its uninstall entry is the last thing it removes).
$Key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{E4F7B3A1-9C2D-4E6B-8A0F-7D1C2B3E4F50}_is1"
for ($i = 0; $i -lt 90 -and ((Test-Path $Key) -or (Test-Path (Join-Path $App "python"))); $i++) { Start-Sleep 1 }
Start-Sleep 3

Write-Host "== update over 0.1.4 (named ASIAIR Plan Sender before the rename)"
$Old = Join-Path $env:TEMP "old-sender-setup.exe"
Invoke-WebRequest "https://github.com/dgsgc/astro-target-planner/releases/download/sender-win-v0.1.4/ASIAIR-Plan-Sender-Setup.exe" -OutFile $Old
Start-Process $Old -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
for ($i = 0; $i -lt 60 -and -not (Test-Path (Join-Path ([Environment]::GetFolderPath("Programs")) "ASIAIR Plan Sender.lnk")); $i++) { Start-Sleep 1 }
Write-Host "download: $((Get-Item $Old).Length) bytes; Start menu: $((Get-ChildItem ([Environment]::GetFolderPath('Programs')) -Name) -join ', ')"
$OldApp = Join-Path $env:LOCALAPPDATA "Programs\ASIAIR Plan Sender"
$OldLnk = Join-Path ([Environment]::GetFolderPath("Programs")) "ASIAIR Plan Sender.lnk"
if (-not (Test-Path $OldLnk)) { throw "0.1.4 didn't install" }
Start-Process $Exe -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
if (Test-Path $OldLnk) { throw "old shortcut left behind after the update" }
if (-not (Test-Path $lnk)) { throw "no Astro Plan Sender shortcut after the update" }
$v = (Get-Content (Join-Path $OldApp "VERSION")).Trim()
if ($v -ne (Get-Content (Join-Path $PSScriptRoot "VERSION")).Trim()) { throw "the update didn't replace the old install (VERSION $v)" }
$uninst = Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" | Get-ItemProperty | Where-Object { $_.DisplayName -like "*Plan Sender*" }
if (@($uninst).Count -ne 1 -or $uninst.DisplayName -ne "Astro Plan Sender") { throw "uninstall entries: $(@($uninst).DisplayName -join ', ')" }
$App = $OldApp
Start-Process (Join-Path $App "unins000.exe") -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
for ($i = 0; $i -lt 60 -and (Test-Path (Join-Path $App "python")); $i++) { Start-Sleep 1 }
Start-Sleep 2
if (Test-Path (Join-Path $App "python")) { throw "app folder still there" }
if (Get-ItemProperty "HKCU:\Software\Classes\asiairplan\shell\open\command" -ErrorAction SilentlyContinue) { throw "asiairplan key left behind" }
Write-Host "all good"
exit 0
