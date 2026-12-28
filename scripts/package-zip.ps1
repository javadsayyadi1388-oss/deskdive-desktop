<#
.SYNOPSIS
  Package a clean DeskDive Desktop source zip (no node_modules, dist,
  Rust target dirs, .git, or previous release zips) and print its SHA256.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\package-zip.ps1
  powershell -ExecutionPolicy Bypass -File scripts\package-zip.ps1 -Out C:\tmp\deskdive-src.zip

  Default output: release\deskdive-desktop-<version>-src.zip
  (<version> is read from package.json).
#>
param(
    [string]$Out
)

$ErrorActionPreference = 'Stop'

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root

$Version = '0.0.0'
$Pkg = Get-Content (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json
if ($Pkg.version) { $Version = $Pkg.version }

if (-not $Out) {
    $Out = Join-Path $Root "release\deskdive-desktop-$Version-src.zip"
}
$OutDir = Split-Path -Parent $Out
if ($OutDir -and -not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}
if (Test-Path $Out) { Remove-Item $Out -Force }

# Stage a clean copy, excluding build/dependency dirs at any depth
# (covers src-tauri\target as well as a top-level target).
$ExcludeDirs = @('node_modules', 'dist', 'target', '.git', 'release', 'coverage', '.vite')
$Stage = Join-Path ([System.IO.Path]::GetTempPath()) ("deskdive-src-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Stage -Force | Out-Null

try {
    # robocopy exit codes 0-7 are success variants; 8+ is a real failure.
    & robocopy $Root $Stage /E /XD @ExcludeDirs /XF '*.zip' '.DS_Store' /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }

    Compress-Archive -Path (Join-Path $Stage '*') -DestinationPath $Out -CompressionLevel Optimal
}
finally {
    Remove-Item $Stage -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "Created: $Out"
$Hash = Get-FileHash $Out -Algorithm SHA256
Write-Host "SHA256:  $($Hash.Hash)"
