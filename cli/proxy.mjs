#!/usr/bin/env node
/**
 * KrestGuard Local BNB Privacy RPC Proxy
 *
 * Exposes a standard JSON-RPC HTTP endpoint on http://127.0.0.1:8549 so
 * MetaMask, Rabby, Foundry (`cast`), Hardhat, viem, ethers, or any BNB AI agent
 * can route 100% of BNB Chain RPC traffic through the Nym mixnet — with real
 * `net.client.socket` bypass auditing and fail-closed enforcement.
 */

import http from 'node:http';
import diagnosticsChannel from 'node:diagnostics_channel';
import { setupMixTunnel, mixFetch, disconnectMixTunnel } from '@nymproject/mix-fetch';

const PORT = Number(process.env.KRESTGUARD_PORT || 8549);
const HOST = process.env.KRESTGUARD_HOST || '127.0.0.1';
let chainMode = process.env.KRESTGUARD_CHAIN === 'bscMainnet' ? 'bscMainnet' : 'bscTestnet';

const DEFAULT_RPCS = {
  bscTestnet: [
    'https://bsc-testnet-dataseed.bnbchain.org',
    'https://bsc-testnet-rpc.publicnode.com',
    'https://bsc-testnet.drpc.org',
  ],
  bscMainnet: [
    'https://bsc-dataseed.bnbchain.org',
    'https://bsc-rpc.publicnode.com',
  ],
};

const CUSTOM_RPC = process.env.KRESTGUARD_RPC_URL || null;
const activeRpcIndexByChain = { bscTestnet: 0, bscMainnet: 0 };

function getUpstreamPool() {
  return CUSTOM_RPC ? [CUSTOM_RPC] : DEFAULT_RPCS[chainMode];
}

function getActiveUpstreamRpc() {
  const pool = getUpstreamPool();
  return pool[activeRpcIndexByChain[chainMode] % pool.length];
}

const ALL_UPSTREAM_HOSTS = new Set(
  [...DEFAULT_RPCS.bscTestnet, ...DEFAULT_RPCS.bscMainnet, ...(CUSTOM_RPC ? [CUSTOM_RPC] : [])].map((u) =>
    new URL(u).hostname.toLowerCase(),
  ),
);

let tunnelReady = false;
let killSwitch = false;
let mixnetExitIp = null;
let bootLatencyMs = 0;
const startedAt = Date.now();
let reqSeq = 1;

const bootstrapSockets = [];
const bypassSockets = [];
const telemetry = [];

diagnosticsChannel.subscribe('net.client.socket', (msg) => {
  const host = String(msg?.socket?._host || msg?.host || '').toLowerCase();
  const port = msg?.socket?.remotePort || msg?.port || '';
  const entry = { timestamp: new Date().toISOString(), host: host || 'unknown', port };
  if (!tunnelReady) {
    bootstrapSockets.push(entry);
    return;
  }
  if (
    host &&
    (ALL_UPSTREAM_HOSTS.has(host) ||
      host.includes('bnbchain') ||
      host.includes('publicnode') ||
      host.includes('drpc.org'))
  ) {
    bypassSockets.push(entry);
    console.error(`[KrestGuard AUDIT WARNING] Direct clearnet socket detected to ${host}:${port}`);
  }
});

async function resolveExitIp() {
  for (const url of ['https://api.ipify.org', 'https://icanhazip.com', 'https://checkip.amazonaws.com']) {
    try {
      const res = await mixFetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!res.ok) continue;
      const ip = (await res.text()).trim();
      if (/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:.]+$/i.test(ip)) {
        return ip;
      }
    } catch {
      // try next echo service
    }
  }
  return null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2_000_000) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-private-network': 'true',
};

