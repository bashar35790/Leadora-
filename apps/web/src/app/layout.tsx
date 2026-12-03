import type { Metadata } from 'next';
import { Noto_Sans_Bengali, Plus_Jakarta_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { QueryProvider } from '@/providers/query-provider';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const notoSansBengali = Noto_Sans_Bengali({
  subsets: ['bengali'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-bengali',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'DokanMela | AI Lead Scoring & Discovery Dashboard',
  description:
    'AI-powered B2B lead discovery and qualification dashboard for Bangladeshi SMEs.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${plusJakartaSans.variable} ${notoSansBengali.variable}`}
    >
      <body className="min-h-screen bg-surface-sidebar font-sans text-foreground antialiased selection:bg-primary selection:text-primary-foreground">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
