@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if not exist "%~dp0tools\install-autostart.ps1" (
  echo [FormPilot] Package files are incomplete. Extract the whole zip first.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install-autostart.ps1" -PackageRoot "%~dp0."
if errorlevel 1 (
  echo [FormPilot] Autostart install failed. See guide-bn.txt.
)
pause
endlocal
