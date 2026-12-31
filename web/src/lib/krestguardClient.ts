'use client';

import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  formatEther,
  formatUnits,
  parseEther,
  parseGwei,
  parseUnits,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import {
  createKrestGuardTransport,
  installLeakGuard,
  redactClearnetIp,
  type BypassCheckResult,
  type IpComparisonResult,
  type LatencyFlowBenchmark,
  type LeakEvent,
  type OutboundFlowEntry,
  type TelemetryEvent,
} from '@krestguard/transport';
import { BEP20_ABI, BNB_NETWORKS, ECHO_SERVICES, ROUTED_RPC_HOSTS, type NetworkKey } from './bnbTokens';

export type TunnelStatus = 'idle' | 'connecting' | 'ready' | 'error';

export interface VaultAccount {
  id: string;
  label: string;
  role: 'Main' | 'Trading' | 'Burner' | 'Imported';
  address: Address;
  privateKey: Hex;
}

const VAULT_STORAGE_KEY = 'krestguard.localVault.v1';

// Dynamic import wrapper so SSR never touches `@nymproject/mix-fetch` browser WebWorker globals
let nymModulePromise: Promise<typeof import('@nymproject/mix-fetch')> | null = null;
async function getNymModule() {
  if (!nymModulePromise) {
    nymModulePromise = import('@nymproject/mix-fetch');
  }
  return nymModulePromise;
}

let tunnelReadyFlag = false;
let tunnelBootPromise: Promise<number> | null = null;
let killSwitchFlag = false;
let jitterEnabledFlag = true;

export function isTunnelReady(): boolean {
  return tunnelReadyFlag;
}

export function isKillSwitchEnabled(): boolean {
  return killSwitchFlag;
}

export function setKillSwitchEnabled(next: boolean): void {
  killSwitchFlag = next;
}

export function isJitterEnabled(): boolean {
  return jitterEnabledFlag;
}

export function setJitterEnabled(next: boolean): void {
  jitterEnabledFlag = next;
}

/**
 * Installs both the runtime window.fetch/XHR LeakGuard and a browser CSP
 * `securitypolicyviolation` listener so blocked clearnet probes are recorded live.
 */
