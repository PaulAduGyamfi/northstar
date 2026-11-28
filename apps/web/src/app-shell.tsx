import type { ReactNode } from "react";
import { PillNav } from "./pill-nav";
import type { DotStatus } from "./system";

// The one page shell (NS-292, UX-040): the nav with its health dot, then the page's content in
// `main.page`. Every signed-in page renders through it, so layout and nav change in one place.
export function AppShell({
  current,
  health,
  children,
}: {
  current: string;
  health?: DotStatus | null;
  children: ReactNode;
}) {
  return (
    <>
      <PillNav current={current} health={health} />
      <main className="page">{children}</main>
    </>
  );
}
