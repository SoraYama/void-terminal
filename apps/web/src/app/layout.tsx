import type { Metadata, Viewport } from 'next';
import './globals.css';
import './archive-font.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f4ed' },
    { media: '(prefers-color-scheme: dark)', color: '#202e3e' },
  ],
};

export const metadata: Metadata = {
  title: 'void-terminal · 虚空终端',
  description: '循着原文，读懂故事与世界。非官方原神知识站。',
  applicationName: '虚空终端',
  appleWebApp: {
    capable: true,
    title: '虚空终端',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: {
    telephone: false,
  },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
