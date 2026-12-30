import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'KrestGuard — Private BNB Chain Passkey Wallet & Nym Mixnet Bridge',
  description:
    'Shield Rabby, MetaMask, OKX, or a biometric WebAuthn Passkey Wallet on BNB Chain through the 5-hop Nym Sphinx mixnet with fail-closed CSP enforcement and a live verifiable Routing Report.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="obsidian-canvas text-[#f5f5f7] antialiased selection:bg-[#0a84ff]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
