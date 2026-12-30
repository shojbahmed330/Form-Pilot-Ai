param(
  [Parameter(Mandatory = $true)][string]$PackageRoot
)
$ErrorActionPreference = 'Stop'
$PackageRoot = (Resolve-Path $PackageRoot).Path
$vbs = Join-Path $PackageRoot 'tools\start-worker-hidden.vbs'
$taskName = 'FormPilot Browser Worker'
if (-not (Test-Path -LiteralPath $vbs)) {
  throw "Missing $vbs"
}

# Remember the absolute node.exe path so scheduled tasks at logon do not depend
# on a custom PATH setup.
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nodeCommand) {
  throw 'Node.js LTS was not found in PATH. Install Node.js LTS first.'
}
Set-Content -LiteralPath (Join-Path $PackageRoot 'tools\node-path.txt') -Value $nodeCommand.Source -Encoding ASCII

$registered = $false
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B `"$vbs`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'FormPilot Browser Worker (Playwright) on this PC' -Force | Out-Null
  $registered = $true
  Write-Host "[FormPilot] অটোস্টার্ট বসানো হয়েছে: Windows Scheduled Task '$taskName' (লগইনে চালু হবে, ব্যর্থ হলে আবার চেষ্টা করবে)।"
} catch {
  Write-Host "[FormPilot] Scheduled Task বসানো যায়নি: $($_.Exception.Message)"
}

$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'FormPilot Browser Worker.lnk'
if (-not $registered) {
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($startupShortcut)
  $shortcut.TargetPath = 'wscript.exe'
  $shortcut.Arguments = "//B `"$vbs`""
  $shortcut.WorkingDirectory = $PackageRoot
  $shortcut.Description = 'FormPilot Browser Worker'
  $shortcut.Save()
  Write-Host "[FormPilot] অটোস্টার্ট Startup ফোল্ডারে বসানো হয়েছে: $startupShortcut"
} else {
  if (Test-Path -LiteralPath $startupShortcut) { Remove-Item -LiteralPath $startupShortcut -Force -ErrorAction SilentlyContinue }
}
