@echo off
setlocal
cd /d "%~dp0legacy" || exit /b 1
node home-ai.cjs
if errorlevel 1 pause
