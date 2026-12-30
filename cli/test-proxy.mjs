#!/usr/bin/env node
/**
 * End-to-end automated test for KrestGuard Local BNB Privacy RPC Proxy (`cli/proxy.mjs`).
 *
 * Verifies:
 *  1. Proxy bootstraps Nym mix-tunnel and serves GET /health
 *  2. Standard JSON-RPC POST / (eth_chainId, eth_blockNumber) succeeds strictly over Nym
 *  3. Engaging POST /kill-switch causes hard fail-closed 503 (-32099) with zero clearnet fallback
 *  4. Node.js net.client.socket audit confirms directRpcBypassSockets === 0
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8551;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForProxyReady(timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/health`, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) {
        const json = await res.json();
        if (json.tunnelReady) return json;
      }
    } catch {
      // still booting
    }
    await sleep(1_500);
  }
  throw new Error('Proxy did not become ready in time');
}

async function main() {
  console.log(`\n🧪 Starting KrestGuard Local RPC Proxy E2E test on port ${PORT}...`);
  const child = spawn(process.execPath, [path.join(__dirname, 'proxy.mjs')], {
    env: { ...process.env, KRESTGUARD_PORT: String(PORT), KRESTGUARD_CHAIN: 'bscTestnet' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (d) => process.stdout.write(`  [proxy] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`  [proxy:err] ${d}`));

  try {
    const health = await waitForProxyReady();
    assert.equal(health.ok, true, 'Proxy health should be ok');
    assert.equal(health.directRpcBypassSockets, 0, 'Expected 0 direct RPC bypass sockets');
    assert.equal(health.chainId, 97, 'Expected initial BSC Testnet chainId 97');
    console.log(`  ✔ Proxy healthy | Exit IP: ${health.mixnetExitIp}`);

    // 0. Verify Chrome Private Network Access (PNA) preflight CORS header for https://krestguard.vercel.app
    const optRes = await fetch(`${BASE_URL}/health`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.equal(
      optRes.headers.get('access-control-allow-private-network'),
      'true',
      'Expected Access-Control-Allow-Private-Network: true for HTTPS -> localhost bridge calls',
    );
    console.log('  ✔ PNA CORS preflight header verified (Access-Control-Allow-Private-Network: true)');

    // 1. Standard JSON-RPC eth_chainId via local proxy -> Nym -> BSC Testnet
    const chainRes = await fetch(BASE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
    assert.equal(chainRes.status, 200);
    assert.equal(chainRes.headers.get('x-krestguard-route'), 'nym-mixnet');
    const chainJson = await chainRes.json();
    assert.equal(chainJson.result, '0x61', 'Expected BSC Testnet chainId 0x61');
    console.log(`  ✔ JSON-RPC eth_chainId via proxy: ${chainJson.result}`);

    // 2. Standard JSON-RPC eth_blockNumber via local proxy -> Nym -> BSC Testnet
    const blkRes = await fetch(BASE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }),
    });
    assert.equal(blkRes.status, 200);
    const blkJson = await blkRes.json();
    const blockNum = parseInt(blkJson.result, 16);
    assert.ok(blockNum > 10_000_000, 'Expected valid BSC Testnet block number');
    console.log(`  ✔ JSON-RPC eth_blockNumber via proxy: #${blockNum}`);

    // 3. Fail-closed Kill-Switch verification
    const ksOn = await fetch(`${BASE_URL}/kill-switch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(ksOn.status, 200);

    const blockedRes = await fetch(BASE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'eth_blockNumber', params: [] }),
    });
    assert.equal(blockedRes.status, 503, 'Expected 503 fail-closed when kill-switch active');
    const blockedJson = await blockedRes.json();
    assert.equal(blockedJson.error?.code, -32099);
    console.log(`  ✔ Kill-switch hard-blocked RPC: ${blockedJson.error.message}`);

    // 4. Final socket audit check
    const finalHealth = await (await fetch(`${BASE_URL}/health`)).json();
    assert.equal(finalHealth.directRpcBypassSockets, 0, 'Zero direct RPC sockets allowed');
    assert.ok(finalHealth.routedRequests >= 2);
    assert.ok(finalHealth.blockedRequests >= 1);
    console.log(
      `  ✔ Final socket audit PASSED: routed=${finalHealth.routedRequests}, blocked=${finalHealth.blockedRequests}, directBypassSockets=0\n`,
    );
  } finally {
    child.kill('SIGINT');
  }
}

main().catch((err) => {
  console.error('PROXY TEST FAILED:', err);
  process.exit(1);
});
