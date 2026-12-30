param(
  [Parameter(Mandatory = $true)][string]$RepoRoot
)
$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path $RepoRoot).Path
$vbs = Join-Path $RepoRoot 'scripts\windows-worker\start-worker-hidden.vbs'
$taskName = 'FormPilot Browser Worker'
if (-not (Test-Path -LiteralPath $vbs)) {
  throw "Missing $vbs"
}

# Preferred: Scheduled Task at logon with automatic restart if the supervisor exits.
$registered = $false
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B `"$vbs`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'FormPilot Browser Worker (Playwright) on this PC' -Force | Out-Null
  $registered = $true
  Write-Host "[FormPilot] Autostart installed as Windows Scheduled Task '$taskName' (runs at logon, restarts on failure)."
} catch {
  Write-Host "[FormPilot] Scheduled Task registration was not permitted: $($_.Exception.Message)"
}

# Fallback (no admin required): Startup folder shortcut.
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'FormPilot Browser Worker.lnk'
if (-not $registered) {
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($startupShortcut)
  $shortcut.TargetPath = 'wscript.exe'
  $shortcut.Arguments = "//B `"$vbs`""
  $shortcut.WorkingDirectory = $RepoRoot
  $shortcut.Description = 'FormPilot Browser Worker'
  $shortcut.Save()
  Write-Host "[FormPilot] Autostart installed in the current user's Startup folder: $startupShortcut"
} else {
  if (Test-Path -LiteralPath $startupShortcut) { Remove-Item -LiteralPath $startupShortcut -Force -ErrorAction SilentlyContinue }
}

if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'scripts\windows-worker\.env'))) {
  Write-Host "[FormPilot] Reminder: fill scripts\windows-worker\.env (WORKER_API_TOKEN) and run setup-worker.bat before starting."
}
Write-Host "[FormPilot] Start now with start-worker.bat, or sign out/in to let autostart launch it hidden."
