import Link from "next/link";
import { AppShell } from "../src/app-shell";

// A link to a page that doesn't exist (NS-292 slice 3): say so plainly and offer the way back.
export default function NotFound() {
  return (
    <AppShell current="">
      <div className="card">
        <h1>Page not found</h1>
        <p className="muted">This page doesn't exist. It may have moved.</p>
        <p>
          <Link href="/">Go to Activity</Link>
        </p>
      </div>
    </AppShell>
  );
}
