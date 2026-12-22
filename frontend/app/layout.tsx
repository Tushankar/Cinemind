import type { Metadata, Viewport } from 'next';
import { Schibsted_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { Providers } from './providers';
import './globals.css';

const grotesk = Schibsted_Grotesk({ subsets: ['latin', 'latin-ext'], variable: '--font-grotesk', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'CineMind', template: '%s | CineMind' },
  description: 'Films and series from every country, chosen for your taste.',
  applicationName: 'CineMind',
  appleWebApp: { capable: true, title: 'CineMind', statusBarStyle: 'black-translucent' },
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/icons/icon-192.png', sizes: '192x192' }, { url: '/icons/icon-512.png', sizes: '512x512' }], apple: '/icons/apple-touch-icon.png' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#0a0e16', viewportFit: 'cover', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" data-arc-density="comfortable" className={grotesk.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
