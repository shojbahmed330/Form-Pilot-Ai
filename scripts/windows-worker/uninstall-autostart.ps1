param(
  [Parameter(Mandatory = $true)][string]$RepoRoot
)
$ErrorActionPreference = 'SilentlyContinue'
$RepoRoot = (Resolve-Path $RepoRoot).Path
$taskName = 'FormPilot Browser Worker'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'FormPilot Browser Worker.lnk'

try { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction Stop; Write-Host "[FormPilot] Removed scheduled task '$taskName'." } catch { }
if (Test-Path -LiteralPath $startupShortcut) {
  Remove-Item -LiteralPath $startupShortcut -Force
  Write-Host "[FormPilot] Removed Startup shortcut."
}

# Stop a running supervisor/worker started from this folder.
$runDir = Join-Path $RepoRoot 'scripts\windows-worker\.run'
foreach ($name in @('supervisor.pid', 'worker.pid')) {
  $file = Join-Path $runDir $name
  if (Test-Path -LiteralPath $file) {
    $pidValue = 0
    [void][int]::TryParse((Get-Content -LiteralPath $file -Raw).Trim(), [ref]$pidValue)
    if ($pidValue -gt 0) {
      $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
      if ($proc -and $proc.ProcessName -eq 'node') {
        try { Stop-Process -Id $pidValue -Force -ErrorAction Stop; Write-Host "[FormPilot] Stopped $name (pid $pidValue)." } catch { }
      }
    }
    Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
  }
}
Write-Host "[FormPilot] Autostart uninstalled."
