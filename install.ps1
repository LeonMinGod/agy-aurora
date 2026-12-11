#!/usr/bin/env pwsh
# AGY Aurora — Windows installer.
# Copies the plugin into Antigravity's standard plugins directory.
# It never modifies agy-powertools or any other plugin.
[CmdletBinding()]
param(
  [switch]$Force,
  [string]$Target = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Error 'Node.js 20+ is required. Install it from https://nodejs.org/ and retry.'
}

$nodeArgs = @()
if ($Force) { $nodeArgs += '--force' }
if ($Target) { $nodeArgs += "--target=$Target" }

Push-Location $root
try {
  & node "scripts/install.mjs" @args
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}
