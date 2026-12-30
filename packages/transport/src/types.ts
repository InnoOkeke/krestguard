export type RouteKind = 'mixnet' | 'clearnet' | 'blocked';

export interface TelemetryEvent {
  id: string;
  timestamp: string;
  method: string;
  targetUrl: string;
  targetHost: string;
  route: RouteKind;
  latencyMs: number;
  ok: boolean;
  jitterAppliedMs?: number;
  statusCode?: number;
  detail?: string;
}

export interface LeakEvent {
  id: string;
  timestamp: string;
  source: 'fetch' | 'xhr' | 'csp' | 'transport-kill-switch';
  targetUrl: string;
  blocked: boolean;
  reason: string;
}

export interface OutboundFlowEntry {
  flow: string;
  destination: string;
  route: 'mixnet' | 'clearnet';
  purpose: string;
  exceptionReason?: string;
}

export interface IpComparisonResult {
  testedAt: string;
  echoService: string;
  mixnetIp: string;
  directIpRedacted: string;
  directIpRaw?: string;
  ipsDiffer: boolean;
  mixnetLatencyMs: number;
  directLatencyMs: number;
}

export interface LatencyFlowBenchmark {
  flowName: string;
  rpcMethod: string;
  mixnetMs: number;
  directMs: number | null;
  overheadMs: number | null;
  ok: boolean;
  sampleOutput?: string;
}

export interface BypassCheckResult {
  testedAt: string;
  mechanism: string;
  attemptedTarget: string;
  blocked: boolean;
  observedError: string;
  directSocketsDuringMixnet?: number;
}

export interface RoutingReportData {
  generatedAt: string;
  environment: 'browser' | 'node';
  appName: string;
  chainName: string;
  chainId: number;
  rpcEndpoint: string;
  outboundFlows: OutboundFlowEntry[];
  ipComparison: IpComparisonResult | null;
  bypassChecks: BypassCheckResult[];
  latencyBenchmarks: LatencyFlowBenchmark[];
  recentTelemetry: TelemetryEvent[];
  liveTxProof?: {
    txHash: string;
    explorerUrl: string;
    from: string;
    to: string;
    valueBnb: string;
    blockNumber: string;
  };
}

export interface KrestGuardTransportOptions {
  rpcUrl: string;
  /** Optional ordered fallback RPC URLs tried strictly over Nym mixnet on timeout/5xx/429 (never clearnet). */
  fallbackRpcUrls?: string[];
  /** Optional custom fetch function; defaults to @nymproject/mix-fetch mixFetch. */
  mixFetchFn: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** Must return true only when the Nym mix-tunnel is connected and ready. */
  isTunnelReady: () => boolean;
  /** Fail-closed kill switch: when true, every RPC request hard-fails immediately. */
  isKillSwitchActive?: () => boolean;
  /** Optional randomized delay (ms) to break cross-wallet simultaneous-burst timing correlation. */
  getJitterRangeMs?: () => [number, number];
  /** Per-attempt request timeout in milliseconds (default: 22000). */
  timeoutMs?: number;
  /** Callback invoked on every routed or blocked RPC call. */
  onTelemetry?: (event: TelemetryEvent) => void;
  /** Callback invoked when the kill-switch or fail-closed guard blocks a request. */
  onBlocked?: (event: LeakEvent) => void;
}
