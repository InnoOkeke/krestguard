'use client';

import React, { useState } from 'react';
import { type Address } from 'viem';
import {
  serializeRoutingReportMarkdown,
  type BypassCheckResult,
  type IpComparisonResult,
  type LatencyFlowBenchmark,
  type LeakEvent,
  type RoutingReportData,
  type TelemetryEvent,
} from '@krestguard/transport';
import { BNB_NETWORKS, type NetworkKey } from '@/lib/bnbTokens';
import {
  buildOutboundFlowInventory,
  formatKrestGuardError,
  isTunnelFailureError,
  runLiveBypassChecks,
  runLiveLatencyBenchmarks,
  runSourceIpComparison,
  type TunnelStatus,
} from '@/lib/krestguardClient';

interface RoutingReportPanelProps {
  networkKey: NetworkKey;
  tunnelStatus: TunnelStatus;
  activeAddress: Address;
  ipComparison: IpComparisonResult | null;
  onIpComparison: (res: IpComparisonResult) => void;
  bypassChecks: BypassCheckResult[];
  onBypassChecks: (res: BypassCheckResult[]) => void;
  benchmarks: LatencyFlowBenchmark[];
  onBenchmarks: (res: LatencyFlowBenchmark[]) => void;
  recentTelemetry: TelemetryEvent[];
  leakEvents: LeakEvent[];
  onTelemetry: (evt: TelemetryEvent) => void;
  onBlocked: (evt: LeakEvent) => void;
  onTunnelFailed: (reason: string) => void;
  onTransmittingChange: (busy: boolean) => void;
}

// Verified direct clearnet baselines from reproducible Node.js CLI verifier (`npm run report`)
// Browser direct clearnet calls to BSC RPC are intentionally blocked by Content-Security-Policy.
const CLI_DIRECT_BASELINES_MS: Record<string, number> = {
  eth_getBalance: 1435,
  'eth_call (balanceOf)': 1161,
  eth_estimateGas: 440,
  'eth_blockNumber + eth_gasPrice': 402,
};

