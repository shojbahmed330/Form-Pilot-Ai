@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [FormPilot] Node.js LTS was not found in PATH.
  echo [FormPilot] Opening guide-bn.txt - install Node.js LTS first, then run setup.bat again.
  start "" notepad "%~dp0guide-bn.txt"
  pause
  exit /b 1
)
node "%~dp0tools\setup.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [FormPilot] Setup failed with code %EXIT_CODE%. See guide-bn.txt.
)
if /I not "%FORMPILOT_NO_PAUSE%"=="1" pause
endlocal & exit /b %EXIT_CODE%
