"use client";

import Link from "next/link";
import { AppShell } from "../src/app-shell";

// A page that broke while rendering (NS-292 slice 3). It never shows the error itself: its text
// could hold data or details nobody needs to read. It offers to try again and a way back.
// `retry` (Next 16.3+) fetches and renders the page again; `reset` would only redraw the same
// failed result, so a server-side failure would never clear.
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <AppShell current="">
      <div className="card" role="alert">
        <h1>Something went wrong</h1>
        <p className="muted">This page didn't load. Try again, or go back to Activity.</p>
        <p>
          <button type="button" className="primary" onClick={() => retry()}>
            Try again
          </button>{" "}
          <Link href="/">Go to Activity</Link>
        </p>
      </div>
    </AppShell>
  );
}
