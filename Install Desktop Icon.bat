@echo off
setlocal
title Drift Hall — Install Desktop Icon
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is required. Install Node.js LTS from https://nodejs.org/
  pause
  exit /b 1
)

echo.
echo  Installing Desktop shortcut for Drift Hall...
echo.
node "%~dp0scripts\install-shortcut.mjs"
if errorlevel 1 (
  echo Failed to create desktop shortcut.
  pause
  exit /b 1
)

echo.
echo  Done! Double-click "Drift Hall" on your Desktop anytime.
echo.
timeout /t 4 >nul
