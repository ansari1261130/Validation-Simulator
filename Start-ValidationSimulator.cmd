@echo off
rem Starts the Validation Simulator and opens it in your default browser.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.2+ is required. Install it from https://nodejs.org & pause & exit /b 1)
node -e "require('exceljs'); require('diff')" >nul 2>nul
if errorlevel 1 (
  echo Dependencies are missing or incomplete: run npm.cmd ci in this folder, then launch again.
  pause
  exit /b 1
)
start "" http://localhost:5179
node --use-system-ca server.js
pause
