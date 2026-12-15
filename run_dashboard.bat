@echo off
setlocal
cd /d "%~dp0"
title INSPEKTA Dashboard Launcher

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] Python dependencies are not installed. Run setup.bat first.
    pause
    exit /b 1
)
if not exist "NewTemplate\.next\BUILD_ID" (
    echo [ERROR] The Next.js dashboard has not been built. Run setup.bat first.
    pause
    exit /b 1
)
if not exist "NewTemplate\node_modules\next\dist\bin\next" (
    echo [ERROR] The Next.js dependency is missing. Run setup.bat again from this project folder.
    pause
    exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not available in PATH for this Windows session.
    echo Install Node.js 20.9 or newer, restart Windows, and run setup.bat again.
    pause
    exit /b 1
)
node -e "const [major,minor]=process.versions.node.split('.').map(Number); process.exit(major > 20 || (major === 20 && minor >= 9) ? 0 : 1)"
if errorlevel 1 (
    echo [ERROR] Node.js 20.9 or newer is required to run the dashboard.
    pause
    exit /b 1
)
node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(5001,'0.0.0.0',()=>s.close(()=>process.exit(0)))"
if errorlevel 1 (
    echo [ERROR] Port 5001 is already in use. Close the other service before starting INSPEKTA.
    pause
    exit /b 1
)
node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(3000,'0.0.0.0',()=>s.close(()=>process.exit(0)))"
if errorlevel 1 (
    echo [ERROR] Port 3000 is already in use. Close the other service before starting INSPEKTA.
    pause
    exit /b 1
)

set "HOST=127.0.0.1"
set "INSPEKTA_API_PORT=5001"
set "FLASK_API_URL=http://127.0.0.1:5001"

echo Starting the Flask API on localhost:5001...
start "INSPEKTA Flask API" /D "%CD%" cmd /k ""%CD%\.venv\Scripts\python.exe" -u "%CD%\serve.py""

echo Waiting for the Flask API to start...
for /L %%i in (1,1,30) do (
    curl.exe --silent --output NUL --fail http://127.0.0.1:5001/api/auth/status >nul 2>&1
    if not errorlevel 1 goto :start_frontend
    timeout /t 1 /nobreak >nul
)
echo [ERROR] Flask did not respond on port 5001. Check its console window.
echo Press any key to keep this message visible and close the launcher.
pause >nul
exit /b 1

:start_frontend
echo Starting the new dashboard on port 3000...
start "INSPEKTA Next.js Dashboard" /D "%CD%\NewTemplate" cmd /k "set FLASK_API_URL=http://127.0.0.1:5001 && set PORT=3000 && node .\node_modules\next\dist\bin\next start --hostname 0.0.0.0"

echo Waiting for the dashboard to start...
for /L %%i in (1,1,30) do (
    curl.exe --silent --fail http://127.0.0.1:3000/ 2>nul | findstr.exe /I /C:"INSPEKTA" >nul
    if not errorlevel 1 goto :open_dashboard
    timeout /t 1 /nobreak >nul
)
echo [ERROR] Next.js did not respond on port 3000. Check its console window.
echo The Next.js console should show the startup error. Confirm setup.bat completed successfully
echo and that the production build exists in NewTemplate\.next.
echo Press any key to keep this message visible and close the launcher.
pause >nul
exit /b 1

:open_dashboard
curl.exe --silent --fail http://127.0.0.1:3000/api/auth/status 2>nul | findstr.exe /I /C:"admin" >nul
if errorlevel 1 (
    echo [ERROR] The dashboard is running, but its API proxy cannot reach Flask on port 5001.
    echo Confirm the Next.js console was started from the updated project and FLASK_API_URL is set to port 5001.
    echo Press any key to keep this message visible and close the launcher.
    pause >nul
    exit /b 1
)
start "" "http://localhost:3000"
echo.
echo Dashboard: http://localhost:3000
echo Keep the Flask API and Next.js console windows open while using INSPEKTA.
exit /b 0
