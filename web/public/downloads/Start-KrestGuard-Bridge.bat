@echo off
setlocal
title KrestGuard Local Privacy Bridge

echo.
echo ================================================================
echo  KrestGuard Local Privacy Bridge - Nym Mixnet to BNB Chain
echo  Shields Rabby, MetaMask, OKX, Foundry and AI Agents
echo ================================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
set "KG_DIR=%USERPROFILE%\.krestguard\krestguard"

if exist "%SCRIPT_DIR%\cli\proxy.mjs" set "KG_DIR=%SCRIPT_DIR%"
if exist "%KG_DIR%\cli\proxy.mjs" goto update_repo

echo [*] First-time setup: downloading KrestGuard Bridge to "%KG_DIR%"...
where git >nul 2>nul
if errorlevel 1 goto no_git

if not exist "%USERPROFILE%\.krestguard" mkdir "%USERPROFILE%\.krestguard"
git clone --depth 1 https://github.com/InnoOkeke/krestguard.git "%KG_DIR%"
if errorlevel 1 goto clone_failed
goto check_deps

:update_repo
where git >nul 2>nul
if errorlevel 1 goto check_deps
git -C "%KG_DIR%" pull --ff-only >nul 2>nul

:check_deps
if exist "%KG_DIR%\cli\node_modules\@nymproject\mix-fetch\package.json" goto start_bridge

echo [*] Installing Nym mix-fetch SDK - one-time setup...
pushd "%KG_DIR%\cli"
call npm install --no-audit --no-fund
set "NPM_ERR=%errorlevel%"
popd
if not "%NPM_ERR%"=="0" goto npm_failed

:start_bridge
echo.
echo [*] Starting KrestGuard Privacy Bridge on http://127.0.0.1:8549
echo     Keep this window open while using Rabby, MetaMask, or OKX.
echo     Open https://krestguard.vercel.app - it will auto-detect the bridge.
echo.
node "%KG_DIR%\cli\proxy.mjs"
echo.
echo [!] KrestGuard Privacy Bridge stopped.
goto end_pause

:no_node
echo [!] Node.js 22+ is required to run KrestGuard Privacy Bridge.
echo     Install it from https://nodejs.org then double-click this file again.
goto end_pause

:no_git
echo [!] Git is required for first-time setup.
echo     Install it from https://git-scm.com/downloads then double-click again.
goto end_pause

:clone_failed
echo [!] Could not download KrestGuard from GitHub. Check your internet connection.
goto end_pause

:npm_failed
echo [!] Failed to install @nymproject/mix-fetch dependencies.
goto end_pause

:end_pause
echo.
pause
endlocal
