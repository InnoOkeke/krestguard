'use client';

import React from 'react';
import { type TunnelStatus } from '@/lib/krestguardClient';

interface MixnetVisualizerProps {
  tunnelStatus: TunnelStatus;
  killSwitch: boolean;
  isTransmitting: boolean;
  exitIp: string | null;
  rpcHost: string;
  bootMs: number | null;
  routedCount: number;
  blockedCount: number;
  bridgeOnline?: boolean;
  bridgeKillSwitch?: boolean;
  bridgeExitIp?: string | null;
  bridgeRoutedCount?: number;
  bridgeBlockedCount?: number;
  onConnect: () => void;
  onReconnectFresh: () => void;
  onToggleKillSwitch: () => void;
}

const HOPS = [
  { id: 'client', title: 'Passkey Vault', sub: 'smolmix WASM' },
  { id: 'entry', title: 'Entry Gateway', sub: 'wss:// ingress' },
  { id: 'mix1', title: 'Mix Layer 1', sub: 'Sphinx unwrap' },
  { id: 'mix2', title: 'Mix Layer 2', sub: 'Timing mix' },
  { id: 'mix3', title: 'Mix Layer 3', sub: 'Cover traffic' },
  { id: 'exit', title: 'IPR Exit', sub: 'Masked IP' },
  { id: 'rpc', title: 'BNB RPC', sub: 'TLS destination' },
];

