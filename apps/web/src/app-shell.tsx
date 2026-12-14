import Link from "next/link";
import type { ReactNode } from "react";
import { AccountMenu } from "./account-menu";
import { PillNav } from "./pill-nav";
import type { DotStatus } from "./system";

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
          <BrandMark />
          <span>Northstar</span>
        </Link>
        <PillNav current={current} health={health} />
        <AccountMenu />
      </header>
      <main className={wide ? "page page-wide" : "page"}>
        {current.startsWith("/settings/") ? (
          <Link className="settings-back" href="/settings">
            Back to Account
          </Link>
        ) : null}
        {children}
      </main>
    </>
  );
}

// Northstar's app icon: a clean rounded squircle holding a crisp four-pointed star.
// The word beside it says the name, so the picture is hidden from screen readers.
function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
      <rect width="36" height="36" rx="9" className="brand-tile" />
      <path
        d="M18 7.5l2.4 8.1L28.5 18l-8.1 2.4L18 28.5l-2.4-8.1L7.5 18l8.1-2.4z"
        className="brand-star"
      />
    </svg>
  );
}
