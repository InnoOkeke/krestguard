import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'KrestGuard — Private BNB Chain Infrastructure over Nym Mixnet',
  description:
    'Fail-closed BNB Chain privacy-routing transport, local RPC proxy, Private BNB Wallet, and verifiable Nym mixnet Routing Report.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="obsidian-canvas text-[#f5f5f7] antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
