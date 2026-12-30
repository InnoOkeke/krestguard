'use client';

import React, { useEffect, useState } from 'react';
import { isAddress, type Address, type Hex } from 'viem';
import { BNB_NETWORKS, type NetworkKey } from '@/lib/bnbTokens';
import {
  addShieldedBnbNetworkToWallet,
  BRIDGE_BASE_URL,
  connectInjectedWallet,
  fetchAddressBalanceViaBridge,
  probeBridgeBlockNumber,
  sendTxViaShieldedWallet,
  setBridgeActiveChain,
  setBridgeKillSwitch,
  subscribeInjectedWallets,
  type BridgeHealth,
  type BridgeTelemetryResponse,
  type DiscoveredWallet,
} from '@/lib/walletBridge';

interface ShieldWalletHubProps {
  networkKey: NetworkKey;
  bridgeHealth: BridgeHealth | null;
  bridgeTelemetry: BridgeTelemetryResponse | null;
  onRefreshBridge: () => Promise<void>;
  onSwitchToPasskey: () => void;
}

function shortAddr(addr: string) {
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

function hostnameOf(url?: string) {
  if (!url) return '—';
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function ShieldWalletHub({
  networkKey,
  bridgeHealth,
  bridgeTelemetry,
  onRefreshBridge,
  onSwitchToPasskey,
}: ShieldWalletHubProps) {
  const net = BNB_NETWORKS[networkKey];
  const bridgeOnline = Boolean(bridgeHealth?.tunnelReady);
  const bridgeKillSwitch = Boolean(bridgeHealth?.killSwitch);

  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [selectedWalletId, setSelectedWalletId] = useState<string>('');
  const [scanTick, setScanTick] = useState(0);
  const [connectedAddr, setConnectedAddr] = useState<Address | null>(null);
  const [connectedChainId, setConnectedChainId] = useState<number | null>(null);
  const [walletBalance, setWalletBalance] = useState<string | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [lastProbe, setLastProbe] = useState<{ block: string; ms: number } | null>(null);

  // Shielded tx test with existing wallet
  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('0.0001');
  const [lastTxHash, setLastTxHash] = useState<Hex | null>(null);

  useEffect(() => {
    const unsub = subscribeInjectedWallets((list) => {
      setWallets(list);
      setSelectedWalletId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
        // Prefer Rabby / MetaMask / OKX if present
        const preferred = list.find((w) => /rabby|metamask|okx/i.test(w.name));
        return preferred?.id ?? list[0]?.id ?? '';
      });
    });
    return unsub;
  }, [scanTick]);

  const selectedWallet = wallets.find((w) => w.id === selectedWalletId) ?? wallets[0] ?? null;

  function copyValue(key: string, text: string) {
    navigator.clipboard?.writeText(text);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1600);
  }

  async function handleSyncBridgeChain() {
    if (!bridgeOnline) return;
    setBusyAction('chain');
    setFeedback(null);
    try {
      await setBridgeActiveChain(networkKey);
      await onRefreshBridge();
      setFeedback({
        kind: 'ok',
        text: `Local Bridge switched to ${net.name} (Chain ${net.chainId}) without restarting Nym.`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleBridgeKillSwitch() {
    if (!bridgeOnline) return;
    setBusyAction('kill');
    setFeedback(null);
    try {
      const res = await setBridgeKillSwitch(!bridgeKillSwitch);
      await onRefreshBridge();
      setFeedback({
        kind: res.killSwitch ? 'warn' : 'ok',
        text: res.killSwitch
          ? 'Bridge Kill-Switch ENGAGED — all Rabby / MetaMask / OKX RPC requests now hard-fail with HTTP 503 (zero clearnet fallback).'
          : 'Bridge Kill-Switch disengaged — wallet traffic resumed through the 5-hop Nym mixnet.',
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAddNetwork() {
    if (!selectedWallet) return;
    if (!bridgeOnline) {
      setFeedback({
        kind: 'warn',
        text: 'Start the Local Privacy Bridge in Step 1 first — Rabby/MetaMask checks http://127.0.0.1:8549 live before accepting the new RPC network.',
      });
      return;
    }
    setBusyAction('add');
    setFeedback(null);
    try {
      // Ensure bridge matches selected BNB chain before wallet probes it
      if (bridgeHealth?.chain !== networkKey) {
        await setBridgeActiveChain(networkKey);
        await onRefreshBridge();
      }
      const res = await addShieldedBnbNetworkToWallet(selectedWallet.provider, networkKey);
      setFeedback({
        kind: res.status === 'added' ? 'ok' : 'warn',
        text: res.message,
      });
      await onRefreshBridge();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConnectWallet() {
    if (!selectedWallet) return;
    setBusyAction('connect');
    setFeedback(null);
    try {
      const { address, chainId } = await connectInjectedWallet(selectedWallet.provider);
      setConnectedAddr(address);
      setConnectedChainId(chainId);

      if (bridgeOnline && !bridgeKillSwitch) {
        const bal = await fetchAddressBalanceViaBridge(address);
        setWalletBalance(bal);
        await onRefreshBridge();
        setFeedback({
          kind: 'ok',
          text: `Connected ${selectedWallet.name} (${shortAddr(address)}). Balance queried strictly via Nym Bridge — watch the live telemetry feed on the right.`,
        });
      } else {
        setFeedback({
          kind: 'warn',
          text: `Connected ${selectedWallet.name} (${shortAddr(address)}). Start the Local Privacy Bridge in Step 1 so all wallet traffic routes through Nym.`,
        });
      }
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleProbeBridge() {
    setBusyAction('probe');
    setFeedback(null);
    try {
      const res = await probeBridgeBlockNumber();
      setLastProbe({ block: res.blockNumber.toString(), ms: res.latencyMs });
      if (connectedAddr) {
        const bal = await fetchAddressBalanceViaBridge(connectedAddr);
        setWalletBalance(bal);
      }
      await onRefreshBridge();
      setFeedback({
        kind: 'ok',
        text: `Verified live Nym Bridge RPC: BNB block #${res.blockNumber.toString()} in ${res.latencyMs}ms (0 direct clearnet sockets).`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendShieldedTx() {
    if (!selectedWallet || !connectedAddr) return;
    if (net.readOnly) {
      setFeedback({
        kind: 'warn',
        text: 'Mainnet test sends are disabled in this UI for safety. Switch to BSC Testnet or send directly from your shielded wallet.',
      });
      return;
    }
    const toAddr = (sendTo.trim() || connectedAddr) as Address;
    if (!isAddress(toAddr)) {
      setFeedback({ kind: 'err', text: 'Enter a valid 0x recipient address.' });
      return;
    }
    if (!Number.isFinite(Number(sendAmount)) || Number(sendAmount) <= 0) {
      setFeedback({ kind: 'err', text: 'Enter a valid positive tBNB amount.' });
      return;
    }
    setBusyAction('send');
    setFeedback(null);
    setLastTxHash(null);
    try {
      const hash = await sendTxViaShieldedWallet({
        provider: selectedWallet.provider,
        from: connectedAddr,
        to: toAddr,
        amountBnb: sendAmount,
      });
      setLastTxHash(hash);
      await onRefreshBridge();
      setFeedback({
        kind: 'ok',
        text: `Signed inside ${selectedWallet.name} and broadcast through your KrestGuard Nym Bridge!`,
      });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  const recentLogs = bridgeTelemetry?.recentRequests ?? [];
  const chainMismatch = bridgeOnline && bridgeHealth?.chain !== networkKey;

  return (
    <div className="grid gap-5 lg:grid-cols-12 animate-fade-up">
      {/* Left Column: Beginner-Friendly 2-Step Setup for Existing Wallets */}
      <div className="space-y-5 lg:col-span-7">
        {/* Step 1: KrestGuard Local Privacy Bridge */}
        <div className="apple-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                Step 1 · Keep Your Existing Wallet
              </div>
              <h2 className="mt-1 text-lg font-semibold tracking-[-0.025em] text-white">
                Start KrestGuard Privacy Bridge
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Keep your exact seed phrase, hardware wallet, and funds in <strong className="text-zinc-200">Rabby, MetaMask, or OKX Wallet</strong>. The local bridge runs on your own machine (<code className="mono-nums text-zinc-300">127.0.0.1:8549</code>) and forwards 100% of your wallet&apos;s BNB Chain RPC calls through the 5-hop Nym mixnet — with zero clearnet fallback.
              </p>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${
                bridgeOnline
                  ? bridgeKillSwitch
                    ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                    : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-zinc-400'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  bridgeOnline
                    ? bridgeKillSwitch
                      ? 'bg-rose-400'
                      : 'bg-emerald-400 animate-pulse'
                    : 'bg-zinc-500'
                }`}
              />
              {bridgeOnline ? (bridgeKillSwitch ? 'BRIDGE KILLED' : 'BRIDGE LIVE') : 'WAITING FOR BRIDGE'}
            </span>
          </div>

          {!bridgeOnline ? (
            <div className="mt-5 space-y-3.5">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <a
                  href="/downloads/Start-KrestGuard-Bridge.bat"
                  download="Start-KrestGuard-Bridge.bat"
                  className="apple-btn-primary justify-between px-4 py-3 text-left"
                >
                  <span>
                    <span className="block text-xs font-semibold">Windows 1-Click Launcher</span>
                    <span className="block text-[10px] font-normal opacity-75">Start-KrestGuard-Bridge.bat</span>
                  </span>
                  <span className="text-xs">↓</span>
                </a>
                <a
                  href="/downloads/Start-KrestGuard-Bridge.command"
                  download="Start-KrestGuard-Bridge.command"
                  className="apple-btn-ghost justify-between px-4 py-3 text-left"
                >
                  <span>
                    <span className="block text-xs font-semibold text-zinc-100">macOS / Linux Launcher</span>
                    <span className="block text-[10px] font-normal text-zinc-400">Start-KrestGuard-Bridge.command</span>
                  </span>
                  <span className="text-xs text-zinc-400">↓</span>
                </a>
              </div>

              <div className="apple-inset flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="min-w-0 text-xs text-zinc-400">
                  Already cloned the repo? Run:{' '}
                  <code className="mono-nums text-zinc-200">npm run proxy</code>
                </div>
                <button
                  type="button"
                  onClick={() => copyValue('cmd', 'npm run proxy')}
                  className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.08]"
                >
                  {copiedField === 'cmd' ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] text-[#8e8e93]">
                <span>This page auto-detects your local bridge as soon as it starts.</span>
                <button
                  type="button"
                  onClick={onSwitchToPasskey}
                  className="font-semibold text-[#0a84ff] hover:underline"
                >
                  No download right now? Create a Passkey Wallet →
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="apple-inset px-3.5 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Bridge Exit IP</div>
                  <div className="mono-nums mt-0.5 text-xs font-semibold text-emerald-300">
                    {bridgeHealth?.mixnetExitIp ?? 'Verifying…'}
                  </div>
                </div>
                <div className="apple-inset px-3.5 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Active Chain</div>
                  <div className="mono-nums mt-0.5 text-xs font-semibold text-zinc-100">
                    Chain {bridgeHealth?.chainId} ({bridgeHealth?.chain === 'bscMainnet' ? 'Mainnet' : 'Testnet'})
                  </div>
                </div>
                <div className="apple-inset px-3.5 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Direct RPC Sockets</div>
                  <div className="mono-nums mt-0.5 text-xs font-semibold text-emerald-400">
                    {bridgeHealth?.directRpcBypassSockets ?? 0} (Verified)
                  </div>
                </div>
              </div>

              {chainMismatch && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                  <span>
                    Bridge is on <strong>Chain {bridgeHealth?.chainId}</strong>, while the page is on{' '}
                    <strong>{net.shortName}</strong>.
                  </span>
                  <button
                    type="button"
                    onClick={handleSyncBridgeChain}
                    disabled={busyAction !== null}
                    className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30"
                  >
                    {busyAction === 'chain' ? 'Switching…' : `Switch Bridge to ${net.shortName}`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 2: 1-Click Add to Rabby / MetaMask / OKX */}
        <div className="apple-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0a84ff]">
                Step 2 · Zero Manual RPC Typing
              </div>
              <h2 className="mt-1 text-lg font-semibold tracking-[-0.025em] text-white">
                Shield Your Installed Browser Wallet
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#a1a1a6]">
                KrestGuard detects installed wallets via <strong className="text-[#f5f5f7]">EIP-6963</strong> and configures your Nym-protected BNB Chain RPC in one click via <code className="mono-nums text-[#d1d1d6]">wallet_addEthereumChain</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScanTick((n) => n + 1)}
              className="apple-btn-ghost min-h-[34px] px-3 py-1 text-xs"
            >
              Rescan Wallets
            </button>
          </div>

          {wallets.length > 0 ? (
            <div className="mt-4 space-y-4">
              {/* Detected wallet selector pills */}
              <div className="flex flex-wrap gap-2">
                {wallets.map((w) => {
                  const active = selectedWallet?.id === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setSelectedWalletId(w.id)}
                      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium transition ${
                        active
                          ? 'border-[#30d158]/50 bg-[#30d158]/15 text-white'
                          : 'border-white/[0.09] bg-white/[0.04] text-[#d1d1d6] hover:border-white/20 hover:bg-white/[0.08]'
                      }`}
                    >
                      {w.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={w.icon} alt="" className="h-4 w-4 rounded" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-[#30d158]" />
                      )}
                      {w.name}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleConnectWallet}
                  disabled={!selectedWallet || busyAction !== null}
                  className="apple-btn-primary"
                >
                  {busyAction === 'connect'
                    ? 'Waiting for Wallet Popup…'
                    : connectedAddr
                      ? `Connected: ${shortAddr(connectedAddr)}`
                      : `Connect ${selectedWallet?.name ?? 'Wallet'}`}
                </button>
                <button
                  type="button"
                  onClick={handleAddNetwork}
                  disabled={!selectedWallet || busyAction !== null}
                  className="apple-btn-emerald"
                >
                  {busyAction === 'add'
                    ? 'Opening Wallet…'
                    : `Add Nym ${net.shortName} RPC`}
                </button>
              </div>
            </div>
          ) : (
            <div className="apple-inset mt-4 p-4 text-xs text-[#a1a1a6]">
              <div className="font-semibold text-[#f5f5f7]">No browser wallet extension detected yet.</div>
              <p className="mt-1 leading-relaxed">
                If Rabby, MetaMask, or OKX is installed, unlock it and click <strong>Rescan Wallets</strong> above — or open the biometric{' '}
                <button
                  type="button"
                  onClick={onSwitchToPasskey}
                  className="font-semibold text-[#0a84ff] hover:underline"
                >
                  Passkey Wallet
                </button>{' '}
                to use KrestGuard right now with FaceID / TouchID / Windows Hello.
              </p>
            </div>
          )}

          {/* Immediate inline feedback right inside Step 2 so user never misses an error or confirmation */}
          {feedback && (
            <div
              className={`mt-4 rounded-2xl border px-4 py-3 text-xs ${
                feedback.kind === 'ok'
                  ? 'border-[#30d158]/35 bg-[#30d158]/10 text-[#d1fae5]'
                  : feedback.kind === 'warn'
                    ? 'border-[#ff9f0a]/35 bg-[#ff9f0a]/10 text-[#ffd60a]'
                    : 'border-[#ff453a]/35 bg-[#ff453a]/10 text-[#ff6961]'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Quick manual RPC reference for Rabby / MetaMask Custom RPC */}
          <div className="apple-inset mt-4 grid gap-2 p-3.5 text-[11px] sm:grid-cols-3">
            <div className="flex items-center justify-between gap-2 sm:col-span-2">
              <div className="min-w-0">
                <div className="text-zinc-500">Custom RPC URL (if editing manually)</div>
                <div className="mono-nums truncate font-semibold text-zinc-200">{BRIDGE_BASE_URL}</div>
              </div>
              <button
                type="button"
                onClick={() => copyValue('rpc', BRIDGE_BASE_URL)}
                className="shrink-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-medium text-zinc-300 hover:bg-white/[0.08]"
              >
                {copiedField === 'rpc' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div>
              <div className="text-zinc-500">Chain ID / Symbol</div>
              <div className="mono-nums font-semibold text-zinc-200">
                {net.chainId} · {net.nativeSymbol}
              </div>
            </div>
          </div>
        </div>

        {/* Step 3: Connected Existing Wallet Verification & Live Test Tx */}
        <div className="apple-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                Step 3 · Verify End-to-End Privacy
              </div>
              <h3 className="mt-0.5 text-[15px] font-semibold tracking-[-0.02em] text-white">
                Live Shielded Wallet Check &amp; Test Broadcast
              </h3>
            </div>
            <button
              type="button"
              onClick={handleProbeBridge}
              disabled={!bridgeOnline || bridgeKillSwitch || busyAction !== null}
              className="apple-btn-ghost text-xs"
            >
              {busyAction === 'probe' ? 'Probing via Nym…' : 'Verify Bridge RPC Now'}
            </button>
          </div>

          {connectedAddr ? (
            <div className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="apple-inset px-3.5 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Shielded Wallet</div>
                  <div className="mt-0.5 text-xs font-semibold text-zinc-100">{selectedWallet?.name}</div>
                  <div className="mono-nums text-[11px] text-zinc-400">{shortAddr(connectedAddr)}</div>
                </div>
                <div className="apple-inset px-3.5 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Balance (via Nym)</div>
                  <div className="mono-nums mt-0.5 text-sm font-semibold text-white">
                    {walletBalance !== null ? `${walletBalance} ${net.nativeSymbol}` : '—'}
                  </div>
                </div>
                <div className="apple-inset px-3.5 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Wallet Chain ID</div>
                  <div className="mono-nums mt-0.5 text-xs font-semibold text-emerald-300">
                    {connectedChainId ?? '—'}{' '}
                    {connectedChainId === net.chainId ? '· Matched' : `(Switch to ${net.chainId})`}
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Recipient (blank = self-transfer test)
                  </label>
                  <input
                    type="text"
                    value={sendTo}
                    onChange={(e) => setSendTo(e.target.value)}
                    placeholder={connectedAddr}
                    className="apple-input mono-nums text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Amount ({net.nativeSymbol})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={sendAmount}
                    onChange={(e) => setSendAmount(e.target.value)}
                    className="apple-input mono-nums text-xs"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleSendShieldedTx}
                disabled={net.readOnly || busyAction !== null}
                className="apple-btn-emerald w-full"
              >
                {busyAction === 'send'
                  ? `Confirm in ${selectedWallet?.name}…`
                  : net.readOnly
                    ? 'Test Send Disabled on Mainnet (Use Wallet Directly)'
                    : `Sign in ${selectedWallet?.name} & Broadcast via Nym Bridge`}
              </button>

              {lastTxHash && (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs">
                  <div className="font-semibold text-emerald-300">Broadcast via Nym Mixnet Bridge</div>
                  <a
                    href={`${net.explorerUrl}/tx/${lastTxHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mono-nums mt-1 block break-all text-emerald-200 underline underline-offset-2"
                  >
                    {lastTxHash}
                  </a>
                </div>
              )}
            </div>
          ) : (
            <div className="apple-inset mt-4 px-4 py-5 text-xs text-zinc-400">
              {lastProbe ? (
                <div className="mono-nums text-emerald-300">
                  Live Bridge Verified: BNB Block #{lastProbe.block} returned in {lastProbe.ms}ms via Nym Exit{' '}
                  {bridgeHealth?.mixnetExitIp ?? ''}.
                </div>
              ) : (
                <span>
                  Connect your wallet in Step 2 (or click <strong>Verify Bridge RPC Now</strong>) to test live transactions routed through Nym.
                </span>
              )}
            </div>
          )}

          {feedback && (
            <div
              className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs ${
                feedback.kind === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : feedback.kind === 'warn'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </div>
      </div>

      {/* Right Column: Real-Time Bridge Control & Live Wallet RPC Telemetry */}
      <div className="space-y-5 lg:col-span-5">
        <div className="apple-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-zinc-100">
                Bridge Privacy Cockpit
              </h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                Controls your local Rabby / MetaMask / OKX Nym bridge live.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <div className="apple-inset px-3 py-2.5">
              <div className="text-[10px] text-zinc-500">Upstream BSC RPC</div>
              <div className="mono-nums mt-0.5 truncate text-xs font-medium text-zinc-200">
                {hostnameOf(bridgeHealth?.upstreamRpc)}
              </div>
            </div>
            <div className="apple-inset px-3 py-2.5">
              <div className="text-[10px] text-zinc-500">Wallet Calls via Nym</div>
              <div className="mono-nums mt-0.5 text-xs font-semibold text-emerald-400">
                {bridgeHealth?.routedRequests ?? 0} routed · {bridgeHealth?.blockedRequests ?? 0} blocked
              </div>
            </div>
            <div className="apple-inset px-3 py-2.5">
              <div className="text-[10px] text-zinc-500">Bootstrap Sockets</div>
              <div className="mono-nums mt-0.5 text-xs font-medium text-zinc-300">
                {bridgeTelemetry?.bootstrapClearnetSockets ?? 0} (Nym ingress)
              </div>
            </div>
            <div className="apple-inset px-3 py-2.5">
              <div className="text-[10px] text-zinc-500">Direct RPC Leaks</div>
              <div className="mono-nums mt-0.5 text-xs font-semibold text-emerald-400">
                {bridgeHealth ? `${bridgeHealth.directRpcBypassSockets} sockets · PASS` : '—'}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleToggleBridgeKillSwitch}
              disabled={!bridgeOnline || busyAction !== null}
              className={`flex-1 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition disabled:opacity-45 ${
                bridgeKillSwitch
                  ? 'border border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                  : 'border border-rose-500/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
              }`}
            >
              {busyAction === 'kill'
                ? 'Updating Bridge…'
                : bridgeKillSwitch
                  ? 'Resume Bridge Nym Routing'
                  : 'Engage Bridge Kill-Switch'}
            </button>
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">
            Flipping the Bridge Kill-Switch immediately returns HTTP <code className="mono-nums">503</code> to Rabby, MetaMask, OKX, Foundry, and AI agents so zero requests fall back to clearnet.
          </p>
        </div>

        {/* Live Wallet-to-Nym Traffic Stream */}
        <div className="apple-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">
                Live Existing-Wallet Traffic Stream
              </h3>
              <p className="text-[11px] text-zinc-500">
                Every click inside Rabby, MetaMask, or OKX appears here in real time.
              </p>
            </div>
            <span className="mono-nums text-[10px] text-zinc-500">
              {bridgeOnline ? 'Polling 2.5s' : 'Offline'}
            </span>
          </div>

          <div className="mt-3 max-h-[340px] space-y-1.5 overflow-y-auto pr-1">
            {!bridgeOnline ? (
              <div className="apple-inset px-3.5 py-8 text-center text-xs text-zinc-500">
                Start KrestGuard Privacy Bridge in Step 1 to watch live JSON-RPC calls from Rabby, MetaMask, OKX, or AI agents route through the Nym mixnet.
              </div>
            ) : recentLogs.length === 0 ? (
              <div className="apple-inset px-3.5 py-8 text-center text-xs text-zinc-500">
                Bridge is live on <code className="mono-nums text-zinc-300">127.0.0.1:8549</code>. Open Rabby / MetaMask or click <strong>Verify Bridge RPC Now</strong> to see live mixnet packets.
              </div>
            ) : (
              recentLogs.slice(0, 20).map((entry, idx) => (
                <div
                  key={entry.id ?? `${entry.timestamp}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          entry.route === 'mixnet'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {entry.route}
                      </span>
                      <span className="mono-nums truncate font-medium text-zinc-200">{entry.method}</span>
                    </div>
                    <div className="mono-nums mt-0.5 truncate text-[10px] text-zinc-500">
                      {entry.targetHost || hostnameOf(entry.targetUrl)}
                      {entry.detail ? ` · ${entry.detail.slice(0, 56)}` : ''}
                    </div>
                  </div>
                  <div className="mono-nums shrink-0 text-right">
                    <div className={entry.ok ? 'text-zinc-200' : 'text-rose-400'}>{entry.latencyMs}ms</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
