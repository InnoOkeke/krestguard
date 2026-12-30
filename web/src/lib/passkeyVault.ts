'use client';

import { bytesToHex, type Address, type Hex } from 'viem';
import { english, generateMnemonic, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { type VaultAccount } from './krestguardClient';

export type PasskeyAuthMode = 'webauthn-prf' | 'webauthn-pin' | 'passcode-only';

export interface PublicAccountMeta {
  id: string;
  label: string;
  role: VaultAccount['role'];
  address: Address;
  derivationIndex?: number;
}

export interface StoredPasskeyVault {
  version: 2;
  createdAt: string;
  passkeyLabel: string;
  authMode: PasskeyAuthMode;
  credentialIdB64?: string;
  prfSaltB64?: string;
  kdfSaltB64: string;
  ivB64: string;
  ciphertextB64: string;
  derivedCount: number;
  publicAccounts: PublicAccountMeta[];
}

interface EncryptedVaultPayload {
  mnemonic: string;
  extraKeys: Array<{
    id: string;
    label: string;
    role: 'Imported';
    privateKey: Hex;
  }>;
}

export interface UnlockedPasskeySession {
  meta: StoredPasskeyVault;
  mnemonic: string;
  accounts: VaultAccount[];
  extraKeys: EncryptedVaultPayload['extraKeys'];
  /** Kept in memory ONLY while unlocked so adding burners/imports can re-encrypt cleanly. */
  aesKey: CryptoKey;
}

const PASSKEY_STORAGE_KEY = 'krestguard.passkeyVault.v2';
const LEGACY_STORAGE_KEY = 'krestguard.localVault.v1';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buf = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomBytes(len: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(len);
  const arr = new Uint8Array(buf);
  crypto.getRandomValues(arr);
  return arr;
}

export function supportsWebAuthn(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials !== 'undefined'
  );
}

export function loadStoredPasskeyVault(): StoredPasskeyVault | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PASSKEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPasskeyVault;
    if (parsed?.version === 2 && parsed.ciphertextB64 && Array.isArray(parsed.publicAccounts)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadLegacyV1Accounts(): VaultAccount[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VaultAccount[];
    return Array.isArray(parsed) ? parsed.filter((a) => a?.address && a?.privateKey) : [];
  } catch {
    return [];
  }
}

export function deleteStoredPasskeyVault(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(PASSKEY_STORAGE_KEY);
}

function deriveHdAccounts(mnemonic: string, derivedCount: number, extraKeys: EncryptedVaultPayload['extraKeys']): VaultAccount[] {
  const baseRoles: Array<{ label: string; role: VaultAccount['role'] }> = [
    { label: 'Main Vault', role: 'Main' },
    { label: 'DeFi / Trading', role: 'Trading' },
    { label: 'Stealth Burner', role: 'Burner' },
  ];

  const accounts: VaultAccount[] = [];
  for (let i = 0; i < Math.max(3, derivedCount); i++) {
    const hd = mnemonicToAccount(mnemonic, { addressIndex: i });
    const rawPk = hd.getHdKey().privateKey;
    if (!rawPk) throw new Error('Failed to derive HD private key');
    const pkHex = bytesToHex(rawPk);
    const preset = baseRoles[i] ?? { label: `Burner #${i + 1}`, role: 'Burner' as const };
    accounts.push({
      id: `hd-${i}`,
      label: preset.label,
      role: preset.role,
      address: hd.address,
      privateKey: pkHex,
    });
  }

  for (const extra of extraKeys) {
    const acct = privateKeyToAccount(extra.privateKey);
    accounts.push({
      id: extra.id,
      label: extra.label,
      role: 'Imported',
      address: acct.address,
      privateKey: extra.privateKey,
    });
  }

  return accounts;
}

function toPublicMetas(accounts: VaultAccount[]): PublicAccountMeta[] {
  return accounts.map((a, idx) => ({
    id: a.id,
    label: a.label,
    role: a.role,
    address: a.address,
    derivationIndex: a.id.startsWith('hd-') ? idx : undefined,
  }));
}

