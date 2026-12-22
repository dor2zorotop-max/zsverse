param(
    [ValidateSet('release-candidate','acceptance','compatibility','production')]
    [string]$Mode = 'release-candidate',
    [ValidatePattern('^[a-z0-9][a-z0-9-]{0,60}$')]
    [string]$PreviewId,
    [string]$CloudOrigin,
    [string]$CloudCaFile
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$cacheRoot = Join-Path $projectRoot '.build-cache'
$env:CARGO_HOME = Join-Path $cacheRoot 'cargo-home'
$env:CARGO_TARGET_DIR = Join-Path $cacheRoot 'v12-target'
$env:npm_config_cache = Join-Path $cacheRoot 'npm-cache'
$env:TEMP = Join-Path $cacheRoot 'temp/portable'
$env:TMP = $env:TEMP
$env:CARGO_NET_OFFLINE = 'true'
$env:RUSTUP_AUTO_INSTALL = '0'
# Compile-time boundaries; a process environment cannot upgrade a delivered build.
$env:XIANYU_APP_MODE = $Mode
$env:VITE_APP_MODE = $Mode
$env:XIANYU_BILLING_TEST_BUILD = if ($Mode -in @('acceptance','compatibility')) { '1' } else { '0' }
if ($CloudOrigin) {
    $uri = [Uri]$CloudOrigin
    if ($uri.Scheme -ne 'https' -or $uri.AbsolutePath -ne '/' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) { throw 'Cloud origin must be a credential-free HTTPS origin' }
    if ($Mode -eq 'compatibility') { throw 'Personal compatibility cannot be combined with a cloud identity' }
    $env:XIANYU_CLOUD_ORIGIN = $CloudOrigin.TrimEnd('/')
} else { Remove-Item Env:XIANYU_CLOUD_ORIGIN -ErrorAction SilentlyContinue }
if ($CloudCaFile) {
    if (!$CloudOrigin) { throw 'Public CA pin requires a cloud origin' }
    $pem = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $CloudCaFile))
    if (!$pem.Contains('-----BEGIN CERTIFICATE-----') -or $pem.Contains('PRIVATE KEY')) { throw 'Only a public certificate may enter a client build' }
    $env:XIANYU_CLOUD_CA_PEM = $pem
} else { Remove-Item Env:XIANYU_CLOUD_CA_PEM -ErrorAction SilentlyContinue }
$env:VITE_APP_VERSION = if ($PreviewId -eq 'v2-unslop-20261123') { 'v2.0.0-ui-preview' } elseif ($PreviewId -eq 'v2-platform') { 'v2.0.0-platform-preview' } elseif ($PreviewId) { "v1.14.1-$PreviewId" } else { 'v1.14.1-precloud-release' }
$env:XIANYU_FRESH_ACCEPTANCE_ROOT = if ($Mode -eq 'compatibility') {
    'D:\咸鱼AI运营助手数据\temp\v1.14.0-precloud-p0'
} else { "D:\咸鱼AI运营助手数据\temp\v1.14.1-precloud-release\$Mode" }
if ($PreviewId) { $env:XIANYU_FRESH_ACCEPTANCE_ROOT = "D:\咸鱼AI运营助手数据\temp\v1.14.1-precloud-release\$PreviewId\$Mode" }
if ($Mode -eq 'production') { throw 'Production distribution remains blocked pending cloud configuration, authorization and commercial approval.' }
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
# Serialize the entire frontend + native build, not just Cargo's target directory.
$buildLock=$null
$deadline=(Get-Date).AddMinutes(10)
while(!$buildLock){
 try{$buildLock=[IO.File]::Open((Join-Path $cacheRoot 'portable-build.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}catch{
  if((Get-Date) -gt $deadline){throw 'Another portable build is still running'}
  Start-Sleep -Milliseconds 500
 }
}
Push-Location $PSScriptRoot
try {
    & npm.cmd run tauri -- build --no-bundle -- --offline --locked
    if ($LASTEXITCODE -ne 0) { throw "Portable build failed ($LASTEXITCODE)" }
} finally {
    Pop-Location
    $buildLock.Dispose()
}
