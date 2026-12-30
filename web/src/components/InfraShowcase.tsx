'use client';

import React, { useState } from 'react';

const SDK_SNIPPET = `import { createPublicClient } from 'viem';
import { bscTestnet } from 'viem/chains';
import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';
import { createKrestGuardTransport, installLeakGuard } from '@krestguard/transport';

// 1. Fail-closed browser leak guard
installLeakGuard({
  routedHosts: ['bsc-testnet-dataseed.bnbchain.org', 'bsc-testnet-rpc.publicnode.com'],
  failClosed: true,
});

// 2. Bootstrap Nym 5-hop Sphinx mixnet
await setupMixTunnel();

// 3. Drop-in viem client — Nym-only multi-RPC failover, zero clearnet fallback
const client = createPublicClient({
  chain: bscTestnet,
  transport: createKrestGuardTransport({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org',
    fallbackRpcUrls: ['https://bsc-testnet-rpc.publicnode.com', 'https://bsc-testnet.drpc.org'],
    mixFetchFn: mixFetch,
    isTunnelReady: () => true,
    getJitterRangeMs: () => [220, 780],
  }),
});

const block = await client.getBlockNumber(); // 100% routed via Nym`;

const PROXY_SNIPPET = `# Start local BNB Chain Mixnet RPC Proxy (http://127.0.0.1:8549)
npm run proxy

# Use with Foundry (cast), Hardhat, MetaMask, Rabby, or any BNB AI Agent:
cast block-number --rpc-url http://127.0.0.1:8549
cast balance 0x6c8c3fc2717ce887b41e85141b7acd7e0a197946 --rpc-url http://127.0.0.1:8549

# Generate full Node.js net.client.socket verified Routing Report:
npm run report`;

export function InfraShowcase() {
  const [copied, setCopied] = useState<string | null>(null);
  const [proxyHealth, setProxyHealth] = useState<{
    ok: boolean;
    exitIp?: string | null;
    routed?: number;
    bypassSockets?: number;
    error?: string;
  } | null>(null);
  const [probing, setProbing] = useState(false);

  function copy(id: string, text: string) {
    navigator.clipboard?.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 1600);
  }

  async function probeLocalProxy() {
    setProbing(true);
    setProxyHealth(null);
    try {
      const res = await window.fetch('http://127.0.0.1:8549/health', {
        signal: AbortSignal.timeout(3_000),
      });
      const json = (await res.json()) as {
        ok: boolean;
        mixnetExitIp: string | null;
        routedRequests: number;
        directRpcBypassSockets: number;
      };
      setProxyHealth({
        ok: json.ok,
        exitIp: json.mixnetExitIp,
        routed: json.routedRequests,
        bypassSockets: json.directRpcBypassSockets,
      });
    } catch {
      setProxyHealth({
        ok: false,
        error: 'Local proxy not running on 127.0.0.1:8549. Run `npm run proxy` locally to route MetaMask, Foundry, or AI agents through Nym.',
      });
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Reusable viem Transport SDK */}
        <div className="apple-card p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                Reusable Infrastructure
              </span>
              <h2 className="mt-0.5 text-base font-semibold tracking-[-0.02em] text-white">
                @krestguard/transport (viem Drop-In)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => copy('sdk', SDK_SNIPPET)}
              className="apple-btn-ghost py-1.5 text-xs"
            >
              {copied === 'sdk' ? 'Copied' : 'Copy Code'}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            Any BNB Chain wallet, dApp, or AI agent can drop in <code className="mono-nums text-zinc-200">createKrestGuardTransport</code> to enforce fail-closed Nym routing, timing jitter, and live telemetry without rewriting business logic.
          </p>
          <pre className="apple-inset mono-nums mt-4 overflow-x-auto p-4 text-[11.5px] leading-relaxed text-zinc-200">
            {SDK_SNIPPET}
          </pre>
        </div>

        {/* Local BNB Privacy RPC Proxy */}
        <div className="apple-card p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400">
                For MetaMask · Rabby · Foundry · Agents
              </span>
              <h2 className="mt-0.5 text-base font-semibold tracking-[-0.02em] text-white">
                KrestGuard Local Privacy RPC Proxy
              </h2>
            </div>
            <button
              type="button"
              onClick={() => copy('proxy', PROXY_SNIPPET)}
              className="apple-btn-ghost py-1.5 text-xs"
            >
              {copied === 'proxy' ? 'Copied' : 'Copy CLI'}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            Upgrade existing BNB Chain tools without switching wallets. Point MetaMask, Rabby, Hardhat, Foundry, or an autonomous agent to <code className="mono-nums text-zinc-200">http://127.0.0.1:8549</code> — KrestGuard forwards 100% of JSON-RPC requests through Nym while auditing <code className="mono-nums text-zinc-200">net.client.socket</code> for zero direct RPC sockets.
          </p>
          <pre className="apple-inset mono-nums mt-4 overflow-x-auto p-4 text-[11.5px] leading-relaxed text-zinc-200">
            {PROXY_SNIPPET}
          </pre>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
            <div className="text-xs text-zinc-400">
              Running KrestGuard Proxy locally? Check its live status:
            </div>
            <button
              type="button"
              onClick={probeLocalProxy}
              disabled={probing}
              className="apple-btn-ghost text-xs"
            >
              {probing ? 'Checking 127.0.0.1:8549…' : 'Probe Local Proxy'}
            </button>
          </div>

          {proxyHealth && (
            <div
              className={`mt-3 rounded-xl border p-3 text-xs ${
                proxyHealth.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/10 bg-white/[0.03] text-zinc-400'
              }`}
            >
              {proxyHealth.ok ? (
                <div className="mono-nums">
                  LIVE · Exit IP {proxyHealth.exitIp} · Routed {proxyHealth.routed} RPCs · Direct Bypass Sockets:{' '}
                  {proxyHealth.bypassSockets}
                </div>
              ) : (
                <div>{proxyHealth.error}</div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Browser CSP Header Inspection */}
      <div className="apple-card p-6">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
          Active Browser Network Boundary
        </div>
        <h3 className="mt-0.5 text-[15px] font-semibold text-white">
          Enforced Content-Security-Policy (BSC RPC Hosts Physically Excluded)
        </h3>
        <p className="mt-1 text-xs text-zinc-400">
          Served via HTTP response headers in <code className="mono-nums text-zinc-200">next.config.ts</code>. Any accidental clearnet request to a BNB RPC node fails at the browser engine level even if application code has a bug.
        </p>
        <div className="apple-inset mono-nums mt-3 overflow-x-auto p-3.5 text-[11px] leading-relaxed text-emerald-300/90">
          connect-src &apos;self&apos; wss: https://validator.nymtech.net https://nymapi.nymtech.net https://api.ipify.org https://icanhazip.com https://checkip.amazonaws.com http://127.0.0.1:8549;
        </div>
      </div>
    </div>
  );
}