export function bootBrowserLeakGuard(onLeak: (evt: LeakEvent) => void): () => void {
  const handle = installLeakGuard({
    routedHosts: ROUTED_RPC_HOSTS,
    failClosed: true,
    onLeak,
  });

  const onCspViolation = (e: SecurityPolicyViolationEvent) => {
    onLeak({
      id: `csp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      source: 'csp',
      targetUrl: e.blockedURI || 'unknown',
      blocked: true,
      reason: `Browser CSP (${e.effectiveDirective}) physically blocked direct connection to ${e.blockedURI}`,
    });
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('securitypolicyviolation', onCspViolation);
  }

  return () => {
    handle.uninstall();
    if (typeof window !== 'undefined') {
      window.removeEventListener('securitypolicyviolation', onCspViolation);
    }
  };
}

/**
 * Initializes the singleton Nym mix-tunnel (`smolmix-wasm` WebWorker).
 */
export async function connectMixnetTunnel(): Promise<{ bootMs: number }> {
  if (tunnelReadyFlag) return { bootMs: 0 };
  if (!tunnelBootPromise) {
    tunnelBootPromise = (async () => {
      const t0 = performance.now();
      const { setupMixTunnel } = await getNymModule();
      await setupMixTunnel({
        iprMaxAttempts: 6,
        iprAttemptTimeoutMs: 12_000,
        connectTimeoutMs: 25_000,
      });
      tunnelReadyFlag = true;
      return Math.round(performance.now() - t0);
    })().catch((err) => {
      tunnelBootPromise = null;
      tunnelReadyFlag = false;
      throw err;
    });
  }
  const bootMs = await tunnelBootPromise;
  return { bootMs };
}

/**
 * Polls the underlying smolmix-wasm tunnel state to detect decentralized exit drops
 * (e.g. `Failed { reason: ExitSilent }`) proactively while fail-closed stays enforced.
 */
export async function pollTunnelHealth(): Promise<{ healthy: boolean; reason?: string }> {
  if (!tunnelReadyFlag) return { healthy: false };
  try {
    const { getTunnelState } = await getNymModule();
    const state = await getTunnelState();
    if (state.state === 'ready') return { healthy: true };
    if (state.state === 'failed') {
      tunnelReadyFlag = false;
      const kind = state.reason?.kind ?? 'exit_silent';
      return {
        healthy: false,
        reason:
          kind === 'exit_silent'
            ? 'The selected Nym IPR exit gateway went silent (ExitSilent). Fail-closed kept your IP protected — reconnect for a fresh exit.'
            : `Nym mixnet tunnel failed (${kind}). Reconnect for a fresh exit.`,
      };
    }
    if (state.state === 'shutdown' || state.state === 'shutting_down') {
      tunnelReadyFlag = false;
      return { healthy: false, reason: 'Nym mixnet tunnel closed. Reconnect to resume.' };
    }
    return { healthy: true };
  } catch {
    return { healthy: tunnelReadyFlag };
  }
}

export function isTunnelFailureError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /ExitSilent|tunnel not ready|tunnel error|task_exited|task_panicked/i.test(msg);
}

export function formatKrestGuardError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/ExitSilent|tunnel not ready/i.test(msg)) {
    tunnelReadyFlag = false;
    return 'Nym exit gateway went silent (ExitSilent). Fail-closed blocked any clearnet fallback — click "Reconnect Fresh Nym Exit" above to pick a new exit node.';
  }
  if (/operation timed out|TimeoutError|timed out|aborted due to timeout/i.test(msg)) {
    return 'The current Nym exit node timed out reaching all BSC RPC endpoints. Fail-closed blocked clearnet fallback — retry once or click "Rotate Exit" above for a faster Nym exit node.';
  }
  return msg;
}

/**
 * Spawns a clean browser context with `?autoconnect=1` so the singleton smolmix-wasm
 * worker connects to a fresh Nym IPR exit gateway while keeping the localStorage vault intact.
 */
export function reconnectFreshTunnel(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.set('autoconnect', '1');
  window.location.replace(url.toString());
}

/**
 * Builds a viem PublicClient routed 100% through `@krestguard/transport` + Nym mix-fetch.
 */
export async function getKrestGuardPublicClient(
  networkKey: NetworkKey,
  callbacks: {
    onTelemetry?: (evt: TelemetryEvent) => void;
    onBlocked?: (evt: LeakEvent) => void;
    disableJitter?: boolean;
  } = {},
) {
  const net = BNB_NETWORKS[networkKey];
  const { mixFetch } = await getNymModule();
  const transport = createKrestGuardTransport({
    rpcUrl: net.rpcUrl,
    fallbackRpcUrls: net.fallbackRpcUrls,
    mixFetchFn: mixFetch,
    isTunnelReady: () => tunnelReadyFlag,
    isKillSwitchActive: () => killSwitchFlag,
    getJitterRangeMs: () => (callbacks.disableJitter || !jitterEnabledFlag ? [0, 0] : [220, 780]),
    timeoutMs: 22_000,
    onTelemetry: callbacks.onTelemetry,
    onBlocked: callbacks.onBlocked,
  });

  return createPublicClient({
    chain: net.chain,
    transport,
  });
}

/**
 * Loads or generates 3 isolated local BNB accounts (Main / Trading / Burner) in localStorage.
 * Signing happens 100% locally in-browser so no browser wallet extension can leak RPC traffic.
 */
export function loadOrCreateLocalVault(): VaultAccount[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(VAULT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as VaultAccount[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // regenerate below
  }

  const roles: Array<{ label: string; role: VaultAccount['role'] }> = [
    { label: 'Main Vault', role: 'Main' },
    { label: 'DeFi / Trading', role: 'Trading' },
    { label: 'Stealth Burner', role: 'Burner' },
  ];

  const accounts: VaultAccount[] = roles.map((r, i) => {
    const pk = generatePrivateKey();
    const acct = privateKeyToAccount(pk);
    return {
      id: `vault-${i + 1}`,
      label: r.label,
      role: r.role,
      address: acct.address,
      privateKey: pk,
    };
  });

  saveLocalVault(accounts);
  return accounts;
}

export function saveLocalVault(accounts: VaultAccount[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage quota errors
  }
}

export function importPrivateKeyAccount(rawKey: string, label: string): VaultAccount {
  const cleaned = rawKey.trim().replace(/^["']|["']$/g, '');
  const hex = (cleaned.startsWith('0x') ? cleaned : `0x${cleaned}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('Enter a valid 64-character hex private key.');
  }
  const acct = privateKeyToAccount(hex);
  return {
    id: `imported-${Date.now()}`,
    label: label.trim() || 'Imported Testnet Key',
    role: 'Imported',
    address: acct.address,
    privateKey: hex,
  };
}

export function createFreshBurnerAccount(existingCount: number): VaultAccount {
  const pk = generatePrivateKey();
  const acct = privateKeyToAccount(pk);
  return {
    id: `burner-${Date.now()}`,
    label: `Burner #${existingCount + 1}`,
    role: 'Burner',
    address: acct.address,
    privateKey: pk,
  };
}

/**
 * Signs locally in-browser and broadcasts raw signed tBNB or BEP-20 transfer
 * strictly via Nym `mixFetch` (`eth_sendRawTransaction`).
 */
export async function sendPrivateBnbTransfer(params: {
  networkKey: NetworkKey;
  vaultAccount: VaultAccount;
  to: Address;
  amount: string;
  tokenAddress?: Address | null;
  tokenDecimals?: number;
  onTelemetry?: (evt: TelemetryEvent) => void;
  onBlocked?: (evt: LeakEvent) => void;
}): Promise<{ txHash: Hex; blockNumber: bigint; gasUsed: bigint }> {
  const net = BNB_NETWORKS[params.networkKey];
  if (net.readOnly) {
    throw new Error('Mainnet mode is read-only for safety. Switch to BSC Testnet to broadcast live transactions.');
  }

  const publicClient = await getKrestGuardPublicClient(params.networkKey, {
    onTelemetry: params.onTelemetry,
    onBlocked: params.onBlocked,
    disableJitter: true,
  });

  const account: PrivateKeyAccount = privateKeyToAccount(params.vaultAccount.privateKey);
  const { mixFetch } = await getNymModule();
  const transport = createKrestGuardTransport({
    rpcUrl: net.rpcUrl,
    fallbackRpcUrls: net.fallbackRpcUrls,
    mixFetchFn: mixFetch,
    isTunnelReady: () => tunnelReadyFlag,
    isKillSwitchActive: () => killSwitchFlag,
    timeoutMs: 22_000,
    onTelemetry: params.onTelemetry,
    onBlocked: params.onBlocked,
  });

  const walletClient = createWalletClient({
    account,
    chain: net.chain,
    transport,
  });

  const [nonce, gasPriceRaw] = await Promise.all([
    publicClient.getTransactionCount({ address: account.address }),
    publicClient.getGasPrice(),
  ]);

  // BSC Testnet rejects tips below 0.1 gwei; floor at 1 gwei for reliable confirmation
  const gasPrice = gasPriceRaw < parseGwei('1') ? parseGwei('1') : gasPriceRaw;

  let txTo: Address = params.to;
  let txValue = 0n;
  let txData: Hex | undefined = undefined;

  if (params.tokenAddress) {
    const decimals = params.tokenDecimals ?? 18;
    const rawAmount = parseUnits(params.amount, decimals);
    txTo = params.tokenAddress;
    txData = encodeFunctionData({
      abi: BEP20_ABI,
      functionName: 'transfer',
      args: [params.to, rawAmount],
    });
  } else {
    txValue = parseEther(params.amount);
  }

  const estimatedGas = await publicClient.estimateGas({
    account: account.address,
    to: txTo,
    value: txValue,
    data: txData,
  });
  const gas = (estimatedGas * 12n) / 10n;

  const serializedTransaction = await walletClient.signTransaction({
    account,
    to: txTo,
    value: txValue,
    data: txData,
    gas,
    gasPrice,
    nonce,
    chain: net.chain,
  });

  const txHash = await publicClient.sendRawTransaction({ serializedTransaction });
  const receipt = await publicClient.waitForTransactionReceipt({
    hash: txHash,
    pollingInterval: 2_500,
  });

  return {
    txHash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
  };
}

/**
 * Signs an EIP-712 typed message completely offline in the browser (zero network calls).
 */
export async function signOfflineEip712Intent(params: {
  vaultAccount: VaultAccount;
  chainId: number;
  recipient: Address;
  amountBnb: string;
  memo: string;
}): Promise<{ signature: Hex; typedDataSummary: string }> {
  const account = privateKeyToAccount(params.vaultAccount.privateKey);
  const nonce = BigInt(Math.floor(Date.now() / 1000));
  const signature = await account.signTypedData({
    domain: {
      name: 'KrestGuard Private Intent',
      version: '1',
      chainId: params.chainId,
    },
    types: {
      PrivateTransferIntent: [
        { name: 'sender', type: 'address' },
        { name: 'recipient', type: 'address' },
        { name: 'amountBnb', type: 'string' },
        { name: 'memo', type: 'string' },
        { name: 'nonce', type: 'uint256' },
      ],
    },
    primaryType: 'PrivateTransferIntent',
    message: {
      sender: account.address,
      recipient: params.recipient,
      amountBnb: params.amountBnb,
      memo: params.memo || 'Shielded via Nym mixnet',
      nonce,
    },
  });

  return {
    signature,
    typedDataSummary: `EIP-712 PrivateTransferIntent (chainId ${params.chainId}, nonce ${nonce.toString()})`,
  };
}

/**
 * Part 2 of Nym Routing Report: Compare Echo IP through Nym mixnet vs direct clearnet.
 */
export async function runSourceIpComparison(
  onTelemetry?: (evt: TelemetryEvent) => void,
): Promise<IpComparisonResult> {
  if (!tunnelReadyFlag) {
    throw new Error('Connect the Nym mixnet tunnel first.');
  }
  const { mixFetch } = await getNymModule();

  let chosenUrl: string = ECHO_SERVICES[0];
  let mixnetIp = '';
  let mixnetLatencyMs = 0;

  for (const url of ECHO_SERVICES) {
    const t0 = performance.now();
    try {
      const res = await mixFetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const ip = (await res.text()).trim();
      if (/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:.]+$/i.test(ip)) {
        chosenUrl = url;
        mixnetIp = ip;
        mixnetLatencyMs = Math.round(performance.now() - t0);
        onTelemetry?.({
          id: `echo-mix-${Date.now()}`,
          timestamp: new Date().toISOString(),
          method: 'GET /echo-ip',
          targetUrl: url,
          targetHost: new URL(url).hostname,
          route: 'mixnet',
          latencyMs: mixnetLatencyMs,
          ok: true,
        });
        break;
      }
    } catch {
      // try next echo host
    }
  }

  if (!mixnetIp) {
    throw new Error('All IP echo services timed out through the mixnet. Retry in a moment.');
  }

  const tDirect = performance.now();
  const directRes = await window.fetch(chosenUrl, { signal: AbortSignal.timeout(15_000) });
  const directIpRaw = (await directRes.text()).trim();
  const directLatencyMs = Math.round(performance.now() - tDirect);

  onTelemetry?.({
    id: `echo-dir-${Date.now()}`,
    timestamp: new Date().toISOString(),
    method: 'GET /echo-ip (baseline)',
    targetUrl: chosenUrl,
    targetHost: new URL(chosenUrl).hostname,
    route: 'clearnet',
    latencyMs: directLatencyMs,
    ok: true,
    detail: 'Explicit Routing Report clearnet baseline comparison',
  });

  return {
    testedAt: new Date().toISOString(),
    echoService: chosenUrl,
    mixnetIp,
    directIpRedacted: redactClearnetIp(directIpRaw),
    directIpRaw,
    ipsDiffer: mixnetIp !== directIpRaw,
    mixnetLatencyMs,
    directLatencyMs,
  };
}

/**
 * Part 3 of Nym Routing Report: Interactive Fail-Closed Bypass Proofs.
 * 1) Attempts a raw `window.fetch` directly to BSC Testnet RPC (blocked by LeakGuard + CSP).
 * 2) Engages the transport Kill-Switch and attempts a `viem` RPC call (blocked fail-closed).
 */
export async function runLiveBypassChecks(
  networkKey: NetworkKey,
  callbacks: {
    onTelemetry?: (evt: TelemetryEvent) => void;
    onBlocked?: (evt: LeakEvent) => void;
  } = {},
): Promise<BypassCheckResult[]> {
  const net = BNB_NETWORKS[networkKey];
  const results: BypassCheckResult[] = [];

  // Check 1: Direct clearnet fetch to routed BNB RPC host (LeakGuard + CSP defense-in-depth)
  let directBlocked = false;
  let directErr = '';
  try {
    await window.fetch(net.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 999, method: 'eth_blockNumber', params: [] }),
    });
    directErr = 'UNEXPECTED: Direct clearnet RPC request succeeded!';
  } catch (err) {
    directBlocked = true;
    directErr = err instanceof Error ? err.message : String(err);
  }
  results.push({
    testedAt: new Date().toISOString(),
    mechanism: 'Browser LeakGuard (window.fetch) + CSP connect-src',
    attemptedTarget: net.rpcUrl,
    blocked: directBlocked,
    observedError: directErr,
  });

  // Check 2: Transport Kill-Switch fail-closed check (proves zero clearnet fallback when tunnel disabled)
  const prevKill = killSwitchFlag;
  killSwitchFlag = true;
  let ksBlocked = false;
  let ksErr = '';
  try {
    const client = await getKrestGuardPublicClient(networkKey, {
      onTelemetry: callbacks.onTelemetry,
      onBlocked: callbacks.onBlocked,
      disableJitter: true,
    });
    await client.request({ method: 'eth_blockNumber' });
    ksErr = 'UNEXPECTED: Transport fell back to clearnet while kill-switch was active!';
  } catch (err) {
    ksBlocked = true;
    ksErr = err instanceof Error ? err.message : String(err);
  } finally {
    killSwitchFlag = prevKill;
  }

  results.push({
    testedAt: new Date().toISOString(),
    mechanism: '@krestguard/transport Fail-Closed Kill-Switch',
    attemptedTarget: `${net.rpcHost} (eth_blockNumber)`,
    blocked: ksBlocked,
    observedError: ksErr,
  });

  return results;
}

