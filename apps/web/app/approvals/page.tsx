import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { focusRequestId, QueueBody } from "../../src/approvals";
import { Unreadable } from "../../src/cant-reach";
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
  return (
    <AppShell current="/approvals" health={dotStatus(health)}>
      {/* No outer card: the request's own card stands on the page (NS-340). */}
      <div className="queue-page">
        {queue.kind !== "ok" ? (
          <>
            <div className="page-title">
              <h1>Waiting for your OK</h1>
            </div>
            <Unreadable
              what="This list"
              unreachable={queue.kind === "unreachable"}
              note="Nothing has been decided."
            />
          </>
        ) : (
          <ApprovalQueue items={queue.body.items} focusId={focusId} />
        )}
      </div>
    </AppShell>
  );
}
