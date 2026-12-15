import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "./app-shell";

export function PageFallback({ children }: { children?: ReactNode }) {
  const failed = Boolean(children);
  return (
    <AppShell current="" wide>
      <div className="page-fallback" role={failed ? "alert" : undefined}>
        <div className="fallback-sky" aria-hidden="true">
          {failed ? "Oops" : "404"}
        </div>
        <h1>{failed ? "Something went wrong" : "Page not found"}</h1>
        <p className="muted">
          {failed
            ? "This page didn't load. Try again, or go back to Activity."
            : "This page may have moved or the link may be wrong."}
        </p>
        <div className="fallback-actions">
          {children}
          <Link href="/">Go to Activity</Link>
        </div>
      </div>
    </AppShell>
  );
}