/**
 * Part 4 of Nym Routing Report: Live 4-flow BNB Chain latency benchmark through Nym.
 * Note: Because browser CSP blocks direct connections to BSC RPC by design, direct RPC
 * baseline latencies are recorded from our reproducible Node.js verifier (`npm run report`).
 */
export async function runLiveLatencyBenchmarks(
  networkKey: NetworkKey,
  accountAddress: Address,
  callbacks: {
    onTelemetry?: (evt: TelemetryEvent) => void;
    onBlocked?: (evt: LeakEvent) => void;
  } = {},
): Promise<LatencyFlowBenchmark[]> {
  if (!tunnelReadyFlag) {
    throw new Error('Connect the Nym mixnet tunnel first.');
  }

  const net = BNB_NETWORKS[networkKey];
  const token = net.tokens[0];
  const client = await getKrestGuardPublicClient(networkKey, {
    onTelemetry: callbacks.onTelemetry,
    onBlocked: callbacks.onBlocked,
    disableJitter: true,
  });

  const benchmarks: LatencyFlowBenchmark[] = [];

  // Flow 1: eth_getBalance
  {
    const t0 = performance.now();
    const bal = await client.getBalance({ address: accountAddress });
    const ms = Math.round(performance.now() - t0);
    benchmarks.push({
      flowName: `Native ${net.nativeSymbol} Balance`,
      rpcMethod: 'eth_getBalance',
      mixnetMs: ms,
      directMs: null,
      overheadMs: null,
      ok: true,
      sampleOutput: `${Number(formatEther(bal)).toFixed(5)} ${net.nativeSymbol}`,
    });
  }

  // Flow 2: BEP-20 eth_call
  {
    const t0 = performance.now();
    const rawBal = await client.readContract({
      address: token.address,
      abi: BEP20_ABI,
      functionName: 'balanceOf',
      args: [accountAddress],
    });
    const ms = Math.round(performance.now() - t0);
    benchmarks.push({
      flowName: `BEP-20 Read (${token.symbol})`,
      rpcMethod: 'eth_call (balanceOf)',
      mixnetMs: ms,
      directMs: null,
      overheadMs: null,
      ok: true,
      sampleOutput: `${Number(formatUnits(rawBal, token.decimals)).toFixed(2)} ${token.symbol}`,
    });
  }

  // Flow 3: eth_estimateGas
  {
    const t0 = performance.now();
    const gas = await client.estimateGas({
      account: accountAddress,
      to: accountAddress,
      value: 0n,
    });
    const ms = Math.round(performance.now() - t0);
    benchmarks.push({
      flowName: 'Transfer Fee / Gas Estimate',
      rpcMethod: 'eth_estimateGas',
      mixnetMs: ms,
      directMs: null,
      overheadMs: null,
      ok: true,
      sampleOutput: `${gas.toString()} gas`,
    });
  }

  // Flow 4: eth_blockNumber + eth_gasPrice
  {
    const t0 = performance.now();
    const [blockNum, gasPrice] = await Promise.all([client.getBlockNumber(), client.getGasPrice()]);
    const ms = Math.round(performance.now() - t0);
    benchmarks.push({
      flowName: 'Chain Head & Gas Oracle',
      rpcMethod: 'eth_blockNumber + eth_gasPrice',
      mixnetMs: ms,
      directMs: null,
      overheadMs: null,
      ok: true,
      sampleOutput: `#${blockNum.toString()} · ${(Number(gasPrice) / 1e9).toFixed(2)} gwei`,
    });
  }

  return benchmarks;
}

