@echo off
setlocal
cd /d "%~dp0"
set "NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "NO_PAUSE=1"

where node >nul 2>nul
if errorlevel 1 (
  echo [FormPilot] Node.js LTS was not found in PATH. Install Node.js LTS first: https://nodejs.org/
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

echo [FormPilot] Installing dependencies (pnpm)...
where pnpm >nul 2>nul
if errorlevel 1 (
  where corepack >nul 2>nul
  if errorlevel 1 (
    echo [FormPilot] pnpm/corepack not found. Trying: npm install -g pnpm@12.27.0
    call npm install -g pnpm@12.27.0
  ) else (
    call corepack enable
    call corepack prepare pnpm@12.27.0 --activate
  )
  if errorlevel 1 (
    echo [FormPilot] Could not install pnpm. Use a Node.js LTS build that includes Corepack or run: npm install -g pnpm
    if "%NO_PAUSE%"=="0" pause
    exit /b 1
  )
)

call pnpm install --frozen-lockfile
if errorlevel 1 (
  echo [FormPilot] pnpm install failed.
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)
call pnpm --filter @formpilot/shared build
if errorlevel 1 (
  echo [FormPilot] Shared package build failed.
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)
call pnpm --filter @formpilot/worker build
if errorlevel 1 (
  echo [FormPilot] Browser worker build failed.
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

echo [FormPilot] Installing Playwright Chromium (npx playwright install chromium)...
pushd "apps\worker"
call npx playwright install chromium
set "PW_EXIT=%ERRORLEVEL%"
popd
if not "%PW_EXIT%"=="0" (
  echo [FormPilot] Playwright Chromium install failed.
  if "%NO_PAUSE%"=="0" pause
  exit /b 1
)

if not exist "scripts\windows-worker\.env" (
  copy /Y "scripts\windows-worker\.env.example" "scripts\windows-worker\.env" >nul
  echo [FormPilot] Created scripts\windows-worker\.env
  echo [FormPilot] Open it in Notepad and fill WORKER_API_TOKEN yourself (Render -^> formpilot-api -^> Environment).
)

echo.
echo [FormPilot] Setup complete.
echo   1. Edit scripts\windows-worker\.env (fill WORKER_API_TOKEN; WORKER_ID is shop-pc-1 by default).
echo   2. Double-click start-worker.bat to start the Browser Worker.
echo   3. Optional: run install-worker-autostart.bat so it starts automatically when Windows logs in.
echo   4. Health check: http://127.0.0.1:3002/health
if "%NO_PAUSE%"=="0" pause
endlocal
