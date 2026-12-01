import { Cormorant_Garamond, Inter } from 'next/font/google';
import './globals.css';

const serif = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-serif',
});
const sans = Inter({ subsets: ['latin'], variable: '--font-sans' });

export const metadata = {
  title: 'Basil & Brass Events',
  description: 'RSVPs and headcounts, handled with care.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <header className="site-header">
          <a href="/" className="brand">
            Basil <span>&amp;</span> Brass Events
          </a>
          <span className="nav-label">RSVP &amp; Headcount</span>
        </header>
        <main>{children}</main>
        <footer className="site-footer label-caps">Basil &amp; Brass Events · Pune</footer>
      </body>
    </html>
  );
}