export function buildOutboundFlowInventory(networkKey: NetworkKey): OutboundFlowEntry[] {
  const net = BNB_NETWORKS[networkKey];
  return [
    {
      flow: 'BNB Chain JSON-RPC (Balances, BEP-20, Gas, Raw Tx Broadcast)',
      destination: net.rpcUrl,
      route: 'mixnet',
      purpose: 'All wallet state reads and signed raw transactions routed over 5-hop Nym Sphinx mixnet (blocked on clearnet via CSP)',
    },
    {
      flow: 'Source IP Verification (Mixnet Path)',
      destination: 'https://api.ipify.org',
      route: 'mixnet',
      purpose: 'Verifies exit traffic leaves from a Nym IPR exit gateway',
    },
    {
      flow: 'Nym Network Topology & Exit Discovery',
      destination: 'https://validator.nymtech.net & https://nymapi.nymtech.net',
      route: 'clearnet',
      purpose: 'Downloads active mixnode & IPR gateway directory (0-hop bootstrap)',
      exceptionReason: 'Required Nym bootstrap flow prior to constructing 5-hop Sphinx packets',
    },
    {
      flow: 'Nym Entry Gateway WebSocket',
      destination: 'wss://<entry-gateway>:9001',
      route: 'clearnet',
      purpose: 'Transports encrypted Sphinx packets to the entry gateway',
      exceptionReason: 'Required mixnet ingress; entry gateway sees client IP but not RPC destinations or TLS payloads',
    },
    {
      flow: 'Source IP Clearnet Baseline (User-Triggered Only)',
      destination: 'https://api.ipify.org',
      route: 'clearnet',
      purpose: 'Only queried when user clicks "Run Echo IP Proof" to compare direct vs. mixnet IP',
      exceptionReason: 'Explicitly required by Nym Routing Report spec; auto-redacted to 203.0.113.x on export',
    },
    {
      flow: 'Local Privacy Bridge Control Plane (Optional, Loopback Only)',
      destination: 'http://127.0.0.1:8549',
      route: 'clearnet',
      purpose: 'Polls health/telemetry & toggles Kill-Switch for the user’s local Rabby/MetaMask/OKX Nym bridge',
      exceptionReason: 'Strictly localhost loopback (127.0.0.1) — never leaves the user’s own machine; outbound BNB RPC leaves the bridge via Nym mixnet',
    },
    {
      flow: 'Fonts, Icons & Analytics',
      destination: 'None (0 external requests)',
      route: 'mixnet',
      purpose: 'System SF Pro typography & inline SVGs bundled locally — zero Google Fonts or third-party trackers',
    },
  ];
}
