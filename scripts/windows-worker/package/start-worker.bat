@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [FormPilot] Node.js LTS not found. Opening guide-bn.txt.
  start "" notepad "%~dp0guide-bn.txt"
  if /I not "%FORMPILOT_NO_PAUSE%"=="1" pause
  exit /b 1
)
node "%~dp0tools\start.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"
if /I not "%FORMPILOT_NO_PAUSE%"=="1" pause
endlocal & exit /b %EXIT_CODE%
