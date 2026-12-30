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

const PROXY_SNIPPET = `# Start local BNB Chain Mixnet RPC Bridge (http://127.0.0.1:8549)
npm run proxy

# Use with Foundry (cast), Hardhat, Rabby, MetaMask, OKX, or BNB AI Agents:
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
        error: 'Local bridge not detected on 127.0.0.1:8549. Run `npm run proxy` or open the launcher first.',
      });
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className="space-y-7 animate-fade-up">
      <div className="grid gap-7 lg:grid-cols-2">
        {/* Drop-in viem SDK */}
        <div className="apple-card p-7">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                @krestguard/transport
              </h2>
              <p className="mt-1 text-[13.5px] leading-relaxed text-[#86868b]">
                Drop-in fail-closed <code className="mono-nums text-[#f5f5f7]">viem</code> transport for BNB Chain dApps and AI agents.
              </p>
            </div>
            <button
              type="button"
              onClick={() => copy('sdk', SDK_SNIPPET)}
              className="apple-btn-ghost min-h-[34px] shrink-0 px-3.5 py-1 text-xs"
            >
              {copied === 'sdk' ? 'Copied' : 'Copy'}
            </button>
          </div>

          <div className="mt-5 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0a0a0c]">
            <div className="flex items-center gap-1.5 border-b border-white/[0.07] px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="mono-nums ml-2 text-[11px] text-[#6e6e73]">client.ts</span>
            </div>
            <pre className="mono-nums overflow-x-auto p-4 text-[12px] leading-relaxed text-[#e5e5ea]">
              {SDK_SNIPPET}
            </pre>
          </div>
        </div>

        {/* Local Bridge & CLI Verifier */}
        <div className="apple-card p-7">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                Local RPC Bridge &amp; CLI
              </h2>
              <p className="mt-1 text-[13.5px] leading-relaxed text-[#86868b]">
                Route Foundry, Hardhat, Rabby, MetaMask, OKX, and autonomous agents over Nym with socket auditing.
              </p>
            </div>
            <button
              type="button"
              onClick={() => copy('proxy', PROXY_SNIPPET)}
              className="apple-btn-ghost min-h-[34px] shrink-0 px-3.5 py-1 text-xs"
            >
              {copied === 'proxy' ? 'Copied' : 'Copy'}
            </button>
          </div>

          <div className="mt-5 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0a0a0c]">
            <div className="flex items-center gap-1.5 border-b border-white/[0.07] px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              <span className="mono-nums ml-2 text-[11px] text-[#6e6e73]">terminal</span>
            </div>
            <pre className="mono-nums overflow-x-auto p-4 text-[12px] leading-relaxed text-[#e5e5ea]">
              {PROXY_SNIPPET}
            </pre>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[#86868b]">Check local bridge health</span>
            <button
              type="button"
              onClick={probeLocalProxy}
              disabled={probing}
              className="apple-btn-ghost min-h-[36px] px-4 py-1.5 text-xs"
            >
              {probing ? 'Checking…' : 'Probe 127.0.0.1:8549'}
            </button>
          </div>

          {proxyHealth && (
            <div
              className={`mt-3 rounded-2xl px-4 py-3 text-xs ${
                proxyHealth.ok
                  ? 'bg-[#30d158]/15 text-[#7ef09b]'
                  : 'bg-white/[0.05] text-[#a1a1a6]'
              }`}
            >
              {proxyHealth.ok ? (
                <div className="mono-nums">
                  LIVE · Exit IP {proxyHealth.exitIp} · {proxyHealth.routed} routed · {proxyHealth.bypassSockets}{' '}
                  direct bypass sockets
                </div>
              ) : (
                <div>{proxyHealth.error}</div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Browser Network Boundary Proof */}
      <div className="apple-card p-7 sm:p-8">
        <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
          Enforced Browser Content-Security-Policy
        </h3>
        <p className="mt-1 text-[13.5px] text-[#86868b]">
          Served via HTTP headers in <code className="mono-nums text-[#f5f5f7]">next.config.ts</code>. All BNB Chain RPC hosts are physically excluded from <code className="mono-nums text-[#f5f5f7]">connect-src</code>.
        </p>
        <div className="apple-inset mono-nums mt-4 overflow-x-auto p-4 text-[12px] leading-relaxed text-[#30d158]">
          connect-src &apos;self&apos; wss: https://validator.nymtech.net https://nymapi.nymtech.net https://api.ipify.org https://icanhazip.com https://checkip.amazonaws.com http://127.0.0.1:8549;
        </div>
      </div>
    </div>
  );
}