function sendJson(res, statusCode, body) {
  const text = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json',
    ...CORS_HEADERS,
  });
  res.end(text);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    const chainId = chainMode === 'bscMainnet' ? 56 : 97;
    sendJson(res, 200, {
      ok: tunnelReady && !killSwitch,
      tunnelReady,
      killSwitch,
      chain: chainMode,
      chainId,
      chainHex: `0x${chainId.toString(16)}`,
      proxyUrl: `http://${HOST}:${PORT}`,
      upstreamRpc: getActiveUpstreamRpc(),
      upstreamPool: getUpstreamPool(),
      mixnetExitIp,
      bootLatencyMs,
      uptimeMs: Date.now() - startedAt,
      routedRequests: telemetry.filter((t) => t.route === 'mixnet').length,
      blockedRequests: telemetry.filter((t) => t.route === 'blocked').length,
      directRpcBypassSockets: bypassSockets.length,
    });
    return;
  }

  if (req.method === 'GET' && req.url === '/telemetry') {
    sendJson(res, 200, {
      chain: chainMode,
      upstreamRpc: getActiveUpstreamRpc(),
      mixnetExitIp,
      bootstrapClearnetSockets: bootstrapSockets.length,
      directRpcBypassSockets: bypassSockets,
      recentRequests: [...telemetry].slice(-60).reverse(),
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/kill-switch') {
    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw || '{}');
      killSwitch = Boolean(parsed.enabled);
      console.log(`[KrestGuard Proxy] Kill-Switch ${killSwitch ? 'ENGAGED (ALL RPC BLOCKED)' : 'RESUMED'}`);
      sendJson(res, 200, { ok: true, killSwitch });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Invalid JSON' });
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/chain') {
    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw || '{}');
      const next = parsed.chain === 'bscMainnet' ? 'bscMainnet' : 'bscTestnet';
      chainMode = next;
      const chainId = chainMode === 'bscMainnet' ? 56 : 97;
      console.log(`[KrestGuard Proxy] Active BNB chain switched -> ${chainMode} (Chain ${chainId}, ${getActiveUpstreamRpc()})`);
      sendJson(res, 200, {
        ok: true,
        chain: chainMode,
        chainId,
        chainHex: `0x${chainId.toString(16)}`,
        upstreamRpc: getActiveUpstreamRpc(),
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Invalid JSON' });
    }
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Use POST / for JSON-RPC or GET /health' });
    return;
  }

  let bodyText = '';
  let rpcMethod = 'unknown';
  let rpcId = null;

  try {
    bodyText = await readBody(req);
    const parsed = JSON.parse(bodyText);
    rpcMethod = Array.isArray(parsed)
      ? `batch(${parsed.map((p) => p?.method).join(',')})`
      : parsed?.method || 'unknown';
    rpcId = Array.isArray(parsed) ? null : parsed?.id ?? null;
  } catch {
    sendJson(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }

  // Strict fail-closed enforcement: ZERO clearnet fallback
  if (!tunnelReady || killSwitch) {
    const reason = killSwitch
      ? 'KRESTGUARD_PROXY_FAIL_CLOSED: Kill-switch active (zero clearnet fallback)'
      : 'KRESTGUARD_PROXY_FAIL_CLOSED: Nym mixnet tunnel not connected';
    telemetry.push({
      id: `blk-${Date.now()}-${reqSeq++}`,
      timestamp: new Date().toISOString(),
      method: rpcMethod,
      targetHost: new URL(getActiveUpstreamRpc()).hostname,
      route: 'blocked',
      latencyMs: 0,
      ok: false,
      detail: reason,
    });
    sendJson(res, 503, {
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32099, message: reason },
    });
    return;
  }

  const upstreamPool = getUpstreamPool();
  const t0 = performance.now();
  let lastErrMsg = 'All upstream BNB RPCs failed over Nym mixnet';
  for (let offset = 0; offset < upstreamPool.length; offset++) {
    const idx = (activeRpcIndexByChain[chainMode] + offset) % upstreamPool.length;
    const candidateRpc = upstreamPool[idx];
    const candidateHost = new URL(candidateRpc).hostname;
    const hasMore = offset < upstreamPool.length - 1;
    try {
      const upstream = await mixFetch(candidateRpc, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: bodyText,
        signal: AbortSignal.timeout(22_000),
      });
      const respText = await upstream.text();
      const latencyMs = Math.round(performance.now() - t0);

      if (!upstream.ok && hasMore && (upstream.status === 403 || upstream.status === 408 || upstream.status === 429 || upstream.status >= 500)) {
        lastErrMsg = `HTTP ${upstream.status} from ${candidateRpc}`;
        console.warn(`[KrestGuard Proxy] ${lastErrMsg} — failing over via Nym`);
        continue;
      }

      activeRpcIndexByChain[chainMode] = idx;
      telemetry.push({
        id: `mix-${Date.now()}-${reqSeq++}`,
        timestamp: new Date().toISOString(),
        method: rpcMethod,
        targetUrl: candidateRpc,
        targetHost: candidateHost,
        route: 'mixnet',
        latencyMs,
        ok: upstream.ok,
        statusCode: upstream.status,
      });

      console.log(`[KrestGuard Proxy] MIXNET ${rpcMethod} -> ${candidateHost} ${upstream.status} (${latencyMs}ms)`);
      res.writeHead(upstream.status, {
        'content-type': 'application/json',
        ...CORS_HEADERS,
        'x-krestguard-route': 'nym-mixnet',
        'x-krestguard-upstream': candidateHost,
        'x-krestguard-latency-ms': String(latencyMs),
      });
      res.end(respText);
      return;
    } catch (err) {
      lastErrMsg = err instanceof Error ? err.message : String(err);
      if (hasMore && !/ExitSilent|tunnel not ready/i.test(lastErrMsg)) {
        console.warn(`[KrestGuard Proxy] ${candidateRpc} error (${lastErrMsg}) — retrying next RPC via Nym`);
        continue;
      }
    }
  }

  const latencyMs = Math.round(performance.now() - t0);
  telemetry.push({
    id: `err-${Date.now()}-${reqSeq++}`,
    timestamp: new Date().toISOString(),
    method: rpcMethod,
    targetHost: new URL(getActiveUpstreamRpc()).hostname,
    route: 'mixnet',
    latencyMs,
    ok: false,
    detail: lastErrMsg,
  });
  console.error(`[KrestGuard Proxy] ERROR ${rpcMethod} (${latencyMs}ms): ${lastErrMsg}`);
  sendJson(res, 502, {
    jsonrpc: '2.0',
    id: rpcId,
    error: { code: -32098, message: `Nym mixnet transport error: ${lastErrMsg}` },
  });
});

