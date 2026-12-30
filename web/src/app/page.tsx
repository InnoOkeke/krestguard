'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { type Address } from 'viem';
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
  pollTunnelHealth,
  reconnectFreshTunnel,
  setKillSwitchEnabled,
  type TunnelStatus,
} from '@/lib/krestguardClient';
import { MixnetVisualizer } from '@/components/MixnetVisualizer';
import { ShieldWalletHub } from '@/components/ShieldWalletHub';
import { PasskeyWallet } from '@/components/PasskeyWallet';
import { RoutingReportPanel } from '@/components/RoutingReportPanel';
import { InfraShowcase } from '@/components/InfraShowcase';
import {
  fetchBridgeHealth,
  fetchBridgeTelemetry,
  type BridgeHealth,
  type BridgeTelemetryResponse,
} from '@/lib/walletBridge';

type TabKey = 'shield' | 'passkey' | 'report' | 'infra';

const NAV_TABS: Array<{ id: TabKey; label: string }> = [
  { id: 'shield', label: 'Shield Wallet' },
  { id: 'passkey', label: 'Passkey Vault' },
  { id: 'report', label: 'Routing Audit' },
  { id: 'infra', label: 'Developers' },
];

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
  const [activeVaultAddress, setActiveVaultAddress] = useState<Address | null>(null);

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

  useEffect(() => {
    void refreshBridgeState();
    const timer = window.setInterval(() => {
      void refreshBridgeState();
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [refreshBridgeState]);

  useEffect(() => {
    const cleanup = bootBrowserLeakGuard(handleBlocked);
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

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('autoconnect') === '1') {
      url.searchParams.delete('autoconnect');
      window.history.replaceState({}, '', url.toString());
      setActiveTab('passkey');
      void handleConnectTunnel();
    }
  }, [handleConnectTunnel]);

  useEffect(() => {
    if (tunnelStatus !== 'ready') return;
    const timer = window.setInterval(async () => {
      const health = await pollTunnelHealth();
      if (!health.healthy) {
        setTunnelStatus('error');
        setTunnelError(
          health.reason ||
            'Nym exit gateway went silent (ExitSilent). Click "Reconnect Fresh Exit" to rotate.',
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
  const routedCount = telemetry.filter((t) => t.route === 'mixnet' && t.ok).length;
  const blockedCount = leakEvents.length + telemetry.filter((t) => t.route === 'blocked').length;

  return (
    <div className="min-h-screen pb-28">
      {/* Minimal Apple.com-style frosted glass header with centered floating navigation */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/75 backdrop-blur-2xl">
        <div className="mx-auto flex h-16 max-w-[1080px] items-center justify-between gap-4 px-5 sm:px-6">
          {/* Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('shield')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f5f5f7] text-black">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            </div>
            <span className="text-[16px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
              KrestGuard
            </span>
          </button>

          {/* Centered Desktop Pill Navigation */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-1 rounded-full border border-white/[0.08] bg-[#161618] p-1 md:flex"
          >
            {NAV_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-full px-4 py-1.5 text-[13px] font-medium tracking-[-0.01em] transition ${
                  activeTab === tab.id
                    ? 'bg-[#f5f5f7] text-black font-semibold'
                    : 'text-[#a1a1a6] hover:text-[#f5f5f7]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Compact Network Segmented Switch */}
          <div className="flex items-center rounded-full border border-white/[0.08] bg-[#161618] p-1 text-[12px]">
            <button
              type="button"
              onClick={() => setNetworkKey('bscTestnet')}
              className={`rounded-full px-3 py-1 font-medium transition ${
                networkKey === 'bscTestnet'
                  ? 'bg-white/[0.14] text-[#f5f5f7]'
                  : 'text-[#8e8e93] hover:text-[#f5f5f7]'
              }`}
            >
              Testnet
            </button>
            <button
              type="button"
              onClick={() => setNetworkKey('bscMainnet')}
              className={`rounded-full px-3 py-1 font-medium transition ${
                networkKey === 'bscMainnet'
                  ? 'bg-white/[0.14] text-[#f5f5f7]'
                  : 'text-[#8e8e93] hover:text-[#f5f5f7]'
              }`}
            >
              Mainnet RO
            </button>
          </div>
        </div>

        {/* Mobile Pill Navigation */}
        <div className="flex justify-center border-t border-white/[0.06] px-4 py-2 md:hidden">
          <nav className="inline-flex items-center gap-1 rounded-full bg-[#161618] p-1">
            {NAV_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === tab.id ? 'bg-[#f5f5f7] text-black font-semibold' : 'text-[#a1a1a6]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1080px] space-y-8 px-5 pt-12 sm:px-6 sm:pt-16">
        {/* Iconic Centered Apple Editorial Hero — Zero Eyebrow Pills */}
        <section className="mx-auto max-w-3xl text-center animate-fade-up">
          <h1 className="text-[36px] font-semibold leading-[1.05] tracking-[-0.04em] text-[#f5f5f7] sm:text-[52px]">
            Your BNB Chain wallet.
            <br />
            Invisible on the network.
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-[16px] leading-[1.5] text-[#86868b] sm:text-[18px]">
            Route Rabby, MetaMask, OKX, or a biometric Passkey Vault through the 5-hop Nym mixnet — with fail-closed protection and a live verifiable Routing Audit.
          </p>
        </section>

        {tunnelError && (
          <div className="mx-auto flex max-w-[1040px] flex-col gap-3 rounded-2xl border border-[#ff453a]/35 bg-[#ff453a]/10 px-5 py-3.5 text-xs text-[#ff6961] sm:flex-row sm:items-center sm:justify-between">
            <div>
              <strong>Fail-Closed Notice:</strong> {tunnelError}
            </div>
            <button
              type="button"
              onClick={reconnectFreshTunnel}
              className="apple-btn-emerald min-h-[36px] shrink-0 px-4 py-1.5 text-xs"
            >
              Reconnect Fresh Exit
            </button>
          </div>
        )}

        {/* Compact Apple Private Relay–style Status Bar (Expandable 5-Hop Inspector) */}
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

        {/* Active Focused Workspace */}
        <div className="mx-auto max-w-[1040px]">
          {activeTab === 'shield' && (
            <ShieldWalletHub
              networkKey={networkKey}
              bridgeHealth={bridgeHealth}
              bridgeTelemetry={bridgeTelemetry}
              onRefreshBridge={refreshBridgeState}
              onSwitchToPasskey={() => setActiveTab('passkey')}
            />
          )}

          {activeTab === 'passkey' && (
            <PasskeyWallet
              networkKey={networkKey}
              tunnelStatus={tunnelStatus}
              killSwitch={killSwitch}
              onActiveAddressChange={setActiveVaultAddress}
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
              activeAddress={activeVaultAddress ?? '0x6c8c3fc2717ce887b41e85141b7acd7e0a197946'}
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
        </div>

        <footer className="mx-auto max-w-[1040px] border-t border-white/[0.08] pt-8 text-center text-[12px] text-[#6e6e73]">
          KrestGuard · Nym Network Privacy Track · BNB Chain Privacy Hackathon · Hides IP &amp; network metadata from RPC providers; on-chain BNB addresses remain public.
        </footer>
      </main>
    </div>
  );
}
