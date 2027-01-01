param([string]$OutDir = "release")
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $Csc)) {
    throw "csc.exe not found at $Csc"
}

$LibDir = Join-Path $Root "webview2-host\lib"
$CoreDll = Join-Path $LibDir "Microsoft.Web.WebView2.Core.dll"
$WinFormsDll = Join-Path $LibDir "Microsoft.Web.WebView2.WinForms.dll"
$LoaderDll = Join-Path $LibDir "WebView2Loader.dll"

if (-not ((Test-Path $CoreDll) -and (Test-Path $WinFormsDll) -and (Test-Path $LoaderDll))) {
    & (Join-Path $PSScriptRoot "fetch-webview2-sdk.ps1")
}

$IconPath = Join-Path $Root "build\icon.ico"
$ManifestPath = Join-Path $Root "webview2-host\app.manifest"

foreach ($f in @($CoreDll, $WinFormsDll, $LoaderDll, $IconPath, $ManifestPath)) {
    if (-not (Test-Path $f)) { throw "Missing required file: $f" }
}

Write-Host "[1/4] Building React renderer (vite build)..."
& npm.cmd run build:renderer
if ($LASTEXITCODE -ne 0) { throw "vite build failed with exit code $LASTEXITCODE" }

$OutRoot = Join-Path $Root $OutDir
$PortableDir = Join-Path $OutRoot "Velora-Portable"
$ZipPath = Join-Path $OutRoot "Velora-3.1.1-Portable.zip"

if (Test-Path $PortableDir) { Remove-Item $PortableDir -Recurse -Force }
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
New-Item -ItemType Directory -Force -Path $PortableDir | Out-Null

$ExeOut = Join-Path $PortableDir "Velora.exe"
$CsFiles = Get-ChildItem (Join-Path $Root "webview2-host") -Filter "*.cs" | ForEach-Object { $_.FullName }

Write-Host "[2/4] Compiling Velora.exe with csc.exe..."
$CscArgs = @(
    "/nologo",
    "/target:winexe",
    "/platform:x64",
    "/optimize+",
    "/utf8output",
    "/out:$ExeOut",
    "/win32icon:$IconPath",
    "/win32manifest:$ManifestPath",
    "/r:$CoreDll",
    "/r:$WinFormsDll",
    "/r:System.dll",
    "/r:System.Core.dll",
    "/r:System.Drawing.dll",
    "/r:System.Windows.Forms.dll",
    "/r:System.Net.Http.dll",
    "/r:System.Security.dll",
    "/r:System.Web.Extensions.dll",
    "/r:System.IO.Compression.dll",
    "/r:System.IO.Compression.FileSystem.dll"
) + $CsFiles

& $Csc @CscArgs
if ($LASTEXITCODE -ne 0) { throw "csc.exe failed with exit code $LASTEXITCODE" }

Write-Host "[3/4] Assembling portable package..."
Copy-Item $CoreDll $PortableDir -Force
Copy-Item $WinFormsDll $PortableDir -Force
Copy-Item $LoaderDll $PortableDir -Force
Copy-Item $IconPath $PortableDir -Force
Copy-Item (Join-Path $Root "dist") (Join-Path $PortableDir "www") -Recurse -Force

Write-Host "[4/4] Creating Portable ZIP archive..."
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $PortableDir,
    $ZipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
)

$exeSize = [Math]::Round((Get-Item $ExeOut).Length / 1MB, 2)
$zipSize = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Write-Host "DONE! Velora.exe = $exeSize MB | Portable ZIP = $zipSize MB"
