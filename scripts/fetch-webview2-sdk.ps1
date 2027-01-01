param(
    [string]$Version = "1.0.2903.40"
)
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$LibDir = Join-Path $Root "webview2-host\lib"
$CoreDll = Join-Path $LibDir "Microsoft.Web.WebView2.Core.dll"
$WinFormsDll = Join-Path $LibDir "Microsoft.Web.WebView2.WinForms.dll"
$LoaderDll = Join-Path $LibDir "WebView2Loader.dll"

if ((Test-Path $CoreDll) -and (Test-Path $WinFormsDll) -and (Test-Path $LoaderDll)) {
    Write-Host "WebView2 SDK DLLs already present in webview2-host\lib\"
    exit 0
}

New-Item -ItemType Directory -Force -Path $LibDir | Out-Null

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("sonora-wv2-" + [Guid]::NewGuid().ToString("N"))
$NupkgPath = Join-Path $TempDir "webview2.zip"
$ExtractDir = Join-Path $TempDir "pkg"
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

try {
    $Url = "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/$Version"
    Write-Host "Downloading Microsoft.Web.WebView2 $Version from NuGet..."
    Invoke-WebRequest -Uri $Url -OutFile $NupkgPath -UseBasicParsing

    Write-Host "Extracting WebView2 SDK binaries..."
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($NupkgPath, $ExtractDir)

    $CoreSrc = Join-Path $ExtractDir "lib\net462\Microsoft.Web.WebView2.Core.dll"
    if (-not (Test-Path $CoreSrc)) {
        $CoreSrc = Join-Path $ExtractDir "lib\net45\Microsoft.Web.WebView2.Core.dll"
    }
    $WinFormsSrc = Join-Path $ExtractDir "lib\net462\Microsoft.Web.WebView2.WinForms.dll"
    if (-not (Test-Path $WinFormsSrc)) {
        $WinFormsSrc = Join-Path $ExtractDir "lib\net45\Microsoft.Web.WebView2.WinForms.dll"
    }
    $LoaderSrc = Join-Path $ExtractDir "runtimes\win-x64\native\WebView2Loader.dll"

    foreach ($s in @($CoreSrc, $WinFormsSrc, $LoaderSrc)) {
        if (-not (Test-Path $s)) { throw "Missing expected file inside NuGet package: $s" }
    }

    Copy-Item $CoreSrc $CoreDll -Force
    Copy-Item $WinFormsSrc $WinFormsDll -Force
    Copy-Item $LoaderSrc $LoaderDll -Force
    Write-Host "WebView2 SDK $Version installed into webview2-host\lib\"
}
finally {
    if (Test-Path $TempDir) {
        Remove-Item $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
