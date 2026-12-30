'use client';

import React, { useState } from 'react';
import { formatEther, formatUnits, isAddress, type Address, type Hex } from 'viem';
import { type LeakEvent, type TelemetryEvent } from '@krestguard/transport';
import { BEP20_ABI, BNB_NETWORKS, type NetworkKey } from '@/lib/bnbTokens';
import {
  createFreshBurnerAccount,
  formatKrestGuardError,
  getKrestGuardPublicClient,
  importPrivateKeyAccount,
  isJitterEnabled,
  isTunnelFailureError,
  saveLocalVault,
  sendPrivateBnbTransfer,
  setJitterEnabled,
  signOfflineEip712Intent,
  type TunnelStatus,
  type VaultAccount,
} from '@/lib/krestguardClient';

interface WalletVaultProps {
  networkKey: NetworkKey;
  tunnelStatus: TunnelStatus;
  killSwitch: boolean;
  accounts: VaultAccount[];
  activeId: string;
  onSelectAccount: (id: string) => void;
  onUpdateAccounts: (next: VaultAccount[]) => void;
  onTelemetry: (evt: TelemetryEvent) => void;
  onBlocked: (evt: LeakEvent) => void;
  onTunnelFailed: (reason: string) => void;
  onTransmittingChange: (busy: boolean) => void;
  recentTelemetry: TelemetryEvent[];
}

interface TokenHolding {
  symbol: string;
  name: string;
  address: Address;
  decimals: number;
  balance: string;
}

