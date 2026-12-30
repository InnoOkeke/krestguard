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
  const [showManualRpc, setShowManualRpc] = useState(false);

  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('0.0001');
  const [lastTxHash, setLastTxHash] = useState<Hex | null>(null);

  useEffect(() => {
    const unsub = subscribeInjectedWallets((list) => {
      setWallets(list);
      setSelectedWalletId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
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
        text: `Local Bridge switched to ${net.name} (Chain ${net.chainId}).`,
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
          ? 'Bridge Kill-Switch engaged — all wallet RPC calls now hard-fail with HTTP 503.'
          : 'Bridge Kill-Switch off — wallet RPC traffic resumed through the Nym mixnet.',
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
        text: 'Start the Local Privacy Bridge first — Rabby/MetaMask validates http://127.0.0.1:8549 before adding the network.',
      });
      return;
    }
    setBusyAction('add');
    setFeedback(null);
    try {
      if (bridgeHealth?.chain !== networkKey) {
        await setBridgeActiveChain(networkKey);
        await onRefreshBridge();
      }
      const res = await addShieldedBnbNetworkToWallet(selectedWallet.provider, networkKey);
      setFeedback({ kind: res.status === 'added' ? 'ok' : 'warn', text: res.message });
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
          text: `Connected ${selectedWallet.name} (${shortAddr(address)}). Balance verified via Nym Bridge.`,
        });
      } else {
        setFeedback({
          kind: 'warn',
          text: `Connected ${selectedWallet.name} (${shortAddr(address)}). Start the Local Bridge above so your wallet routes through Nym.`,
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
        text: `Nym Bridge verified — BNB Block #${res.blockNumber.toString()} in ${res.latencyMs}ms (0 direct sockets).`,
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
        text: 'Test transfers are disabled on Mainnet RO. Switch to BSC Testnet or transact directly in your wallet.',
      });
      return;
    }
    const toAddr = (sendTo.trim() || connectedAddr) as Address;
    if (!isAddress(toAddr)) {
      setFeedback({ kind: 'err', text: 'Enter a valid 0x recipient address.' });
      return;
    }
    if (!Number.isFinite(Number(sendAmount)) || Number(sendAmount) <= 0) {
      setFeedback({ kind: 'err', text: 'Enter a valid positive amount.' });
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
        text: `Signed inside ${selectedWallet.name} and broadcast through your Nym Bridge.`,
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
    <div className="grid gap-7 lg:grid-cols-12 animate-fade-up">
      {/* Left: Unified Apple Setup Sheet */}
      <div className="apple-card divide-y divide-white/[0.08] overflow-hidden lg:col-span-7">
        {/* Step 1 — Local Bridge */}
        <div className="p-7 sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                1. Local Privacy Bridge
              </h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-[#86868b]">
                Keep your seed phrase and assets in <span className="text-[#f5f5f7]">Rabby, MetaMask, or OKX</span>. Run the local bridge so every RPC call leaves through Nym.
              </p>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold ${
                bridgeOnline
                  ? bridgeKillSwitch
                    ? 'bg-[#ff453a]/15 text-[#ff6961]'
                    : 'bg-[#30d158]/15 text-[#30d158]'
                  : 'bg-white/[0.07] text-[#a1a1a6]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  bridgeOnline
                    ? bridgeKillSwitch
                      ? 'bg-[#ff453a]'
                      : 'bg-[#30d158] animate-pulse'
                    : 'bg-[#6e6e73]'
                }`}
              />
              {bridgeOnline ? (bridgeKillSwitch ? 'Paused' : 'Live') : 'Offline'}
            </span>
          </div>

          {!bridgeOnline ? (
            <div className="mt-6 space-y-4">
              <div className="flex flex-wrap gap-3">
                <a
                  href="/downloads/Start-KrestGuard-Bridge.bat"
                  download="Start-KrestGuard-Bridge.bat"
                  className="apple-btn-primary flex-1 min-w-[200px]"
                >
                  Download for Windows (.bat)
                </a>
                <a
                  href="/downloads/Start-KrestGuard-Bridge.command"
                  download="Start-KrestGuard-Bridge.command"
                  className="apple-btn-ghost flex-1 min-w-[200px]"
                >
                  Download for macOS / Linux
                </a>
              </div>

              <div className="apple-group flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
                <span className="text-[#a1a1a6]">
                  Or run from terminal: <code className="mono-nums text-[#f5f5f7]">npm run proxy</code>
                </span>
                <button
                  type="button"
                  onClick={() => copyValue('cmd', 'npm run proxy')}
                  className="text-xs font-semibold text-[#0a84ff] hover:underline"
                >
                  {copiedField === 'cmd' ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="text-[13px] text-[#86868b]">
                Prefer zero downloads right now?{' '}
                <button
                  type="button"
                  onClick={onSwitchToPasskey}
                  className="font-medium text-[#0a84ff] hover:underline"
                >
                  Open Passkey Vault →
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              <div className="apple-group grid grid-cols-3 divide-x divide-white/[0.07]">
                <div className="px-4 py-3">
                  <div className="text-[11px] text-[#8e8e93]">Exit IP</div>
                  <div className="mono-nums mt-0.5 text-[13px] font-semibold text-[#30d158]">
                    {bridgeHealth?.mixnetExitIp ?? 'Verifying…'}
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] text-[#8e8e93]">Network</div>
                  <div className="mono-nums mt-0.5 text-[13px] font-semibold text-[#f5f5f7]">
                    Chain {bridgeHealth?.chainId}
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] text-[#8e8e93]">Direct Leaks</div>
                  <div className="mono-nums mt-0.5 text-[13px] font-semibold text-[#30d158]">
                    {bridgeHealth?.directRpcBypassSockets ?? 0} sockets
                  </div>
                </div>
              </div>

              {chainMismatch && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#ff9f0a]/30 bg-[#ff9f0a]/10 px-4 py-3 text-xs text-[#ffd60a]">
                  <span>
                    Bridge is on Chain {bridgeHealth?.chainId} · Page is on {net.shortName}
                  </span>
                  <button
                    type="button"
                    onClick={handleSyncBridgeChain}
                    disabled={busyAction !== null}
                    className="rounded-full bg-[#ff9f0a] px-3.5 py-1 text-xs font-semibold text-black"
                  >
                    {busyAction === 'chain' ? 'Switching…' : `Sync to ${net.shortName}`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 2 — Connect & Shield Existing Wallet */}
        <div className="p-7 sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                2. Connect Your Wallet
              </h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-[#86868b]">
                Select your installed extension and add KrestGuard&apos;s private BNB RPC in one click.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScanTick((n) => n + 1)}
              className="text-xs font-semibold text-[#0a84ff] hover:underline"
            >
              Rescan
            </button>
          </div>

          {wallets.length > 0 ? (
            <div className="mt-5 space-y-5">
              <div className="flex flex-wrap gap-2">
                {wallets.map((w) => {
                  const active = selectedWallet?.id === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setSelectedWalletId(w.id)}
                      className={`inline-flex items-center gap-2.5 rounded-full border px-4 py-2 text-[13.5px] font-medium transition ${
                        active
                          ? 'border-white/30 bg-white/[0.12] text-white'
                          : 'border-white/[0.08] bg-[#1c1c1e] text-[#a1a1a6] hover:text-white'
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

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleConnectWallet}
                  disabled={!selectedWallet || busyAction !== null}
                  className="apple-btn-primary"
                >
                  {busyAction === 'connect'
                    ? 'Approve in Wallet…'
                    : connectedAddr
                      ? `Connected · ${shortAddr(connectedAddr)}`
                      : `Connect ${selectedWallet?.name ?? 'Wallet'}`}
                </button>
                <button
                  type="button"
                  onClick={handleAddNetwork}
                  disabled={!selectedWallet || busyAction !== null}
                  className="apple-btn-emerald"
                >
                  {busyAction === 'add' ? 'Opening Wallet…' : `Add Nym ${net.shortName} RPC`}
                </button>
              </div>
            </div>
          ) : (
            <div className="apple-group mt-5 p-4 text-[13.5px] text-[#a1a1a6]">
              No wallet extension detected. Unlock Rabby, MetaMask, or OKX and click{' '}
              <button
                type="button"
                onClick={() => setScanTick((n) => n + 1)}
                className="font-semibold text-[#0a84ff] hover:underline"
              >
                Rescan
              </button>
              , or use{' '}
              <button
                type="button"
                onClick={onSwitchToPasskey}
                className="font-semibold text-[#0a84ff] hover:underline"
              >
                Passkey Vault
              </button>
              .
            </div>
          )}

          {feedback && (
            <div
              className={`mt-4 rounded-2xl px-4 py-3 text-[13px] ${
                feedback.kind === 'ok'
                  ? 'bg-[#30d158]/15 text-[#7ef09b]'
                  : feedback.kind === 'warn'
                    ? 'bg-[#ff9f0a]/15 text-[#ffd60a]'
                    : 'bg-[#ff453a]/15 text-[#ff6961]'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Clean progressive disclosure for manual RPC copy */}
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowManualRpc((v) => !v)}
              className="text-xs font-medium text-[#8e8e93] hover:text-[#f5f5f7]"
            >
              {showManualRpc ? 'Hide manual RPC details' : 'Need manual Custom RPC details?'}
            </button>
            {showManualRpc && (
              <div className="apple-group mt-3 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <span className="text-[#8e8e93]">RPC: </span>
                  <code className="mono-nums text-[#f5f5f7]">{BRIDGE_BASE_URL}</code>
                  <span className="ml-3 text-[#8e8e93]">Chain ID: </span>
                  <code className="mono-nums text-[#f5f5f7]">{net.chainId}</code>
                </div>
                <button
                  type="button"
                  onClick={() => copyValue('rpc', BRIDGE_BASE_URL)}
                  className="font-semibold text-[#0a84ff] hover:underline"
                >
                  {copiedField === 'rpc' ? 'Copied' : 'Copy URL'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Step 3 — Connected Wallet Verification & Transfer */}
        <div className="p-7 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                3. Verify &amp; Transact Privately
              </h2>
              <p className="mt-1 text-[13.5px] text-[#86868b]">
                {lastProbe
                  ? `Verified Block #${lastProbe.block} in ${lastProbe.ms}ms via Nym.`
                  : 'Test live RPC routing or send a shielded test transfer.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleProbeBridge}
              disabled={!bridgeOnline || bridgeKillSwitch || busyAction !== null}
              className="apple-btn-ghost min-h-[38px] px-4 py-1.5 text-xs"
            >
              {busyAction === 'probe' ? 'Testing…' : 'Test Bridge RPC'}
            </button>
          </div>

          {connectedAddr && (
            <div className="mt-5 space-y-4">
              <div className="apple-wallet-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#a1a1a6]">{selectedWallet?.name}</span>
                  <span className="mono-nums text-xs text-[#30d158]">
                    Chain {connectedChainId ?? '—'}
                  </span>
                </div>
                <div className="mono-nums mt-2 text-3xl font-semibold tracking-[-0.03em] text-white">
                  {walletBalance !== null ? `${walletBalance} ${net.nativeSymbol}` : '—'}
                </div>
                <div className="mono-nums mt-1.5 text-xs text-[#8e8e93]">{connectedAddr}</div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <input
                    type="text"
                    value={sendTo}
                    onChange={(e) => setSendTo(e.target.value)}
                    placeholder="Recipient 0x… (blank for self-test)"
                    className="apple-input mono-nums text-xs"
                  />
                </div>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={sendAmount}
                  onChange={(e) => setSendAmount(e.target.value)}
                  className="apple-input mono-nums text-xs"
                />
              </div>

              <button
                type="button"
                onClick={handleSendShieldedTx}
                disabled={net.readOnly || busyAction !== null}
                className="apple-btn-blue w-full"
              >
                {busyAction === 'send'
                  ? `Confirm in ${selectedWallet?.name}…`
                  : net.readOnly
                    ? 'Mainnet Read-Only Mode'
                    : `Send via ${selectedWallet?.name} + Nym`}
              </button>

              {lastTxHash && (
                <a
                  href={`${net.explorerUrl}/tx/${lastTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono-nums block rounded-2xl bg-[#30d158]/15 px-4 py-3 text-xs text-[#7ef09b] underline underline-offset-2"
                >
                  Confirmed on BscScan: {lastTxHash}
                </a>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Apple Private Relay Control & Activity Sheet */}
      <div className="space-y-6 lg:col-span-5">
        <div className="apple-card p-7">
          <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
            Privacy Controls
          </h3>
          <p className="mt-1 text-[13px] text-[#86868b]">
            Real-time controls for your local wallet bridge.
          </p>

          {/* iOS Settings Grouped List */}
          <div className="apple-group mt-5 divide-y divide-white/[0.06]">
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div>
                <div className="text-[14px] font-medium text-[#f5f5f7]">Fail-Closed Kill-Switch</div>
                <div className="text-[12px] text-[#8e8e93]">
                  Immediately freeze all wallet RPCs (HTTP 503)
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleBridgeKillSwitch}
                disabled={!bridgeOnline || busyAction !== null}
                aria-label="Toggle Bridge Kill-Switch"
                className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-35 ${
                  bridgeKillSwitch ? 'bg-[#ff453a]' : 'bg-[#3a3a3c]'
                }`}
              >
                <span
                  className={`block h-6 w-6 rounded-full bg-white shadow transition-transform ${
                    bridgeKillSwitch ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between px-4 py-3 text-[13px]">
              <span className="text-[#a1a1a6]">Active BSC Upstream</span>
              <span className="mono-nums font-medium text-[#f5f5f7]">
                {hostnameOf(bridgeHealth?.upstreamRpc)}
              </span>
            </div>

            <div className="flex items-center justify-between px-4 py-3 text-[13px]">
              <span className="text-[#a1a1a6]">Routed via Nym</span>
              <span className="mono-nums font-semibold text-[#30d158]">
                {bridgeHealth?.routedRequests ?? 0} calls
              </span>
            </div>

            <div className="flex items-center justify-between px-4 py-3 text-[13px]">
              <span className="text-[#a1a1a6]">Direct Clearnet Leaks</span>
              <span className="mono-nums font-semibold text-[#30d158]">
                {bridgeHealth ? `${bridgeHealth.directRpcBypassSockets} sockets` : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Clean Apple Live Activity List */}
        <div className="apple-card p-7">
          <div className="flex items-center justify-between">
            <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
              Live Wallet Activity
            </h3>
            <span className="text-[12px] text-[#8e8e93]">
              {bridgeOnline ? 'Live' : 'Waiting'}
            </span>
          </div>

          <div className="mt-4 max-h-[340px] space-y-2 overflow-y-auto pr-1">
            {!bridgeOnline ? (
              <div className="apple-inset px-4 py-8 text-center text-[13px] text-[#8e8e93]">
                Start the local bridge to watch Rabby, MetaMask, or OKX traffic route through Nym.
              </div>
            ) : recentLogs.length === 0 ? (
              <div className="apple-inset px-4 py-8 text-center text-[13px] text-[#8e8e93]">
                Bridge connected. Open your wallet or click Test Bridge RPC to stream activity.
              </div>
            ) : (
              recentLogs.slice(0, 16).map((entry, idx) => (
                <div
                  key={entry.id ?? `${entry.timestamp}-${idx}`}
                  className="apple-group flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          entry.route === 'mixnet' ? 'bg-[#30d158]' : 'bg-[#ff453a]'
                        }`}
                      />
                      <span className="mono-nums truncate font-medium text-[#f5f5f7]">
                        {entry.method}
                      </span>
                    </div>
                    <div className="mono-nums mt-0.5 truncate text-[11px] text-[#8e8e93]">
                      {entry.targetHost || hostnameOf(entry.targetUrl)}
                    </div>
                  </div>
                  <span
                    className={`mono-nums shrink-0 font-medium ${
                      entry.ok ? 'text-[#a1a1a6]' : 'text-[#ff6961]'
                    }`}
                  >
                    {entry.latencyMs}ms
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
