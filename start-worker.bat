@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [FormPilot] Node.js LTS was not found in PATH. Install Node.js LTS first: https://nodejs.org/
  pause
  exit /b 1
)

if not exist "apps\worker\dist\browser\main.js" (
  echo [FormPilot] Worker build not found - running setup-worker.bat first...
  call "%~dp0setup-worker.bat" --no-pause
  if errorlevel 1 (
    echo [FormPilot] Setup failed. Fix the error above and run setup-worker.bat again.
    pause
    exit /b 1
  )
)

if not exist "scripts\windows-worker\.env" (
  echo [FormPilot] scripts\windows-worker\.env not found. Copy .env.example to .env and fill WORKER_API_TOKEN first.
  pause
  exit /b 1
)

echo [FormPilot] Starting Browser Worker supervisor (auto-restarts the worker if it stops)...
echo [FormPilot] Logs: scripts\windows-worker\logs\browser-worker.log
node "scripts\windows-worker\browser-worker-supervisor.cjs" --env "scripts\windows-worker\.env"
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo [FormPilot] Browser Worker supervisor stopped with code %EXIT_CODE%.
  if /I not "%FORMPILOT_NO_PAUSE%"=="1" pause
)
endlocal & exit /b %EXIT_CODE%
