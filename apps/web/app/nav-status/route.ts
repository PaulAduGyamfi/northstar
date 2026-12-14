import { cookies } from "next/headers";
import { applicationLane } from "../../src/activity";
import { QueueBody } from "../../src/approvals";
import { webConfig } from "../../src/config";
import { HandoffsBody } from "../../src/handoffs";
import { ProposalsBody } from "../../src/inbox";
import { JobsBody } from "../../src/jobs";
import { needsAttention } from "../../src/nav-status";
import { ApplicationsBody } from "../../src/pipeline";
import { SESSION_COOKIE } from "../../src/session";
import { type ApiResult, readApi } from "../../src/system";

function waiting(read: ApiResult<{ items: unknown[] }>) {
  return read.kind === "ok" ? read.body.items.length > 0 : null;
}

// Only send flags and job IDs to navigation. Keep approval and inbox content on the server.
export async function GET() {
  const deps = {
    apiOrigin: webConfig().apiOrigin,
    token: (await cookies()).get(SESSION_COOKIE)?.value,
    fetch,
  };
  const [approvals, hands, inbox, jobs, apps] = await Promise.all([
    readApi(deps, "/approvals", QueueBody),
    readApi(deps, "/handoffs", HandoffsBody),
    readApi(deps, "/inbox/status-proposals", ProposalsBody),
    readApi(deps, "/jobs?strong=true", JobsBody),
    readApi(deps, "/applications", ApplicationsBody),
  ]);
  const jobIds =
    jobs.kind === "ok"
      ? jobs.body.jobs.flatMap((j) =>
          j.id && !j.application && j.fit?.band === "queue" ? [j.id] : [],
        )
      : null;
  return Response.json(
    {
      approvals: waiting(approvals),
      hands: needsAttention(
        waiting(hands),
        apps.kind === "ok"
          ? apps.body.items.some((app) => applicationLane(app) === "attention")
          : null,
      ),
      inbox: waiting(inbox),
      jobIds,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
