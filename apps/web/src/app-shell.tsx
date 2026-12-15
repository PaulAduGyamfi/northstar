import Link from "next/link";
import type { ReactNode } from "react";
import { AccountMenu } from "./account-menu";
import { LiveVerification } from "./live-verification";
import { PillNav } from "./pill-nav";
import { ResumeUploadStatus } from "./resume-background";
import type { DotStatus } from "./system";
import { ThemeSwitch } from "./theme-switch";

// The one page shell (NS-292, UX-040): a top bar with Northstar's mark, the nav with its health
// dot and the account menu, then the page's content in `main.page`. Every signed-in page renders through it, so layout
// and nav change in one place. A dashboard page (Today) asks for the wider content area (NS-340).
export function AppShell({
  current,
  health,
  wide = false,
  children,
}: {
  current: string;
  health?: DotStatus | null;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <header className="top-bar">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>Northstar</span>
        </Link>
        <PillNav current={current} health={health} />
        <div className="user-tools">
          <ThemeSwitch />
          <AccountMenu />
        </div>
      </header>
      <main className={wide ? "page page-wide" : "page"}>
        {current.startsWith("/settings/") ? (
          <Link className="settings-back" href="/settings">
            Back to Account
          </Link>
        ) : null}
        <ResumeUploadStatus onResumePage={current === "/settings/resume"} />
        <LiveVerification />
        {children}
      </main>
    </>
  );
}
