import type { Metadata, Viewport } from "next";

import { THEME_BOOT_SCRIPT } from "@/lib/theme";

import "./globals.css";

export const metadata: Metadata = {
  title: "Irshit Mukherjee — Founding Engineer at Cosx",
  description: "Founding Engineer at Cosx. Backend developer and AI architect. Everything comes at a price to pay.",
};

export const viewport: Viewport = {
  themeColor: "#05080c",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning is load-bearing and scoped to this one element:
    // the boot script below sets data-theme on <html> before React hydrates, so
    // the client element carries an attribute the server markup could not know
    // about. That is the whole point of running it early, and the suppression
    // covers only this element's own attributes, not the tree beneath it.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the saved theme before the first paint — see THEME_BOOT_SCRIPT. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
