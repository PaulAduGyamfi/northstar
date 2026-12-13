import Link from "next/link";
import { GoogleControls } from "../app/settings/google/google-controls";
import type { GoogleState } from "./google-connect";

// Keep the connection beside the mail and interview views it powers. The same read grant
// serves both; a disconnected or broken grant can be fixed here without hunting in Account.
export function GoogleIntegration({
  state,
  context,
}: {
  state: GoogleState;
  context: "mail" | "calendar";
}) {
  const connected = state.status === "connected";
  return (
    <section className="card" aria-label="Google connection">
      <h2>{context === "mail" ? "Gmail connection" : "Calendar connection"}</h2>
      {connected ? (
        <p className="muted">
          Google is connected for {context === "mail" ? "job email" : "interview invites"}.
          Northstar checks for updates while it is running.
        </p>
      ) : (
        <>
          <GoogleControls state={state} />
          {!state.canConnect ? (
            <p className="muted">Google sign-in needs to be set up on this computer.</p>
          ) : null}
        </>
      )}
      <Link href="/settings/google" className="link-arrow">
        Manage Gmail and Calendar
      </Link>
    </section>
  );
}
