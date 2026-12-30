'use client';

import { formatEther, parseEther, type Address, type Hex } from 'viem';
import { BNB_NETWORKS, type NetworkKey } from './bnbTokens';

export const BRIDGE_BASE_URL = 'http://127.0.0.1:8549';

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  isRabby?: boolean;
  isOkxWallet?: boolean;
  isTrust?: boolean;
  isCoinbaseWallet?: boolean;
}

export interface DiscoveredWallet {
  id: string;
  name: string;
  rdns: string;
  icon?: string;
  provider: Eip1193Provider;
}

export interface BridgeHealth {
  ok: boolean;
  tunnelReady: boolean;
  killSwitch: boolean;
  chain: NetworkKey;
  chainId: number;
  chainHex: string;
  proxyUrl: string;
  upstreamRpc: string;
  upstreamPool?: string[];
  mixnetExitIp: string | null;
  bootLatencyMs: number;
  uptimeMs?: number;
  routedRequests: number;
  blockedRequests: number;
  directRpcBypassSockets: number;
}

export interface BridgeTelemetryEntry {
  id?: string;
  timestamp: string;
  method: string;
  targetHost?: string;
  targetUrl?: string;
  route: 'mixnet' | 'blocked';
  latencyMs: number;
  ok: boolean;
  statusCode?: number;
  detail?: string;
}

export interface BridgeTelemetryResponse {
  chain: NetworkKey;
  upstreamRpc: string;
  mixnetExitIp: string | null;
  bootstrapClearnetSockets: number;
  directRpcBypassSockets: Array<{ timestamp: string; host: string; port: string | number }>;
  recentRequests: BridgeTelemetryEntry[];
}

interface Eip6963AnnounceEvent extends Event {
  detail: {
    info: {
      uuid: string;
      name: string;
      icon: string;
      rdns: string;
    };
    provider: Eip1193Provider;
  };
}

function inferLegacyWalletName(eth: Eip1193Provider): { name: string; rdns: string } {
  if (eth.isRabby) return { name: 'Rabby Wallet', rdns: 'io.rabby' };
  if (eth.isOkxWallet) return { name: 'OKX Wallet', rdns: 'com.okex.wallet' };
  if (eth.isTrust) return { name: 'Trust Wallet', rdns: 'com.trustwallet.app' };
  if (eth.isCoinbaseWallet) return { name: 'Coinbase Wallet', rdns: 'com.coinbase.wallet' };
  if (eth.isMetaMask) return { name: 'MetaMask', rdns: 'io.metamask' };
  return { name: 'Browser Wallet', rdns: 'injected.ethereum' };
}

/**
 * Discovers installed EVM browser wallets (Rabby, MetaMask, OKX, Trust, Coinbase)
 * using EIP-6963 plus window.ethereum.providers / window.ethereum / window.okxwallet fallbacks.
 */
