param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [switch]$ControlledIngress,
    [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$CertificateThumbprint
)

$ErrorActionPreference = 'Stop'
$app = Join-Path $PSScriptRoot '咸鱼AI运营助手.v1'
$config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $app 'src-tauri/tauri.conf.json') | ConvertFrom-Json
$product = $config.productName
$package = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json
$version = $package.version
if ($version -notmatch '^1\.0\.\d+$' -or $config.version -ne $version) { throw 'Tauri version does not match the release version' }
$output = New-Item -ItemType Directory -Path $OutputDirectory
$windows = @{nsis=@{startMenuFolder=$product}}
if ($CertificateThumbprint) {
    $cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$CertificateThumbprint"
    if (!$cert.HasPrivateKey -or $cert.NotAfter -le (Get-Date) -or
        '1.3.6.1.5.5.7.3.3' -notin $cert.EnhancedKeyUsageList.ObjectId) {
        throw 'A valid code signing certificate is required'
    }
    $windows += @{certificateThumbprint=$CertificateThumbprint;digestAlgorithm='sha256';timestampUrl='http://timestamp.digicert.com';tsp=$true}
}
$override = @{bundle=@{windows=$windows}}
$overridePath = Join-Path $output.FullName 'tauri-build.json'
[IO.File]::WriteAllText($overridePath, ($override | ConvertTo-Json -Depth 8))

$env:XIANYU_APP_MODE = 'production'
$env:XIANYU_ZSVERSE_V1 = '1'
$env:XIANYU_CLOUD_ORIGIN = 'https://zhishuverse.cn'
$env:XIANYU_CONTROLLED_INGRESS = if ($ControlledIngress) { '1' } else { '0' }
$env:XIANYU_BILLING_TEST_BUILD = '0'
$env:VITE_APP_MODE = 'production'
$env:VITE_APP_VERSION = $version
Remove-Item Env:XIANYU_FRESH_ACCEPTANCE_ROOT,Env:XIANYU_CLOUD_CA_PEM,Env:XIANYU_PAYATHON_BUILD -ErrorAction SilentlyContinue

Push-Location $app
try {
    & npm.cmd run tauri -- build --config $overridePath --bundles nsis -- --locked
    if ($LASTEXITCODE) { throw "Windows build failed ($LASTEXITCODE)" }
    $metadata = cargo metadata --format-version 1 --no-deps --manifest-path (Join-Path $app 'src-tauri/Cargo.toml') | ConvertFrom-Json
    if (!$metadata.target_directory) { throw 'Cargo target directory unavailable' }
    $target = $metadata.target_directory
    $files = foreach ($pair in @(
        @{source="release/bundle/nsis/${product}_${version}_x64-setup.exe";name="ZSVerse-$version-x64-setup.exe"},
        @{source='release/xianyu-ai-operations-assistant.exe';name='ZSVerse.exe'}
    )) {
        $path = Join-Path $output.FullName $pair.name
        Copy-Item -LiteralPath (Join-Path $target $pair.source) -Destination $path
        $file = Get-Item -LiteralPath $path
        if ($file.VersionInfo.ProductVersion -ne $version) { throw "Unexpected version in $($file.Name)" }
        $signature = (Get-AuthenticodeSignature -LiteralPath $path).Status.ToString()
        if ($CertificateThumbprint -and $signature -ne 'Valid') { throw "Signature verification failed for $($file.Name)" }
        @{name=$file.Name;sizeBytes=$file.Length;sha256=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant();signature=$signature}
    }
    $sourceCommit = if ($env:ZSVERSE_BUILD_COMMIT) {
        if ($env:ZSVERSE_BUILD_COMMIT -notmatch '^[a-fA-F0-9]{7,40}$') { throw 'ZSVERSE_BUILD_COMMIT must be a Git commit.' }
        $env:ZSVERSE_BUILD_COMMIT
    } else { git -C $PSScriptRoot rev-parse HEAD }
    $manifest = @{version=$version;controlledIngress=$ControlledIngress.IsPresent;mode='production';origin=$env:XIANYU_CLOUD_ORIGIN;
        rehearsalData=(Join-Path $env:LOCALAPPDATA 'ZSVerse/Payathon');gitHead=$sourceCommit;files=@($files)}
    [IO.File]::WriteAllText((Join-Path $output.FullName 'windows-build.json'), ($manifest | ConvertTo-Json -Depth 6))
    $checksum = $files | Where-Object name -like '*setup.exe'
    [IO.File]::WriteAllText((Join-Path $output.FullName 'SHA256SUMS.txt'), "$($checksum.sha256)  $($checksum.name)`n")
} finally {
    Pop-Location
}
