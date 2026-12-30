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

  // Onboarding / Unlock states
  const [setupMode, setSetupMode] = useState<'create' | 'restore'>('create');
  const [passkeyLabel, setPasskeyLabel] = useState('KrestGuard Personal Vault');
  const [passcode, setPasscode] = useState('');
  const [restorePhrase, setRestorePhrase] = useState('');
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Unlocked vault modals
  const [showRecovery, setShowRecovery] = useState(false);
  const [copiedPhrase, setCopiedPhrase] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importKey, setImportKey] = useState('');
  const [importLabel, setImportLabel] = useState('Funded Testnet Key');

  // Wallet operations state
  const [balancesByAddr, setBalancesByAddr] = useState<Record<string, string>>({});
  const [tokenHoldings, setTokenHoldings] = useState<TokenHolding[]>([]);
  const [customTokenAddr, setCustomTokenAddr] = useState('');
  const [jitterOn, setJitterOn] = useState<boolean>(isJitterEnabled());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedAddr, setCopiedAddr] = useState(false);

  // Transfer & EIP-712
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
        text:
          unlocked.meta.authMode === 'webauthn-prf'
            ? 'Passkey Vault created with hardware PRF + AES-256-GCM. Plaintext keys never touch disk.'
            : unlocked.meta.authMode === 'webauthn-pin'
              ? 'Passkey Vault created (WebAuthn Biometrics + AES-256-GCM). Your 12-word HD phrase is encrypted locally.'
              : 'Encrypted HD Vault created with AES-256-GCM (PBKDF2 310k iterations).',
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
      const unlocked = await unlockPasskeyVault({
        stored: storedVault,
        passcode: unlockPasscode,
      });
      setSession(unlocked);
      setUnlockPasscode('');
      setStatusMsg({ kind: 'ok', text: `Unlocked ${unlocked.meta.passkeyLabel} in RAM.` });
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
    setStatusMsg({ kind: 'ok', text: 'Vault locked — decrypted recovery phrase and private keys wiped from RAM.' });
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
    setStatusMsg({ kind: 'ok', text: 'Downloaded AES-256-GCM encrypted vault backup (ciphertext only).' });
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
      setStatusMsg({
        kind: 'ok',
        text: `Derived ${newest?.label} deterministically from your 12-word HD Passkey Vault.`,
      });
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
      setStatusMsg({ kind: 'ok', text: 'Key encrypted inside your Passkey Vault with AES-256-GCM.' });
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
      setStatusMsg({
        kind: 'ok',
        text: `Synced ${activePublic.label} (${net.shortName}) strictly over the Nym mixnet.`,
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
        text: `Queried all ${publicList.length} HD accounts sequentially via Nym${jitterOn ? ' with anti-correlation timing jitter' : ''}.`,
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
      setStatusMsg({ kind: 'ok', text: 'Estimated BNB gas and fee strictly through Nym mixnet.' });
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
    if (!activeUnlocked) {
      setStatusMsg({ kind: 'err', text: 'Unlock your Passkey Vault before signing and broadcasting.' });
      return;
    }
    const toAddr = (recipient.trim() || activeUnlocked.address) as Address;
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
        vaultAccount: activeUnlocked,
        to: toAddr,
        amount,
        tokenAddress: sendAsset === 'native' ? null : sendAsset,
        tokenDecimals: selectedToken?.decimals ?? 18,
        onTelemetry,
        onBlocked,
      });
      setLastTx({ hash: res.txHash, block: res.blockNumber.toString(), gasUsed: res.gasUsed.toString() });
      setStatusMsg({
        kind: 'ok',
        text: `Signed locally with Passkey Vault & broadcast via Nym! Confirmed in block #${res.blockNumber.toString()}.`,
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
    if (!activeUnlocked) {
      setStatusMsg({ kind: 'err', text: 'Unlock your Passkey Vault first to sign EIP-712 intents.' });
      return;
    }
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
      setStatusMsg({ kind: 'ok', text: 'Signed EIP-712 typed data 100% offline (zero network traffic).' });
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

  // ───────────────────────────────────────────────────────────────────────────
  // VIEW A: First-Time Apple Passkey Vault Onboarding
  // ───────────────────────────────────────────────────────────────────────────
  if (!storedVault) {
    return (
      <div className="mx-auto max-w-2xl animate-fade-up">
        <div className="apple-card p-7 sm:p-9">
          <div className="flex flex-col items-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-[18px] border border-[#0a84ff]/35 bg-[#0a84ff]/15 text-[#0a84ff]">
              <PasskeyIcon size={26} />
            </div>
            <h2 className="mt-4 text-2xl font-semibold tracking-[-0.03em] text-[#f5f5f7]">
              Create a Passkey BNB Wallet
            </h2>
            <p className="mt-2 max-w-lg text-[13.5px] leading-relaxed text-[#a1a1a6]">
              Sign in with <strong className="font-medium text-[#f5f5f7]">FaceID, TouchID, or Windows Hello</strong>. Your standard 12-word BIP-39 recovery phrase is encrypted locally with AES-256-GCM — zero auth servers, zero clearnet leaks, and 100% of BNB Chain RPC calls routed through Nym.
            </p>
          </div>

          {/* Apple segmented switch: Create vs Restore */}
          <div className="mt-6 flex justify-center">
            <div className="inline-flex rounded-full border border-white/[0.08] bg-black/50 p-1 text-xs">
              <button
                type="button"
                onClick={() => setSetupMode('create')}
                className={`rounded-full px-4 py-1.5 font-semibold transition ${
                  setupMode === 'create' ? 'bg-[#f5f5f7] text-black' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                New 12-Word HD Vault
              </button>
              <button
                type="button"
                onClick={() => setSetupMode('restore')}
                className={`rounded-full px-4 py-1.5 font-semibold transition ${
                  setupMode === 'restore' ? 'bg-[#f5f5f7] text-black' : 'text-[#a1a1a6] hover:text-white'
                }`}
              >
                Restore 12-Word Phrase
              </button>
            </div>
          </div>

          <div className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1a6]">Passkey Vault Name</label>
              <input
                type="text"
                value={passkeyLabel}
                onChange={(e) => setPasskeyLabel(e.target.value)}
                placeholder="KrestGuard Personal Vault"
                className="apple-input"
              />
            </div>

            {setupMode === 'restore' && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#a1a1a6]">
                  Existing 12 or 24-Word BIP-39 Recovery Phrase (stays 100% local)
                </label>
                <textarea
                  rows={3}
                  value={restorePhrase}
                  onChange={(e) => setRestorePhrase(e.target.value)}
                  placeholder="word1 word2 word3 …"
                  className="apple-input mono-nums text-xs leading-relaxed"
                />
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1a6]">
                Vault Encryption Passcode{' '}
                <span className="text-[#6e6e73]">(6+ chars — pairs with Passkey if hardware PRF is unavailable)</span>
              </label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Minimum 6 characters"
                className="apple-input"
              />
            </div>

            {authError && (
              <div className="rounded-2xl border border-[#ff453a]/35 bg-[#ff453a]/10 px-4 py-3 text-xs text-[#ff6961]">
                {authError}
              </div>
            )}

            <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
              {webAuthnAvailable && (
                <button
                  type="button"
                  onClick={() => handleCreateOrRestore(true)}
                  disabled={authBusy}
                  className="apple-btn-blue flex-1"
                >
                  <PasskeyIcon size={17} />
                  {authBusy
                    ? 'Waiting for Biometric Passkey…'
                    : setupMode === 'create'
                      ? 'Create with FaceID / TouchID / Passkey'
                      : 'Restore & Lock with Passkey'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleCreateOrRestore(false)}
                disabled={authBusy}
                className="apple-btn-ghost"
              >
                Passcode-Only Vault
              </button>
            </div>
          </div>

          <div className="mt-6 grid gap-3 border-t border-white/[0.07] pt-5 text-[11.5px] text-[#8e8e93] sm:grid-cols-3">
            <div>
              <div className="font-semibold text-[#f5f5f7]">Encrypted at Rest</div>
              <div className="mt-0.5">AES-256-GCM ciphertext only; zero plaintext keys in browser storage.</div>
            </div>
            <div>
              <div className="font-semibold text-[#f5f5f7]">Portable BIP-39</div>
              <div className="mt-0.5">Export your 12 words anytime to open the exact same addresses in Rabby or MetaMask.</div>
            </div>
            <div>
              <div className="font-semibold text-[#f5f5f7]">Zero Auth Servers</div>
              <div className="mt-0.5">100% browser-native WebAuthn + WebCrypto — zero new clearnet endpoints.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeBal = activePublic ? balancesByAddr[activePublic.address.toLowerCase()] : undefined;
  const authModeLabel =
    storedVault.authMode === 'webauthn-prf'
      ? 'WebAuthn PRF Hardware Passkey'
      : storedVault.authMode === 'webauthn-pin'
        ? 'WebAuthn Passkey + AES-256-GCM'
        : 'AES-256-GCM Passcode Vault';

  // ───────────────────────────────────────────────────────────────────────────
  // VIEW B: Existing Encrypted Passkey Vault (Locked OR Unlocked)
  // ───────────────────────────────────────────────────────────────────────────
  return (
    <div className="grid gap-6 lg:grid-cols-12 animate-fade-up">
      {/* Left Column: Passkey Vault Accounts + Live RPC Telemetry */}
      <div className="space-y-6 lg:col-span-5">
        <div className="apple-card p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#f5f5f7]">
                  {storedVault.passkeyLabel}
                </h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    session
                      ? 'border border-[#30d158]/35 bg-[#30d158]/15 text-[#30d158]'
                      : 'border border-[#ff9f0a]/35 bg-[#ff9f0a]/15 text-[#ff9f0a]'
                  }`}
                >
                  {session ? 'UNLOCKED' : 'LOCKED'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#8e8e93]">{authModeLabel}</p>
            </div>

            {session ? (
              <button type="button" onClick={handleLockVault} className="apple-btn-ghost min-h-[34px] px-3 py-1 text-xs">
                Lock Vault
              </button>
            ) : null}
          </div>

          {/* Locked Biometric Unlock Panel */}
          {!session && (
            <div className="apple-inset mt-4 space-y-3 p-4">
              <div className="flex items-center gap-2.5 text-xs font-medium text-[#f5f5f7]">
                <span className="text-[#0a84ff]">
                  <PasskeyIcon size={18} />
                </span>
                Unlock with biometrics to sign, broadcast, or export your 12-word recovery phrase.
              </div>
              {storedVault.authMode !== 'webauthn-prf' && (
                <input
                  type="password"
                  value={unlockPasscode}
                  onChange={(e) => setUnlockPasscode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleUnlock();
                  }}
                  placeholder="Enter Vault Passcode"
                  className="apple-input text-xs"
                />
              )}
              {authError && <div className="text-xs text-[#ff6961]">{authError}</div>}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={authBusy}
                  className="apple-btn-blue flex-1 text-xs"
                >
                  <PasskeyIcon size={15} />
                  {authBusy ? 'Verifying Passkey…' : 'Unlock with Passkey'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset((v) => !v)}
                  className="apple-btn-ghost text-xs"
                >
                  Reset
                </button>
              </div>
              {confirmReset && (
                <div className="rounded-xl border border-[#ff453a]/30 bg-[#ff453a]/10 p-3 text-[11px] text-[#ff6961]">
                  Only reset if you already backed up your 12-word phrase.
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={handleResetVault}
                      className="rounded-full bg-[#ff453a] px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      Confirm Reset Vault
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="rounded-full border border-white/15 px-3 py-1 text-[11px] text-[#f5f5f7]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* HD Derived Account Selector */}
          <div className="mt-4 space-y-2">
            {publicList.map((acct) => {
              const selected = activePublic?.id === acct.id;
              const bal = balancesByAddr[acct.address.toLowerCase()];
              return (
                <button
                  key={acct.id}
                  type="button"
                  onClick={() => setActiveId(acct.id)}
                  className={`flex w-full items-center justify-between rounded-[16px] border px-3.5 py-3 text-left transition ${
                    selected
                      ? 'border-[#30d158]/45 bg-[#30d158]/[0.08]'
                      : 'border-white/[0.07] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04]'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">
                        {acct.label}
                      </span>
                      <span className="rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-[#a1a1a6]">
                        {acct.role}
                      </span>
                    </div>
                    <div className="mono-nums mt-0.5 text-[11px] text-[#8e8e93]">{shortAddr(acct.address)}</div>
                  </div>
                  <div className="text-right">
                    <div className="mono-nums text-xs font-semibold text-[#f5f5f7]">
                      {bal !== undefined ? `${bal} ${net.nativeSymbol}` : '—'}
                    </div>
                    <div className="text-[10px] text-[#6e6e73]">via Nym</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Anti-correlation jitter toggle */}
          <div className="apple-inset mt-4 flex items-center justify-between gap-3 px-4 py-3">
            <div>
              <div className="text-xs font-semibold text-[#f5f5f7]">Anti-Correlation Timing Jitter</div>
              <div className="text-[11px] text-[#8e8e93]">
                Staggers multi-wallet queries (220–780ms) to break burst linkage
              </div>
            </div>
            <button
              type="button"
              onClick={toggleJitter}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                jitterOn ? 'bg-[#30d158]' : 'bg-[#3a3a3c]'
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
              {busyAction === 'stagger' ? 'Staggering via Nym…' : 'Sync All Accounts'}
            </button>
            {session && (
              <>
                <button
                  type="button"
                  onClick={handleDeriveBurner}
                  disabled={busyAction !== null}
                  className="apple-btn-ghost text-xs"
                >
                  + Burner
                </button>
                <button
                  type="button"
                  onClick={handleRevealRecovery}
                  disabled={busyAction !== null}
                  className="apple-btn-ghost text-xs"
                >
                  {showRecovery ? 'Hide 12 Words' : '12-Word Backup'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowImport((v) => !v)}
                  className="apple-btn-ghost text-xs"
                >
                  Import Key
                </button>
              </>
            )}
          </div>

          {/* One-click import of earlier funded v1 testnet address if present */}
          {session &&
            legacyAccounts.length > 0 &&
            !session.accounts.some(
              (a) => a.address.toLowerCase() === legacyAccounts[0].address.toLowerCase(),
            ) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0a84ff]/30 bg-[#0a84ff]/10 px-3.5 py-2.5 text-[11px] text-[#7cc4ff]">
                <span>
                  Found earlier testnet wallet <code className="mono-nums">{shortAddr(legacyAccounts[0].address)}</code>
                </span>
                <button
                  type="button"
                  onClick={() => handleImportKey(legacyAccounts[0].privateKey, 'Previous Funded Testnet')}
                  disabled={busyAction !== null}
                  className="rounded-full bg-[#0a84ff] px-3 py-1 text-[11px] font-semibold text-white"
                >
                  Import into Passkey Vault
                </button>
              </div>
            )}

          {/* Biometric-Gated 12-Word BIP-39 Recovery Grid */}
          {session && showRecovery && (
            <div className="apple-inset mt-4 space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#ff9f0a]">
                  12-Word BIP-39 Recovery Phrase (Portable to Rabby / MetaMask)
                </span>
                <button
                  type="button"
                  onClick={() => setShowRecovery(false)}
                  className="text-[11px] text-[#8e8e93] hover:text-white"
                >
                  Hide
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {session.mnemonic.split(' ').map((word, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-white/[0.08] bg-black/50 px-2.5 py-2 text-xs"
                  >
                    <span className="mono-nums mr-1.5 text-[10px] text-[#6e6e73]">{idx + 1}.</span>
                    <span className="mono-nums font-medium text-[#f5f5f7]">{word}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={copyRecoveryPhrase} className="apple-btn-ghost py-1.5 text-xs">
                  {copiedPhrase ? 'Copied!' : 'Copy 12 Words'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadEncryptedBackup}
                  className="apple-btn-primary py-1.5 text-xs"
                >
                  Download Encrypted Backup
                </button>
              </div>
            </div>
          )}

          {/* Import extra testnet key into encrypted vault */}
          {session && showImport && (
            <div className="apple-inset mt-4 space-y-2.5 p-4">
              <div className="text-xs font-semibold text-[#f5f5f7]">
                Encrypt External Testnet Key into Passkey Vault
              </div>
              <input
                type="text"
                value={importLabel}
                onChange={(e) => setImportLabel(e.target.value)}
                placeholder="Account label"
                className="apple-input text-xs"
              />
              <input
                type="password"
                value={importKey}
                onChange={(e) => setImportKey(e.target.value)}
                placeholder="0x… (64 hex chars)"
                className="apple-input mono-nums text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleImportKey()}
                  disabled={busyAction !== null}
                  className="apple-btn-primary text-xs"
                >
                  Encrypt &amp; Add
                </button>
                <button type="button" onClick={() => setShowImport(false)} className="apple-btn-ghost text-xs">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live RPC Telemetry Feed */}
        <div className="apple-card p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-[#f5f5f7]">
              Live Outbound RPC Telemetry
            </h3>
            <span className="text-[11px] text-[#8e8e93]">Real-time Nym feed</span>
          </div>
          <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {recentTelemetry.length === 0 ? (
              <div className="apple-inset px-4 py-6 text-center text-xs text-[#8e8e93]">
                Connect Nym above and click Refresh via Nym to inspect live encrypted RPC hops.
              </div>
            ) : (
              recentTelemetry.slice(0, 14).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          t.route === 'mixnet'
                            ? 'bg-[#30d158]/15 text-[#30d158]'
                            : t.route === 'blocked'
                              ? 'bg-[#ff453a]/20 text-[#ff6961]'
                              : 'bg-[#ff9f0a]/15 text-[#ff9f0a]'
                        }`}
                      >
                        {t.route}
                      </span>
                      <span className="mono-nums truncate font-medium text-[#f5f5f7]">{t.method}</span>
                    </div>
                    <div className="mono-nums mt-0.5 truncate text-[10px] text-[#8e8e93]">
                      {t.targetHost}
                      {t.jitterAppliedMs ? ` · +${t.jitterAppliedMs}ms jitter` : ''}
                    </div>
                  </div>
                  <div className="mono-nums shrink-0 text-right">
                    <div className={t.ok ? 'text-[#f5f5f7]' : 'text-[#ff6961]'}>{t.latencyMs}ms</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Right Column: Active Account Balance, BEP-20, Private Transfer & Offline EIP-712 */}
      <div className="space-y-6 lg:col-span-7">
        {/* Hero Balance Card */}
        <div className="apple-card p-6 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#a1a1a6]">{activePublic?.label}</span>
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[10px] font-medium text-[#d1d1d6]">
                  {net.shortName} · Chain {net.chainId}
                </span>
              </div>
              <div className="mono-nums mt-2.5 text-4xl font-semibold tracking-[-0.035em] text-white sm:text-[42px]">
                {activeBal !== undefined ? activeBal : '0.000000'}{' '}
                <span className="text-xl font-medium text-[#8e8e93]">{net.nativeSymbol}</span>
              </div>
              {activePublic && (
                <button
                  type="button"
                  onClick={copyAddress}
                  className="mono-nums mt-2.5 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-xs text-[#a1a1a6] transition hover:bg-white/[0.08] hover:text-white"
                >
                  {activePublic.address}
                  <span className="text-[10px] font-semibold text-[#30d158]">
                    {copiedAddr ? 'Copied' : 'Copy'}
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={refreshActiveBalances}
              disabled={!canQuery || busyAction !== null}
              className="apple-btn-primary"
            >
              {busyAction === 'refresh' ? 'Querying Nym…' : 'Refresh via Nym'}
            </button>
          </div>

          {/* BEP-20 Balances */}
          <div className="mt-6 border-t border-white/[0.07] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#d1d1d6]">BEP-20 Token Balances (eth_call via Nym)</span>
              <input
                type="text"
                value={customTokenAddr}
                onChange={(e) => setCustomTokenAddr(e.target.value)}
                placeholder="Optional custom BEP-20 (0x…)"
                className="apple-input mono-nums min-h-[36px] w-56 py-1.5 text-xs"
              />
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {(tokenHoldings.length > 0 ? tokenHoldings : net.tokens.map((t) => ({ ...t, balance: '—' }))).map(
                (t) => (
                  <div key={t.address} className="apple-inset flex items-center justify-between px-4 py-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#f5f5f7]">{t.symbol}</div>
                      <div className="mono-nums truncate text-[10px] text-[#8e8e93]">{shortAddr(t.address)}</div>
                    </div>
                    <div className="mono-nums text-sm font-semibold text-[#f5f5f7]">{t.balance}</div>
                  </div>
                ),
              )}
            </div>
          </div>
        </div>

        {/* Sign Locally & Broadcast via Nym */}
        <div className="apple-card p-6 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-[#f5f5f7]">
                Sign Locally &amp; Broadcast via Nym
              </h3>
              <p className="mt-0.5 text-xs text-[#a1a1a6]">
                Raw transaction signed in RAM by your unlocked Passkey Vault, then broadcast strictly through Nym.
              </p>
            </div>
            {net.readOnly && (
              <span className="rounded-full border border-[#ff9f0a]/30 bg-[#ff9f0a]/15 px-3 py-1 text-[11px] font-medium text-[#ff9f0a]">
                Read-Only on Mainnet
              </span>
            )}
          </div>

          <div className="mt-5 grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1a6]">Asset</label>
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
              <label className="mb-1.5 block text-xs font-medium text-[#a1a1a6]">Amount</label>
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
            <label className="mb-1.5 block text-xs font-medium text-[#a1a1a6]">
              Recipient Address (leave blank for self-transfer test)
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
            <div className="apple-inset mt-4 flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <span className="text-[#a1a1a6]">
                Gas: <strong className="mono-nums text-[#f5f5f7]">{gasQuote.gas}</strong> · Price:{' '}
                <strong className="mono-nums text-[#f5f5f7]">{gasQuote.gasPriceGwei} gwei</strong>
              </span>
              <span className="mono-nums font-semibold text-[#30d158]">
                Est. Fee: {gasQuote.estFeeBnb} {net.nativeSymbol}
              </span>
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-2.5">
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
              disabled={!canQuery || !session || net.readOnly || busyAction !== null}
              className="apple-btn-emerald flex-1"
            >
              {busyAction === 'send'
                ? 'Signing & Broadcasting via Nym…'
                : !session
                  ? 'Unlock Passkey Vault to Sign'
                  : 'Sign & Broadcast via Nym'}
            </button>
          </div>

          {lastTx && (
            <div className="mt-4 rounded-2xl border border-[#30d158]/35 bg-[#30d158]/10 p-4 text-xs">
              <div className="font-semibold text-[#30d158]">
                Confirmed on {net.shortName} (Block #{lastTx.block} · Gas {lastTx.gasUsed})
              </div>
              <a
                href={`${net.explorerUrl}/tx/${lastTx.hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mono-nums mt-1 block break-all text-[#f5f5f7] underline decoration-[#30d158]/60 underline-offset-2"
              >
                {lastTx.hash}
              </a>
            </div>
          )}

          {/* Offline EIP-712 Signing */}
          <div className="mt-6 border-t border-white/[0.07] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#d1d1d6]">
                Offline EIP-712 Typed-Data Signing (Zero Network Calls)
              </span>
              <button
                type="button"
                onClick={handleSignEip712}
                disabled={!session}
                className="apple-btn-ghost min-h-[34px] py-1.5 text-xs"
              >
                Sign EIP-712 Offline
              </button>
            </div>
            <input
              type="text"
              value={eipMemo}
              onChange={(e) => setEipMemo(e.target.value)}
              className="apple-input mt-2.5 text-xs"
              placeholder="Intent memo"
            />
            {eipSig && (
              <div className="apple-inset mt-3 p-3.5 text-[11px]">
                <div className="font-medium text-[#30d158]">{eipSig.summary}</div>
                <div className="mono-nums mt-1 break-all text-[#8e8e93]">{eipSig.signature}</div>
              </div>
            )}
          </div>

          {statusMsg && (
            <div
              className={`mt-4 rounded-2xl border px-4 py-3 text-xs ${
                statusMsg.kind === 'ok'
                  ? 'border-[#30d158]/30 bg-[#30d158]/10 text-[#d1fae5]'
                  : 'border-[#ff453a]/35 bg-[#ff453a]/10 text-[#ff6961]'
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