export function RoutingReportPanel({
  networkKey,
  tunnelStatus,
  activeAddress,
  ipComparison,
  onIpComparison,
  bypassChecks,
  onBypassChecks,
  benchmarks,
  onBenchmarks,
  recentTelemetry,
  leakEvents,
  onTelemetry,
  onBlocked,
  onTunnelFailed,
  onTransmittingChange,
}: RoutingReportPanelProps) {
  const net = BNB_NETWORKS[networkKey];
  const outboundFlows = buildOutboundFlowInventory(networkKey);

  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showRawDirectIp, setShowRawDirectIp] = useState(false);

  async function handleIpCheck() {
    setBusyStep('ip');
    setErrorMsg(null);
    onTransmittingChange(true);
    try {
      const res = await runSourceIpComparison(onTelemetry);
      onIpComparison(res);
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setErrorMsg(msg);
    } finally {
      setBusyStep(null);
      onTransmittingChange(false);
    }
  }

  async function handleBypassTest() {
    setBusyStep('bypass');
    setErrorMsg(null);
    try {
      const res = await runLiveBypassChecks(networkKey, { onTelemetry, onBlocked });
      onBypassChecks(res);
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setErrorMsg(msg);
    } finally {
      setBusyStep(null);
    }
  }

  async function handleLatencyBenchmark() {
    setBusyStep('latency');
    setErrorMsg(null);
    onTransmittingChange(true);
    try {
      const res = await runLiveLatencyBenchmarks(networkKey, activeAddress, { onTelemetry, onBlocked });
      onBenchmarks(res);
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setErrorMsg(msg);
    } finally {
      setBusyStep(null);
      onTransmittingChange(false);
    }
  }

  async function handleRunFullAudit() {
    setBusyStep('all');
    setErrorMsg(null);
    onTransmittingChange(true);
    try {
      const bypass = await runLiveBypassChecks(networkKey, { onTelemetry, onBlocked });
      onBypassChecks(bypass);
      if (tunnelStatus === 'ready') {
        const ip = await runSourceIpComparison(onTelemetry);
        onIpComparison(ip);
        const lat = await runLiveLatencyBenchmarks(networkKey, activeAddress, { onTelemetry, onBlocked });
        onBenchmarks(lat);
      }
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setErrorMsg(msg);
    } finally {
      setBusyStep(null);
      onTransmittingChange(false);
    }
  }

  function buildReportObject(): RoutingReportData {
    return {
      generatedAt: new Date().toISOString(),
      environment: 'browser',
      appName: 'KrestGuard',
      chainName: net.name,
      chainId: net.chainId,
      rpcEndpoint: net.rpcUrl,
      outboundFlows,
      ipComparison: ipComparison
        ? {
            ...ipComparison,
            directIpRaw: undefined, // Never export raw user IP
          }
        : null,
      bypassChecks,
      latencyBenchmarks: benchmarks,
      recentTelemetry: recentTelemetry.slice(0, 30),
    };
  }

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Header action bar */}
      <div className="apple-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-[-0.02em] text-white">
            Verifiable Nym Routing Report
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Covers all 4 Nym audit criteria: Outbound Flows, Source IP Diff, Fail-Closed Bypass Proof, and 4 BNB Chain Latency Flows.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleRunFullAudit}
            disabled={busyStep !== null}
            className="apple-btn-emerald"
          >
            {busyStep === 'all' ? 'Running Live Audit…' : 'Run Complete Live Audit'}
          </button>
          <button
            type="button"
            onClick={() =>
              downloadFile(
                'ROUTING_REPORT.md',
                serializeRoutingReportMarkdown(buildReportObject()),
                'text/markdown',
              )
            }
            className="apple-btn-ghost"
          >
            Export .MD
          </button>
          <button
            type="button"
            onClick={() =>
              downloadFile(
                'routing-report.json',
                JSON.stringify(buildReportObject(), null, 2),
                'application/json',
              )
            }
            className="apple-btn-ghost"
          >
            Export JSON
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Part 2 & Part 3 side-by-side */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Part 2: Echo IP Comparison */}
        <div className="apple-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">Part 2</div>
              <h3 className="mt-0.5 text-[15px] font-semibold text-zinc-100">Source IP Comparison (Echo Service)</h3>
            </div>
            <button
              type="button"
              onClick={handleIpCheck}
              disabled={tunnelStatus !== 'ready' || busyStep !== null}
              className="apple-btn-ghost text-xs"
            >
              {busyStep === 'ip' ? 'Probing…' : 'Run Echo IP Proof'}
            </button>
          </div>

          {ipComparison ? (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.08] p-3.5">
                  <div className="text-[11px] text-emerald-300/80">Nym Mixnet Exit IP</div>
                  <div className="mono-nums mt-1 text-base font-semibold text-emerald-300">
                    {ipComparison.mixnetIp}
                  </div>
                  <div className="mono-nums mt-1 text-[11px] text-zinc-400">
                    {ipComparison.mixnetLatencyMs}ms via Nym
                  </div>
                </div>
                <div className="apple-inset p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-zinc-400">Direct Clearnet IP</span>
                    <button
                      type="button"
                      onClick={() => setShowRawDirectIp((v) => !v)}
                      className="text-[10px] text-indigo-400 hover:underline"
                    >
                      {showRawDirectIp ? 'Redact' : 'Reveal locally'}
                    </button>
                  </div>
                  <div className="mono-nums mt-1 text-base font-semibold text-zinc-200">
                    {showRawDirectIp && ipComparison.directIpRaw
                      ? ipComparison.directIpRaw
                      : ipComparison.directIpRedacted}
                  </div>
                  <div className="mono-nums mt-1 text-[11px] text-zinc-500">
                    {ipComparison.directLatencyMs}ms direct
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs">
                <span className="text-zinc-400">
                  Echo service: <code className="mono-nums text-zinc-300">{ipComparison.echoService}</code>
                </span>
                <span className={ipComparison.ipsDiffer ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
                  {ipComparison.ipsDiffer ? 'IPs Differ · PASS' : 'IPs Match · FAIL'}
                </span>
              </div>
            </div>
          ) : (
            <div className="apple-inset mt-4 px-4 py-6 text-center text-xs text-zinc-500">
              Connect Nym and click <strong>Run Echo IP Proof</strong> to verify the external IP seen through Nym differs from your direct IP (auto-redacted on export).
            </div>
          )}
        </div>

        {/* Part 3: Fail-Closed Bypass Proof */}
        <div className="apple-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400">Part 3</div>
              <h3 className="mt-0.5 text-[15px] font-semibold text-zinc-100">Fail-Closed Bypass Prevention</h3>
            </div>
            <button
              type="button"
              onClick={handleBypassTest}
              disabled={busyStep !== null}
              className="apple-btn-ghost text-xs"
            >
              {busyStep === 'bypass' ? 'Testing…' : 'Trigger Leak Test'}
            </button>
          </div>

          {bypassChecks.length > 0 ? (
            <div className="mt-4 space-y-2.5">
              {bypassChecks.map((b, i) => (
                <div
                  key={i}
                  className={`rounded-2xl border p-3.5 text-xs ${
                    b.blocked
                      ? 'border-emerald-500/30 bg-emerald-500/[0.07]'
                      : 'border-rose-500/40 bg-rose-500/10'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-100">{b.mechanism}</span>
                    <span className={b.blocked ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}>
                      {b.blocked ? 'BLOCKED · PASS' : 'LEAKED · FAIL'}
                    </span>
                  </div>
                  <div className="mono-nums mt-1 break-all text-[11px] text-zinc-400">{b.observedError}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="apple-inset mt-4 px-4 py-6 text-center text-xs text-zinc-500">
              Click <strong>Trigger Leak Test</strong> to attempt a direct clearnet BSC RPC fetch and a Kill-Switch RPC call — proving hard fail-closed enforcement.
            </div>
          )}

          {leakEvents.length > 0 && (
            <div className="mt-3 text-[11px] text-zinc-400">
              Total intercepted leak attempts this session:{' '}
              <strong className="mono-nums text-emerald-400">{leakEvents.length}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Part 4: Latency Benchmarks */}
      <div className="apple-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">Part 4</div>
            <h3 className="mt-0.5 text-[15px] font-semibold text-zinc-100">
              BNB Chain Mixnet Latency Benchmark (4 Real Flows)
            </h3>
          </div>
          <button
            type="button"
            onClick={handleLatencyBenchmark}
            disabled={tunnelStatus !== 'ready' || busyStep !== null}
            className="apple-btn-ghost text-xs"
          >
            {busyStep === 'latency' ? 'Benchmarking 4 Flows…' : 'Benchmark 4 Live BNB Flows'}
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#8e8e93]">
                <th className="pb-2.5 pr-4 font-medium">BNB Flow</th>
                <th className="pb-2.5 pr-4 font-medium">JSON-RPC Method</th>
                <th className="pb-2.5 pr-4 font-medium">With Mixnet (Live)</th>
                <th className="pb-2.5 pr-4 font-medium">Without Mixnet (CLI Baseline)</th>
                <th className="pb-2.5 pr-4 font-medium">Mixnet Overhead</th>
                <th className="pb-2.5 font-medium">Live Output</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {benchmarks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#8e8e93]">
                    Connect Nym and click <strong>Benchmark 4 Live BNB Flows</strong> to compare live Mixnet latency against verified direct RPC baselines (browser clearnet RPC stays physically CSP-blocked).
                  </td>
                </tr>
              ) : (
                benchmarks.map((b) => {
                  const cliDirect = b.directMs ?? CLI_DIRECT_BASELINES_MS[b.rpcMethod] ?? null;
                  const delta = cliDirect !== null ? b.mixnetMs - cliDirect : null;
                  return (
                    <tr key={b.flowName} className="text-[#f5f5f7]">
                      <td className="py-3 pr-4 font-medium">{b.flowName}</td>
                      <td className="mono-nums py-3 pr-4 text-[#a1a1a6]">{b.rpcMethod}</td>
                      <td className="mono-nums py-3 pr-4 font-semibold text-[#30d158]">{b.mixnetMs} ms</td>
                      <td className="mono-nums py-3 pr-4 text-[#a1a1a6]">
                        {cliDirect !== null ? `${cliDirect} ms (CLI · Browser CSP-Blocked)` : 'Blocked by CSP'}
                      </td>
                      <td className="mono-nums py-3 pr-4 text-[#ff9f0a]">
                        {delta !== null ? `${delta >= 0 ? '+' : ''}${delta} ms` : '—'}
                      </td>
                      <td className="mono-nums py-3 text-[#d1d1d6]">{b.sampleOutput ?? 'PASS'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Part 1: Outbound Flow Inventory & Honest Threat Model */}
      <div className="apple-card p-5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">Part 1 &amp; Threat Model</div>
        <h3 className="mt-0.5 text-[15px] font-semibold text-zinc-100">
          Complete Outbound Flow Inventory (Including Disclosed Clearnet Exceptions)
        </h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-zinc-500">
                <th className="pb-2.5 pr-4 font-medium">Flow</th>
                <th className="pb-2.5 pr-4 font-medium">Destination</th>
                <th className="pb-2.5 pr-4 font-medium">Route</th>
                <th className="pb-2.5 font-medium">Purpose / Clearnet Exception</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {outboundFlows.map((f) => (
                <tr key={f.flow} className="align-top text-zinc-300">
                  <td className="py-3 pr-4 font-medium text-zinc-100">{f.flow}</td>
                  <td className="mono-nums py-3 pr-4 text-[11px] text-zinc-400">{f.destination}</td>
                  <td className="py-3 pr-4">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        f.route === 'mixnet'
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      {f.route === 'mixnet' ? 'MIXNET' : 'CLEARNET EXCEPTION'}
                    </span>
                  </td>
                  <td className="py-3 text-zinc-400">
                    {f.purpose}
                    {f.exceptionReason && (
                      <div className="mt-0.5 text-[11px] text-amber-300/80">
                        Disclosed exception: {f.exceptionReason}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Honest Threat Model */}
        <div className="mt-5 grid gap-3 border-t border-white/[0.07] pt-4 sm:grid-cols-3">
          <div className="apple-inset p-3.5">
            <div className="text-xs font-semibold text-emerald-400">Protected by KrestGuard</div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              Your IP address is hidden from BNB Chain RPC providers behind a 5-hop Nym Sphinx mixnet; TLS terminates end-to-end inside <code className="mono-nums">smolmix-wasm</code>; direct RPC fallback is blocked by CSP &amp; LeakGuard.
            </p>
          </div>
          <div className="apple-inset p-3.5">
            <div className="text-xs font-semibold text-amber-300">Disclosed Clearnet Traffic</div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              Nym topology discovery (<code className="mono-nums">validator.nymtech.net</code>) and the entry gateway <code className="mono-nums">wss://</code> connection remain clearnet by protocol design; the gateway sees your IP but never your RPC destinations.
            </p>
          </div>
          <div className="apple-inset p-3.5">
            <div className="text-xs font-semibold text-zinc-200">Not Claimed / Out of Scope</div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              On-chain wallet addresses and transfer values remain public on BNB Chain. Nym reduces traffic-analysis correlation rather than promising absolute anonymity against a global passive adversary.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
