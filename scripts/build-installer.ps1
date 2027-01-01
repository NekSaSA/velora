param([string]$OutDir = "release")
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $Csc)) { throw "csc.exe not found at $Csc" }
$OutRoot = Join-Path $Root $OutDir
$ZipPath = Join-Path $OutRoot "Velora-3.1.2-Portable.zip"
$IconPath = Join-Path $Root "build\icon.ico"
$ManifestPath = Join-Path $Root "webview2-host\app.manifest"
$SrcPath = Join-Path $Root "webview2-installer\InstallerForm.cs"
$SetupOut = Join-Path $OutRoot "Velora-Setup-3.1.2.exe"

foreach ($req in @($ZipPath, $IconPath, $ManifestPath, $SrcPath)) {
    if (-not (Test-Path $req)) { throw "Missing required file: $req" }
}
if (Test-Path $SetupOut) { Remove-Item $SetupOut -Force }

Write-Host "Compiling Velora-Setup-3.1.2.exe with embedded ZIP payload..."
& $Csc /nologo /target:winexe /platform:x64 /optimize+ /utf8output `
    "/out:$SetupOut" `
    "/win32icon:$IconPath" `
    "/win32manifest:$ManifestPath" `
    "/resource:$ZipPath,VeloraPayload.zip" `
    /r:System.dll `
    /r:System.Core.dll `
    /r:System.Drawing.dll `
    /r:System.Windows.Forms.dll `
    /r:System.IO.Compression.dll `
    /r:System.IO.Compression.FileSystem.dll `
    $SrcPath

if ($LASTEXITCODE -ne 0) { throw "Installer compilation failed with exit code $LASTEXITCODE" }

$sizeMb = [Math]::Round((Get-Item $SetupOut).Length / 1MB, 2)
Write-Host "DONE! Velora-Setup-3.1.2.exe = $sizeMb MB"
