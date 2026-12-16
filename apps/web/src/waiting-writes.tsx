import Link from "next/link";
import { KillSwitches } from "../app/health/kill-switches";
import { RefreshWhileWorking } from "../app/refresh-while-working";
import { GoogleControls } from "../app/settings/google/google-controls";
import type { GoogleState } from "./google-connect";
import type { Loops } from "./loops";
import type { ApiResult, HealthView } from "./system";
import { type WriteContext, writeHolds } from "./write-holds";

export function WaitingWrites({
  context,
  health,
  loops,
  writes,
}: {
  context: WriteContext;
  health: ApiResult<HealthView>;
  loops: ApiResult<Loops>;
  writes: ApiResult<GoogleState>;
}) {
  const hold = writeHolds(
    writes.kind === "ok" ? writes.body : null,
    health.kind === "ok" ? health.body : null,
    loops.kind === "ok" ? loops.body : null,
    context,
  );
  if (!hold.waiting) return null;
  // Only refresh while an effective approval is still waiting to be written.
  const watch = <RefreshWhileWorking intervalMs={60_000} />;
  if (!hold.lines.length) return watch;
  return (
    <aside className="card write-hold" aria-label="Approved work waiting">
      {watch}
      <strong>{hold.waiting} waiting to be saved</strong>
      {hold.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {hold.access && writes.kind === "ok" && writes.body.canConnect ? (
        <GoogleControls state={writes.body} grant="write" connectOnly />
      ) : (
        hold.access && (
          <Link className="link-arrow" href="/settings/google#google-writes">
            Check draft and prep access
          </Link>
        )
      )}
      {hold.paused.length > 0 && <KillSwitches items={hold.paused} />}
      {hold.stopped && (
        <>
          <p>This page checks again every minute. Your approvals stay in place.</p>
          <a
            className="secondary"
            href={
              context === "mail" ? "/inbox" : context === "calendar" ? "/interviews" : "/health"
            }
          >
            Check again now
          </a>
        </>
      )}
      {hold.stopped || (!hold.paused.length && !hold.access) ? (
        <a className="link-arrow" href="/health#background-work">
          Check background activity
        </a>
      ) : null}
    </aside>
  );
}
