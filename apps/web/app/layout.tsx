import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { inter } from "./fonts";
import "./globals.css";
import "./workspace.css";
// Tailwind's utilities come last, so a utility on an element wins over the base rules (NS-366).
import "./tailwind.css";

export const metadata: Metadata = {
  title: "Northstar",
  description: "Paul's job search, with every outbound step approved by him.",
};

// The browser's own bars take the obsidian canvas, --bg (ADR-0045: one dark look).
export const viewport: Viewport = {
  themeColor: "#0D0D0F",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
