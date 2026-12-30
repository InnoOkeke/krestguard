import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * Strict Content-Security-Policy (Defense-in-Depth per Nym browser-routing docs):
 *
 * Notice what is INTENTIONALLY OMITTED from `connect-src`:
 *   - bsc-testnet-rpc.publicnode.com
 *   - bsc-rpc.publicnode.com
 *   - data-seed-prebsc-1-s1.bnbchain.org
 *   - bsc-dataseed.bnbchain.org
 *
 * Any direct browser fetch/XHR to a BNB Chain RPC host is physically blocked by
 * the browser's CSP engine, while `@nymproject/mix-fetch` tunnels inside
 * `smolmix-wasm` over `wss:` to Nym's entry gateway!
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' wss: https://validator.nymtech.net https://nymapi.nymtech.net https://api.ipify.org https://icanhazip.com https://checkip.amazonaws.com http://127.0.0.1:8549",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  webpack(config) {
    config.resolve.modules = [
      path.resolve(process.cwd(), 'node_modules'),
      ...(config.resolve.modules || ['node_modules']),
    ];
    return config;
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'geolocation=(), camera=(), microphone=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
