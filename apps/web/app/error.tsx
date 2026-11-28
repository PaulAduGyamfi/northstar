"use client";

import Link from "next/link";
import { AppShell } from "../src/app-shell";

// A page that broke while rendering (NS-292 slice 3). It never shows the error itself: its text
// could hold data or details nobody needs to read. It offers to try again and a way back.
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <AppShell current="">
      <div className="card" role="alert">
        <h1>Something went wrong</h1>
        <p className="muted">This page didn't load. Try again, or go back to Today.</p>
        <p>
          <button type="button" className="primary" onClick={() => reset()}>
            Try again
          </button>{" "}
          <Link href="/">Go to Today</Link>
        </p>
      </div>
    </AppShell>
  );
}
