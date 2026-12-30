# KrestGuard — Verified Nym Mixnet Routing Report (BNB Smart Chain Testnet)

- **Generated:** 2026-12-30T21:46:43.115Z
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

## Part 1 — Outbound Flow Inventory

| Flow | Destination | Route | Purpose & Clearnet Exception |
| :--- | :--- | :--- | :--- |
| BNB Chain JSON-RPC (Balances, BEP-20, Gas, Raw Tx Broadcast) | `https://bsc-testnet-dataseed.bnbchain.org` | **MIXNET** | All wallet queries and signed transaction broadcasts routed over 5-hop Nym Sphinx mixnet |
| Source IP Verification (Mixnet Path) | `https://api.ipify.org` | **MIXNET** | Confirms exit traffic leaves from a Nym IPR exit gateway |
| Nym Network Topology & IPR Exit Discovery | `https://validator.nymtech.net` | `CLEARNET (Disclosed)` | Fetches active Nym mixnet topology and exit gateway list — *Required Nym bootstrap flow before mixnet packets can be constructed* |
| Nym Entry Gateway WebSocket | `wss://<entry-gateway>:9001` | `CLEARNET (Disclosed)` | Carries encrypted Sphinx packets into the Nym mixnet — *Required entry gateway transport; gateway sees client IP but not RPC destinations* |
| Direct Clearnet Baseline (Audit Harness Only) | `https://api.ipify.org & https://bsc-testnet-dataseed.bnbchain.org` | `CLEARNET (Disclosed)` | Explicitly triggered only inside the Routing Report verifier to measure clearnet vs. mixnet delta — *Required by Nym Routing Report spec for IP & latency comparison; omitted from normal wallet CSP* |

## Part 2 — Source IP Comparison (Echo Service)

- **Echo Service:** `https://api.ipify.org`
- **Mixnet Exit IP:** `176.124.32.187` (9783 ms)
- **Direct Clearnet IP (Redacted per RFC 5737):** `203.0.113.151 (redacted)` (560 ms)
- **Source IPs Differ:** **YES (PASS)**

## Part 3 — Bypass Detection & Fail-Closed Prevention

| Mechanism | Target | Result | Evidence |
| :--- | :--- | :--- | :--- |
| Node.js net.client.socket diagnostics channel | `bsc-testnet-dataseed.bnbchain.org` | **PASS** | `0 direct TCP sockets opened to bsc-testnet-dataseed.bnbchain.org across all mixnet RPC flows` |
| KrestGuard Transport Fail-Closed Kill-Switch | `https://bsc-testnet-dataseed.bnbchain.org (eth_blockNumber)` | **PASS** | `An unknown RPC error occurred. Details: KRESTGUARD_FAIL_CLOSED: Kill-switch active — blocked eth_blockNumber (zero clearnet fallback) Version: viem@2.58.16` |

## Part 4 — Latency Comparison Across 4 Real BNB Chain Flows

| Flow | JSON-RPC Method | Mixnet (ms) | Direct (ms) | Overhead (ms) | Output |
| :--- | :--- | ---: | ---: | ---: | :--- |
| Native tBNB Balance Check | `eth_getBalance` | 815 | 1435 | -620 | `0.0291 tBNB` |
| BEP-20 Token Read (USDCMock) | `eth_call (balanceOf+symbol+decimals)` | 2820 | 1161 | +1659 | `0 USDCMock` |
| Gas Estimation (tBNB Transfer) | `eth_estimateGas` | 1082 | 440 | +642 | `21000 gas` |
| Chain Head Query | `eth_blockNumber` | 669 | 402 | +267 | `block #151567563` |
