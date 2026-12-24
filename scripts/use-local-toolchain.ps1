# Dot-source this file in PowerShell to activate the portable H:\FormPilotTools toolchain:
#   . .\scripts\use-local-toolchain.ps1
$projectRoot = Split-Path -Parent $PSScriptRoot
$candidateRoots = @(
  $env:FORM_PILOT_TOOLS
  (Join-Path (Split-Path -Parent $projectRoot) 'FormPilotTools')
  'H:\FormPilotTools'
) | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'dev-env.ps1')) }

$toolchainRoot = $candidateRoots | Select-Object -First 1
if (-not $toolchainRoot) {
  throw 'Portable FormPilot toolchain not found. Expected H:\FormPilotTools\dev-env.ps1.'
}

. (Join-Path $toolchainRoot 'dev-env.ps1')
