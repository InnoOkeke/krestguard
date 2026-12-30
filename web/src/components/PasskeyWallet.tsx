'use client';

import React, { useEffect, useState } from 'react';
import { formatEther, formatUnits, isAddress, type Address, type Hex } from 'viem';
import { type LeakEvent, type TelemetryEvent } from '@krestguard/transport';
import { BEP20_ABI, BNB_NETWORKS, type NetworkKey } from '@/lib/bnbTokens';
import {
  formatKrestGuardError,
  getKrestGuardPublicClient,
  isJitterEnabled,
  isTunnelFailureError,
  sendPrivateBnbTransfer,
  setJitterEnabled,
  signOfflineEip712Intent,
  type TunnelStatus,
  type VaultAccount,
} from '@/lib/krestguardClient';
import {
  addDerivedBurnerToPasskeyVault,
  createPasskeyVault,
  deleteStoredPasskeyVault,
  importKeyIntoPasskeyVault,
  loadLegacyV1Accounts,
  loadStoredPasskeyVault,
  reverifyPasskeyPresence,
  serializeEncryptedVaultBackup,
  supportsWebAuthn,
  unlockPasskeyVault,
  type PublicAccountMeta,
  type StoredPasskeyVault,
  type UnlockedPasskeySession,
} from '@/lib/passkeyVault';

interface PasskeyWalletProps {
  networkKey: NetworkKey;
  tunnelStatus: TunnelStatus;
  killSwitch: boolean;
  onActiveAddressChange: (addr: Address | null) => void;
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

function PasskeyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="9.5" cy="7.5" r="3.5" />
      <path d="M3 19.5c0-3.2 2.9-5.5 6.5-5.5 1.1 0 2.1.2 3 .6" />
      <circle cx="17.5" cy="14.5" r="2.5" />
      <path d="M17.5 17v4.5M17.5 19.5h2" />
    </svg>
  );
}

