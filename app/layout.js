import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import NavBar from './components/NavBar';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata = {
  title: 'Prowider — Lead Generation & Automatic Distribution System',
  description:
    'Transactional lead generation, fair round-robin distribution, HMAC webhook subscriptions, and real-time provider dashboard.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body className="bg-zinc-50 text-zinc-900 antialiased font-sans">
        <NavBar />
        {children}
      </body>
    </html>
  );
}