async function deriveAesKeyFromPrf(prfBytes: ArrayBuffer, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey('raw', prfBytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: new TextEncoder().encode('krestguard-passkey-vault-v2'),
    },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function deriveAesKeyFromPasscode(passcode: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passcode),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: 310_000,
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptPayload(
  aesKey: CryptoKey,
  payload: EncryptedVaultPayload,
): Promise<{ ivB64: string; ciphertextB64: string }> {
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoded);
  return {
    ivB64: toBase64(iv),
    ciphertextB64: toBase64(new Uint8Array(encrypted)),
  };
}

async function decryptPayload(
  aesKey: CryptoKey,
  ivB64: string,
  ciphertextB64: string,
): Promise<EncryptedVaultPayload> {
  const iv = fromBase64(ivB64);
  const ct = fromBase64(ciphertextB64);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
  return JSON.parse(new TextDecoder().decode(plain)) as EncryptedVaultPayload;
}

function getRpId(): string {
  if (typeof window === 'undefined') return 'localhost';
  return window.location.hostname || 'localhost';
}

type PrfExtensionResults = {
  prf?: {
    enabled?: boolean;
    results?: { first?: ArrayBuffer };
  };
};

/**
 * Registers a real WebAuthn Passkey (FaceID / TouchID / Windows Hello / YubiKey)
 * and encrypts a standard 12-word BIP-39 HD BNB vault with AES-256-GCM locally.
 * Zero servers, zero clearnet network requests.
 */
export async function createPasskeyVault(params: {
  passkeyLabel: string;
  passcode: string;
  existingMnemonic?: string;
  usePasskey?: boolean;
}): Promise<UnlockedPasskeySession> {
  const label = params.passkeyLabel.trim() || 'My KrestGuard Passkey';
  const passcode = params.passcode.trim();

  let mnemonic = params.existingMnemonic?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
  if (mnemonic) {
    const words = mnemonic.split(' ');
    if (words.length !== 12 && words.length !== 24) {
      throw new Error('Recovery phrase must be 12 or 24 valid BIP-39 words.');
    }
    // Validate mnemonic by attempting derivation
    mnemonicToAccount(mnemonic, { addressIndex: 0 });
  } else {
    mnemonic = generateMnemonic(english);
  }

  const kdfSalt = randomBytes(16);
  const prfSalt = randomBytes(32);

  let authMode: PasskeyAuthMode = 'passcode-only';
  let credentialIdB64: string | undefined;
  let aesKey: CryptoKey | null = null;

  const tryPasskey = params.usePasskey !== false && supportsWebAuthn();

  if (tryPasskey) {
    const userId = randomBytes(16);
    const challenge = randomBytes(32);

    const createOptions: CredentialCreationOptions = {
      publicKey: {
        rp: {
          name: 'KrestGuard BNB Privacy Vault',
          id: getRpId(),
        },
        user: {
          id: userId,
          name: label.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '@krestguard.local',
          displayName: label,
        },
        challenge,
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256 (P-256 / secp256r1)
          { type: 'public-key', alg: -257 }, // RS256 fallback
        ],
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'required',
        },
        timeout: 60_000,
        attestation: 'none',
        extensions: {
          // Request hardware PRF output if authenticator supports it (Chrome/Edge/Safari + modern passkeys)
          prf: { eval: { first: prfSalt } },
        } as AuthenticationExtensionsClientInputs,
      },
    };

    const cred = (await navigator.credentials.create(createOptions)) as PublicKeyCredential | null;
    if (!cred) {
      throw new Error('Passkey registration was cancelled.');
    }
    credentialIdB64 = toBase64(new Uint8Array(cred.rawId));

    const ext = cred.getClientExtensionResults() as PrfExtensionResults;
    const prfFirst = ext?.prf?.results?.first;

    if (prfFirst && prfFirst.byteLength >= 16) {
      authMode = 'webauthn-prf';
      aesKey = await deriveAesKeyFromPrf(prfFirst, kdfSalt);
    } else {
      if (passcode.length < 6) {
        throw new Error(
          'Your browser/authenticator created the Passkey without PRF key export. Enter a 6+ character Vault Passcode so AES-256-GCM encryption can pair with your Passkey.',
        );
      }
      authMode = 'webauthn-pin';
      aesKey = await deriveAesKeyFromPasscode(passcode, kdfSalt);
    }
  } else {
    if (passcode.length < 6) {
      throw new Error('Enter a Vault Passcode of at least 6 characters.');
    }
    authMode = 'passcode-only';
    aesKey = await deriveAesKeyFromPasscode(passcode, kdfSalt);
  }

  const payload: EncryptedVaultPayload = { mnemonic, extraKeys: [] };
  const accounts = deriveHdAccounts(mnemonic, 3, []);
  const { ivB64, ciphertextB64 } = await encryptPayload(aesKey, payload);

  const stored: StoredPasskeyVault = {
    version: 2,
    createdAt: new Date().toISOString(),
    passkeyLabel: label,
    authMode,
    credentialIdB64,
    prfSaltB64: authMode === 'webauthn-prf' ? toBase64(prfSalt) : undefined,
    kdfSaltB64: toBase64(kdfSalt),
    ivB64,
    ciphertextB64,
    derivedCount: 3,
    publicAccounts: toPublicMetas(accounts),
  };

  window.localStorage.setItem(PASSKEY_STORAGE_KEY, JSON.stringify(stored));

  return {
    meta: stored,
    mnemonic,
    accounts,
    extraKeys: [],
    aesKey,
  };
}