export function PasskeyWallet({
  networkKey,
  tunnelStatus,
  killSwitch,
  onActiveAddressChange,
  onTelemetry,
  onBlocked,
  onTunnelFailed,
  onTransmittingChange,
  recentTelemetry,
}: PasskeyWalletProps) {
  const net = BNB_NETWORKS[networkKey];

  const [storedVault, setStoredVault] = useState<StoredPasskeyVault | null>(null);
  const [session, setSession] = useState<UnlockedPasskeySession | null>(null);
  const [activeId, setActiveId] = useState<string>('');
  const [legacyAccounts, setLegacyAccounts] = useState<VaultAccount[]>([]);
  const [webAuthnAvailable, setWebAuthnAvailable] = useState<boolean>(true);

  const [setupMode, setSetupMode] = useState<'create' | 'restore'>('create');
  const [passkeyLabel, setPasskeyLabel] = useState('Personal BNB Vault');
  const [passcode, setPasscode] = useState('');
  const [restorePhrase, setRestorePhrase] = useState('');
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const [showRecovery, setShowRecovery] = useState(false);
  const [copiedPhrase, setCopiedPhrase] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState<'none' | 'eip712' | 'telemetry'>('none');
  const [importKey, setImportKey] = useState('');
  const [importLabel, setImportLabel] = useState('Funded Testnet Key');

  const [balancesByAddr, setBalancesByAddr] = useState<Record<string, string>>({});
  const [tokenHoldings, setTokenHoldings] = useState<TokenHolding[]>([]);
  const [customTokenAddr, setCustomTokenAddr] = useState('');
  const [jitterOn, setJitterOn] = useState<boolean>(isJitterEnabled());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [sendAsset, setSendAsset] = useState<'native' | Address>('native');
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('0.0001');
  const [gasQuote, setGasQuote] = useState<{ gas: string; gasPriceGwei: string; estFeeBnb: string } | null>(null);
  const [lastTx, setLastTx] = useState<{ hash: Hex; block: string; gasUsed: string } | null>(null);
  const [eipMemo, setEipMemo] = useState('Private BNB intent routed over Nym');
  const [eipSig, setEipSig] = useState<{ signature: Hex; summary: string } | null>(null);

  useEffect(() => {
    setWebAuthnAvailable(supportsWebAuthn());
    const stored = loadStoredPasskeyVault();
    setStoredVault(stored);
    if (stored?.publicAccounts?.length) {
      setActiveId(stored.publicAccounts[0].id);
      onActiveAddressChange(stored.publicAccounts[0].address);
    }
    setLegacyAccounts(loadLegacyV1Accounts());
  }, [onActiveAddressChange]);

  const publicList: PublicAccountMeta[] = session
    ? session.accounts.map((a) => ({ id: a.id, label: a.label, role: a.role, address: a.address }))
    : storedVault?.publicAccounts ?? [];

  const activePublic = publicList.find((a) => a.id === activeId) ?? publicList[0] ?? null;
  const activeUnlocked: VaultAccount | null = session
    ? session.accounts.find((a) => a.id === activeId) ?? session.accounts[0] ?? null
    : null;

  useEffect(() => {
    onActiveAddressChange(activePublic?.address ?? null);
  }, [activePublic?.address, onActiveAddressChange]);

  const canQuery = tunnelStatus === 'ready' && !killSwitch && Boolean(activePublic);

  async function handleCreateOrRestore(usePasskey: boolean) {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const unlocked = await createPasskeyVault({
        passkeyLabel,
        passcode,
        existingMnemonic: setupMode === 'restore' ? restorePhrase : undefined,
        usePasskey,
      });
      setStoredVault(unlocked.meta);
      setSession(unlocked);
      setActiveId(unlocked.accounts[0]?.id ?? '');
      setPasscode('');
      setRestorePhrase('');
      setStatusMsg({
        kind: 'ok',
        text: 'Passkey Vault created and encrypted locally with AES-256-GCM.',
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleUnlock() {
    if (!storedVault) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const unlocked = await unlockPasskeyVault({ stored: storedVault, passcode: unlockPasscode });
      setSession(unlocked);
      setUnlockPasscode('');
      setStatusMsg({ kind: 'ok', text: `Unlocked ${unlocked.meta.passkeyLabel}.` });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  }

  function handleLockVault() {
    setSession(null);
    setShowRecovery(false);
    setShowImport(false);
    setStatusMsg({ kind: 'ok', text: 'Vault locked — keys cleared from memory.' });
  }

  async function handleRevealRecovery() {
    if (!session) return;
    if (showRecovery) {
      setShowRecovery(false);
      return;
    }
    setBusyAction('reveal');
    setStatusMsg(null);
    try {
      await reverifyPasskeyPresence(session.meta);
      setShowRecovery(true);
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  function handleDownloadEncryptedBackup() {
    if (!storedVault) return;
    const blob = new Blob([serializeEncryptedVaultBackup(storedVault)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `krestguard-encrypted-passkey-vault-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg({ kind: 'ok', text: 'Downloaded AES-256-GCM encrypted backup JSON.' });
  }

  async function handleDeriveBurner() {
    if (!session) return;
    setBusyAction('derive');
    setStatusMsg(null);
    try {
      const next = await addDerivedBurnerToPasskeyVault(session);
      setSession(next);
      setStoredVault(next.meta);
      const newest = next.accounts[next.accounts.length - 1];
      if (newest) setActiveId(newest.id);
      setStatusMsg({ kind: 'ok', text: `Derived ${newest?.label} from your 12-word Passkey Vault.` });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportKey(rawKey?: string, labelOverride?: string) {
    if (!session) return;
    setBusyAction('import');
    setStatusMsg(null);
    try {
      const res = await importKeyIntoPasskeyVault(session, rawKey ?? importKey, labelOverride ?? importLabel);
      setSession(res.session);
      setStoredVault(res.session.meta);
      setActiveId(res.addedId);
      setImportKey('');
      setShowImport(false);
      setStatusMsg({ kind: 'ok', text: 'Encrypted key added to your Passkey Vault.' });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyAction(null);
    }
  }

  function handleResetVault() {
    deleteStoredPasskeyVault();
    setSession(null);
    setStoredVault(null);
    setActiveId('');
    setConfirmReset(false);
    setBalancesByAddr({});
    setTokenHoldings([]);
    setAuthError(null);
    setStatusMsg(null);
  }

  async function refreshActiveBalances() {
    if (!activePublic) return;
    setBusyAction('refresh');
    setStatusMsg(null);
    onTransmittingChange(true);
    try {
      const client = await getKrestGuardPublicClient(networkKey, { onTelemetry, onBlocked });
      const nativeWei = await client.getBalance({ address: activePublic.address });
      setBalancesByAddr((prev) => ({
        ...prev,
        [activePublic.address.toLowerCase()]: Number(formatEther(nativeWei)).toFixed(6),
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
            args: [activePublic.address],
          });
          holdings.push({ ...t, balance: Number(formatUnits(bal, t.decimals)).toFixed(4) });
        } catch {
          holdings.push({ ...t, balance: '—' });
        }
      }
      setTokenHoldings(holdings);
      setStatusMsg({ kind: 'ok', text: `Synced ${activePublic.label} strictly over Nym.` });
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
    if (!publicList.length) return;
    setBusyAction('stagger');
    setStatusMsg(null);
    onTransmittingChange(true);
    try {
      const client = await getKrestGuardPublicClient(networkKey, { onTelemetry, onBlocked });
      const updates: Record<string, string> = {};
      for (const acct of publicList) {
        const wei = await client.getBalance({ address: acct.address });
        updates[acct.address.toLowerCase()] = Number(formatEther(wei)).toFixed(6);
      }
      setBalancesByAddr((prev) => ({ ...prev, ...updates }));
      setStatusMsg({
        kind: 'ok',
        text: `Synced all ${publicList.length} accounts sequentially via Nym${jitterOn ? ' with timing jitter' : ''}.`,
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
    if (!activePublic) return;
    const toAddr = (recipient.trim() || activePublic.address) as Address;
    if (!isAddress(toAddr)) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid recipient address.' });
      return;
    }
    setBusyAction('gas');
    setStatusMsg(null);
    onTransmittingChange(true);
    try {
      const client = await getKrestGuardPublicClient(networkKey, { onTelemetry, onBlocked, disableJitter: true });
      const [gas, gasPrice] = await Promise.all([
        client.estimateGas({
          account: activePublic.address,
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
      setStatusMsg({ kind: 'ok', text: 'Gas estimate fetched through Nym.' });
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
    if (!activeUnlocked) return;
    const toAddr = (recipient.trim() || activeUnlocked.address) as Address;
    if (!isAddress(toAddr)) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid recipient 0x address.' });
      return;
    }
    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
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
        vaultAccount: activeUnlocked,
        to: toAddr,
        amount,
        tokenAddress: sendAsset === 'native' ? null : sendAsset,
        tokenDecimals: selectedToken?.decimals ?? 18,
        onTelemetry,
        onBlocked,
      });
      setLastTx({ hash: res.txHash, block: res.blockNumber.toString(), gasUsed: res.gasUsed.toString() });
      setStatusMsg({ kind: 'ok', text: `Confirmed in block #${res.blockNumber.toString()} via Nym.` });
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
    if (!activeUnlocked) return;
    const toAddr = (recipient.trim() || activeUnlocked.address) as Address;
    if (!isAddress(toAddr)) {
      setStatusMsg({ kind: 'err', text: 'Enter a valid recipient 0x address.' });
      return;
    }
    try {
      const res = await signOfflineEip712Intent({
        vaultAccount: activeUnlocked,
        chainId: net.chainId,
        recipient: toAddr,
        amountBnb: amount || '0.001',
        memo: eipMemo,
      });
      setEipSig({ signature: res.signature, summary: res.typedDataSummary });
      setStatusMsg({ kind: 'ok', text: 'Signed EIP-712 typed data 100% offline.' });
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
    if (!activePublic || typeof navigator === 'undefined') return;
    navigator.clipboard?.writeText(activePublic.address);
    setCopiedAddr(true);
    setTimeout(() => setCopiedAddr(false), 1600);
  }

  function copyRecoveryPhrase() {
    if (!session || typeof navigator === 'undefined') return;
    navigator.clipboard?.writeText(session.mnemonic);
    setCopiedPhrase(true);
    setTimeout(() => setCopiedPhrase(false), 1800);
  }

  // ── APPLE PASSKEY SIGN-IN ONBOARDING SHEET ────────────────────────────────
  if (!storedVault) {
    return (
      <div className="mx-auto max-w-[520px] animate-fade-up">
        <div className="apple-card p-8 sm:p-10">
          <div className="flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#0a84ff]/15 text-[#0a84ff]">
              <PasskeyIcon size={30} />
            </div>
            <h2 className="mt-5 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-[#f5f5f7]">
              Passkey BNB Vault
            </h2>
            <p className="mt-2.5 text-[14.5px] leading-relaxed text-[#86868b]">
              Lock a standard 12-word BNB wallet behind FaceID, TouchID, or Windows Hello — encrypted locally with AES-256-GCM and zero auth servers.
            </p>
          </div>

          <div className="mt-7 flex justify-center">
            <div className="inline-flex rounded-full bg-[#1c1c1e] p-1 text-xs">
              <button
                type="button"
                onClick={() => setSetupMode('create')}
                className={`rounded-full px-4 py-1.5 font-semibold transition ${
                  setupMode === 'create' ? 'bg-[#f5f5f7] text-black' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                New Vault
              </button>
              <button
                type="button"
                onClick={() => setSetupMode('restore')}
                className={`rounded-full px-4 py-1.5 font-semibold transition ${
                  setupMode === 'restore' ? 'bg-[#f5f5f7] text-black' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                Restore 12 Words
              </button>
            </div>
          </div>

          <div className="mt-6 space-y-3.5">
            <input
              type="text"
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder="Vault name"
              className="apple-input"
            />

            {setupMode === 'restore' && (
              <textarea
                rows={3}
                value={restorePhrase}
                onChange={(e) => setRestorePhrase(e.target.value)}
                placeholder="Enter your 12 or 24-word recovery phrase…"
                className="apple-input mono-nums text-xs leading-relaxed"
              />
            )}

            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Vault Passcode (6+ chars, pairs with Passkey)"
              className="apple-input"
            />

            {authError && (
              <div className="rounded-2xl bg-[#ff453a]/15 px-4 py-3 text-xs text-[#ff6961]">
                {authError}
              </div>
            )}

            <div className="space-y-2.5 pt-2">
              {webAuthnAvailable && (
                <button
                  type="button"
                  onClick={() => handleCreateOrRestore(true)}
                  disabled={authBusy}
                  className="apple-btn-blue w-full"
                >
                  <PasskeyIcon size={17} />
                  {authBusy
                    ? 'Waiting for Biometric Passkey…'
                    : setupMode === 'create'
                      ? 'Continue with Passkey'
                      : 'Restore & Lock with Passkey'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleCreateOrRestore(false)}
                disabled={authBusy}
                className="apple-btn-ghost w-full"
              >
                Use Passcode-Only Encryption
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeBal = activePublic ? balancesByAddr[activePublic.address.toLowerCase()] : undefined;

  // ── APPLE WALLET ACTIVE EXPERIENCE ────────────────────────────────────────
  return (
    <div className="grid gap-7 lg:grid-cols-12 animate-fade-up">
      {/* Left Column: Virtual Titanium Wallet Card + iOS Settings Group */}
      <div className="space-y-6 lg:col-span-5">
        {/* Virtual Titanium Card */}
        <div className="apple-wallet-card p-6 sm:p-7">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[#f5f5f7]">{storedVault.passkeyLabel}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  session ? 'bg-[#30d158]/20 text-[#30d158]' : 'bg-[#ff9f0a]/20 text-[#ffd60a]'
                }`}
              >
                {session ? 'Unlocked' : 'Locked'}
              </span>
            </div>
            {session && (
              <button
                type="button"
                onClick={handleLockVault}
                className="text-xs font-medium text-[#a1a1a6] hover:text-white"
              >
                Lock
              </button>
            )}
          </div>

          <div className="mono-nums mt-5 text-[38px] font-semibold leading-none tracking-[-0.035em] text-white">
            {activeBal !== undefined ? activeBal : '0.000000'}{' '}
            <span className="text-lg font-medium text-[#8e8e93]">{net.nativeSymbol}</span>
          </div>

          {activePublic && (
            <button
              type="button"
              onClick={copyAddress}
              className="mono-nums mt-3 inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-3 py-1 text-[11.5px] text-[#d1d1d6] transition hover:bg-white/[0.14]"
            >
              {shortAddr(activePublic.address)}
              <span className="text-[10.5px] font-semibold text-[#30d158]">
                {copiedAddr ? 'Copied' : 'Copy'}
              </span>
            </button>
          )}

          {/* Account Switcher Pills */}
          <div className="mt-5 flex flex-wrap gap-1.5">
            {publicList.map((acct) => (
              <button
                key={acct.id}
                type="button"
                onClick={() => setActiveId(acct.id)}
                className={`rounded-full px-3 py-1 text-[11.5px] font-medium transition ${
                  activePublic?.id === acct.id
                    ? 'bg-[#f5f5f7] text-black font-semibold'
                    : 'bg-white/[0.08] text-[#d1d1d6] hover:bg-white/[0.14]'
                }`}
              >
                {acct.label}
              </button>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={refreshActiveBalances}
              disabled={!canQuery || busyAction !== null}
              className="apple-btn-primary min-h-[38px] flex-1 px-4 py-1.5 text-xs"
            >
              {busyAction === 'refresh' ? 'Syncing…' : 'Refresh via Nym'}
            </button>
            <button
              type="button"
              onClick={refreshAllWalletsStaggered}
              disabled={!canQuery || busyAction !== null}
              className="apple-btn-ghost min-h-[38px] px-4 py-1.5 text-xs"
            >
              {busyAction === 'stagger' ? 'Syncing…' : 'Sync All'}
            </button>
          </div>
        </div>

        {/* BEP-20 Tokens & iOS Privacy Controls Group */}
        <div className="apple-card p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[#f5f5f7]">
              Tokens &amp; Vault Controls
            </h3>
            {session && (
              <button
                type="button"
                onClick={handleDeriveBurner}
                disabled={busyAction !== null}
                className="text-xs font-semibold text-[#0a84ff] hover:underline"
              >
                + Burner
              </button>
            )}
          </div>

          <div className="apple-group mt-4 divide-y divide-white/[0.06]">
            {(tokenHoldings.length > 0 ? tokenHoldings : net.tokens.map((t) => ({ ...t, balance: '—' }))).map(
              (t) => (
                <div key={t.address} className="flex items-center justify-between px-4 py-3 text-[13px]">
                  <div>
                    <div className="font-semibold text-[#f5f5f7]">{t.symbol}</div>
                    <div className="mono-nums text-[10.5px] text-[#8e8e93]">{shortAddr(t.address)}</div>
                  </div>
                  <div className="mono-nums font-semibold text-[#f5f5f7]">{t.balance}</div>
                </div>
              ),
            )}

            {/* Anti-correlation Jitter iOS Toggle */}
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div>
                <div className="text-[13px] font-medium text-[#f5f5f7]">Timing Jitter</div>
                <div className="text-[11px] text-[#8e8e93]">Staggers multi-wallet queries (220–780ms)</div>
              </div>
              <button
                type="button"
                onClick={toggleJitter}
                aria-label="Toggle timing jitter"
                className={`relative h-7 w-12 shrink-0 rounded-full transition ${
                  jitterOn ? 'bg-[#30d158]' : 'bg-[#3a3a3c]'
                }`}
              >
                <span
                  className={`block h-6 w-6 rounded-full bg-white shadow transition-transform ${
                    jitterOn ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </div>

          {session && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleRevealRecovery}
                disabled={busyAction !== null}
                className="apple-btn-ghost min-h-[36px] flex-1 px-3 py-1.5 text-xs"
              >
                {showRecovery ? 'Hide 12 Words' : '12-Word Backup'}
              </button>
              <button
                type="button"
                onClick={() => setShowImport((v) => !v)}
                className="apple-btn-ghost min-h-[36px] px-3.5 py-1.5 text-xs"
              >
                Import Key
              </button>
            </div>
          )}

          {/* Legacy v1 migration chip */}
          {session &&
            legacyAccounts.length > 0 &&
            !session.accounts.some(
              (a) => a.address.toLowerCase() === legacyAccounts[0].address.toLowerCase(),
            ) && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-[#0a84ff]/15 px-3.5 py-2.5 text-xs text-[#7cc4ff]">
                <span>Import funded {shortAddr(legacyAccounts[0].address)}</span>
                <button
                  type="button"
                  onClick={() => handleImportKey(legacyAccounts[0].privateKey, 'Funded Testnet')}
                  className="rounded-full bg-[#0a84ff] px-3 py-1 text-[11px] font-semibold text-white"
                >
                  Import
                </button>
              </div>
            )}

          {session && showRecovery && (
            <div className="apple-inset mt-4 space-y-3 p-4">
              <div className="text-xs font-semibold text-[#ffd60a]">
                12-Word Recovery Phrase (Works in Rabby &amp; MetaMask)
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {session.mnemonic.split(' ').map((word, idx) => (
                  <div key={idx} className="rounded-xl bg-[#1c1c1e] px-2.5 py-1.5 text-xs">
                    <span className="mono-nums mr-1 text-[10px] text-[#6e6e73]">{idx + 1}.</span>
                    <span className="mono-nums text-[#f5f5f7]">{word}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={copyRecoveryPhrase} className="apple-btn-ghost min-h-[34px] py-1 text-xs">
                  {copiedPhrase ? 'Copied' : 'Copy Phrase'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadEncryptedBackup}
                  className="apple-btn-primary min-h-[34px] py-1 text-xs"
                >
                  Download Encrypted Backup
                </button>
              </div>
            </div>
          )}

          {session && showImport && (
            <div className="apple-inset mt-4 space-y-2.5 p-4">
              <input
                type="text"
                value={importLabel}
                onChange={(e) => setImportLabel(e.target.value)}
                placeholder="Label"
                className="apple-input text-xs"
              />
              <input
                type="password"
                value={importKey}
                onChange={(e) => setImportKey(e.target.value)}
                placeholder="0x… private key"
                className="apple-input mono-nums text-xs"
              />
              <div className="flex gap-2">
                <button type="button" onClick={() => handleImportKey()} className="apple-btn-primary min-h-[36px] text-xs">
                  Encrypt &amp; Add
                </button>
                <button type="button" onClick={() => setShowImport(false)} className="apple-btn-ghost min-h-[36px] text-xs">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Column: Unlock Sheet OR Clean Transfer Sheet + Progressive Disclosure */}
      <div className="space-y-6 lg:col-span-7">
        {!session ? (
          <div className="apple-card flex flex-col items-center p-8 text-center sm:p-10">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#0a84ff]/15 text-[#0a84ff]">
              <PasskeyIcon size={28} />
            </div>
            <h3 className="mt-4 text-[22px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
              Unlock {storedVault.passkeyLabel}
            </h3>
            <p className="mt-1.5 max-w-md text-[14px] text-[#86868b]">
              Balances can still be read over Nym while locked. Authenticate with your Passkey to sign transactions or view your 12-word backup.
            </p>

            <div className="mt-6 w-full max-w-sm space-y-3">
              {storedVault.authMode !== 'webauthn-prf' && (
                <input
                  type="password"
                  value={unlockPasscode}
                  onChange={(e) => setUnlockPasscode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleUnlock();
                  }}
                  placeholder="Enter Vault Passcode"
                  className="apple-input text-center"
                />
              )}
              {authError && (
                <div className="rounded-2xl bg-[#ff453a]/15 px-4 py-2.5 text-xs text-[#ff6961]">
                  {authError}
                </div>
              )}
              <button
                type="button"
                onClick={handleUnlock}
                disabled={authBusy}
                className="apple-btn-blue w-full"
              >
                <PasskeyIcon size={17} />
                {authBusy ? 'Verifying Passkey…' : 'Unlock with Passkey'}
              </button>

              <div className="pt-2">
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="text-xs text-[#6e6e73] hover:text-[#ff6961]"
                  >
                    Reset Vault
                  </button>
                ) : (
                  <div className="flex items-center justify-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={handleResetVault}
                      className="font-semibold text-[#ff453a] hover:underline"
                    >
                      Confirm Delete Local Vault
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="text-[#a1a1a6] hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="apple-card p-7 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[20px] font-semibold tracking-[-0.025em] text-[#f5f5f7]">
                  Send Privately via Nym
                </h3>
                <p className="mt-1 text-[13.5px] text-[#86868b]">
                  Signed locally in RAM and broadcast strictly over the 5-hop mixnet.
                </p>
              </div>
              {net.readOnly && (
                <span className="rounded-full bg-[#ff9f0a]/15 px-3 py-1 text-xs font-semibold text-[#ffd60a]">
                  Mainnet Read-Only
                </span>
              )}
            </div>

            <div className="mt-6 grid gap-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#8e8e93]">Asset</label>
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
                <label className="mb-1.5 block text-xs font-medium text-[#8e8e93]">Amount</label>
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

            <div className="mt-3.5">
              <label className="mb-1.5 block text-xs font-medium text-[#8e8e93]">
                Recipient (leave blank for self-transfer test)
              </label>
              <input
                type="text"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={activePublic?.address || '0x…'}
                className="apple-input mono-nums"
              />
            </div>

            {gasQuote && (
              <div className="apple-group mt-4 flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <span className="text-[#a1a1a6]">
                  Gas <strong className="mono-nums text-[#f5f5f7]">{gasQuote.gas}</strong> ·{' '}
                  <strong className="mono-nums text-[#f5f5f7]">{gasQuote.gasPriceGwei} gwei</strong>
                </span>
                <span className="mono-nums font-semibold text-[#30d158]">
                  Est. {gasQuote.estFeeBnb} {net.nativeSymbol}
                </span>
              </div>
            )}

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleEstimateFee}
                disabled={!canQuery || busyAction !== null}
                className="apple-btn-ghost"
              >
                {busyAction === 'gas' ? 'Estimating…' : 'Estimate Fee'}
              </button>
              <button
                type="button"
                onClick={handleSend}
                disabled={!canQuery || net.readOnly || busyAction !== null}
                className="apple-btn-emerald flex-1"
              >
                {busyAction === 'send' ? 'Broadcasting via Nym…' : 'Sign & Broadcast via Nym'}
              </button>
            </div>

            {lastTx && (
              <a
                href={`${net.explorerUrl}/tx/${lastTx.hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mono-nums mt-4 block rounded-2xl bg-[#30d158]/15 px-4 py-3 text-xs text-[#7ef09b] underline underline-offset-2"
              >
                Confirmed in Block #{lastTx.block}: {lastTx.hash}
              </a>
            )}
          </div>
        )}

        {/* Progressive Disclosure: Offline EIP-712 & Live Telemetry */}
        <div className="apple-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-full bg-[#1c1c1e] p-1 text-xs">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => (v === 'telemetry' ? 'none' : 'telemetry'))}
                className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                  showAdvanced === 'telemetry' ? 'bg-[#f5f5f7] text-black font-semibold' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                Live RPC Telemetry ({recentTelemetry.length})
              </button>
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => (v === 'eip712' ? 'none' : 'eip712'))}
                className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                  showAdvanced === 'eip712' ? 'bg-[#f5f5f7] text-black font-semibold' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                Offline EIP-712 Signer
              </button>
            </div>
            <input
              type="text"
              value={customTokenAddr}
              onChange={(e) => setCustomTokenAddr(e.target.value)}
              placeholder="Track BEP-20 (0x…)"
              className="apple-input mono-nums min-h-[36px] w-48 py-1 text-xs"
            />
          </div>

          {showAdvanced === 'eip712' && (
            <div className="mt-4 space-y-3 animate-fade-up">
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={eipMemo}
                  onChange={(e) => setEipMemo(e.target.value)}
                  className="apple-input flex-1 text-xs"
                  placeholder="Intent memo"
                />
                <button
                  type="button"
                  onClick={handleSignEip712}
                  disabled={!session}
                  className="apple-btn-primary min-h-[40px] px-4 text-xs"
                >
                  Sign Offline
                </button>
              </div>
              {eipSig && (
                <div className="apple-inset p-3.5 text-[11px]">
                  <div className="font-semibold text-[#30d158]">{eipSig.summary}</div>
                  <div className="mono-nums mt-1 break-all text-[#8e8e93]">{eipSig.signature}</div>
                </div>
              )}
            </div>
          )}

          {showAdvanced === 'telemetry' && (
            <div className="mt-4 max-h-56 space-y-1.5 overflow-y-auto pr-1 animate-fade-up">
              {recentTelemetry.length === 0 ? (
                <div className="apple-inset px-4 py-6 text-center text-xs text-[#8e8e93]">
                  Connect Nym and refresh balances to stream live mixnet hops.
                </div>
              ) : (
                recentTelemetry.slice(0, 12).map((t) => (
                  <div
                    key={t.id}
                    className="apple-group flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="mono-nums font-medium text-[#f5f5f7]">{t.method}</span>
                      <span className="mono-nums ml-2 text-[11px] text-[#8e8e93]">{t.targetHost}</span>
                    </div>
                    <span className={`mono-nums ${t.ok ? 'text-[#30d158]' : 'text-[#ff6961]'}`}>
                      {t.latencyMs}ms
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {statusMsg && (
            <div
              className={`mt-4 rounded-2xl px-4 py-3 text-xs ${
                statusMsg.kind === 'ok'
                  ? 'bg-[#30d158]/15 text-[#7ef09b]'
                  : 'bg-[#ff453a]/15 text-[#ff6961]'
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
