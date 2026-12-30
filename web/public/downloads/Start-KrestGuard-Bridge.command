#!/usr/bin/env bash
set -euo pipefail

echo ""
echo " ================================================================"
echo "  KrestGuard Local Privacy Bridge (Nym 5-Hop Mixnet -> BNB Chain)"
echo "  Shields Rabby, MetaMask, OKX, Foundry & AI Agents automatically"
echo " ================================================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js 22+ is required. Install from https://nodejs.org and re-run."
  read -r -p "Press Enter to exit..."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
KG_DIR="$HOME/.krestguard/krestguard"

if [ -f "$SCRIPT_DIR/cli/proxy.mjs" ]; then
  KG_DIR="$SCRIPT_DIR"
elif [ ! -f "$KG_DIR/cli/proxy.mjs" ]; then
  echo "[*] First-time setup: cloning KrestGuard Bridge to $KG_DIR..."
  mkdir -p "$HOME/.krestguard"
  git clone --depth 1 https://github.com/InnoOkeke/krestguard.git "$KG_DIR"
fi

if [ ! -d "$KG_DIR/cli/node_modules/@nymproject/mix-fetch" ]; then
  echo "[*] Installing Nym mix-fetch SDK (one-time)..."
  npm --prefix "$KG_DIR/cli" install --no-audit --no-fund
fi

echo "[*] Starting KrestGuard Privacy Bridge on http://127.0.0.1:8549 ..."
echo "    Keep this window open while using Rabby, MetaMask, or OKX Wallet."
echo "    Open https://krestguard.vercel.app to click 'Add Private BNB Network'."
echo ""
exec node "$KG_DIR/cli/proxy.mjs"
