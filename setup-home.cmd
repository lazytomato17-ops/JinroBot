@echo off
setlocal
cd /d "%~dp0legacy" || exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" || goto neednode
call npm ci --ignore-scripts --no-audit --no-fund || goto failed
call npm run home:setup || goto failed
if not exist .env copy .env.example .env >nul || goto failed
echo Setup complete. Configure legacy\.env before using start-home.cmd.
if not defined CI pause
exit /b 0
:neednode
echo Install Node.js 22 or newer (x64).
:failed
if not defined CI pause
exit /b 1
