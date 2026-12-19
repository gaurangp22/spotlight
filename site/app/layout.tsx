import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';

const inter = localFont({ src: './inter.woff2', weight: '100 900', display: 'swap' });
const title = 'Riffs — How well do your friends know your music?';
const description = 'Rank five songs, challenge your friends and compare music taste. Play a round in your browser without an account.';
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3005'),
  title, description,
  openGraph: { title, description, type: 'website', images: [{ url: '/share.jpg', width: 1200, height: 630, alt: 'A lime record on the Riffs turntable' }] },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = { themeColor: '#050505', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // The `js` class turns on scroll reveals only when script runs, so the page never stays hidden.
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} /></head><body className={inter.className}>{children}</body></html>;
}
