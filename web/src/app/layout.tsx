import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, Caveat, Instrument_Serif, Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { AppShell } from "@/components/AppShell";
import { AuthGate } from "@/components/AuthGate";
import { ThemeSync } from "@/components/v2/ThemeSync";
import { THEME_BOOTSTRAP_SCRIPT } from "@/lib/themeBootstrap";

// D2: Inter for the UI, Barlow Condensed for titles and big numbers, Instrument Serif
// italic only for the greeting and loader subtitles, Caveat only for loader percentages.
// Self-hosted at build by next/font; exposed as CSS variables read by globals.css.
const inter = Inter({ variable: "--font-inter", subsets: ["latin", "latin-ext"], display: "swap" });
const barlow = Barlow_Condensed({
  variable: "--font-barlow",
  subsets: ["latin", "latin-ext"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
});
const instrument = Instrument_Serif({
  variable: "--font-instrument",
  subsets: ["latin", "latin-ext"],
  weight: "400",
  style: "italic",
  display: "swap",
});
const caveat = Caveat({ variable: "--font-caveat", subsets: ["latin"], weight: "600", display: "swap", preload: false });

export const metadata: Metadata = {
  title: "Passo",
  description: "Il piano scritto una volta sola.",
  icons: {
    icon: "/icon-512.png",
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "Passo",
    statusBarStyle: "default",
  },
  other: {
    "apple-mobile-web-app-capable": "yes",
    "mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    // Literal values are required by the meta tag: carta and grafite --bg. ThemeSync
    // rewrites them to the active theme's --bg after hydration.
    { media: "(prefers-color-scheme: light)", color: "#f6f3ed" },
    { media: "(prefers-color-scheme: dark)", color: "#13110f" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="it"
      data-theme="carta"
      className={`${inter.variable} ${barlow.variable} ${instrument.variable} ${caveat.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Sets data-theme from localStorage before first paint (no theme flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body>
        <ThemeSync />
        <Providers>
          {/* The gate wraps the frame: navigation reads account data (the avatar) and
              must not ask for it before there is a session. */}
          <AuthGate>
            <AppShell>{children}</AppShell>
          </AuthGate>
        </Providers>
      </body>
    </html>
  );
}
