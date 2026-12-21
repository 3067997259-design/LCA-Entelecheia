@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo [Entelecheia] 正在启动河湾小镇双视角沙盒工作台...
node "src\workbench\cli.ts" --serve %*
endlocal
