# KrestGuard — Fail-Closed BNB Chain Network-Privacy Infrastructure over Nym Mixnet

**Live Production App:** [https://krestguard.vercel.app](https://krestguard.vercel.app)  
**Track:** BNB Chain Privacy Hackathon — **Nym Network Privacy for Wallets, Apps and Agents**  
**Network:** BNB Smart Chain Testnet (Chain ID `97`, full read/write) & BSC Mainnet (Chain ID `56`, read-only)

> **Hide your IP address and network metadata from every BNB Chain RPC — across browsers, existing wallets (Rabby / MetaMask), dApps, and onchain AI agents — with hard fail-closed enforcement and zero silent clearnet fallback.**

---

## The Problem

Every time a standard BNB Chain wallet, dApp, or AI agent checks a balance (`eth_getBalance`), reads a BEP-20 contract (`eth_call`), estimates gas (`eth_estimateGas`), or broadcasts a signed transaction (`eth_sendRawTransaction`), the JSON-RPC provider sees **your real IP address right alongside your wallet address**. Worse, querying multiple accounts from one browser fires simultaneous bursts that permanently link your Main, Trading, and Burner wallets together at the network layer.

---

## What KrestGuard Delivers

Rather than building a single-purpose demo page, **KrestGuard** ships a complete **3-layer reusable privacy-routing stack** for BNB Chain powered by the **Nym 5-hop Sphinx mixnet** (`@nymproject/mix-fetch@3.1.2` / `smolmix-wasm`):

1. **`@krestguard/transport` (`packages/transport/`) — Reusable `viem` Privacy Layer**
   - Drop-in fail-closed `viem` custom transport routing 100% of BNB Chain JSON-RPC calls strictly through Nym `mixFetch`.
   - **Automatic fail-closed multi-RPC failover strictly over Nym:** rotates across port-443 BNB Chain RPC endpoints (`bsc-testnet-dataseed.bnbchain.org` → `bsc-testnet-rpc.publicnode.com` → `bsc-testnet.drpc.org`) on timeout or HTTP `403`/`429`/`5xx`, remembering the fastest healthy endpoint — **never** falling back to clearnet.
   - **Runtime `LeakGuard`:** intercepts `window.fetch` and `XMLHttpRequest` to hard-block any accidental clearnet request to routed BSC RPC hosts.
   - **Anti-Correlation Timing Jitter:** optional randomized delay (`220–780 ms`) breaking cross-wallet simultaneous burst correlation.
   - **RFC 5737 Routing Report Serializer:** exports verifiable Markdown & JSON reports with clearnet IPs auto-redacted to `203.0.113.x`.

2. **Shield Your Existing Wallet Hub + Local Privacy Bridge (`web/src/components/ShieldWalletHub.tsx` + `cli/proxy.mjs`) — For Rabby, MetaMask, OKX, Foundry & AI Agents**
   - **Don't switch wallets:** Keep your existing seed phrase, assets, and hardware wallet in **Rabby, MetaMask, or OKX Wallet**.
   - **1-Click Launchers + Zero Manual RPC Typing:** Downloadable Windows (`.bat`) and macOS/Linux (`.command`) launchers start the local Nym bridge (`http://127.0.0.1:8549`), which auto-connects to the web cockpit (`Access-Control-Allow-Private-Network: true`). **EIP-6963** discovers your installed wallets and **EIP-3085 (`wallet_addEthereumChain`)** configures the Nym-protected BNB network in one click.
   - **Live Wallet-to-Nym Traffic Cockpit & Remote Kill-Switch:** Watch every Rabby/MetaMask/OKX RPC call flow live across the 5-hop Sphinx visualizer, switch BSC Testnet/Mainnet live (`POST /chain`), toggle the Bridge Kill-Switch remotely (`POST /kill-switch` → HTTP `503` `-32099`), and continuously audit `net.client.socket` to verify **`0` direct clearnet RPC sockets**.

3. **WebAuthn Passkey BNB Wallet & Live Routing Report Studio (`web/`)**
   - **Biometric Passkey Onboarding (Zero Auth Servers):** Create or restore a standard **12-word BIP-39 HD BNB wallet** encrypted locally at rest with **AES-256-GCM** behind **FaceID, TouchID, or Windows Hello** (WebAuthn PRF hardware key derivation + PBKDF2 310k-iteration pairing fallback). Plaintext keys never touch `localStorage`, locking zeroes RAM immediately, and revealing the 12-word phrase requires biometric re-verification.
   - **Strict Browser CSP Boundary (`web/next.config.ts`):** All BSC RPC hosts are physically excluded from HTTP `Content-Security-Policy` `connect-src`. Even if application code had a bug, the browser engine physically blocks clearnet RPC leakage.
   - **Full BNB Chain Operations:** Native `tBNB` + BEP-20 reads/transfers, gas estimation, deterministic HD burner derivation, anti-correlation timing jitter, and offline **EIP-712** typed-data signing — all routed strictly over Nym.
   - **Proactive Tunnel Health Monitor:** Polls `smolmix-wasm` state to detect decentralized exit drops (`ExitSilent`) and offers 1-click **Rotate Exit** / **Reconnect Fresh Nym Exit** while remaining fail-closed.
   - **Interactive 4-Part Verifiable Routing Report:** One-click live audit covering Outbound Flow Inventory, Echo IP Comparison, Live CSP/LeakGuard & Kill-Switch Bypass Proofs, and 4 real BNB Chain latency benchmarks — with instant `.md` and `.json` export.
   - **Zero External Asset Leaks:** System typography and inline SVGs bundled locally — zero Google Fonts CDN requests, zero analytics, zero third-party trackers.

---

## Honest Threat Model

KrestGuard does **not** claim "zero metadata" or absolute anonymity. Following Nym's documentation, every protection and limitation is explicitly disclosed:

| Dimension | Status | Explanation |
| :--- | :--- | :--- |
| **User IP vs. BSC RPC Provider** | **Protected** | Routed through Nym's 5-hop Sphinx mixnet; the RPC sees a Nym IPR exit IP, not your origin IP |
| **RPC Request Contents** | **Protected** | End-to-end TLS (`rustls` inside `smolmix-wasm`) terminates directly at the destination BSC RPC |
| **Direct Clearnet RPC Fallback** | **Blocked (Fail-Closed)** | BSC RPC hosts are omitted from HTTP CSP `connect-src` and blocked by `LeakGuard` + transport Kill-Switch |
| **Multi-Wallet Burst Correlation** | **Reduced** | Optional randomized jitter (`220–780 ms`) staggers multi-wallet queries |
| **Nym Bootstrap & Entry Gateway** | **Disclosed Clearnet Exception** | 0-hop bootstrap (`validator.nymtech.net`, `nymapi.nymtech.net`) & 1st-hop entry gateway (`wss://<entry>:9001`); gateway sees client IP but never RPC destinations or TLS payloads |
| **Echo IP Direct Baseline** | **Disclosed Clearnet Exception (User-Triggered)** | 0-hop baseline only invoked when the user explicitly runs Echo IP comparison; auto-redacted to `203.0.113.x` |
| **Local Privacy Bridge (`127.0.0.1:8549`)** | **Localhost Loopback Only** | Web cockpit ↔ local bridge never leaves the user's machine; outbound BSC RPC leaves the bridge over the 5-hop Nym mixnet |
| **On-Chain Addresses & Amounts** | **Public on BNB Chain** | Standard EVM ledger visibility (on-chain address privacy is outside Nym's network-privacy scope) |

### 5-Hop Nym Sphinx Routing Scope (`@nymproject/mix-tunnel@0.3.7`)
- **Traverses all 5 Nym hops** (`Entry Gateway → Mix Layer 1 → Mix Layer 2 → Mix Layer 3 → Exit IPR`, with default `disablePoissonTraffic: false` and `disableCoverTraffic: false`): all `mixFetch` HTTPS calls to BNB Chain RPCs, Mixnet Echo IP verification, and internal `mixDNS` lookups.
- **Does NOT traverse 5 hops (explicitly documented):** 0-hop topology bootstrap (`validator.nymtech.net` / `nymapi.nymtech.net`), 1st-hop entry gateway WebSocket (`wss://<entry>:9001`), user-triggered direct Echo IP baseline, and optional `127.0.0.1:8549` localhost loopback.

---

## Repository Structure

```text
krestguard/
├── packages/transport/          # Reusable @krestguard/transport viem layer + LeakGuard + Report serializer
│   └── src/
│       ├── transport.ts         # Fail-closed createKrestGuardTransport() with multi-RPC Nym failover & jitter
│       ├── leakGuard.ts         # Browser window.fetch + XMLHttpRequest fail-closed guard
│       ├── report.ts            # 4-part Routing Report Markdown/JSON serializer (RFC 5737 IP redaction)
│       └── types.ts
├── cli/
│   ├── proxy.mjs                # Local BNB Privacy RPC Proxy (127.0.0.1:8549 -> Nym Mixnet) + socket audit
│   ├── test-proxy.mjs           # End-to-end automated proxy & Kill-Switch verifier
│   └── generate-report.mjs      # Reproducible Node.js verifier -> generates ROUTING_REPORT.md & JSON
├── web/                         # Next.js 15 Flagship Private BNB Wallet + Live Routing Report Studio
│   ├── next.config.ts           # Strict Content-Security-Policy (BSC RPC hosts physically omitted)
│   └── src/
│       ├── app/page.tsx         # KrestGuard Studio (Private Wallet / Routing Report / SDK & RPC Proxy)
│       ├── components/          # MixnetVisualizer, WalletVault, RoutingReportPanel, InfraShowcase
│       └── lib/                 # krestguardClient.ts, bnbTokens.ts
├── ROUTING_REPORT.md            # Live verified Nym Routing Report (generated by `npm run report`)
└── routing-report.json          # Machine-readable audit telemetry
```

---

## Quickstart

### 1. Try the Live Web App (No Setup Required)
Open **[https://krestguard.vercel.app](https://krestguard.vercel.app)**, click **Connect Nym Mixnet**, then explore **Private Wallet**, **Routing Report → Run Complete Live Audit**, and **SDK & RPC Proxy**.

### 2. Run the Automated Routing Report Verifier (Node.js 22+)
```bash
npm --prefix cli install
npm run report
```
Verifies live Nym mixnet bootstrap, Echo IP comparison (with RFC 5737 redaction), `net.client.socket` zero-bypass socket audit, fail-closed Kill-Switch blocking, and 4 real BNB Smart Chain Testnet flows (including a live signed `eth_sendRawTransaction` broadcast over Nym when `KRESTGUARD_PRIVATE_KEY` is provided).

### 3. Run the Local BNB Privacy RPC Proxy (Rabby, MetaMask, Foundry, Hardhat, AI Agents)
```bash
npm run proxy
# Listening at http://127.0.0.1:8549 (BSC Testnet, Chain ID 97)
# Or for BSC Mainnet (Chain ID 56):
npm run proxy:mainnet
```
Add `http://127.0.0.1:8549` as your custom BSC Testnet RPC in **Rabby** or **MetaMask**, or test via CLI:
```bash
curl -s -X POST http://127.0.0.1:8549 \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
```
Inspect live health & zero-bypass socket telemetry at `http://127.0.0.1:8549/health`, or run the full automated proxy E2E test:
```bash
npm run test:proxy
```

### 4. Run the Web App Locally
```bash
npm --prefix web install
npm run dev
```
Open `http://localhost:3001`.

---

## Using `@krestguard/transport` in Any BNB Chain App or AI Agent

```ts
import { createPublicClient } from 'viem';
import { bscTestnet } from 'viem/chains';
import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';
import { createKrestGuardTransport, installLeakGuard } from '@krestguard/transport';

installLeakGuard({
  routedHosts: [
    'bsc-testnet-dataseed.bnbchain.org',
    'bsc-testnet-rpc.publicnode.com',
    'bsc-testnet.drpc.org',
  ],
  failClosed: true,
});

await setupMixTunnel();

const client = createPublicClient({
  chain: bscTestnet,
  transport: createKrestGuardTransport({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org',
    fallbackRpcUrls: [
      'https://bsc-testnet-rpc.publicnode.com',
      'https://bsc-testnet.drpc.org',
    ],
    mixFetchFn: mixFetch,
    isTunnelReady: () => true,
    getJitterRangeMs: () => [220, 780],
  }),
});

const blockNumber = await client.getBlockNumber(); // 100% routed via Nym, fail-closed
```

---

## Verified Live Routing Report Evidence (BSC Testnet, Chain ID 97)

- **Echo IP Proof (`https://api.ipify.org`):**
  - CLI Node.js Verifier (`bsc-testnet-dataseed.bnbchain.org`): Mixnet Exit IP `5.188.183.174` vs. redacted Clearnet IP `203.0.113.151` (**PASS — IPs Differ**)
  - Live Browser Production App (`krestguard.vercel.app`): Mixnet Exit IP `142.91.109.111` vs. redacted Clearnet IP `203.0.113.151` (**PASS — IPs Differ**)
- **Browser Network Boundary Verification (`https://krestguard.vercel.app`):** HTTP `200`, `Content-Security-Policy` active, all BSC RPC hosts physically excluded from `connect-src`.
- **Node.js Socket Audit (`net.client.socket`):** **`0` direct TCP sockets** opened to `bsc-testnet-dataseed.bnbchain.org` across all mixnet RPC flows (**PASS**).
- **Fail-Closed Bypass & Kill-Switch Proofs:** Both direct `window.fetch` (blocked by CSP + `LeakGuard`) and transport Kill-Switch (`KRESTGUARD_FAIL_CLOSED` / Proxy HTTP `503` `-32099`) hard-block with zero clearnet fallback (**PASS**).
- **4 Real BNB Chain Testnet Flows Benchmarked (Warm TLS, Apples-to-Apples on `bsc-testnet-dataseed.bnbchain.org`):**
  - `eth_getBalance`: **1,168 ms** via Nym vs. **384 ms** direct (+784 ms)
  - `eth_call` (`USDCMock` BEP-20 `balanceOf + symbol + decimals`): **6,295 ms** via Nym vs. **1,399 ms** direct (+4,896 ms)
  - `eth_estimateGas`: **1,168 ms** via Nym vs. **398 ms** direct (+770 ms)
  - `eth_blockNumber`: **1,092 ms** via Nym vs. **377 ms** direct (+715 ms)
- **Local Privacy RPC Proxy E2E (`npm run test:proxy`):** Verified live (Exit IP `138.226.252.50`, `Access-Control-Allow-Private-Network: true`, `eth_chainId` `0x61`, `eth_blockNumber` `#151559877` in `788 ms` via `bsc-testnet-dataseed.bnbchain.org`, Kill-Switch `503` `-32099`, `0` direct RPC bypass sockets) and verified working with **Rabby Wallet** & **MetaMask** on BSC Testnet.
- **Verified Live Existing-Wallet Transaction Broadcast via Nym:** Signed in **MetaMask** and broadcast through KrestGuard's Local Privacy Bridge (`127.0.0.1:8549` → Nym 5-hop mixnet → BSC Testnet) — [`0xe00508c24f5f61ee7cb74ffddb90e0177de5864ccf6090c9bb896db5da6c84d6`](https://testnet.bscscan.com/tx/0xe00508c24f5f61ee7cb74ffddb90e0177de5864ccf6090c9bb896db5da6c84d6) (`0.0001 tBNB`, confirmed in block `#151658857`, `21,000` gas, status `Success`).

Full reproducible report: [ROUTING_REPORT.md](./ROUTING_REPORT.md) and [routing-report.json](./routing-report.json).

---

## License

MIT
