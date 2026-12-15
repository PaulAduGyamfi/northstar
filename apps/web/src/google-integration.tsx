import Link from "next/link";
import type { GoogleState } from "./google-connect";
import type { HealthView } from "./system";

// The server grants exactly the read pair or the draft/prep pair (ADR-0040/0052).
// Permission is separate from worker activity, pauses and approval of each write.
export function googleAccessLabel(state: GoogleState | null): string {
  if (!state) return "Could not read access";
  if (state.status === "connected") return "Allowed";
  if (state.status === "broken") return "Reconnect needed";
  return state.canConnect ? "Not allowed yet" : "Setup needed";
}

export function GoogleIntegration({
  state,
  writes,
  health,
  context,
}: {
  state: GoogleState | null;
  writes: GoogleState | null;
  health: HealthView | null;
  context: "mail" | "calendar" | "all";
}) {
  const paused = (key: string) =>
    health?.subsystems.some(
      (s) => s.kind === "switch" && s.subsystem === key && s.health === "down",
    ) === true;
  return (
    <section className="card" aria-label="Google access">
      <h2>Gmail and Calendar access</h2>
      <p>
        Read job mail and interview invites: <strong>{googleAccessLabel(state)}</strong>.
      </p>
      <Link href="/settings/google#google-reads" className="link-arrow">
        {state?.status === "connected" ? "Manage read access" : "Check read access"}
      </Link>
      {context !== "calendar" ? (
        <p>
          Save approved replies to Gmail Drafts: <strong>{googleAccessLabel(writes)}</strong>.
          {paused("google_writes") || paused("gmail_drafts") ? " Saving drafts is paused." : ""}
        </p>
      ) : null}
      {context !== "mail" ? (
        <p>
          Add approved prep time to Northstar’s calendar:{" "}
          <strong>{googleAccessLabel(writes)}</strong>.
          {paused("google_writes") || paused("calendar_writes")
            ? " Adding prep time is paused."
            : ""}
        </p>
      ) : null}
      <p className="muted">
        Drafts and prep time share a separate Google sign-in. Northstar never sends email. You send
        each draft yourself in Gmail.
      </p>
      <Link href="/settings/google#google-writes" className="link-arrow">
        {writes?.status === "connected"
          ? "Manage draft and prep access"
          : "Check draft and prep access"}
      </Link>
      {writes?.waiting ? (
        <p>
          Approved work waiting to be saved: {writes.waiting.replies}{" "}
          {writes.waiting.replies === 1 ? "reply" : "replies"} and {writes.waiting.plans}{" "}
          {writes.waiting.plans === 1 ? "prep plan" : "prep plans"}.
        </p>
      ) : (
        <p className="muted">Could not count approved work waiting to be saved.</p>
      )}
      {!writes?.waiting || context === "all" ? (
        <>
          <p className="muted">
            Allowed access does not mean work is running. Work still follows your approvals and
            pause controls.
          </p>
          {health === null ? (
            <p>Could not read pause status. Check Status before expecting work to run.</p>
          ) : null}
          <Link href="/health" className="link-arrow">
            Check run status and pauses
          </Link>
        </>
      ) : null}
    </section>
  );
}
