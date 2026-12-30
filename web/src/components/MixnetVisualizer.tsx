'use client';

import React, { useState } from 'react';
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
  { id: 'client', title: 'Client', sub: 'smolmix WASM' },
  { id: 'entry', title: 'Entry', sub: 'wss:// ingress' },
  { id: 'mix1', title: 'Mix 1', sub: 'Sphinx' },
  { id: 'mix2', title: 'Mix 2', sub: 'Timing' },
  { id: 'mix3', title: 'Mix 3', sub: 'Cover' },
  { id: 'exit', title: 'IPR Exit', sub: 'Masked IP' },
  { id: 'rpc', title: 'BNB RPC', sub: 'TLS' },
];

/**
 * Apple iCloud Private Relay–style compact status bar with an expandable
 * 5-hop Sphinx pipeline inspector so the primary workspace stays calm and focused.
 */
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
  const [expanded, setExpanded] = useState(false);

  const browserActive = tunnelStatus === 'ready' && !killSwitch;
  const bridgeActive = bridgeOnline && !bridgeKillSwitch;
  const active = browserActive || bridgeActive;
  const anyKillSwitch = killSwitch || (bridgeOnline && bridgeKillSwitch && !browserActive);
  const displayExitIp = exitIp ?? bridgeExitIp ?? null;
  const totalRouted = routedCount + bridgeRoutedCount;
  const totalBlocked = blockedCount + bridgeBlockedCount;

  return (
    <section className="mx-auto max-w-[1040px] animate-fade-up">
      <div className="rounded-[24px] border border-white/[0.09] bg-[#161618] px-5 py-4 sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Status Identity */}
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition ${
                anyKillSwitch
                  ? 'border-[#ff453a]/40 bg-[#ff453a]/15 text-[#ff453a]'
                  : active
                    ? 'border-[#30d158]/40 bg-[#30d158]/15 text-[#30d158] animate-shield-breathe'
                    : tunnelStatus === 'connecting'
                      ? 'border-[#0a84ff]/40 bg-[#0a84ff]/15 text-[#0a84ff]'
                      : 'border-white/10 bg-white/[0.05] text-[#a1a1a6]'
              }`}
            >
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
                {active && <path d="m9 12 2 2 4-4" />}
                {anyKillSwitch && <path d="M15 9l-6 6M9 9l6 6" />}
              </svg>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[15px] font-semibold tracking-[-0.02em] text-[#f5f5f7]">
                  {anyKillSwitch
                    ? 'Fail-Closed Kill-Switch Engaged'
                    : browserActive && bridgeActive
                      ? 'Passkey + Wallet Bridge Protected'
                      : bridgeActive
                        ? 'Wallet Bridge Protected via Nym'
                        : browserActive
                          ? 'Nym 5-Hop Mixnet Active'
                          : tunnelStatus === 'connecting'
                            ? 'Connecting to Nym Mixnet…'
                            : tunnelStatus === 'error'
                              ? 'Mixnet Tunnel Interrupted'
                              : 'Nym Mixnet Standby'}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    anyKillSwitch
                      ? 'bg-[#ff453a]/15 text-[#ff6961]'
                      : active
                        ? 'bg-[#30d158]/15 text-[#30d158]'
                        : 'bg-white/[0.06] text-[#a1a1a6]'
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
                  {anyKillSwitch ? 'Blocked' : active ? 'Fail-Closed' : 'CSP Protected'}
                </span>
              </div>

              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-[#8e8e93]">
                {displayExitIp && (
                  <span>
                    Exit IP <strong className="mono-nums font-medium text-[#f5f5f7]">{displayExitIp}</strong>
                  </span>
                )}
                <span>
                  <strong className="mono-nums font-medium text-[#f5f5f7]">{totalRouted}</strong> routed
                </span>
                <span>
                  <strong className="mono-nums font-medium text-[#30d158]">{totalBlocked}</strong> leaks blocked
                </span>
                {bootMs ? <span className="mono-nums">{bootMs}ms boot</span> : null}
              </div>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="apple-btn-ghost min-h-[38px] px-3.5 py-1.5 text-xs"
            >
              {expanded ? 'Hide 5-Hop Path' : 'Inspect 5-Hop Path'}
            </button>

            {tunnelStatus === 'error' ? (
              <button
                type="button"
                onClick={onReconnectFresh}
                className="apple-btn-emerald min-h-[38px] px-4 py-1.5 text-xs"
              >
                Reconnect Fresh Exit
              </button>
            ) : tunnelStatus !== 'ready' ? (
              <button
                type="button"
                onClick={onConnect}
                disabled={tunnelStatus === 'connecting'}
                className="apple-btn-emerald min-h-[38px] px-4 py-1.5 text-xs"
              >
                {tunnelStatus === 'connecting' ? 'Connecting…' : 'Connect Nym Mixnet'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onReconnectFresh}
                  className="apple-btn-ghost min-h-[38px] px-3.5 py-1.5 text-xs"
                >
                  Rotate Exit
                </button>
                <button
                  type="button"
                  onClick={onToggleKillSwitch}
                  className={`inline-flex min-h-[38px] items-center justify-center rounded-full px-4 text-xs font-semibold transition ${
                    killSwitch
                      ? 'bg-[#30d158]/15 text-[#30d158] hover:bg-[#30d158]/25'
                      : 'bg-[#ff453a]/15 text-[#ff6961] hover:bg-[#ff453a]/25'
                  }`}
                >
                  {killSwitch ? 'Resume Tunnel' : 'Kill-Switch'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Progressive Disclosure: Animated 5-Hop Sphinx Route Inspector */}
        {expanded && (
          <div className="mt-5 border-t border-white/[0.07] pt-5 animate-fade-up">
            <div className="overflow-x-auto pb-1">
              <div className="relative flex min-w-[640px] items-center justify-between gap-2 px-1 py-2">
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
                  {anyKillSwitch && <div className="h-full w-full bg-[#ff453a]/40" />}
                </div>

                {HOPS.map((hop, idx) => {
                  const isClient = hop.id === 'client';
                  const isExit = hop.id === 'exit';
                  const isRpc = hop.id === 'rpc';
                  return (
                    <div
                      key={hop.id}
                      className={`relative z-10 flex flex-col items-center rounded-2xl border px-3.5 py-2 text-center transition ${
                        anyKillSwitch && idx > 0
                          ? 'border-[#ff453a]/30 bg-[#1c1213] text-[#ff6961]'
                          : active && isExit
                            ? 'border-[#30d158]/40 bg-[#102015] text-[#30d158]'
                            : active
                              ? 'border-white/[0.12] bg-[#1c1c1e] text-[#f5f5f7]'
                              : 'border-white/[0.07] bg-[#101012] text-[#8e8e93]'
                      }`}
                    >
                      <span className="whitespace-nowrap text-[11.5px] font-semibold">
                        {isClient && bridgeActive && !browserActive ? 'Local Bridge' : hop.title}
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
            <p className="mt-2 text-center text-[11.5px] text-[#6e6e73]">
              Direct browser connections to BNB Chain RPC hosts are physically excluded from Content-Security-Policy.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
