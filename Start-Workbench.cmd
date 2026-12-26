@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo [Entelecheia] 正在启动世界观察台...
node "src\workbench\cli.ts" --serve --open %*
if errorlevel 1 pause
endlocal