export function MixnetVisualizer({
  tunnelStatus,
  killSwitch,
  isTransmitting,
  exitIp,
  rpcHost,
  bootMs,
  routedCount,
  blockedCount,
  bridgeOnline = false,
  bridgeKillSwitch = false,
  bridgeExitIp = null,
  bridgeRoutedCount = 0,
  bridgeBlockedCount = 0,
  onConnect,
  onReconnectFresh,
  onToggleKillSwitch,
}: MixnetVisualizerProps) {
  const browserActive = tunnelStatus === 'ready' && !killSwitch;
  const bridgeActive = bridgeOnline && !bridgeKillSwitch;
  const active = browserActive || bridgeActive;
  const anyKillSwitch = killSwitch || (bridgeOnline && bridgeKillSwitch && !browserActive);
  const displayExitIp = exitIp ?? bridgeExitIp ?? null;
  const totalRouted = routedCount + bridgeRoutedCount;
  const totalBlocked = blockedCount + bridgeBlockedCount;

  return (
    <section className="apple-card p-6 sm:p-7 animate-fade-up">
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4">
          <div
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] border transition ${
              anyKillSwitch
                ? 'border-[#ff453a]/40 bg-[#ff453a]/15 text-[#ff453a]'
                : active
                  ? 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158] animate-shield-breathe'
                  : tunnelStatus === 'connecting'
                    ? 'border-[#0a84ff]/40 bg-[#0a84ff]/15 text-[#0a84ff]'
                    : 'border-white/10 bg-white/[0.04] text-[#a1a1a6]'
            }`}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              {active && <path d="m9 12 2 2 4-4" />}
              {anyKillSwitch && <path d="M15 9l-6 6M9 9l6 6" />}
            </svg>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[16px] font-semibold tracking-[-0.022em] text-[#f5f5f7]">
                {anyKillSwitch
                  ? 'Fail-Closed Kill-Switch Active'
                  : browserActive && bridgeActive
                    ? 'Passkey Vault + Local Wallet Bridge Protected'
                    : bridgeActive
                      ? 'Existing Wallet Bridge Protected via Nym'
                      : browserActive
                        ? 'Nym 5-Hop Mixnet Protected'
                        : tunnelStatus === 'connecting'
                          ? 'Connecting to Nym Sphinx Mixnet…'
                          : tunnelStatus === 'error'
                            ? 'Mixnet Tunnel Interrupted (Fail-Closed)'
                            : 'Nym Mixnet Standby'}
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-[-0.005em] ${
                  anyKillSwitch
                    ? 'bg-[#ff453a]/15 text-[#ff6961] border border-[#ff453a]/30'
                    : active
                      ? 'bg-[#30d158]/15 text-[#30d158] border border-[#30d158]/30'
                      : 'bg-white/[0.05] text-[#a1a1a6] border border-white/10'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    anyKillSwitch
                      ? 'bg-[#ff453a]'
                      : active
                        ? 'bg-[#30d158]'
                        : tunnelStatus === 'connecting'
                          ? 'bg-[#0a84ff] animate-pulse'
                          : 'bg-[#6e6e73]'
                  }`}
                />
                {anyKillSwitch ? 'ALL RPC BLOCKED' : active ? 'FAIL-CLOSED' : tunnelStatus.toUpperCase()}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-[#a1a1a6]">
              {active
                ? `End-to-end TLS inside smolmix-wasm · Exit IP ${displayExitIp ?? 'run Echo IP check'} · ${rpcHost}${bootMs ? ` · ${bootMs}ms boot` : ''}`
                : 'Direct clearnet requests to BNB Chain RPCs are blocked at the browser CSP boundary.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {tunnelStatus === 'error' ? (
            <button type="button" onClick={onReconnectFresh} className="apple-btn-emerald">
              Reconnect Fresh Nym Exit
            </button>
          ) : tunnelStatus !== 'ready' ? (
            <button
              type="button"
              onClick={onConnect}
              disabled={tunnelStatus === 'connecting'}
              className="apple-btn-emerald"
            >
              {tunnelStatus === 'connecting' ? 'Connecting to Nym…' : 'Connect Nym Mixnet'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onReconnectFresh}
                className="apple-btn-ghost text-xs"
                title="Rotate to a fresh Nym IPR exit gateway"
              >
                Rotate Exit
              </button>
              <button
                type="button"
                onClick={onToggleKillSwitch}
                className={`inline-flex min-h-[40px] items-center justify-center rounded-full px-4 text-xs font-semibold transition ${
                  killSwitch
                    ? 'border border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158] hover:bg-[#30d158]/25'
                    : 'border border-[#ff453a]/35 bg-[#ff453a]/15 text-[#ff6961] hover:bg-[#ff453a]/25'
                }`}
              >
                {killSwitch ? 'Resume Mixnet Tunnel' : 'Engage Kill-Switch'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Clean 5-hop Sphinx packet pipeline */}
      <div className="mt-6 overflow-x-auto pb-1">
        <div className="relative flex min-w-[660px] items-center justify-between gap-2 px-1 py-2.5">
          <div className="pointer-events-none absolute left-8 right-8 top-1/2 h-[2px] -translate-y-1/2 overflow-hidden rounded-full bg-white/[0.08]">
            {active && (
              <div
                className={`h-full w-1/4 rounded-full ${
                  isTransmitting
                    ? 'bg-gradient-to-r from-transparent via-[#30d158] to-transparent animate-packet-burst'
                    : 'bg-gradient-to-r from-transparent via-[#30d158]/80 to-transparent animate-packet-flow'
                }`}
              />
            )}
            {anyKillSwitch && <div className="h-full w-full bg-[#ff453a]/35" />}
          </div>

          {HOPS.map((hop, idx) => {
            const isMiddleMix = idx >= 2 && idx <= 4;
            const isClient = hop.id === 'client';
            const isExit = hop.id === 'exit';
            const isRpc = hop.id === 'rpc';
            return (
              <div
                key={hop.id}
                className={`relative z-10 flex flex-col items-center rounded-[14px] border px-3.5 py-2.5 text-center transition duration-300 ${
                  anyKillSwitch && idx > 0
                    ? 'border-[#ff453a]/25 bg-[#150c0d]/95 text-[#ff6961]/80'
                    : active
                      ? isExit
                        ? 'border-[#30d158]/40 bg-[#0b180f]/95 text-[#30d158]'
                        : isMiddleMix
                          ? 'border-[#0a84ff]/30 bg-[#0d1420]/95 text-[#7cc4ff]'
                          : 'border-white/14 bg-[#14151a]/95 text-[#f5f5f7]'
                      : 'border-white/[0.08] bg-[#0e0f13]/95 text-[#a1a1a6]'
                }`}
              >
                <span className="whitespace-nowrap text-[11.5px] font-semibold tracking-[-0.01em]">
                  {isClient && bridgeActive && !browserActive ? 'Wallet + Bridge' : hop.title}
                </span>
                <span className="mono-nums mt-0.5 whitespace-nowrap text-[10px] text-[#8e8e93]">
                  {isClient && bridgeActive && !browserActive
                    ? '127.0.0.1:8549'
                    : isExit && displayExitIp
                      ? displayExitIp
                      : isRpc
                        ? rpcHost.split('.')[0]
                        : hop.sub}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Crisp 4-column metric bar */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="apple-inset px-4 py-3">
          <div className="text-[11px] font-medium text-[#8e8e93]">Active Route</div>
          <div className="mt-1 text-[13px] font-semibold tracking-[-0.01em] text-[#30d158]">
            {anyKillSwitch
              ? 'Blocked (Fail-Closed)'
              : bridgeActive && browserActive
                ? 'Bridge + Passkey Nym'
                : bridgeActive
                  ? 'Local Bridge → Nym'
                  : browserActive
                    ? 'Nym 5-Hop Mixnet'
                    : 'Standby'}
          </div>
        </div>
        <div className="apple-inset px-4 py-3">
          <div className="text-[11px] font-medium text-[#8e8e93]">Clearnet Fallback</div>
          <div className="mt-1 text-[13px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">
            Blocked (CSP + Guard)
          </div>
        </div>
        <div className="apple-inset px-4 py-3">
          <div className="text-[11px] font-medium text-[#8e8e93]">Mixnet Routed Calls</div>
          <div className="mono-nums mt-1 text-[13px] font-semibold text-[#f5f5f7]">{totalRouted}</div>
        </div>
        <div className="apple-inset px-4 py-3">
          <div className="text-[11px] font-medium text-[#8e8e93]">Blocked Leaks</div>
          <div className="mono-nums mt-1 text-[13px] font-semibold text-[#30d158]">{totalBlocked}</div>
        </div>
      </div>
    </section>
  );
}