export function subscribeInjectedWallets(onChange: (wallets: DiscoveredWallet[]) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const map = new Map<string, DiscoveredWallet>();
  const seenProviders = new Set<Eip1193Provider>();

  const emit = () => {
    const list = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    onChange(list);
  };

  const addWallet = (wallet: DiscoveredWallet) => {
    if (!wallet.provider || typeof wallet.provider.request !== 'function') return;
    if (seenProviders.has(wallet.provider)) return;
    seenProviders.add(wallet.provider);
    map.set(wallet.id, wallet);
  };

  const onAnnounce = (ev: Event) => {
    const customEv = ev as Eip6963AnnounceEvent;
    const info = customEv.detail?.info;
    const provider = customEv.detail?.provider;
    if (!info || !provider) return;
    const key = info.rdns || info.uuid || info.name;
    addWallet({
      id: key,
      name: info.name,
      rdns: info.rdns || key,
      icon: info.icon,
      provider,
    });
    emit();
  };

  const scanLegacyInjected = () => {
    const win = window as unknown as {
      ethereum?: Eip1193Provider & { providers?: Eip1193Provider[] };
      okxwallet?: Eip1193Provider;
      rabby?: Eip1193Provider;
    };

    if (win.okxwallet) {
      addWallet({
        id: 'com.okex.wallet',
        name: 'OKX Wallet',
        rdns: 'com.okex.wallet',
        provider: win.okxwallet,
      });
    }

    if (win.rabby) {
      addWallet({
        id: 'io.rabby',
        name: 'Rabby Wallet',
        rdns: 'io.rabby',
        provider: win.rabby,
      });
    }

    if (Array.isArray(win.ethereum?.providers) && win.ethereum.providers.length > 0) {
      for (const p of win.ethereum.providers) {
        const meta = inferLegacyWalletName(p);
        addWallet({ id: meta.rdns, name: meta.name, rdns: meta.rdns, provider: p });
      }
    } else if (win.ethereum) {
      const meta = inferLegacyWalletName(win.ethereum);
      addWallet({ id: meta.rdns, name: meta.name, rdns: meta.rdns, provider: win.ethereum });
    }

    emit();
  };

  window.addEventListener('eip6963:announceProvider', onAnnounce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  // Re-request after hydration and scan legacy globals so late-injecting wallets always appear
  const t1 = window.setTimeout(() => {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    scanLegacyInjected();
  }, 300);

  const t2 = window.setTimeout(() => {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    scanLegacyInjected();
  }, 1200);

  return () => {
    window.clearTimeout(t1);
    window.clearTimeout(t2);
    window.removeEventListener('eip6963:announceProvider', onAnnounce);
  };
}

export async function fetchBridgeHealth(): Promise<BridgeHealth | null> {
  try {
    const res = await window.fetch(`${BRIDGE_BASE_URL}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(2_200),
    });
    if (!res.ok) return null;
    return (await res.json()) as BridgeHealth;
  } catch {
    return null;
  }
}

export async function fetchBridgeTelemetry(): Promise<BridgeTelemetryResponse | null> {
  try {
    const res = await window.fetch(`${BRIDGE_BASE_URL}/telemetry`, {
      method: 'GET',
      signal: AbortSignal.timeout(2_200),
    });
    if (!res.ok) return null;
    return (await res.json()) as BridgeTelemetryResponse;
  } catch {
    return null;
  }
}

export async function setBridgeKillSwitch(enabled: boolean): Promise<{ ok: boolean; killSwitch: boolean }> {
  const res = await window.fetch(`${BRIDGE_BASE_URL}/kill-switch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
    signal: AbortSignal.timeout(3_000),
  });
  if (!res.ok) throw new Error(`Bridge returned HTTP ${res.status}`);
  return (await res.json()) as { ok: boolean; killSwitch: boolean };
}

export async function setBridgeActiveChain(chain: NetworkKey): Promise<{ ok: boolean; chain: NetworkKey; chainId: number }> {
  const res = await window.fetch(`${BRIDGE_BASE_URL}/chain`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chain }),
    signal: AbortSignal.timeout(3_000),
  });
  if (!res.ok) throw new Error(`Bridge returned HTTP ${res.status}`);
  return (await res.json()) as { ok: boolean; chain: NetworkKey; chainId: number };
}

/**
 * Triggers a live JSON-RPC check directly through the local KrestGuard Bridge
 * so the user can verify end-to-end Nym routing even before sending a tx.
 */
export async function probeBridgeBlockNumber(): Promise<{ blockNumber: bigint; latencyMs: number }> {
  const t0 = performance.now();
  const res = await window.fetch(BRIDGE_BASE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'eth_blockNumber', params: [] }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json()) as { result?: Hex; error?: { message?: string } };
  if (!res.ok || json.error || !json.result) {
    throw new Error(json.error?.message || `Bridge HTTP ${res.status}`);
  }
  return {
    blockNumber: BigInt(json.result),
    latencyMs: Math.round(performance.now() - t0),
  };
}

