import { custom, type Transport } from 'viem';
import { type LeakEvent, type KrestGuardTransportOptions, type TelemetryEvent } from './types';

let rpcSeq = 1;

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reusable fail-closed viem Transport that routes 100% of BNB Chain JSON-RPC
 * requests strictly through the Nym mixnet (`@nymproject/mix-fetch`).
 *
 * Guarantees:
 * - Zero silent fallback to clearnet `fetch()`.
 * - Hard-fails if the Nym mix-tunnel is not ready or Kill-Switch is engaged.
 * - Optional randomized jitter to reduce multi-wallet burst timing correlation.
 * - Full per-request telemetry for verifiable Routing Reports.
 */
export function createKrestGuardTransport(options: KrestGuardTransportOptions): Transport {
  const {
    rpcUrl,
    mixFetchFn,
    isTunnelReady,
    isKillSwitchActive,
    getJitterRangeMs,
    timeoutMs = 45_000,
    onTelemetry,
    onBlocked,
  } = options;

  const targetHost = safeHostname(rpcUrl);

  return custom({
    async request({ method, params }) {
      const id = rpcSeq++;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const nowIso = new Date().toISOString();

      // 1. Fail-closed Kill-Switch check
      if (isKillSwitchActive?.()) {
        const reason = `KRESTGUARD_FAIL_CLOSED: Kill-switch active — refused ${method} to ${targetHost} (no clearnet fallback)`;
        const leak: LeakEvent = {
          id: `ks-${Date.now()}-${id}`,
          timestamp: nowIso,
          source: 'transport-kill-switch',
          targetUrl: rpcUrl,
          blocked: true,
          reason,
        };
        onBlocked?.(leak);
        onTelemetry?.({
          id: `rpc-${Date.now()}-${id}`,
          timestamp: nowIso,
          method,
          targetUrl: rpcUrl,
          targetHost,
          route: 'blocked',
          latencyMs: 0,
          ok: false,
          detail: reason,
        });
        throw new Error(reason);
      }

      // 2. Fail-closed tunnel readiness check
      if (!isTunnelReady()) {
        const reason = `KRESTGUARD_FAIL_CLOSED: Nym mixnet tunnel is not connected — refused ${method} (zero clearnet fallback)`;
        const leak: LeakEvent = {
          id: `nt-${Date.now()}-${id}`,
          timestamp: nowIso,
          source: 'transport-kill-switch',
          targetUrl: rpcUrl,
          blocked: true,
          reason,
        };
        onBlocked?.(leak);
        onTelemetry?.({
          id: `rpc-${Date.now()}-${id}`,
          timestamp: nowIso,
          method,
          targetUrl: rpcUrl,
          targetHost,
          route: 'blocked',
          latencyMs: 0,
          ok: false,
          detail: reason,
        });
        throw new Error(reason);
      }

      // 3. Optional anti-correlation timing jitter
      let jitterAppliedMs = 0;
      if (getJitterRangeMs) {
        const [minMs, maxMs] = getJitterRangeMs();
        if (maxMs > minMs && maxMs > 0) {
          jitterAppliedMs = Math.floor(minMs + Math.random() * (maxMs - minMs));
          await sleep(jitterAppliedMs);
        }
      }

      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params: params ?? [],
      });

      const tNetStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const response = await mixFetchFn(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload,
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
            ? AbortSignal.timeout(timeoutMs)
            : undefined,
        });

        const netLatency = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tNetStart,
        );

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          const detail = `RPC HTTP ${response.status}: ${text.slice(0, 140)}`;
          onTelemetry?.({
            id: `rpc-${Date.now()}-${id}`,
            timestamp: nowIso,
            method,
            targetUrl: rpcUrl,
            targetHost,
            route: 'mixnet',
            latencyMs: netLatency,
            jitterAppliedMs,
            statusCode: response.status,
            ok: false,
            detail,
          });
          throw new Error(detail);
        }

        const json = (await response.json()) as {
          result?: unknown;
          error?: { code?: number; message?: string; data?: unknown };
        };

        if (json.error) {
          const errMsg = json.error.message || `RPC error ${json.error.code ?? ''}`;
          onTelemetry?.({
            id: `rpc-${Date.now()}-${id}`,
            timestamp: nowIso,
            method,
            targetUrl: rpcUrl,
            targetHost,
            route: 'mixnet',
            latencyMs: netLatency,
            jitterAppliedMs,
            statusCode: response.status,
            ok: false,
            detail: errMsg,
          });
          throw new Error(errMsg);
        }

        onTelemetry?.({
          id: `rpc-${Date.now()}-${id}`,
          timestamp: nowIso,
          method,
          targetUrl: rpcUrl,
          targetHost,
          route: 'mixnet',
          latencyMs: netLatency,
          jitterAppliedMs,
          statusCode: response.status,
          ok: true,
        });

        return json.result;
      } catch (err) {
        const totalMs = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
        );
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.startsWith('RPC HTTP') && !msg.startsWith('KRESTGUARD_FAIL_CLOSED')) {
          onTelemetry?.({
            id: `rpc-${Date.now()}-${id}`,
            timestamp: nowIso,
            method,
            targetUrl: rpcUrl,
            targetHost,
            route: 'mixnet',
            latencyMs: totalMs,
            jitterAppliedMs,
            ok: false,
            detail: msg,
          });
        }
        throw err;
      }
    },
  });
}