async function main() {
  console.log(`\n🛡️  KrestGuard Local BNB Privacy RPC Proxy`);
  console.log(`   Chain:    ${chainMode}`);
  console.log(`   Upstream: ${getActiveUpstreamRpc()}`);
  console.log(`   ⏳ Bootstrapping Nym mixnet tunnel (smolmix-wasm)...`);

  const tBoot = performance.now();
  await setupMixTunnel({
    iprMaxAttempts: 6,
    iprAttemptTimeoutMs: 12_000,
    connectTimeoutMs: 25_000,
  });
  bootLatencyMs = Math.round(performance.now() - tBoot);
  tunnelReady = true;
  console.log(`   ✔ Nym mixnet tunnel ready in ${bootLatencyMs}ms`);

  mixnetExitIp = await resolveExitIp();
  console.log(`   ✔ Verified Nym Exit IP: ${mixnetExitIp || 'pending'}`);

  server.listen(PORT, HOST, () => {
    console.log(`\n✅ KrestGuard Proxy listening at http://${HOST}:${PORT}`);
    console.log(`   • Point MetaMask / Rabby / OKX / Foundry / Hardhat / AI Agents to http://${HOST}:${PORT}`);
    console.log(`   • Live Web Cockpit: https://krestguard.vercel.app`);
    console.log(`   • Health & socket audit: http://${HOST}:${PORT}/health`);
    console.log(`   • Fail-closed mode: ENABLED (zero clearnet RPC fallback)\n`);
  });
}

process.on('SIGINT', async () => {
  console.log('\nShutting down KrestGuard Proxy...');
  server.close();
  await disconnectMixTunnel().catch(() => {});
  process.exit(0);
});

main().catch((err) => {
  console.error('KrestGuard Proxy failed to start:', err);
  process.exit(1);
});
