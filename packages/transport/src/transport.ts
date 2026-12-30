import { custom, type Transport } from 'viem';
import { type LeakEvent, type KrestGuardTransportOptions, type TelemetryEvent } from './types';

let rpcSeq = 1;
const preferredRpcIndexByPrimary = new Map<string, number>();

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

function isFatalTunnelError(msg: string): boolean {
  return /ExitSilent|tunnel not ready|tunnel error|task_exited|task_panicked/i.test(msg);
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 403 || status === 408 || status === 429 || status >= 500;
}

/**
 * Reusable fail-closed viem Transport that routes 100% of BNB Chain JSON-RPC
 * requests strictly through the Nym mixnet (`@nymproject/mix-fetch`).
 *
 * Guarantees:
 * - Zero silent fallback to clearnet `fetch()`.
 * - Hard-fails if the Nym mix-tunnel is not ready or Kill-Switch is engaged.
 * - Automatic multi-RPC failover strictly over Nym when an upstream RPC rate-limits
 *   or times out on a given Nym exit IP (never falls back to clearnet).
 * - Optional randomized jitter to reduce multi-wallet burst timing correlation.
 * - Full per-request telemetry for verifiable Routing Reports.
 */
export function createKrestGuardTransport(options: KrestGuardTransportOptions): Transport {
  const {
    rpcUrl,
    fallbackRpcUrls = [],
    mixFetchFn,
    isTunnelReady,
    isKillSwitchActive,
    getJitterRangeMs,
    timeoutMs = 22_000,
    onTelemetry,
    onBlocked,
  } = options;

  const rpcCandidates = [rpcUrl, ...fallbackRpcUrls].filter(
    (u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx,
  );
  const primaryHost = safeHostname(rpcUrl);

  return custom({
    async request({ method, params }) {
      const id = rpcSeq++;
      const nowIso = new Date().toISOString();

      // 1. Fail-closed Kill-Switch check
      if (isKillSwitchActive?.()) {
        const reason = `KRESTGUARD_FAIL_CLOSED: Kill-switch active — refused ${method} to ${primaryHost} (no clearnet fallback)`;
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
          targetHost: primaryHost,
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
          targetHost: primaryHost,
          route: 'blocked',
          latencyMs: 0,
          ok: false,
          detail: reason,
        });
        throw new Error(reason);
      }

      // 3. Optional anti-correlation timing jitter (applied once per logical RPC call)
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

      const startIdx = preferredRpcIndexByPrimary.get(rpcUrl) ?? 0;
      let lastError: unknown = new Error('All BNB RPC endpoints failed over Nym mixnet');

      for (let offset = 0; offset < rpcCandidates.length; offset++) {
        const candidateIdx = (startIdx + offset) % rpcCandidates.length;
        const candidateUrl = rpcCandidates[candidateIdx];
        const candidateHost = safeHostname(candidateUrl);
        const hasMoreCandidates = offset < rpcCandidates.length - 1;
        const attemptIso = new Date().toISOString();

        // Re-verify fail-closed invariants before every failover attempt
        if (isKillSwitchActive?.() || !isTunnelReady()) {
          throw new Error(
            `KRESTGUARD_FAIL_CLOSED: Aborted ${method} failover because tunnel/kill-switch state changed`,
          );
        }

        const tNetStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        try {
          const response = await mixFetchFn(candidateUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: payload,
            signal:
              typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
                ? AbortSignal.timeout(timeoutMs)
                : undefined,
          });

          const netLatency = Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tNetStart,
          );

          if (!response.ok) {
            const text = await response.text().catch(() => '');
            const detail = `RPC HTTP ${response.status} (${candidateHost}): ${text.slice(0, 120)}`;
            onTelemetry?.({
              id: `rpc-${Date.now()}-${id}-${offset}`,
              timestamp: attemptIso,
              method,
              targetUrl: candidateUrl,
              targetHost: candidateHost,
              route: 'mixnet',
              latencyMs: netLatency,
              jitterAppliedMs: offset === 0 ? jitterAppliedMs : 0,
              statusCode: response.status,
              ok: false,
              detail: hasMoreCandidates && isRetryableHttpStatus(response.status)
                ? `${detail} — failing over via Nym`
                : detail,
            });
            lastError = new Error(detail);
            if (hasMoreCandidates && isRetryableHttpStatus(response.status)) {
              continue;
            }
            throw lastError;
          }

          const json = (await response.json()) as {
            result?: unknown;
            error?: { code?: number; message?: string; data?: unknown };
          };

          if (json.error) {
            const errMsg = json.error.message || `RPC error ${json.error.code ?? ''}`;
            const retryableJsonRpc =
              json.error.code === -32005 ||
              json.error.code === -32603 ||
              /rate|limit|busy|timeout|unavailable/i.test(errMsg);
            onTelemetry?.({
              id: `rpc-${Date.now()}-${id}-${offset}`,
              timestamp: attemptIso,
              method,
              targetUrl: candidateUrl,
              targetHost: candidateHost,
              route: 'mixnet',
              latencyMs: netLatency,
              jitterAppliedMs: offset === 0 ? jitterAppliedMs : 0,
              statusCode: response.status,
              ok: false,
              detail: errMsg,
            });
            lastError = new Error(errMsg);
            if (hasMoreCandidates && retryableJsonRpc) {
              continue;
            }
            throw lastError;
          }

          // Remember fastest working RPC for this Nym exit session
          preferredRpcIndexByPrimary.set(rpcUrl, candidateIdx);

          onTelemetry?.({
            id: `rpc-${Date.now()}-${id}-${offset}`,
            timestamp: attemptIso,
            method,
            targetUrl: candidateUrl,
            targetHost: candidateHost,
            route: 'mixnet',
            latencyMs: netLatency,
            jitterAppliedMs: offset === 0 ? jitterAppliedMs : 0,
            statusCode: response.status,
            ok: true,
          });

          return json.result;
        } catch (err) {
          const netLatency = Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tNetStart,
          );
          const msg = err instanceof Error ? err.message : String(err);
          lastError = err;

          if (!msg.startsWith('RPC HTTP') && !msg.startsWith('KRESTGUARD_FAIL_CLOSED')) {
            onTelemetry?.({
              id: `rpc-${Date.now()}-${id}-${offset}`,
              timestamp: attemptIso,
              method,
              targetUrl: candidateUrl,
              targetHost: candidateHost,
              route: 'mixnet',
              latencyMs: netLatency,
              jitterAppliedMs: offset === 0 ? jitterAppliedMs : 0,
              ok: false,
              detail: hasMoreCandidates && !isFatalTunnelError(msg)
                ? `${msg} — retrying next RPC via Nym`
                : msg,
            });
          }

          // Do not retry other RPCs if the Nym tunnel itself died or kill-switch engaged
          if (isFatalTunnelError(msg) || msg.startsWith('KRESTGUARD_FAIL_CLOSED') || !hasMoreCandidates) {
            throw err;
          }
        }
      }

      throw lastError;
    },
  });
}
