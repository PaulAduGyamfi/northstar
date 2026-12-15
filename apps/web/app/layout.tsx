import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { ActionProgress } from "../src/loading-wire";
import { ResumeUploadProvider } from "../src/resume-background";
import { inter, jakarta } from "./fonts";
import "./globals.css";
import "./workspace.css";
import "./applications.css";
import "./job-grade.css";
// Tailwind's utilities come last, so a utility on an element wins over the base rules (NS-366).
import "./tailwind.css";

export const metadata: Metadata = {
  title: "Northstar",
  icons: { icon: "/northstar.svg", apple: "/apple-touch-icon.png" },
  description: "Paul's job search, with every outbound step approved by him.",
};

async function theme() {
  return (await cookies()).get("ns_theme")?.value === "dark" ? "dark" : "light";
}
export async function generateViewport(): Promise<Viewport> {
  const mode = await theme();
  return { themeColor: mode === "dark" ? "#101627" : "#f4f8ff", colorScheme: mode };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme={await theme()}
      className={[inter.variable, jakarta.variable].join(" ")}
    >
      <body>
        <ResumeUploadProvider>{children}</ResumeUploadProvider>
        <ActionProgress />
      </body>
    </html>
  );
}
