import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";

import { themeColors } from "@/lib/appearance";
import {
  defaultOpenGraph,
  OWNER_SITE_URL,
  ownerName,
  siteDescription,
  siteUrl,
} from "@/lib/seo";

import "./globals.css";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-instrument",
});

// The same family's italics, fetched only by pages that show some.
const instrumentSansItalic = Instrument_Sans({
  subsets: ["latin"],
  style: "italic",
  variable: "--font-instrument-italic",
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  applicationName: "Polya",
  category: "education",
  authors: [{ name: ownerName, url: OWNER_SITE_URL }],
  creator: ownerName,
  publisher: ownerName,
  title: {
    default: "Polya: AI study help that teaches",
    template: "%s | Polya",
  },
  description: siteDescription,
  openGraph: { ...defaultOpenGraph, url: "/" },
  twitter: { card: "summary_large_image" },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  formatDetection: { telephone: false, address: false, email: false },
  verification: {
    ...(process.env.GOOGLE_SITE_VERIFICATION && {
      google: process.env.GOOGLE_SITE_VERIFICATION,
    }),
    ...(process.env.BING_SITE_VERIFICATION && {
      other: { "msvalidate.01": process.env.BING_SITE_VERIFICATION },
    }),
  },
};

export const viewport: Viewport = {
  themeColor: themeColors("device"),
  colorScheme: "light dark",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${instrumentSans.variable} ${instrumentSansItalic.variable}`}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
