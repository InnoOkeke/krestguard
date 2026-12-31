# KrestGuard — Verified Nym Mixnet Routing Report (BNB Smart Chain Testnet)

- **Generated:** 2026-12-31T09:12:40.112Z
- **Runtime:** Node.js v22.17.1 (`@nymproject/mix-fetch@3.1.2` / `smolmix-wasm`)
- **Network:** BNB Smart Chain Testnet (Chain ID `97`)
- **RPC Target:** `https://bsc-testnet-dataseed.bnbchain.org`

## Honest Threat Model

| Dimension | Status | Notes |
| :--- | :--- | :--- |
| **User IP vs. BSC RPC Provider** | Protected | Routed through 5-hop Nym Sphinx mixnet; RPC sees Nym exit IP |
| **RPC Payload Confidentiality** | Protected | End-to-end TLS (`rustls` inside WASM) terminates at BSC RPC |
| **Clearnet RPC Fallback** | Blocked (Fail-Closed) | Zero fallback in `@krestguard/transport`; browser CSP omits BSC RPC hosts |
| **Nym Bootstrap & Entry Gateway** | Disclosed Clearnet Exception | Required for topology discovery & encrypted Sphinx gateway transport |
| **On-Chain Addresses & Amounts** | Public on BNB Chain | Standard EVM ledger visibility (outside Nym network-privacy scope) |

## 5-Hop Nym Sphinx Routing Scope & Exceptions

- **Active SDK Configuration:** `@nymproject/mix-fetch@3.1.2` / `@nymproject/mix-tunnel@0.3.7` (`smolmix-wasm`) with default `disablePoissonTraffic: false` and `disableCoverTraffic: false`.
- **Connections traversing all 5 Nym hops (`Entry Gateway -> Mix Layer 1 -> Mix Layer 2 -> Mix Layer 3 -> Exit IPR`):**
  - All `mixFetch` HTTPS requests to BNB Chain JSON-RPC endpoints (`bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet-rpc.publicnode.com`, `bsc-testnet.drpc.org`), Mixnet Echo IP verification (`api.ipify.org`), and internal `mixDNS` lookups inside the tunnel.
- **Documented Exceptions (do NOT traverse 5 hops):**
  - `https://validator.nymtech.net` & `https://nymapi.nymtech.net` — **0 hops (clearnet bootstrap)** to fetch mixnet topology & IPR directory.
  - `wss://<entry-gateway>:9001` — **1st hop ingress (clearnet WebSocket)** carrying Sphinx-encrypted packets into the mixnet.
  - Direct `api.ipify.org` & direct BSC baseline (audit harness only) — **0 hops (explicit clearnet baseline)** required for IP & latency comparison; direct BSC RPC is physically blocked in the browser app via HTTP CSP.
  - Optional `http://127.0.0.1:8549` (web cockpit <-> local bridge) — **localhost loopback only**, never leaves the user machine.

## Part 1 — Outbound Flow Inventory

| Flow | Destination | Route | Purpose & Clearnet Exception |
| :--- | :--- | :--- | :--- |
| BNB Chain JSON-RPC (Balances, BEP-20, Gas, Raw Tx Broadcast) | `https://bsc-testnet-dataseed.bnbchain.org` | **MIXNET** | All wallet queries and signed transaction broadcasts routed over 5-hop Nym Sphinx mixnet |
| Source IP Verification (Mixnet Path) | `https://api.ipify.org` | **MIXNET** | Confirms exit traffic leaves from a Nym IPR exit gateway |
| Nym Network Topology & IPR Exit Discovery | `https://validator.nymtech.net & https://nymapi.nymtech.net` | `CLEARNET (Disclosed)` | Fetches active Nym mixnet topology and exit gateway list — *0-hop clearnet bootstrap required before Sphinx packets can be constructed* |
| Nym Entry Gateway WebSocket | `wss://<entry-gateway>:9001` | `CLEARNET (Disclosed)` | Carries encrypted Sphinx packets into the Nym mixnet — *Required entry gateway transport; gateway sees client IP but not RPC destinations* |
| Direct Clearnet Baseline (Audit Harness Only) | `https://api.ipify.org & https://bsc-testnet-dataseed.bnbchain.org` | `CLEARNET (Disclosed)` | Explicitly triggered only inside the Routing Report verifier to measure clearnet vs. mixnet delta — *Required by Nym Routing Report spec for IP & latency comparison; omitted from normal wallet CSP* |

## Part 2 — Source IP Comparison (Echo Service)

- **Echo Service:** `https://api.ipify.org`
- **Mixnet Exit IP:** `5.188.183.174` (11060 ms)
- **Direct Clearnet IP (Redacted per RFC 5737):** `203.0.113.151 (redacted)` (476 ms)
- **Source IPs Differ:** **YES (PASS)**

## Part 3 — Bypass Detection & Fail-Closed Prevention

| Mechanism | Target | Result | Evidence |
| :--- | :--- | :--- | :--- |
| Node.js net.client.socket diagnostics channel | `bsc-testnet-dataseed.bnbchain.org` | **PASS** | `0 direct TCP sockets opened to bsc-testnet-dataseed.bnbchain.org across all mixnet RPC flows` |
| KrestGuard Transport Fail-Closed Kill-Switch | `https://bsc-testnet-dataseed.bnbchain.org (eth_blockNumber)` | **PASS** | `An unknown RPC error occurred. Details: KRESTGUARD_FAIL_CLOSED: Kill-switch active — blocked eth_blockNumber (zero clearnet fallback) Version: viem@2.58.16` |

## Part 4 — Latency Comparison Across 4 Real BNB Chain Flows (Warm TLS, Apples-to-Apples)

| Flow | JSON-RPC Method | Mixnet (ms) | Direct (ms) | Overhead (ms) | Output |
| :--- | :--- | ---: | ---: | ---: | :--- |
| Native tBNB Balance Check | `eth_getBalance` | 1168 | 384 | +784 | `0.0291 tBNB` |
| BEP-20 Token Read (USDCMock) | `eth_call (balanceOf+symbol+decimals)` | 6295 | 1399 | +4896 | `0 USDCMock` |
| Gas Estimation (tBNB Transfer) | `eth_estimateGas` | 1168 | 398 | +770 | `21000 gas` |
| Chain Head Query | `eth_blockNumber` | 1092 | 377 | +715 | `block #151658833` |

## Part 5 — Verified Live BNB Smart Chain Transaction Broadcast Over Nym Mixnet

- **Wallet Flow:** MetaMask → KrestGuard Local Privacy Bridge (`http://127.0.0.1:8549`) → Nym 5-Hop Sphinx Mixnet → BSC Testnet (`Chain ID 97`)
- **Tx Hash:** [`0xe00508c24f5f61ee7cb74ffddb90e0177de5864ccf6090c9bb896db5da6c84d6`](https://testnet.bscscan.com/tx/0xe00508c24f5f61ee7cb74ffddb90e0177de5864ccf6090c9bb896db5da6c84d6)
- **From / To:** `0x9fa9c08bb83cf70774fd38ee638ad98d4b6cbdcf`
- **Value:** `0.0001 tBNB` (`21,000` gas)
- **Confirmed Block:** `#151658857` (**Status:** `0x1` Success)
