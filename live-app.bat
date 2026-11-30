@echo off
rem Mindustry SCADA Live view - standalone window (production build, low RAM)
cd /d "%~dp0"
set PORT=3737

if not exist node_modules (
  echo Installing dependencies, first run only...
  call npm install || goto :fail
)

rem Rebuild when the build is missing, or run "live-app.bat rebuild" after changing code
if "%1"=="rebuild" if exist .next rmdir /s /q .next
if not exist .next\BUILD_ID (
  echo Building app, first run only...
  call npm run build || goto :fail
)

rem Start the server minimized unless it's already running
powershell -NoProfile -Command "try{(Invoke-WebRequest -UseBasicParsing http://localhost:%PORT%/api/live -TimeoutSec 1)|Out-Null;exit 0}catch{exit 1}"
if errorlevel 1 (
  start "Mindustry Live server" /min cmd /c "npx next start -p %PORT%"
  timeout /t 4 /nobreak >nul
)

rem Open as its own app window (Edge ships with Windows; falls back to Chrome, then default browser)
start "" msedge --app=http://localhost:%PORT%/live --window-size=1400,900 2>nul || start "" chrome --app=http://localhost:%PORT%/live 2>nul || start "" http://localhost:%PORT%/live
exit /b 0

:fail
echo Something went wrong. See the messages above.
pause
