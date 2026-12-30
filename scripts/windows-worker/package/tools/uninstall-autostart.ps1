param(
  [Parameter(Mandatory = $true)][string]$PackageRoot
)
$ErrorActionPreference = 'SilentlyContinue'
$PackageRoot = (Resolve-Path $PackageRoot).Path
$taskName = 'FormPilot Browser Worker'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'FormPilot Browser Worker.lnk'
try {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction Stop
  Write-Host "[FormPilot] Scheduled Task '$taskName' সরানো হয়েছে।"
} catch { }
if (Test-Path -LiteralPath $startupShortcut) {
  Remove-Item -LiteralPath $startupShortcut -Force
  Write-Host "[FormPilot] Startup shortcut সরানো হয়েছে।"
}
Remove-Item -LiteralPath (Join-Path $PackageRoot 'tools\node-path.txt') -Force -ErrorAction SilentlyContinue
Write-Host "[FormPilot] Autostart সরানো সম্পন্ন।"
