import './globals.css';

import type { Metadata } from 'next';
import { Archivo, Atkinson_Hyperlegible, Doto } from 'next/font/google';
import type { ReactNode } from 'react';

const archivo = Archivo({
  subsets: ['latin'],
  axes: ['wdth'],
  variable: '--font-archivo',
  display: 'swap',
});

const atkinson = Atkinson_Hyperlegible({
  subsets: ['latin'],
  weight: ['400', '700'],
  style: ['normal', 'italic'],
  variable: '--font-atkinson',
  display: 'swap',
});

const doto = Doto({
  subsets: ['latin'],
  weight: ['700', '900'],
  variable: '--font-doto',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'mysptrans',
  description: 'Visualizador de respostas salvas da SPTrans.',
};

/**
 * Shared fonts, colors, skip link and main landmark.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" data-theme="light" className={`${archivo.variable} ${atkinson.variable} ${doto.variable}`}>
      <body className="bg-bg text-ink flex min-h-dvh flex-col font-sans antialiased">
        <a
          href="#conteudo"
          className="focus:bg-button focus:text-button-ink focus:outline-focus sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10 focus:rounded-sm focus:px-4 focus:py-3 focus:font-bold focus:outline-3 focus:outline-offset-2"
        >
          Pular para o conteúdo
        </a>
        <main id="conteudo" tabIndex={-1} className="flex flex-1 flex-col focus:outline-none">
          {children}
        </main>
      </body>
    </html>
  );
}

