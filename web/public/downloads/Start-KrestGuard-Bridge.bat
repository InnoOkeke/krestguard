@echo off
title KrestGuard Local Privacy Bridge (Nym Mixnet -> BNB Chain)
echo.
echo  ================================================================
echo   KrestGuard Local Privacy Bridge (Nym 5-Hop Mixnet -> BNB Chain)
echo   Shields Rabby, MetaMask, OKX, Foundry & AI Agents automatically
echo  ================================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [!] Node.js 22+ is required to run the KrestGuard Privacy Bridge.
  echo     Download it from https://nodejs.org and double-click this file again.
  echo.
  pause
  exit /b 1
)

set "KG_DIR=%USERPROFILE%\.krestguard\krestguard"

if exist "%~dp0cli\proxy.mjs" (
  set "KG_DIR=%~dp0"
) else if not exist "%KG_DIR%\cli\proxy.mjs" (
  echo [*] First-time setup: downloading KrestGuard Bridge to %KG_DIR%...
  where git >nul 2>nul
  if %errorlevel% neq 0 (
    echo [!] Git is required for first-time download: https://git-scm.com/downloads
    pause
    exit /b 1
  )
  mkdir "%USERPROFILE%\.krestguard" 2>nul
  git clone --depth 1 https://github.com/InnoOkeke/krestguard.git "%KG_DIR%"
  if %errorlevel% neq 0 (
    echo [!] Failed to download KrestGuard repository.
    pause
    exit /b 1
  )
)

if not exist "%KG_DIR%\cli\node_modules\@nymproject\mix-fetch" (
  echo [*] Installing Nym mix-fetch SDK (one-time)...
  call npm --prefix "%KG_DIR%\cli" install --no-audit --no-fund
  if %errorlevel% neq 0 (
    echo [!] Dependency install failed.
    pause
    exit /b 1
  )
)

echo [*] Starting KrestGuard Privacy Bridge on http://127.0.0.1:8549 ...
echo     Keep this window open while using Rabby, MetaMask, or OKX Wallet.
echo     Open https://krestguard.vercel.app to click "Add Private BNB Network".
echo.
node "%KG_DIR%\cli\proxy.mjs"
pause
