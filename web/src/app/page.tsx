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
            'Nym exit gateway went silent (ExitSilent). Click "Reconnect Fresh Nym Exit" to rotate.',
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
    <div className="min-h-screen pb-24">
      {/* Apple macOS-style translucent floating header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/75 backdrop-blur-2xl">
        <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-4 px-5 py-3.5 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-[12px] border border-[#30d158]/35 bg-[#30d158]/15 text-[#30d158]">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <circle cx="12" cy="11" r="2.5" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                  KrestGuard
                </span>
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-[#a1a1a6]">
                  NYM × BNB
                </span>
              </div>
              <p className="hidden text-[11px] text-[#8e8e93] sm:block">
                Fail-Closed Network Privacy &amp; Passkey Vault for BNB Chain
              </p>
            </div>
          </div>

          <div className="flex items-center rounded-full border border-white/[0.09] bg-white/[0.04] p-1 text-xs">
            <button
              type="button"
              onClick={() => setNetworkKey('bscTestnet')}
              className={`rounded-full px-3 py-1 font-medium transition ${
                networkKey === 'bscTestnet'
                  ? 'bg-[#f5f5f7] text-black'
                  : 'text-[#a1a1a6] hover:text-white'
              }`}
            >
              BSC Testnet
            </button>
            <button
              type="button"
              onClick={() => setNetworkKey('bscMainnet')}
              className={`rounded-full px-3 py-1 font-medium transition ${
                networkKey === 'bscMainnet'
                  ? 'bg-[#f5f5f7] text-black'
                  : 'text-[#a1a1a6] hover:text-white'
              }`}
            >
              Mainnet RO
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1160px] space-y-7 px-5 pt-10 sm:px-7">
        {/* Clean Apple Hero — No eyebrow pills, tight display tracking */}
        <section className="animate-fade-up flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-[32px] font-semibold leading-[1.08] tracking-[-0.038em] text-[#f5f5f7] sm:text-[42px]">
              Private BNB Chain access — for your existing wallet or a Passkey Vault.
            </h1>
            <p className="mt-3.5 text-[15px] leading-relaxed text-[#a1a1a6]">
              Shield <strong className="font-medium text-[#f5f5f7]">Rabby, MetaMask, OKX Wallet</strong>, or sign in with a biometric <strong className="font-medium text-[#f5f5f7]">WebAuthn Passkey Wallet</strong> — routing 100% of BNB Chain RPC traffic through the 5-hop Nym Sphinx mixnet with fail-closed CSP enforcement and a live verifiable Routing Report.
            </p>
          </div>

          {/* Apple Segmented Navigation */}
          <nav
            aria-label="Primary Workspace"
            className="inline-flex flex-wrap self-start rounded-full border border-white/[0.09] bg-[#14151a]/90 p-1.5 backdrop-blur-2xl lg:self-end"
          >
            {(
              [
                { id: 'shield', label: 'Shield My Wallet' },
                { id: 'passkey', label: 'Passkey Wallet' },
                { id: 'report', label: 'Routing Report' },
                { id: 'infra', label: 'SDK & Proxy' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-full px-4 py-2 text-xs font-semibold tracking-[-0.01em] transition ${
                  activeTab === tab.id
                    ? 'bg-[#f5f5f7] text-black shadow-sm'
                    : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </section>

        {tunnelError && (
          <div className="flex flex-col gap-3 rounded-2xl border border-[#ff453a]/35 bg-[#ff453a]/10 px-5 py-3.5 text-xs text-[#ff6961] sm:flex-row sm:items-center sm:justify-between">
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

        {/* Always-visible 5-Hop Live Sphinx Tunnel Instrument */}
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

        <footer className="border-t border-white/[0.07] pt-7 text-center text-[11.5px] text-[#8e8e93]">
          KrestGuard · Built for BNB Chain Privacy Hackathon (Nym Network Privacy Track) · Honest Threat Model: hides IP &amp; network metadata from RPC providers; on-chain BNB addresses remain public.
        </footer>
      </main>
    </div>
  );
}
