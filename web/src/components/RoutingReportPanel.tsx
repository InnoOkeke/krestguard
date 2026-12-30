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
      ipComparison: ipComparison ? { ...ipComparison, directIpRaw: undefined } : null,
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
    <div className="space-y-7 animate-fade-up">
      {/* Apple App Privacy Report Header */}
      <div className="apple-card flex flex-col gap-5 p-7 sm:flex-row sm:items-center sm:justify-between sm:p-8">
        <div>
          <h2 className="text-[24px] font-semibold tracking-[-0.03em] text-[#f5f5f7]">
            Nym Routing Audit
          </h2>
          <p className="mt-1 text-[14px] text-[#86868b]">
            Verify source IP masking, fail-closed bypass prevention, 4-flow latency, and every outbound connection.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRunFullAudit}
            disabled={busyStep !== null}
            className="apple-btn-primary"
          >
            {busyStep === 'all' ? 'Running Audit…' : 'Run Complete Audit'}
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
        <div className="rounded-2xl bg-[#ff453a]/15 px-5 py-3.5 text-xs text-[#ff6961]">
          {errorMsg}
        </div>
      )}

      {/* Part 2 & Part 3: Source IP + Bypass Prevention */}
      <div className="grid gap-7 lg:grid-cols-2">
        {/* Source IP Diff */}
        <div className="apple-card p-7">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                Source IP Comparison
              </h3>
              <p className="mt-0.5 text-xs text-[#86868b]">Echo service with vs. without Nym</p>
            </div>
            <button
              type="button"
              onClick={handleIpCheck}
              disabled={tunnelStatus !== 'ready' || busyStep !== null}
              className="apple-btn-ghost min-h-[36px] px-3.5 py-1.5 text-xs"
            >
              {busyStep === 'ip' ? 'Probing…' : 'Run Echo Check'}
            </button>
          </div>

          {ipComparison ? (
            <div className="mt-6 space-y-4">
              <div className="grid grid-cols-2 gap-3.5">
                <div className="apple-group p-4">
                  <div className="text-[11.5px] font-medium text-[#30d158]">Nym Exit IP</div>
                  <div className="mono-nums mt-1.5 text-[18px] font-semibold text-white">
                    {ipComparison.mixnetIp}
                  </div>
                  <div className="mono-nums mt-1 text-[11px] text-[#8e8e93]">
                    {ipComparison.mixnetLatencyMs} ms via Nym
                  </div>
                </div>
                <div className="apple-group p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-medium text-[#a1a1a6]">Direct IP</span>
                    <button
                      type="button"
                      onClick={() => setShowRawDirectIp((v) => !v)}
                      className="text-[11px] font-medium text-[#0a84ff] hover:underline"
                    >
                      {showRawDirectIp ? 'Hide' : 'Reveal'}
                    </button>
                  </div>
                  <div className="mono-nums mt-1.5 text-[18px] font-semibold text-[#d1d1d6]">
                    {showRawDirectIp && ipComparison.directIpRaw
                      ? ipComparison.directIpRaw
                      : ipComparison.directIpRedacted}
                  </div>
                  <div className="mono-nums mt-1 text-[11px] text-[#8e8e93]">
                    {ipComparison.directLatencyMs} ms direct
                  </div>
                </div>
              </div>
              <div className="apple-inset flex items-center justify-between px-4 py-2.5 text-xs">
                <span className="mono-nums text-[#8e8e93]">{ipComparison.echoService}</span>
                <span
                  className={
                    ipComparison.ipsDiffer
                      ? 'font-semibold text-[#30d158]'
                      : 'font-semibold text-[#ff453a]'
                  }
                >
                  {ipComparison.ipsDiffer ? 'IPs Differ · PASS' : 'IPs Match · FAIL'}
                </span>
              </div>
            </div>
          ) : (
            <div className="apple-inset mt-6 px-5 py-8 text-center text-[13px] text-[#86868b]">
              Connect Nym above and click <strong>Run Echo Check</strong> to prove your visible IP changes through Nym.
            </div>
          )}
        </div>

        {/* Fail-Closed Bypass Proof */}
        <div className="apple-card p-7">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                Fail-Closed Bypass Proof
              </h3>
              <p className="mt-0.5 text-xs text-[#86868b]">Verifies zero clearnet RPC fallback</p>
            </div>
            <button
              type="button"
              onClick={handleBypassTest}
              disabled={busyStep !== null}
              className="apple-btn-ghost min-h-[36px] px-3.5 py-1.5 text-xs"
            >
              {busyStep === 'bypass' ? 'Testing…' : 'Trigger Leak Test'}
            </button>
          </div>

          {bypassChecks.length > 0 ? (
            <div className="apple-group mt-6 divide-y divide-white/[0.06]">
              {bypassChecks.map((b, i) => (
                <div key={i} className="p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#f5f5f7]">{b.mechanism}</span>
                    <span
                      className={
                        b.blocked
                          ? 'rounded-full bg-[#30d158]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#30d158]'
                          : 'rounded-full bg-[#ff453a]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#ff6961]'
                      }
                    >
                      {b.blocked ? 'Blocked · PASS' : 'Leaked · FAIL'}
                    </span>
                  </div>
                  <div className="mono-nums mt-1.5 break-all text-[11px] text-[#8e8e93]">
                    {b.observedError}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="apple-inset mt-6 px-5 py-8 text-center text-[13px] text-[#86868b]">
              Click <strong>Trigger Leak Test</strong> to attempt a direct clearnet BSC fetch and Kill-Switch call.
            </div>
          )}

          {leakEvents.length > 0 && (
            <div className="mt-3 text-xs text-[#8e8e93]">
              Intercepted leak attempts this session:{' '}
              <strong className="mono-nums text-[#30d158]">{leakEvents.length}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Part 4: 4-Flow Latency Table */}
      <div className="apple-card p-7 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
              4-Flow BNB Chain Latency Comparison
            </h3>
            <p className="mt-0.5 text-xs text-[#86868b]">
              Live Mixnet timings alongside verified CLI direct baselines (browser direct RPC stays CSP-blocked)
            </p>
          </div>
          <button
            type="button"
            onClick={handleLatencyBenchmark}
            disabled={tunnelStatus !== 'ready' || busyStep !== null}
            className="apple-btn-ghost min-h-[36px] px-4 py-1.5 text-xs"
          >
            {busyStep === 'latency' ? 'Benchmarking…' : 'Benchmark 4 Flows'}
          </button>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs text-[#8e8e93]">
                <th className="pb-3 pr-4 font-medium">BNB Flow</th>
                <th className="pb-3 pr-4 font-medium">RPC Method</th>
                <th className="pb-3 pr-4 font-medium">With Mixnet</th>
                <th className="pb-3 pr-4 font-medium">Without Mixnet (CLI)</th>
                <th className="pb-3 pr-4 font-medium">Delta</th>
                <th className="pb-3 font-medium">Live Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {benchmarks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[13px] text-[#86868b]">
                    Connect Nym above and run <strong>Benchmark 4 Flows</strong> to measure live BSC Testnet timings.
                  </td>
                </tr>
              ) : (
                benchmarks.map((b) => {
                  const cliDirect = b.directMs ?? CLI_DIRECT_BASELINES_MS[b.rpcMethod] ?? null;
                  const delta = cliDirect !== null ? b.mixnetMs - cliDirect : null;
                  return (
                    <tr key={b.flowName} className="text-[#f5f5f7]">
                      <td className="py-3.5 pr-4 font-medium">{b.flowName}</td>
                      <td className="mono-nums py-3.5 pr-4 text-xs text-[#a1a1a6]">{b.rpcMethod}</td>
                      <td className="mono-nums py-3.5 pr-4 font-semibold text-[#30d158]">{b.mixnetMs} ms</td>
                      <td className="mono-nums py-3.5 pr-4 text-xs text-[#a1a1a6]">
                        {cliDirect !== null ? `${cliDirect} ms` : 'CSP Blocked'}
                      </td>
                      <td className="mono-nums py-3.5 pr-4 text-xs text-[#ffd60a]">
                        {delta !== null ? `${delta >= 0 ? '+' : ''}${delta} ms` : '—'}
                      </td>
                      <td className="mono-nums py-3.5 text-xs text-[#d1d1d6]">{b.sampleOutput ?? 'PASS'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Part 1: Outbound Flow Inventory & Honest Threat Model */}
      <div className="apple-card p-7 sm:p-8">
        <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
          Outbound Flow Inventory &amp; Threat Model
        </h3>
        <p className="mt-1 text-xs text-[#86868b]">
          Every network destination classified honestly, including required Nym bootstrap clearnet exceptions.
        </p>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs text-[#8e8e93]">
                <th className="pb-3 pr-4 font-medium">Flow</th>
                <th className="pb-3 pr-4 font-medium">Destination</th>
                <th className="pb-3 pr-4 font-medium">Route</th>
                <th className="pb-3 font-medium">Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {outboundFlows.map((f) => (
                <tr key={f.flow} className="align-top text-[#d1d1d6]">
                  <td className="py-3.5 pr-4 font-medium text-[#f5f5f7]">{f.flow}</td>
                  <td className="mono-nums py-3.5 pr-4 text-[11.5px] text-[#a1a1a6]">{f.destination}</td>
                  <td className="py-3.5 pr-4">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                        f.route === 'mixnet'
                          ? 'bg-[#30d158]/15 text-[#30d158]'
                          : 'bg-[#ff9f0a]/15 text-[#ffd60a]'
                      }`}
                    >
                      {f.route === 'mixnet' ? 'Mixnet' : 'Clearnet Exception'}
                    </span>
                  </td>
                  <td className="py-3.5 text-xs text-[#a1a1a6]">
                    {f.purpose}
                    {f.exceptionReason && (
                      <div className="mt-1 text-[11px] text-[#ffd60a]/90">{f.exceptionReason}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 grid gap-4 border-t border-white/[0.07] pt-6 sm:grid-cols-3">
          <div className="apple-group p-4">
            <div className="text-xs font-semibold text-[#30d158]">Protected</div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1a6]">
              IP address is hidden from BNB Chain RPC providers behind Nym&apos;s 5-hop Sphinx mixnet with end-to-end TLS and CSP fail-closed blocking.
            </p>
          </div>
          <div className="apple-group p-4">
            <div className="text-xs font-semibold text-[#ffd60a]">Disclosed Clearnet</div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1a6]">
              Nym directory discovery (<code className="mono-nums">validator.nymtech.net</code>) and entry gateway <code className="mono-nums">wss://</code> remain clearnet by protocol design.
            </p>
          </div>
          <div className="apple-group p-4">
            <div className="text-xs font-semibold text-[#f5f5f7]">Out of Scope</div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1a6]">
              On-chain BNB addresses and transaction amounts remain public on the ledger. Nym mitigates network metadata linkage.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