/**
 * Unlocks the encrypted vault using WebAuthn biometrics (FaceID / TouchID / Windows Hello)
 * and decrypts the 12-word HD BNB vault into RAM only.
 */
export async function unlockPasskeyVault(params: {
  stored: StoredPasskeyVault;
  passcode?: string;
}): Promise<UnlockedPasskeySession> {
  const { stored } = params;
  const kdfSalt = fromBase64(stored.kdfSaltB64);
  let aesKey: CryptoKey;

  if (stored.authMode === 'webauthn-prf' || stored.authMode === 'webauthn-pin') {
    if (!supportsWebAuthn() || !stored.credentialIdB64) {
      throw new Error('WebAuthn Passkey is not available in this browser.');
    }

    const challenge = randomBytes(32);
    const credIdBytes = fromBase64(stored.credentialIdB64);
    const getOptions: CredentialRequestOptions = {
      publicKey: {
        rpId: getRpId(),
        challenge,
        allowCredentials: [{ type: 'public-key', id: credIdBytes }],
        userVerification: 'required',
        timeout: 60_000,
        ...(stored.authMode === 'webauthn-prf' && stored.prfSaltB64
          ? {
              extensions: {
                prf: { eval: { first: fromBase64(stored.prfSaltB64) } },
              } as AuthenticationExtensionsClientInputs,
            }
          : {}),
      },
    };

    const assertion = (await navigator.credentials.get(getOptions)) as PublicKeyCredential | null;
    if (!assertion) {
      throw new Error('Passkey verification was cancelled.');
    }

    if (stored.authMode === 'webauthn-prf') {
      const ext = assertion.getClientExtensionResults() as PrfExtensionResults;
      const prfFirst = ext?.prf?.results?.first;
      if (!prfFirst) {
        throw new Error('Authenticator did not return PRF secret for decryption.');
      }
      aesKey = await deriveAesKeyFromPrf(prfFirst, kdfSalt);
    } else {
      const code = params.passcode?.trim() ?? '';
      if (!code) throw new Error('Enter your Vault Passcode to decrypt alongside your Passkey.');
      aesKey = await deriveAesKeyFromPasscode(code, kdfSalt);
    }
  } else {
    const code = params.passcode?.trim() ?? '';
    if (!code) throw new Error('Enter your Vault Passcode to unlock.');
    aesKey = await deriveAesKeyFromPasscode(code, kdfSalt);
  }

  let payload: EncryptedVaultPayload;
  try {
    payload = await decryptPayload(aesKey, stored.ivB64, stored.ciphertextB64);
  } catch {
    throw new Error('Decryption failed — incorrect Vault Passcode or mismatched Passkey.');
  }

  const accounts = deriveHdAccounts(payload.mnemonic, stored.derivedCount, payload.extraKeys ?? []);
  return {
    meta: stored,
    mnemonic: payload.mnemonic,
    accounts,
    extraKeys: payload.extraKeys ?? [],
    aesKey,
  };
}

