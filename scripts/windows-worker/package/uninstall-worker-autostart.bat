@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\uninstall-autostart.ps1" -PackageRoot "%~dp0."
pause
endlocal
