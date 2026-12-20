@echo off
setlocal
title Entelecheia E1 - Model comparison
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 is required. Install it and start this file again.
  pause
  exit /b 1
)
node.exe "%~dp0prototype\e1\bench-server.cjs" --open
if errorlevel 1 pause
endlocal