/**
 * Prompts a fresh WebAuthn biometric check before revealing sensitive recovery words.
 */
export async function reverifyPasskeyPresence(stored: StoredPasskeyVault): Promise<void> {
  if (stored.authMode === 'passcode-only' || !stored.credentialIdB64 || !supportsWebAuthn()) {
    return;
  }
  const assertion = await navigator.credentials.get({
    publicKey: {
      rpId: getRpId(),
      challenge: randomBytes(32),
      allowCredentials: [{ type: 'public-key', id: fromBase64(stored.credentialIdB64) }],
      userVerification: 'required',
      timeout: 60_000,
    },
  });
  if (!assertion) {
    throw new Error('Biometric verification cancelled.');
  }
}

export async function addDerivedBurnerToPasskeyVault(
  session: UnlockedPasskeySession,
): Promise<UnlockedPasskeySession> {
  const nextCount = session.meta.derivedCount + 1;
  const accounts = deriveHdAccounts(session.mnemonic, nextCount, session.extraKeys);
  const { ivB64, ciphertextB64 } = await encryptPayload(session.aesKey, {
    mnemonic: session.mnemonic,
    extraKeys: session.extraKeys,
  });

  const nextMeta: StoredPasskeyVault = {
    ...session.meta,
    derivedCount: nextCount,
    ivB64,
    ciphertextB64,
    publicAccounts: toPublicMetas(accounts),
  };

  window.localStorage.setItem(PASSKEY_STORAGE_KEY, JSON.stringify(nextMeta));
  return { ...session, meta: nextMeta, accounts };
}

export async function importKeyIntoPasskeyVault(
  session: UnlockedPasskeySession,
  rawKey: string,
  label: string,
): Promise<{ session: UnlockedPasskeySession; addedId: string }> {
  const cleaned = rawKey.trim().replace(/^["']|["']$/g, '');
  const hex = (cleaned.startsWith('0x') ? cleaned : `0x${cleaned}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('Enter a valid 64-character hex private key.');
  }
  const acct = privateKeyToAccount(hex);
  const existing = session.accounts.find((a) => a.address.toLowerCase() === acct.address.toLowerCase());
  if (existing) {
    return { session, addedId: existing.id };
  }

  const newEntry = {
    id: `imported-${Date.now()}`,
    label: label.trim() || 'Imported Key',
    role: 'Imported' as const,
    privateKey: hex,
  };
  const nextExtra = [...session.extraKeys, newEntry];
  const accounts = deriveHdAccounts(session.mnemonic, session.meta.derivedCount, nextExtra);
  const { ivB64, ciphertextB64 } = await encryptPayload(session.aesKey, {
    mnemonic: session.mnemonic,
    extraKeys: nextExtra,
  });

  const nextMeta: StoredPasskeyVault = {
    ...session.meta,
    ivB64,
    ciphertextB64,
    publicAccounts: toPublicMetas(accounts),
  };

  window.localStorage.setItem(PASSKEY_STORAGE_KEY, JSON.stringify(nextMeta));
  return {
    session: { ...session, meta: nextMeta, accounts, extraKeys: nextExtra },
    addedId: newEntry.id,
  };
}

export function serializeEncryptedVaultBackup(stored: StoredPasskeyVault): string {
  return JSON.stringify(
    {
      format: 'krestguard-encrypted-passkey-vault-v2',
      note: 'AES-256-GCM ciphertext only — safe encrypted backup. Requires your KrestGuard Passkey/Passcode to decrypt.',
      vault: stored,
    },
    null,
    2,
  );
}
