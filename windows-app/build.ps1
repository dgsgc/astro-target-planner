# Build Astro Target Planner for Windows (x64): the app, a zip to run it without installing, and MSIX packages.
# Runs on Windows with the .NET SDK and the Windows SDK (GitHub's windows-latest has both).
#
#   powershell -ExecutionPolicy Bypass -File windows-app\build.ps1             # app, zip and Store MSIX (unsigned)
#   powershell -ExecutionPolicy Bypass -File windows-app\build.ps1 -TestSign   # also a test MSIX signed with a
#                                                                              # throwaway certificate (.cer beside it)
# The identity is the Store listing's (Partner Center → Product identity), the same as the PWABuilder package.
param(
    [string]$Name = "AstroImagingTools.AstroTargetPlanner",
    [string]$Publisher = "CN=12002DEA-96D2-4923-89C1-DE1926B30977",
    [string]$PublisherDisplay = "Astro Imaging Tools",
    [switch]$TestSign
)
$ErrorActionPreference = "Stop"
$Here = $PSScriptRoot
$Out = Join-Path $Here "build"
if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
New-Item -ItemType Directory -Force -Path $Out | Out-Null

$Version = (Get-Content (Join-Path $Here "VERSION")).Trim()
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "VERSION must be a.b.c, got $Version" }

$Stage = Join-Path $Out "stage"
dotnet publish (Join-Path $Here "src\AstroTargetPlanner.csproj") -c Release -o $Stage --nologo
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }
Get-ChildItem $Stage -Filter *.pdb | Remove-Item
Get-ChildItem $Stage -Filter *.xml | Remove-Item
if (-not (Test-Path (Join-Path $Stage "WebView2Loader.dll"))) { throw "WebView2Loader.dll is missing from the build" }

Compress-Archive -Path (Join-Path $Stage "*") -DestinationPath (Join-Path $Out "Astro-Target-Planner-$Version-win-x64.zip")

# The package: the app, the manifest and the logos.
$Manifest = (Get-Content -Raw (Join-Path $Here "msix\AppxManifest.xml")).
    Replace("@NAME@", $Name).Replace("@PUBLISHER@", $Publisher).
    Replace("@PUBLISHER_DISPLAY@", $PublisherDisplay).Replace("@VERSION@", "$Version.0")
Set-Content -Path (Join-Path $Stage "AppxManifest.xml") -Value $Manifest -Encoding utf8
Copy-Item -Recurse -Force (Join-Path $Here "msix\Assets") (Join-Path $Stage "Assets")

$Kit = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter makeappx.exe |
    Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
if (-not $Kit) { throw "makeappx.exe not found: install the Windows SDK" }
$Msix = Join-Path $Out "Astro-Target-Planner-Store.msix"
& $Kit.FullName pack /o /d $Stage /p $Msix | Select-String -Pattern "^MakeAppx : (error|warning)|Package creation" | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw "makeappx failed" }

# The Store listing began with a bundle, and Partner Center then only takes bundles: the same package in one.
$BundleDir = Join-Path $Out "bundle"
New-Item -ItemType Directory -Force -Path $BundleDir | Out-Null
Copy-Item $Msix (Join-Path $BundleDir "Astro-Target-Planner-x64.msix")
& $Kit.FullName bundle /o /bv "$Version.0" /d $BundleDir /p (Join-Path $Out "Astro-Target-Planner-Store.msixbundle") | Select-String -Pattern "error|warning|succeeded" | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw "makeappx bundle failed" }
Remove-Item -Recurse -Force $BundleDir

if ($TestSign) {
    # A throwaway self-signed certificate whose subject matches the Publisher, only for test installs: the PC must
    # trust Astro-Target-Planner-test.cer (Local Machine → Trusted People) to install the test package.
    $Test = Join-Path $Out "Astro-Target-Planner-test.msix"
    Copy-Item $Msix $Test
    $Cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $Publisher -CertStoreLocation Cert:\CurrentUser\My `
        -KeyUsage DigitalSignature -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
    Export-Certificate -Cert $Cert -FilePath (Join-Path $Out "Astro-Target-Planner-test.cer") | Out-Null
    $Pfx = Join-Path $env:TEMP "atp-test.pfx"
    $Plain = [guid]::NewGuid().ToString()
    $Pw = ConvertTo-SecureString -String $Plain -Force -AsPlainText
    Export-PfxCertificate -Cert $Cert -FilePath $Pfx -Password $Pw | Out-Null
    & (Join-Path $Kit.DirectoryName "signtool.exe") sign /fd SHA256 /f $Pfx /p $Plain $Test
    if ($LASTEXITCODE -ne 0) { throw "signtool failed" }
    Remove-Item $Pfx
    Remove-Item "Cert:\CurrentUser\My\$($Cert.Thumbprint)"
}
Get-ChildItem $Out -File | ForEach-Object { Write-Host ("{0} ({1:N1} MB)" -f $_.Name, ($_.Length / 1MB)) }
