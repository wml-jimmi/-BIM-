@echo off
chcp 65001 >nul
cd /d "%~dp0"
node.exe scripts\start-local.mjs
if not errorlevel 1 exit /b 0
pause
exit /b 1
