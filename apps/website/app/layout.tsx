import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Providers from "@/components/Providers";
import { readLanguage, readTranslator } from "@/lang";
import LanguageProvider from "@/lang/LanguageProvider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await readTranslator();
  // The address of the picture that LinkedIn and others show with a link has to be whole.
  const origin = process.env.BETTER_AUTH_URL;
  return {
    metadataBase: origin ? new URL(origin) : undefined,
    title: t("Asc - AI Screen Assistant"),
    description: t(
      "Asc is an AI-powered screen assistant that helps you find information quickly and easily by analyzing your screen content.",
    ),
  };
}

/** The language depends on the request, so the pages arrive after the prepared document. */
async function Localized({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider {...await readLanguage()}>{children}</LanguageProvider>
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <Providers>
          <Suspense>
            <Localized>{children}</Localized>
          </Suspense>
        </Providers>
      </body>
    </html>
  );
}