function shortAddr(addr: string) {
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

export function WalletVault({
  networkKey,
  tunnelStatus,
  killSwitch,
  accounts,
  activeId,
  onSelectAccount,
  onUpdateAccounts,
  onTelemetry,
  onBlocked,
  onTunnelFailed,
  onTransmittingChange,
  recentTelemetry,
}: WalletVaultProps) {
  const net = BNB_NETWORKS[networkKey];
  const activeAccount = accounts.find((a) => a.id === activeId) ?? accounts[0];

  const [balancesByAddr, setBalancesByAddr] = useState<Record<string, string>>({});
  const [tokenHoldings, setTokenHoldings] = useState<TokenHolding[]>([]);
  const [customTokenAddr, setCustomTokenAddr] = useState('');
  const [jitterOn, setJitterOn] = useState<boolean>(isJitterEnabled());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Send transfer form
  const [sendAsset, setSendAsset] = useState<'native' | Address>('native');
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('0.0001');
  const [gasQuote, setGasQuote] = useState<{ gas: string; gasPriceGwei: string; estFeeBnb: string } | null>(null);
  const [lastTx, setLastTx] = useState<{ hash: Hex; block: string; gasUsed: string } | null>(null);

  // Offline EIP-712 signer
  const [eipMemo, setEipMemo] = useState('Private BNB transfer routed through Nym');
  const [eipSig, setEipSig] = useState<{ signature: Hex; summary: string } | null>(null);

  // Import & Backup/Export local key drawer state
  const [showImport, setShowImport] = useState(false);
  const [showBackup, setShowBackup] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [importKey, setImportKey] = useState('');
  const [importLabel, setImportLabel] = useState('Testnet Funded Wallet');
  const [copiedAddr, setCopiedAddr] = useState(false);

  const canQuery = tunnelStatus === 'ready' && !killSwitch && !!activeAccount;

  async function refreshActiveBalances() {
    if (!activeAccount) return;
    setBusyAction('refresh');
    setStatusMsg(null);
    onTransmittingChange(true);
    try {
      const client = await getKrestGuardPublicClient(networkKey, { onTelemetry, onBlocked });
      const nativeWei = await client.getBalance({ address: activeAccount.address });
      setBalancesByAddr((prev) => ({
        ...prev,
        [activeAccount.address.toLowerCase()]: Number(formatEther(nativeWei)).toFixed(6),
      }));

      const tokenList = [...net.tokens];
      if (isAddress(customTokenAddr.trim())) {
        const addr = customTokenAddr.trim() as Address;
        if (!tokenList.some((t) => t.address.toLowerCase() === addr.toLowerCase())) {
          const [sym, nm, dec] = await Promise.all([
            client.readContract({ address: addr, abi: BEP20_ABI, functionName: 'symbol' }).catch(() => 'BEP20'),
            client.readContract({ address: addr, abi: BEP20_ABI, functionName: 'name' }).catch(() => 'Custom Token'),
            client.readContract({ address: addr, abi: BEP20_ABI, functionName: 'decimals' }).catch(() => 18),
          ]);
          tokenList.push({ symbol: String(sym), name: String(nm), address: addr, decimals: Number(dec) });
        }
      }

      const holdings: TokenHolding[] = [];
      for (const t of tokenList) {
        try {
          const bal = await client.readContract({
            address: t.address,
            abi: BEP20_ABI,
            functionName: 'balanceOf',
            args: [activeAccount.address],
          });
          holdings.push({
            ...t,
            balance: Number(formatUnits(bal, t.decimals)).toFixed(4),
          });
        } catch {
          holdings.push({ ...t, balance: '—' });
        }
      }
      setTokenHoldings(holdings);
      setStatusMsg({
        kind: 'ok',
        text: `Synced ${activeAccount.label} (${net.shortName}) strictly over Nym mixnet.`,
      });
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setStatusMsg({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
      onTransmittingChange(false);
    }
  }

  async function refreshAllWalletsStaggered() {
    if (!accounts.length) return;
    setBusyAction('stagger');
    setStatusMsg(null);
    onTransmittingChange(true);
    try {
      const client = await getKrestGuardPublicClient(networkKey, { onTelemetry, onBlocked });
      const updates: Record<string, string> = {};
      for (const acct of accounts) {
        const wei = await client.getBalance({ address: acct.address });
        updates[acct.address.toLowerCase()] = Number(formatEther(wei)).toFixed(6);
      }
      setBalancesByAddr((prev) => ({ ...prev, ...updates }));
      setStatusMsg({
        kind: 'ok',
        text: `Queried all ${accounts.length} wallets sequentially via Nym${jitterOn ? ' with anti-correlation timing jitter' : ''}.`,
      });
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setStatusMsg({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
      onTransmittingChange(false);
    }
  }

  async function handleEstimateFee() {
    if (!activeAccount) return;
    const toAddr = (recipient.trim() || activeAccount.address) as Address;
    if (!isAddress(toAddr)) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid BNB recipient address (0x…).' });
      return;
    }
    setBusyAction('gas');
    setStatusMsg(null);
    onTransmittingChange(true);
    try {
      const client = await getKrestGuardPublicClient(networkKey, { onTelemetry, onBlocked, disableJitter: true });
      const [gas, gasPrice] = await Promise.all([
        client.estimateGas({
          account: activeAccount.address,
          to: sendAsset === 'native' ? toAddr : sendAsset,
          value: 0n,
        }),
        client.getGasPrice(),
      ]);
      const feeWei = gas * gasPrice;
      setGasQuote({
        gas: gas.toString(),
        gasPriceGwei: (Number(gasPrice) / 1e9).toFixed(2),
        estFeeBnb: Number(formatEther(feeWei)).toFixed(7),
      });
      setStatusMsg({ kind: 'ok', text: 'Estimated gas and fee through Nym mixnet.' });
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setStatusMsg({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
      onTransmittingChange(false);
    }
  }

  async function handleSend() {
    if (!activeAccount) return;
    const toAddr = (recipient.trim() || activeAccount.address) as Address;
    if (!isAddress(toAddr)) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid recipient 0x address.' });
      return;
    }
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid positive amount.' });
      return;
    }
    setBusyAction('send');
    setStatusMsg(null);
    setLastTx(null);
    onTransmittingChange(true);
    try {
      const selectedToken =
        sendAsset === 'native' ? null : tokenHoldings.find((t) => t.address === sendAsset) ?? net.tokens[0];
      const res = await sendPrivateBnbTransfer({
        networkKey,
        vaultAccount: activeAccount,
        to: toAddr,
        amount,
        tokenAddress: sendAsset === 'native' ? null : sendAsset,
        tokenDecimals: selectedToken?.decimals ?? 18,
        onTelemetry,
        onBlocked,
      });
      setLastTx({
        hash: res.txHash,
        block: res.blockNumber.toString(),
        gasUsed: res.gasUsed.toString(),
      });
      setStatusMsg({
        kind: 'ok',
        text: `Signed locally & broadcast strictly via Nym mixnet! Confirmed in block #${res.blockNumber.toString()}.`,
      });
      await refreshActiveBalances();
    } catch (err) {
      const msg = formatKrestGuardError(err);
      if (isTunnelFailureError(err)) onTunnelFailed(msg);
      setStatusMsg({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
      onTransmittingChange(false);
    }
  }

  async function handleSignEip712() {
    if (!activeAccount) return;
    const toAddr = (recipient.trim() || activeAccount.address) as Address;
    if (!isAddress(toAddr)) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid recipient 0x address for EIP-712 intent.' });
      return;
    }
    try {
      const res = await signOfflineEip712Intent({
        vaultAccount: activeAccount,
        chainId: net.chainId,
        recipient: toAddr,
        amountBnb: amount || '0.001',
        memo: eipMemo,
      });
      setEipSig({ signature: res.signature, summary: res.typedDataSummary });
      setStatusMsg({ kind: 'ok', text: 'Signed EIP-712 typed data 100% offline (zero network traffic).' });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  }

  function handleAddBurner() {
    const fresh = createFreshBurnerAccount(accounts.length);
    const next = [...accounts, fresh];
    saveLocalVault(next);
    onUpdateAccounts(next);
    onSelectAccount(fresh.id);
    setStatusMsg({ kind: 'ok', text: `Created fresh local burner wallet ${shortAddr(fresh.address)}.` });
  }

  function handleImportKey() {
    try {
      const acct = importPrivateKeyAccount(importKey, importLabel);
      const next = [...accounts.filter((a) => a.address.toLowerCase() !== acct.address.toLowerCase()), acct];
      saveLocalVault(next);
      onUpdateAccounts(next);
      onSelectAccount(acct.id);
      setImportKey('');
      setShowImport(false);
      setStatusMsg({ kind: 'ok', text: `Imported ${acct.label} (${shortAddr(acct.address)}) into local browser vault.` });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  }

  function toggleJitter() {
    const next = !jitterOn;
    setJitterOn(next);
    setJitterEnabled(next);
  }

  function copyAddress() {
    if (!activeAccount || typeof navigator === 'undefined') return;
    navigator.clipboard?.writeText(activeAccount.address);
    setCopiedAddr(true);
    setTimeout(() => setCopiedAddr(false), 1600);
  }

  function copyPrivateKey() {
    if (!activeAccount || typeof navigator === 'undefined') return;
    navigator.clipboard?.writeText(activeAccount.privateKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  }

  function downloadVaultBackup() {
    const payload = {
      exportedAt: new Date().toISOString(),
      warning: 'Keep this file private. Import any privateKey into Rabby or MetaMask to recover your address.',
      accounts: accounts.map((a) => ({
        label: a.label,
        role: a.role,
        address: a.address,
        privateKey: a.privateKey,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `krestguard-sandbox-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg({ kind: 'ok', text: 'Downloaded local sandbox vault backup JSON.' });
  }

  const activeBal = activeAccount ? balancesByAddr[activeAccount.address.toLowerCase()] : undefined;

  return (
    <div className="grid gap-5 lg:grid-cols-12 animate-fade-up">
      {/* Left Column: Multi-Wallet Anti-Correlation Vault */}
      <div className="space-y-5 lg:col-span-5">
        <div className="apple-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-zinc-100">
                Multi-Wallet Isolated Vault
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Local in-browser signing prevents MetaMask clearnet RPC leaks.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddBurner}
              className="apple-btn-ghost px-2.5 py-1.5 text-xs"
            >
              + Burner
            </button>
          </div>

          <div className="mt-4 space-y-2">
            {accounts.map((acct) => {
              const selected = activeAccount?.id === acct.id;
              const bal = balancesByAddr[acct.address.toLowerCase()];
              return (
                <button
                  key={acct.id}
                  type="button"
                  onClick={() => onSelectAccount(acct.id)}
                  className={`flex w-full items-center justify-between rounded-2xl border p-3 text-left transition ${
                    selected
                      ? 'border-emerald-500/45 bg-emerald-500/[0.08]'
                      : 'border-white/[0.07] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04]'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-zinc-100">{acct.label}</span>
                      <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                        {acct.role}
                      </span>
                    </div>
                    <div className="mono-nums mt-0.5 text-[11px] text-zinc-400">
                      {shortAddr(acct.address)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="mono-nums text-xs font-semibold text-zinc-100">
                      {bal !== undefined ? `${bal} ${net.nativeSymbol}` : '—'}
                    </div>
                    <div className="text-[10px] text-zinc-500">via Nym</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Anti-correlation jitter control */}
          <div className="apple-inset mt-4 flex items-center justify-between gap-3 px-3.5 py-3">
            <div>
              <div className="text-xs font-semibold text-zinc-200">Anti-Correlation Timing Jitter</div>
              <div className="text-[11px] text-zinc-500">
                Staggers multi-wallet queries (220–780ms) to reduce burst linkage
              </div>
            </div>
            <button
              type="button"
              onClick={toggleJitter}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                jitterOn ? 'bg-emerald-500' : 'bg-zinc-700'
              }`}
              aria-label="Toggle timing jitter"
            >
              <span
                className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  jitterOn ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={refreshAllWalletsStaggered}
              disabled={!canQuery || busyAction !== null}
              className="apple-btn-ghost flex-1 text-xs"
            >
              {busyAction === 'stagger' ? 'Staggering via Nym…' : 'Sync All Wallets (Staggered)'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowImport((v) => !v);
                setShowBackup(false);
              }}
              className="apple-btn-ghost text-xs"
            >
              Import Key
            </button>
            <button
              type="button"
              onClick={() => {
                setShowBackup((v) => !v);
                setShowImport(false);
                setRevealKey(false);
              }}
              className="apple-btn-ghost text-xs"
            >
              Backup / Export
            </button>
          </div>

          {showBackup && activeAccount && (
            <div className="apple-inset mt-3 space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-amber-300">
                  Export {activeAccount.label} (Import into Rabby / MetaMask)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowBackup(false);
                    setRevealKey(false);
                  }}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200"
                >
                  Close
                </button>
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-400">
                Sandbox keys live only in this browser&apos;s localStorage. Export to keep or import into Rabby/MetaMask. Never share your private key or record it on screen.
              </p>
              <div className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 font-mono text-[11px] break-all text-zinc-200">
                {revealKey ? activeAccount.privateKey : '••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setRevealKey((v) => !v)}
                  className="apple-btn-ghost py-1.5 text-xs"
                >
                  {revealKey ? 'Hide Key' : 'Reveal Key'}
                </button>
                <button
                  type="button"
                  onClick={copyPrivateKey}
                  className="apple-btn-ghost py-1.5 text-xs"
                >
                  {copiedKey ? 'Copied!' : 'Copy Active Key'}
                </button>
                <button
                  type="button"
                  onClick={downloadVaultBackup}
                  className="apple-btn-primary py-1.5 text-xs"
                >
                  Download Backup JSON
                </button>
              </div>
            </div>
          )}

          {showImport && (
            <div className="apple-inset mt-3 space-y-2.5 p-3.5">
              <div className="text-xs font-semibold text-zinc-200">
                Import BSC Testnet Private Key (stored locally only)
              </div>
              <input
                type="text"
                value={importLabel}
                onChange={(e) => setImportLabel(e.target.value)}
                placeholder="Label (e.g. Testnet Wallet)"
                className="apple-input text-xs"
              />
              <input
                type="password"
                value={importKey}
                onChange={(e) => setImportKey(e.target.value)}
                placeholder="0x… (64 hex chars — testnet only!)"
                className="apple-input mono-nums text-xs"
              />
              <div className="flex gap-2">
                <button type="button" onClick={handleImportKey} className="apple-btn-primary text-xs">
                  Add to Vault
                </button>
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="apple-btn-ghost text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live RPC Telemetry Feed */}
        <div className="apple-card p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">
              Live Outbound RPC Telemetry
            </h3>
            <span className="text-[11px] text-zinc-500">Real-time feed</span>
          </div>
          <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-1">
            {recentTelemetry.length === 0 ? (
              <div className="apple-inset px-3 py-5 text-center text-xs text-zinc-500">
                Connect Nym and query balances to inspect live mixnet telemetry.
              </div>
            ) : (
              recentTelemetry.slice(0, 14).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          t.route === 'mixnet'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : t.route === 'blocked'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {t.route}
                      </span>
                      <span className="mono-nums truncate font-medium text-zinc-200">{t.method}</span>
                    </div>
                    <div className="mono-nums mt-0.5 truncate text-[10px] text-zinc-500">
                      {t.targetHost}
                      {t.jitterAppliedMs ? ` · +${t.jitterAppliedMs}ms jitter` : ''}
                    </div>
                  </div>
                  <div className="mono-nums shrink-0 text-right">
                    <div className={t.ok ? 'text-zinc-200' : 'text-rose-400'}>{t.latencyMs}ms</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Right Column: Active Wallet Operations */}
      <div className="space-y-5 lg:col-span-7">
        {/* Balance & BEP-20 Card */}
        <div className="apple-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-zinc-400">{activeAccount?.label}</span>
                <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-zinc-300">
                  {net.shortName} · Chain {net.chainId}
                </span>
              </div>
              <div className="mono-nums mt-2 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
                {activeBal !== undefined ? activeBal : '0.000000'}{' '}
                <span className="text-lg font-medium text-zinc-400">{net.nativeSymbol}</span>
              </div>
              {activeAccount && (
                <button
                  type="button"
                  onClick={copyAddress}
                  className="mono-nums mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-400 transition hover:bg-white/[0.08] hover:text-zinc-200"
                >
                  {activeAccount.address}
                  <span className="text-[10px] text-emerald-400">{copiedAddr ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={refreshActiveBalances}
              disabled={!canQuery || busyAction !== null}
              className="apple-btn-primary"
            >
              {busyAction === 'refresh' ? 'Querying Mixnet…' : 'Refresh via Nym'}
            </button>
          </div>

          {/* BEP-20 Balances */}
          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-300">BEP-20 Token Balances (eth_call via Nym)</span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customTokenAddr}
                  onChange={(e) => setCustomTokenAddr(e.target.value)}
                  placeholder="Optional custom BEP-20 (0x…)"
                  className="apple-input mono-nums w-52 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {(tokenHoldings.length > 0 ? tokenHoldings : net.tokens.map((t) => ({ ...t, balance: '—' }))).map(
                (t) => (
                  <div
                    key={t.address}
                    className="apple-inset flex items-center justify-between px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-100">{t.symbol}</div>
                      <div className="mono-nums truncate text-[10px] text-zinc-500">{shortAddr(t.address)}</div>
                    </div>
                    <div className="mono-nums text-sm font-semibold text-zinc-100">{t.balance}</div>
                  </div>
                ),
              )}
            </div>
          </div>
        </div>

        {/* Send Private Transfer Card */}
        <div className="apple-card p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-zinc-100">
                Sign Locally &amp; Broadcast via Nym
              </h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                Raw tx signed in-browser, then broadcast with <code className="mono-nums text-zinc-300">eth_sendRawTransaction</code> over Nym.
              </p>
            </div>
            {net.readOnly && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                Read-Only on Mainnet
              </span>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">Asset</label>
              <select
                value={sendAsset}
                onChange={(e) => setSendAsset(e.target.value as 'native' | Address)}
                className="apple-input"
              >
                <option value="native">Native {net.nativeSymbol}</option>
                {net.tokens.map((t) => (
                  <option key={t.address} value={t.address}>
                    BEP-20 {t.symbol}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">Amount</label>
              <input
                type="number"
                step="any"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="apple-input mono-nums"
                placeholder="0.0001"
              />
            </div>
          </div>

          <div className="mt-3">
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              Recipient Address (leave blank for self-transfer test)
            </label>
            <input
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={activeAccount?.address || '0x…'}
              className="apple-input mono-nums"
            />
          </div>

          {gasQuote && (
            <div className="apple-inset mt-3 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
              <span className="text-zinc-400">
                Gas: <strong className="mono-nums text-zinc-100">{gasQuote.gas}</strong> · Price:{' '}
                <strong className="mono-nums text-zinc-100">{gasQuote.gasPriceGwei} gwei</strong>
              </span>
              <span className="mono-nums font-semibold text-emerald-400">
                Est. Fee: {gasQuote.estFeeBnb} {net.nativeSymbol}
              </span>
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleEstimateFee}
              disabled={!canQuery || busyAction !== null}
              className="apple-btn-ghost"
            >
              {busyAction === 'gas' ? 'Estimating…' : 'Estimate Fee via Nym'}
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={!canQuery || net.readOnly || busyAction !== null}
              className="apple-btn-emerald flex-1"
            >
              {busyAction === 'send' ? 'Signing & Broadcasting via Nym…' : 'Sign & Broadcast via Nym'}
            </button>
          </div>

          {lastTx && (
            <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs">
              <div className="font-semibold text-emerald-300">
                Confirmed on {net.shortName} (Block #{lastTx.block} · Gas {lastTx.gasUsed})
              </div>
              <a
                href={`${net.explorerUrl}/tx/${lastTx.hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mono-nums mt-1 block break-all text-emerald-200 underline decoration-emerald-400/50 underline-offset-2"
              >
                {lastTx.hash}
              </a>
            </div>
          )}

          {/* Offline EIP-712 Typed Data */}
          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-300">
                Offline EIP-712 Typed-Data Signing (BNB Chain Standard)
              </span>
              <button
                type="button"
                onClick={handleSignEip712}
                disabled={!activeAccount}
                className="apple-btn-ghost py-1.5 text-xs"
              >
                Sign EIP-712 Offline
              </button>
            </div>
            <input
              type="text"
              value={eipMemo}
              onChange={(e) => setEipMemo(e.target.value)}
              className="apple-input mt-2 text-xs"
              placeholder="Intent memo"
            />
            {eipSig && (
              <div className="apple-inset mt-2.5 p-3 text-[11px]">
                <div className="text-emerald-400 font-medium">{eipSig.summary}</div>
                <div className="mono-nums mt-1 break-all text-zinc-400">{eipSig.signature}</div>
              </div>
            )}
          </div>

          {statusMsg && (
            <div
              className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs ${
                statusMsg.kind === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              {statusMsg.text}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
