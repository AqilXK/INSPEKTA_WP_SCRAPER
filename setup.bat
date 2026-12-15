@echo off
if /i not "%INSPEKTA_SETUP_CONSOLE%"=="1" (
    set "INSPEKTA_SETUP_CONSOLE=1"
    start "INSPEKTA First-Time Setup" "%ComSpec%" /k ""%~f0""
    exit /b 0
)
setlocal
cd /d "%~dp0"
title INSPEKTA First-Time Setup

echo === INSPEKTA first-time setup ===
echo This installs the Flask and Next.js requirements, builds the dashboard,
echo and then opens the new dashboard.
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python 3.11 or newer was not found on PATH.
    echo Install Python from https://www.python.org/downloads/
    echo Enable "Add python.exe to PATH", then run setup.bat again.
    goto :fail
)
python -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)"
if errorlevel 1 (
    echo [ERROR] Python 3.11 or newer is required.
    goto :fail
)

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js 20.9 or newer was not found on PATH.
    echo Install the Node.js LTS version from https://nodejs.org/
    echo Restart this window after installation, then run setup.bat again.
    goto :fail
)
node -e "const [major,minor]=process.versions.node.split('.').map(Number); process.exit(major > 20 || (major === 20 && minor >= 9) ? 0 : 1)"
if errorlevel 1 (
    echo [ERROR] Node.js 20.9 or newer is required. Install Node.js LTS.
    goto :fail
)

if not exist ".env" (
    echo [ERROR] The .env file is missing.
    echo Copy .env.example to .env, enter the required credentials, and run setup again.
    goto :fail
)

set "RECREATE_VENV=1"
if exist ".venv\Scripts\python.exe" if exist ".venv\pyvenv.cfg" (
    python -c "import pathlib,sys; p=pathlib.Path('.venv')/'pyvenv.cfg'; c={k.strip():v.strip() for k,v in (line.split('=',1) for line in p.read_text().splitlines() if '=' in line)}; sys.exit(0 if pathlib.Path(c.get('home','')).resolve()==pathlib.Path(sys.base_prefix).resolve() else 1)" >nul 2>nul
    if not errorlevel 1 set "RECREATE_VENV="
)

if defined RECREATE_VENV (
    echo [1/5] Creating a Python environment for this PC...
    python -m venv --clear .venv
    if errorlevel 1 goto :fail
)

echo [2/5] Installing Python dependencies...
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto :fail
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :fail

echo [3/5] Installing Playwright Chromium...
".venv\Scripts\python.exe" -m playwright install chromium
if errorlevel 1 goto :fail

echo [4/5] Installing Next.js dependencies...
pushd "NewTemplate"
npx --yes pnpm@12.3.4 install --frozen-lockfile
if errorlevel 1 (
    popd
    goto :fail
)

echo [5/5] Building the Next.js dashboard...
if exist ".next" rmdir /s /q ".next"
if exist ".next" (
    echo [ERROR] Could not remove the previous Next.js build in NewTemplate\.next.
    popd
    goto :fail
)
npx --yes pnpm@12.3.4 build
if errorlevel 1 (
    popd
    goto :fail
)
node -e "const fs=require('fs');const m=JSON.parse(fs.readFileSync('.next/server/app-paths-manifest.json','utf8'));if(!m['/api/[...path]/route']){console.error('The runtime Flask API proxy route was not included in the production build.');process.exit(1)};const r=JSON.parse(fs.readFileSync('.next/routes-manifest.json','utf8'));if(r.rewrites.beforeFiles.some(x=>x.source==='/api/:path*')){console.error('A stale build-time API rewrite is still present.');process.exit(1)}"
if errorlevel 1 (
    echo [ERROR] The production build is missing the runtime Flask API proxy.
    popd
    goto :fail
)
echo [OK] Production build verified: API proxy reads FLASK_API_URL when Next.js starts.
popd

echo.
echo Setup complete. Starting the dashboard...
call run_dashboard.bat
if errorlevel 1 (
    echo.
    echo [ERROR] Setup finished, but the dashboard launcher reported a failure.
    goto :fail
)
echo.
echo [OK] Setup and dashboard startup completed.
echo This Command Prompt will stay open. Type EXIT when you are done.
exit /b 0

:fail
echo.
echo Setup could not finish. Resolve the error above and run setup.bat again.
echo This Command Prompt will stay open. Type EXIT when you are done.
exit /b 1
