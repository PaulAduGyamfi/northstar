import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { focusLine, focusRequestId, QUEUE_EMPTY, QueueBody } from "../../src/approvals";
import { CANT_REACH } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { ApprovalQueue } from "./approval-queue";

// Asked for on every request: the queue changes as agents file requests and depends on Paul's session.
export const dynamic = "force-dynamic";

// The approval queue (NS-139, APR-001): everything waiting for Paul, oldest first. Signed out
// redirects to sign-in; nothing renders without his session.
// `?request=<id>` comes from a notification (NS-204): that request is selected and marked.
export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const focusId = focusRequestId((await searchParams).request);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [queue, health] = await Promise.all([
    readApi(deps, "/approvals", QueueBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (queue.kind === "signed_out") redirect("/sign-in");
  // What to say about the request a notification opened, if one did.
  const focus = queue.kind === "ok" ? focusLine(queue.body.items, focusId) : null;
  return (
    <AppShell current="/approvals" health={dotStatus(health)}>
      <div className="card">
        <h1>Waiting for your OK</h1>
        {queue.kind !== "ok" ? (
          <p className="muted">
            {queue.kind === "unreachable"
              ? CANT_REACH
              : "This list can't be read right now. Nothing has been decided."}
          </p>
        ) : (
          <>
            {queue.body.items.length === 0 ? null : (
              <p className="muted">
                Nothing goes out until you approve it, and you can undo a choice for two minutes.
              </p>
            )}
            {focus === null || queue.body.items.length === 0 ? null : (
              <p className="muted" role="status">
                {focus}
              </p>
            )}
            {/* The Queue also says when nothing waits, so an undo stays on screen after the last
                decision (NS-296 slice 3). */}
            <ApprovalQueue
              items={queue.body.items}
              focusId={focusId}
              emptyLine={focus ?? QUEUE_EMPTY}
            />
          </>
        )}
      </div>
    </AppShell>
  );
}
