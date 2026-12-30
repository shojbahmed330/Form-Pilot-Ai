@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-worker\install-autostart.ps1" -RepoRoot "%~dp0."
if errorlevel 1 (
  echo [FormPilot] Autostart install failed.
  pause
  exit /b 1
)
pause
endlocal
