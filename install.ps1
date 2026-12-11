#!/usr/bin/env pwsh
# AGY Aurora — Windows installer.
# Copies the plugin into the AGY Lab / Antigravity plugins directory (auto-detected).
# It never modifies agy-powertools or any other plugin.
[CmdletBinding()]
param(
  [switch]$Force,
  [string]$Target = '',
  [switch]$KeepEnv,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Error 'Node.js 20+ is required. Install it from https://nodejs.org/ and retry.'
}

$nodeArgs = @('scripts/install.mjs')
if ($Force) { $nodeArgs += '--force' }
if ($KeepEnv) { $nodeArgs += '--keep-env' }
if ($DryRun) { $nodeArgs += '--dry-run' }
if ($Target) { $nodeArgs += "--target=$Target" }

Push-Location $root
try {
  & node @nodeArgs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}
