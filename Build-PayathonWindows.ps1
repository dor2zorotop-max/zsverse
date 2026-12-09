param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [switch]$ControlledIngress
)

$ErrorActionPreference = 'Stop'
$version = '4.0.0-rc.27'
$app = Join-Path $PSScriptRoot '咸鱼AI运营助手.v1'
$output = New-Item -ItemType Directory -Path $OutputDirectory
$config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $app 'src-tauri/tauri.conf.json') | ConvertFrom-Json
$product = "$($config.productName) rc.27"
$override = @{version='4.0.0';productName=$product;bundle=@{windows=@{nsis=@{startMenuFolder=$product}}}}
$overridePath = Join-Path $output.FullName 'tauri-build.json'
[IO.File]::WriteAllText($overridePath, ($override | ConvertTo-Json -Depth 8))

$env:XIANYU_APP_MODE = 'production'
$env:XIANYU_PAYATHON_BUILD = '1'
$env:XIANYU_CLOUD_ORIGIN = 'https://zhishuverse.cn'
$env:XIANYU_CONTROLLED_INGRESS = if ($ControlledIngress) { '1' } else { '0' }
$env:XIANYU_BILLING_TEST_BUILD = '0'
$env:VITE_APP_MODE = 'production'
$env:VITE_APP_VERSION = "v$version"
Remove-Item Env:XIANYU_FRESH_ACCEPTANCE_ROOT,Env:XIANYU_CLOUD_CA_PEM -ErrorAction SilentlyContinue

Push-Location $app
try {
    & npm.cmd run tauri -- build --config $overridePath --bundles nsis -- --locked
    if ($LASTEXITCODE) { throw "Windows build failed ($LASTEXITCODE)" }
    $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $app 'src-tauri/target' }
    $files = foreach ($pair in @(
        @{source="release/bundle/nsis/${product}_4.0.0_x64-setup.exe";name="ZSVerse-$version-x64-setup.exe"},
        @{source='release/xianyu-ai-operations-assistant.exe';name='ZSVerse.exe'}
    )) {
        $path = Join-Path $output.FullName $pair.name
        Copy-Item -LiteralPath (Join-Path $target $pair.source) -Destination $path
        $file = Get-Item -LiteralPath $path
        @{name=$file.Name;sizeBytes=$file.Length;sha256=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant();
          signature=(Get-AuthenticodeSignature -LiteralPath $path).Status.ToString()}
    }
    $manifest = @{version=$version;candidate=$true;mode='production';origin=$env:XIANYU_CLOUD_ORIGIN;
        rehearsalData=(Join-Path $env:LOCALAPPDATA 'ZSVerse/Payathon');gitHead=(git -C $PSScriptRoot rev-parse HEAD);files=@($files)}
    [IO.File]::WriteAllText((Join-Path $output.FullName 'windows-build.json'), ($manifest | ConvertTo-Json -Depth 6))
    $checksum = $files | Where-Object name -like '*setup.exe'
    [IO.File]::WriteAllText((Join-Path $output.FullName 'SHA256SUMS.txt'), "$($checksum.sha256)  $($checksum.name)`n")
} finally {
    Pop-Location
}
