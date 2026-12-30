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
  { id: 'client', title: 'KrestGuard WASM', sub: 'smoltcp + rustls' },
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
    <section className="apple-card p-5 sm:p-6 animate-fade-up">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3.5">
          <div
            className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${
              anyKillSwitch
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
                : active
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400 animate-shield-breathe'
                  : tunnelStatus === 'connecting'
                    ? 'border-indigo-400/40 bg-indigo-500/15 text-indigo-300'
                    : 'border-white/10 bg-white/5 text-zinc-400'
            }`}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              {active && <path d="m9 12 2 2 4-4" />}
              {anyKillSwitch && <path d="M15 9l-6 6M9 9l6 6" />}
            </svg>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] font-semibold tracking-[-0.02em] text-zinc-100">
                {anyKillSwitch
                  ? 'Fail-Closed Kill-Switch Active'
                  : browserActive && bridgeActive
                    ? 'Browser WASM + Local Wallet Bridge Protected'
                    : bridgeActive
                      ? 'Existing Wallet Bridge Protected via Nym'
                      : browserActive
                        ? 'Nym Mixnet Protected'
                        : tunnelStatus === 'connecting'
                          ? 'Bootstrapping 5-Hop Sphinx Tunnel…'
                          : tunnelStatus === 'error'
                            ? 'Mixnet Tunnel Error (Fail-Closed)'
                            : 'Tunnel Standby (Direct RPC Blocked by CSP)'}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  anyKillSwitch
                    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                    : active
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-white/5 text-zinc-400 border border-white/10'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    anyKillSwitch
                      ? 'bg-rose-400'
                      : active
                        ? 'bg-emerald-400'
                        : tunnelStatus === 'connecting'
                          ? 'bg-indigo-400 animate-pulse'
                          : 'bg-zinc-500'
                  }`}
                />
                {anyKillSwitch ? 'ALL RPC BLOCKED' : active ? 'FAIL-CLOSED' : tunnelStatus.toUpperCase()}
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              {active
                ? `End-to-end TLS inside smolmix-wasm · Exit IP: ${displayExitIp ?? 'run Echo IP check'} · Target: ${rpcHost}${bootMs ? ` · Boot ${bootMs}ms` : ''}`
                : 'Start the Local Bridge to shield Rabby/MetaMask/OKX, or click Connect Browser Nym for the zero-install sandbox.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {tunnelStatus === 'error' ? (
            <button
              type="button"
              onClick={onReconnectFresh}
              className="apple-btn-emerald"
            >
              Reconnect Fresh Nym Exit
            </button>
          ) : tunnelStatus !== 'ready' ? (
            <button
              type="button"
              onClick={onConnect}
              disabled={tunnelStatus === 'connecting'}
              className="apple-btn-emerald"
            >
              {tunnelStatus === 'connecting' ? 'Connecting to Nym…' : 'Connect Browser Nym'}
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
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  killSwitch
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25'
                }`}
              >
                {killSwitch ? 'Resume Mixnet Tunnel' : 'Engage Kill-Switch'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Animated 5-hop Sphinx packet pipeline */}
      <div className="mt-5 overflow-x-auto pb-1">
        <div className="relative flex min-w-[640px] items-center justify-between gap-2 px-1 py-3">
          {/* Connecting baseline rail */}
          <div className="pointer-events-none absolute left-8 right-8 top-1/2 -translate-y-1/2 h-[2px] bg-white/[0.07] overflow-hidden rounded-full">
            {active && (
              <div
                className={`h-full w-1/4 rounded-full ${
                  isTransmitting
                    ? 'bg-gradient-to-r from-transparent via-emerald-400 to-transparent animate-packet-burst'
                    : 'bg-gradient-to-r from-transparent via-emerald-500/70 to-transparent animate-packet-flow'
                }`}
              />
            )}
            {anyKillSwitch && <div className="h-full w-full bg-rose-500/30" />}
          </div>

          {HOPS.map((hop, idx) => {
            const isMiddleMix = idx >= 2 && idx <= 4;
            const isClient = hop.id === 'client';
            const isExit = hop.id === 'exit';
            const isRpc = hop.id === 'rpc';
            return (
              <div
                key={hop.id}
                className={`relative z-10 flex flex-col items-center rounded-xl border px-3 py-2 text-center transition duration-300 ${
                  anyKillSwitch && idx > 0
                    ? 'border-rose-500/25 bg-[#120b0e]/95 text-rose-300/70'
                    : active
                      ? isMiddleMix
                        ? 'border-indigo-400/25 bg-[#0e101c]/95 text-indigo-200'
                        : isExit
                          ? 'border-emerald-400/35 bg-[#091713]/95 text-emerald-200'
                          : 'border-white/12 bg-[#0d0f15]/95 text-zinc-100'
                      : 'border-white/8 bg-[#0c0e13]/90 text-zinc-400'
                }`}
              >
                <span className="text-[11px] font-semibold tracking-[-0.01em] whitespace-nowrap">
                  {isClient && bridgeActive && !browserActive ? 'Wallet + Bridge' : hop.title}
                </span>
                <span className="mono-nums mt-0.5 text-[10px] text-zinc-500 whitespace-nowrap">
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

      {/* Key metrics strip */}
      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="apple-inset px-3.5 py-2.5">
          <div className="text-[11px] text-zinc-500">RPC Routing</div>
          <div className="mt-0.5 text-xs font-semibold text-emerald-400">
            {anyKillSwitch
              ? 'Blocked (Fail-Closed)'
              : bridgeActive && browserActive
                ? 'Bridge + Browser Nym'
                : bridgeActive
                  ? 'Local Bridge → Nym'
                  : browserActive
                    ? 'Nym 5-Hop Mixnet'
                    : 'Standby'}
          </div>
        </div>
        <div className="apple-inset px-3.5 py-2.5">
          <div className="text-[11px] text-zinc-500">Direct RPC Fallback</div>
          <div className="mt-0.5 text-xs font-semibold text-zinc-100">Blocked (CSP + Guard)</div>
        </div>
        <div className="apple-inset px-3.5 py-2.5">
          <div className="text-[11px] text-zinc-500">Mixnet Routed Calls</div>
          <div className="mono-nums mt-0.5 text-xs font-semibold text-zinc-100">{totalRouted}</div>
        </div>
        <div className="apple-inset px-3.5 py-2.5">
          <div className="text-[11px] text-zinc-500">Blocked Leaks / Bypasses</div>
          <div className="mono-nums mt-0.5 text-xs font-semibold text-emerald-400">{totalBlocked}</div>
        </div>
      </div>
    </section>
  );
}
