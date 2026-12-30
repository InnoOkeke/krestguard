'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  type BypassCheckResult,
  type IpComparisonResult,
  type LatencyFlowBenchmark,
  type LeakEvent,
  type TelemetryEvent,
} from '@krestguard/transport';
import { BNB_NETWORKS, type NetworkKey } from '@/lib/bnbTokens';
import {
  bootBrowserLeakGuard,
  connectMixnetTunnel,
  loadOrCreateLocalVault,
  pollTunnelHealth,
  reconnectFreshTunnel,
  setKillSwitchEnabled,
  type TunnelStatus,
  type VaultAccount,
} from '@/lib/krestguardClient';
import { MixnetVisualizer } from '@/components/MixnetVisualizer';
import { ShieldWalletHub } from '@/components/ShieldWalletHub';
import { WalletVault } from '@/components/WalletVault';
import { RoutingReportPanel } from '@/components/RoutingReportPanel';
import { InfraShowcase } from '@/components/InfraShowcase';
import {
  fetchBridgeHealth,
  fetchBridgeTelemetry,
  type BridgeHealth,
  type BridgeTelemetryResponse,
} from '@/lib/walletBridge';

type TabKey = 'shield' | 'wallet' | 'report' | 'infra';

export default function KrestGuardPage() {
  const [activeTab, setActiveTab] = useState<TabKey>('shield');
  const [networkKey, setNetworkKey] = useState<NetworkKey>('bscTestnet');
  const [tunnelStatus, setTunnelStatus] = useState<TunnelStatus>('idle');
  const [tunnelError, setTunnelError] = useState<string | null>(null);
  const [bootMs, setBootMs] = useState<number | null>(null);
  const [killSwitch, setKillSwitch] = useState(false);
  const [isTransmitting, setIsTransmitting] = useState(false);

  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealth | null>(null);
  const [bridgeTelemetry, setBridgeTelemetry] = useState<BridgeTelemetryResponse | null>(null);

  const [accounts, setAccounts] = useState<VaultAccount[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string>('');

  const [telemetry, setTelemetry] = useState<TelemetryEvent[]>([]);
  const [leakEvents, setLeakEvents] = useState<LeakEvent[]>([]);
  const [ipComparison, setIpComparison] = useState<IpComparisonResult | null>(null);
  const [bypassChecks, setBypassChecks] = useState<BypassCheckResult[]>([]);
  const [benchmarks, setBenchmarks] = useState<LatencyFlowBenchmark[]>([]);

  const handleTelemetry = useCallback((evt: TelemetryEvent) => {
    setTelemetry((prev) => [evt, ...prev].slice(0, 80));
  }, []);

  const handleBlocked = useCallback((evt: LeakEvent) => {
    setLeakEvents((prev) => [evt, ...prev].slice(0, 50));
  }, []);

  const refreshBridgeState = useCallback(async () => {
    const health = await fetchBridgeHealth();
    setBridgeHealth(health);
    if (health?.tunnelReady) {
      const tel = await fetchBridgeTelemetry();
      setBridgeTelemetry(tel);
    } else {
      setBridgeTelemetry(null);
    }
  }, []);

  // Poll local KrestGuard Privacy Bridge (127.0.0.1:8549) so Rabby / MetaMask / OKX traffic streams live
  useEffect(() => {
    void refreshBridgeState();
    const timer = window.setInterval(() => {
      void refreshBridgeState();
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [refreshBridgeState]);

  // Install browser LeakGuard + load local isolated multi-wallet vault on mount
  useEffect(() => {
    const cleanup = bootBrowserLeakGuard(handleBlocked);
    const loaded = loadOrCreateLocalVault();
    setAccounts(loaded);
    if (loaded.length > 0) setActiveAccountId(loaded[0].id);
    return cleanup;
  }, [handleBlocked]);

  const handleConnectTunnel = useCallback(async () => {
    setTunnelStatus('connecting');
    setTunnelError(null);
    try {
      const { bootMs: elapsed } = await connectMixnetTunnel();
      setBootMs(elapsed);
      setTunnelStatus('ready');
    } catch (err) {
      setTunnelStatus('error');
      setTunnelError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleTunnelFailed = useCallback((reason: string) => {
    setTunnelStatus('error');
    setTunnelError(reason);
  }, []);

  // Auto-connect when returning from "Reconnect Fresh Nym Exit" / "Rotate Exit"
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('autoconnect') === '1') {
      url.searchParams.delete('autoconnect');
      window.history.replaceState({}, '', url.toString());
      setActiveTab('wallet');
      void handleConnectTunnel();
    }
  }, [handleConnectTunnel]);

  // Proactively monitor smolmix-wasm tunnel health (detects ExitSilent drops)
  useEffect(() => {
    if (tunnelStatus !== 'ready') return;
    const timer = window.setInterval(async () => {
      const health = await pollTunnelHealth();
      if (!health.healthy) {
        setTunnelStatus('error');
        setTunnelError(
          health.reason || 'Nym exit gateway went silent (ExitSilent). Click "Reconnect Fresh Nym Exit" to rotate.',
        );
      }
    }, 6_000);
    return () => window.clearInterval(timer);
  }, [tunnelStatus]);

  const handleToggleKillSwitch = useCallback(() => {
    setKillSwitch((prev) => {
      const next = !prev;
      setKillSwitchEnabled(next);
      return next;
    });
  }, []);

  const net = BNB_NETWORKS[networkKey];
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? accounts[0];
  const routedCount = telemetry.filter((t) => t.route === 'mixnet' && t.ok).length;
  const blockedCount = leakEvents.length + telemetry.filter((t) => t.route === 'blocked').length;

  return (
    <div className="min-h-screen pb-20">
      {/* Top Apple-style translucent floating navbar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#050609]/80 backdrop-blur-2xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-400">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <circle cx="12" cy="11" r="2.5" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-semibold tracking-[-0.025em] text-white">KrestGuard</span>
                <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                  NYM × BNB
                </span>
              </div>
              <p className="hidden text-[11px] text-zinc-500 sm:block">
                Fail-Closed Network Privacy Infrastructure for BNB Chain
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Network segmented switch */}
            <div className="flex items-center rounded-xl border border-white/[0.08] bg-white/[0.03] p-1 text-xs">
              <button
                type="button"
                onClick={() => setNetworkKey('bscTestnet')}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  networkKey === 'bscTestnet'
                    ? 'bg-white/12 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                BSC Testnet
              </button>
              <button
                type="button"
                onClick={() => setNetworkKey('bscMainnet')}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  networkKey === 'bscMainnet'
                    ? 'bg-white/12 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Mainnet RO
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-8 sm:px-6">
        {/* Hero statement */}
        <section className="animate-fade-up flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-semibold tracking-[-0.035em] text-white sm:text-4xl">
              Shield your BNB Chain wallet from IP tracking — without switching wallets.
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
              Keep using <strong className="font-medium text-zinc-200">Rabby, MetaMask, OKX Wallet</strong>, or onchain AI agents while <strong className="font-medium text-zinc-200">KrestGuard</strong> routes 100% of BNB Chain RPC traffic through the 5-hop Nym Sphinx mixnet — fail-closed by construction, with a zero-install browser sandbox and live verifiable Routing Report.
            </p>
          </div>

          {/* Segmented Apple Tab Control */}
          <nav
            aria-label="Primary Workspace"
            className="inline-flex flex-wrap self-start rounded-2xl border border-white/[0.08] bg-[#0d0f15]/90 p-1.5 backdrop-blur-xl lg:self-end"
          >
            {(
              [
                { id: 'shield', label: 'Shield My Wallet' },
                { id: 'wallet', label: 'Browser Sandbox' },
                { id: 'report', label: 'Routing Report' },
                { id: 'infra', label: 'SDK & Proxy' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold tracking-[-0.01em] transition ${
                  activeTab === tab.id
                    ? 'bg-[#f5f5f7] text-[#050609] shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </section>

        {tunnelError && (
          <div className="flex flex-col gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <strong>Mixnet Tunnel Notice (Fail-Closed):</strong> {tunnelError}
            </div>
            <button
              type="button"
              onClick={reconnectFreshTunnel}
              className="apple-btn-emerald shrink-0 py-1.5 text-xs"
            >
              Reconnect Fresh Nym Exit
            </button>
          </div>
        )}

        {/* Always-visible 5-Hop Live Sphinx Tunnel Status & Visualizer */}
        <MixnetVisualizer
          tunnelStatus={tunnelStatus}
          killSwitch={killSwitch}
          isTransmitting={isTransmitting}
          exitIp={ipComparison?.mixnetIp ?? null}
          rpcHost={net.rpcHost}
          bootMs={bootMs}
          routedCount={routedCount}
          blockedCount={blockedCount}
          bridgeOnline={Boolean(bridgeHealth?.tunnelReady)}
          bridgeKillSwitch={Boolean(bridgeHealth?.killSwitch)}
          bridgeExitIp={bridgeHealth?.mixnetExitIp ?? null}
          bridgeRoutedCount={bridgeHealth?.routedRequests ?? 0}
          bridgeBlockedCount={bridgeHealth?.blockedRequests ?? 0}
          onConnect={handleConnectTunnel}
          onReconnectFresh={reconnectFreshTunnel}
          onToggleKillSwitch={handleToggleKillSwitch}
        />

        {/* Active View */}
        {activeTab === 'shield' && (
          <ShieldWalletHub
            networkKey={networkKey}
            bridgeHealth={bridgeHealth}
            bridgeTelemetry={bridgeTelemetry}
            onRefreshBridge={refreshBridgeState}
            onSwitchToSandbox={() => setActiveTab('wallet')}
          />
        )}

        {activeTab === 'wallet' && (
          <WalletVault
            networkKey={networkKey}
            tunnelStatus={tunnelStatus}
            killSwitch={killSwitch}
            accounts={accounts}
            activeId={activeAccountId}
            onSelectAccount={setActiveAccountId}
            onUpdateAccounts={setAccounts}
            onTelemetry={handleTelemetry}
            onBlocked={handleBlocked}
            onTunnelFailed={handleTunnelFailed}
            onTransmittingChange={setIsTransmitting}
            recentTelemetry={telemetry}
          />
        )}

        {activeTab === 'report' && (
          <RoutingReportPanel
            networkKey={networkKey}
            tunnelStatus={tunnelStatus}
            activeAddress={activeAccount?.address ?? '0x6c8c3fc2717ce887b41e85141b7acd7e0a197946'}
            ipComparison={ipComparison}
            onIpComparison={setIpComparison}
            bypassChecks={bypassChecks}
            onBypassChecks={setBypassChecks}
            benchmarks={benchmarks}
            onBenchmarks={setBenchmarks}
            recentTelemetry={telemetry}
            leakEvents={leakEvents}
            onTelemetry={handleTelemetry}
            onBlocked={handleBlocked}
            onTunnelFailed={handleTunnelFailed}
            onTransmittingChange={setIsTransmitting}
          />
        )}

        {activeTab === 'infra' && <InfraShowcase />}

        <footer className="border-t border-white/[0.06] pt-6 text-center text-[11px] text-zinc-500">
          KrestGuard · Built for BNB Chain Privacy Hackathon (Nym Network Privacy Track) · Honest Threat Model: hides IP &amp; network metadata from RPC providers; on-chain BNB addresses remain public.
        </footer>
      </main>
    </div>
  );
}