export async function fetchAddressBalanceViaBridge(address: Address): Promise<string> {
  const res = await window.fetch(BRIDGE_BASE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'eth_getBalance', params: [address, 'latest'] }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json()) as { result?: Hex; error?: { message?: string } };
  if (!res.ok || json.error || !json.result) {
    throw new Error(json.error?.message || `Bridge HTTP ${res.status}`);
  }
  return Number(formatEther(BigInt(json.result))).toFixed(6);
}

/**
 * Uses EIP-3085 (`wallet_addEthereumChain`) so Rabby, MetaMask, or OKX adds
 * KrestGuard's local Nym RPC (`http://127.0.0.1:8549`) in 1 click with zero manual typing.
 */
export async function addShieldedBnbNetworkToWallet(
  provider: Eip1193Provider,
  networkKey: NetworkKey,
): Promise<{ status: 'added' | 'switched'; message: string }> {
  const net = BNB_NETWORKS[networkKey];
  const chainIdHex = `0x${net.chainId.toString(16)}`;
  const chainName =
    networkKey === 'bscTestnet' ? 'BNB Testnet (KrestGuard Nym)' : 'BNB Chain (KrestGuard Nym)';

  const params = {
    chainId: chainIdHex,
    chainName,
    nativeCurrency: {
      name: networkKey === 'bscTestnet' ? 'Test BNB' : 'BNB',
      symbol: net.nativeSymbol,
      decimals: 18,
    },
    rpcUrls: [BRIDGE_BASE_URL],
    blockExplorerUrls: [net.explorerUrl],
  };

  try {
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [params],
    });
    return {
      status: 'added',
      message: `${chainName} (${BRIDGE_BASE_URL}) added and selected in your wallet.`,
    };
  } catch (err) {
    const code = (err as { code?: number })?.code;
    const msg = err instanceof Error ? err.message : String(err);
    if (code === 4001) {
      throw new Error('Request cancelled in wallet.');
    }
    // Some wallets reject addEthereumChain if Chain ID already exists; try switching and guide clearly
    try {
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainIdHex }],
      });
      return {
        status: 'switched',
        message: `Switched to Chain ${net.chainId}. If your wallet already saved another RPC for Chain ${net.chainId}, set its RPC URL to ${BRIDGE_BASE_URL} in wallet network settings.`,
      };
    } catch {
      throw new Error(msg || 'Could not add custom RPC automatically. Paste http://127.0.0.1:8549 into wallet RPC settings.');
    }
  }
}

export async function connectInjectedWallet(
  provider: Eip1193Provider,
): Promise<{ address: Address; chainId: number }> {
  let accounts: Address[] = [];
  try {
    const res = await provider.request({ method: 'eth_requestAccounts' });
    accounts = Array.isArray(res) ? (res as Address[]) : [];
  } catch (err) {
    const code = (err as { code?: number })?.code;
    const msg = err instanceof Error ? err.message : String(err);
    if (code === 4001) {
      throw new Error('Connection rejected in wallet popup. Unlock your wallet and approve the connection.');
    }
    if (code === -32002) {
      throw new Error('A wallet connection prompt is already open — click your Rabby/MetaMask extension icon in the toolbar.');
    }
    throw new Error(msg || 'Wallet connection failed. Make sure your wallet extension is unlocked.');
  }

  if (!accounts.length) {
    throw new Error('No wallet account was returned. Unlock your wallet and try again.');
  }

  let chainId = 0;
  try {
    const rawChain = await provider.request({ method: 'eth_chainId' });
    if (typeof rawChain === 'number') {
      chainId = rawChain;
    } else if (typeof rawChain === 'string' && rawChain.trim()) {
      chainId = Number(BigInt(rawChain));
    }
  } catch {
    chainId = 0;
  }

  return {
    address: accounts[0],
    chainId,
  };
}

export async function sendTxViaShieldedWallet(params: {
  provider: Eip1193Provider;
  from: Address;
  to: Address;
  amountBnb: string;
}): Promise<Hex> {
  const valueHex = `0x${parseEther(params.amountBnb).toString(16)}`;
  const txHash = (await params.provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: params.from,
        to: params.to,
        value: valueHex,
      },
    ],
  })) as Hex;
  return txHash;
}
