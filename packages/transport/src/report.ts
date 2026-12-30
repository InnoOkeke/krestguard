import { type RoutingReportData } from './types';

/**
 * Redacts a user's real clearnet IP address to an RFC 5737 documentation IP
 * (`203.0.113.x`) before sharing or exporting a public Routing Report,
 * following Nym's official Routing Report recommendation.
 */
export function redactClearnetIp(ip: string): string {
  const trimmed = ip.trim();
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(trimmed)) {
    const parts = trimmed.split('.');
    const last = Number(parts[3]) % 250;
    return `203.0.113.${last} (redacted)`;
  }
  if (trimmed.includes(':')) {
    return '2001:db8::1 (redacted)';
  }
  return '203.0.113.7 (redacted)';
}

/**
 * Serializes a structured KrestGuard RoutingReportData into a clean,
 * reviewer-ready Markdown document covering all four parts required by Nym.
 */
export function serializeRoutingReportMarkdown(report: RoutingReportData): string {
  const lines: string[] = [];

  lines.push(`# KrestGuard — Nym Mixnet Routing Report`);
  lines.push('');
  lines.push(`- **Generated:** ${report.generatedAt}`);
  lines.push(`- **Runtime:** ${report.environment === 'browser' ? 'Browser (WebWorker + smolmix-wasm + Strict CSP)' : 'Node.js 22+ (smolmix-wasm + net.client.socket Diagnostics)'}`);
  lines.push(`- **Network:** ${report.chainName} (Chain ID \`${report.chainId}\`)`);
  lines.push(`- **BNB RPC Endpoint:** \`${report.rpcEndpoint}\``);
  lines.push('');

  lines.push('## Honest Threat Model & Scope');
  lines.push('');
  lines.push('| Dimension | Status | Explanation |');
  lines.push('| :--- | :--- | :--- |');
  lines.push('| **User IP vs. BSC RPC Provider** | Protected | Routed via 5-hop Nym Sphinx mixnet; RPC sees Nym IPR exit IP, not user IP |');
  lines.push('| **RPC Payload Confidentiality** | Protected | End-to-end TLS (`rustls` inside `smolmix-wasm`) terminates at destination RPC |');
  lines.push('| **Direct Clearnet RPC Fallback** | Blocked (Fail-Closed) | Omitted from browser CSP `connect-src`, guarded by `LeakGuard` & transport kill-switch |');
  lines.push('| **Multi-Wallet Burst Correlation** | Reduced | Optional randomized timing jitter staggers queries across wallets |');
  lines.push('| **Nym Bootstrap & Entry Gateway** | Disclosed Clearnet Exception | Required by Nym mixnet topology discovery (`validator.nymtech.net`) & entry gateway `wss://` |');
  lines.push('| **On-Chain Addresses & Amounts** | Public on BNB Chain | Standard EVM ledger visibility (on-chain privacy is out of scope for Nym network-privacy track) |');
  lines.push('');

  lines.push('## Part 1 — Outbound Flow Inventory');
  lines.push('');
  lines.push('| Flow | Destination | Route | Purpose / Clearnet Exception Reason |');
  lines.push('| :--- | :--- | :--- | :--- |');
  for (const f of report.outboundFlows) {
    const routeBadge = f.route === 'mixnet' ? '**MIXNET**' : '`CLEARNET (Disclosed)`';
    const note = f.exceptionReason ? `${f.purpose} — *Exception: ${f.exceptionReason}*` : f.purpose;
    lines.push(`| ${f.flow} | \`${f.destination}\` | ${routeBadge} | ${note} |`);
  }
  lines.push('');

  lines.push('## Part 2 — Source IP Comparison (Echo Service)');
  lines.push('');
  if (report.ipComparison) {
    const ip = report.ipComparison;
    lines.push(`- **Echo Service:** \`${ip.echoService}\``);
    lines.push(`- **Observed IP via Nym Mixnet:** \`${ip.mixnetIp}\` (${ip.mixnetLatencyMs} ms)`);
    lines.push(`- **Observed Direct Clearnet IP:** \`${ip.directIpRedacted}\` (${ip.directLatencyMs} ms)`);
    lines.push(`- **Source IPs Differ:** **${ip.ipsDiffer ? 'YES (PASS)' : 'NO (FAIL)'}**`);
  } else {
    lines.push('_Source IP check has not been executed yet._');
  }
  lines.push('');

  lines.push('## Part 3 — Bypass Detection & Fail-Closed Prevention');
  lines.push('');
  if (report.bypassChecks.length > 0) {
    lines.push('| Check Mechanism | Attempted Target | Blocked / Zero Bypass | Evidence |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const b of report.bypassChecks) {
      lines.push(
        `| ${b.mechanism} | \`${b.attemptedTarget}\` | **${b.blocked ? 'PASS' : 'FAIL'}** | \`${b.observedError.replace(/\s+/g, ' ').replace(/\|/g, '/').trim()}\` |`,
      );
    }
  } else {
    lines.push('_Bypass checks have not been executed yet._');
  }
  lines.push('');

  lines.push('## Part 4 — Latency Comparison (Real BNB Chain Flows)');
  lines.push('');
  if (report.latencyBenchmarks.length > 0) {
    lines.push('| BNB Chain Flow | JSON-RPC Method | Mixnet (ms) | Direct Baseline (ms) | Overhead (ms) | Result |');
    lines.push('| :--- | :--- | ---: | ---: | ---: | :--- |');
    for (const l of report.latencyBenchmarks) {
      lines.push(
        `| ${l.flowName} | \`${l.rpcMethod}\` | ${l.mixnetMs} | ${l.directMs ?? 'N/A'} | ${l.overheadMs !== null ? `+${l.overheadMs}` : 'N/A'} | ${l.ok ? 'PASS' : 'FAIL'}${l.sampleOutput ? ` (\`${l.sampleOutput}\`)` : ''} |`,
      );
    }
  } else {
    lines.push('_Latency benchmarks have not been executed yet._');
  }
  lines.push('');

  if (report.liveTxProof) {
    lines.push('## Verified End-to-End BNB Chain Transaction Broadcast via Nym Mixnet');
    lines.push('');
    lines.push(`- **Transaction Hash:** [\`${report.liveTxProof.txHash}\`](${report.liveTxProof.explorerUrl})`);
    lines.push(`- **From:** \`${report.liveTxProof.from}\``);
    lines.push(`- **To:** \`${report.liveTxProof.to}\``);
    lines.push(`- **Value:** ${report.liveTxProof.valueBnb} tBNB`);
    lines.push(`- **Confirmed Block:** ${report.liveTxProof.blockNumber}`);
    lines.push('');
  }

  return lines.join('\n');
}
