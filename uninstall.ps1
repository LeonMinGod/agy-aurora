#!/usr/bin/env pwsh
# AGY Aurora — Windows uninstaller.
# Removes ONLY plugins/agy-aurora/. Your media files are never deleted.
[CmdletBinding()]
param(
  [switch]$PurgeData,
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
if ($PurgeData) { $nodeArgs += '--purge-data' }
if ($Target) { $nodeArgs += "--target=$Target" }

Push-Location $root
try {
  & node "scripts/uninstall.mjs" @args
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}
