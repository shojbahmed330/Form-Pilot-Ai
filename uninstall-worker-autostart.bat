@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-worker\uninstall-autostart.ps1" -RepoRoot "%~dp0."
pause
endlocal
