import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { CommandPalette } from "./command-palette";
import { inter } from "./fonts";
import "./globals.css";
import { MotionProvider } from "./motion-provider";
import "./workspace.css";
// Tailwind's utilities come last, so a utility on an element wins over the base rules (NS-366).
import "./tailwind.css";

export const metadata: Metadata = {
  title: "Northstar",
  description: "Paul's job search, with every outbound step approved by him.",
};

// Match Apple System Grouped Light (#F2F2F7) and True Apple Dark (#000000) browser chrome.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F2F2F7" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <MotionProvider>
          {children}
          <CommandPalette />
        </MotionProvider>
      </body>
    </html>
  );
}
