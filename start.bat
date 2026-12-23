@echo off
setlocal
cd /d "%~dp0"
title Beiduofen

where node >nul 2>nul
if errorlevel 1 (
  echo [Beiduofen] Node.js 20+ was not found. Install it from https://nodejs.org/ and run start.bat again.
  pause
  exit /b 1
)

node scripts\start.mjs
if errorlevel 1 (
  echo.
  echo [Beiduofen] Startup did not finish. See the message above.
  pause
)
endlocal
