import { cookies } from "next/headers";
import { z } from "zod";
import { QueueBody } from "../../src/approvals";
import { webConfig } from "../../src/config";
import { HandoffsBody } from "../../src/handoffs";
import { ProposalsBody } from "../../src/inbox";
import { freshMatch, JobsBody } from "../../src/jobs";
import { headerStatus, reviewProblem, reviewWork } from "../../src/nav-status";
import { ApplicationsBody } from "../../src/pipeline";
import { SESSION_COOKIE } from "../../src/session";
import { HealthBody, readApi } from "../../src/system";

// No correspondence, form contents or approval details leave the server here.
export async function GET() {
  const deps = {
    apiOrigin: webConfig().apiOrigin,
    token: (await cookies()).get(SESSION_COOKIE)?.value,
    fetch,
  };
  const [approvals, hands, inbox, jobs, apps, health, scan] = await Promise.all([
    readApi(deps, "/approvals", QueueBody, true),
    readApi(deps, "/handoffs", HandoffsBody, true),
    readApi(deps, "/inbox/status-proposals", ProposalsBody),
    readApi(deps, "/jobs?view=fresh&strong=true", JobsBody),
    readApi(deps, "/applications", ApplicationsBody, true),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/system/manual-scan", z.object({ state: z.string() })),
  ]);
  const jobIds =
    jobs.kind === "ok"
      ? jobs.body.jobs.flatMap((j) => (j.id && freshMatch(j) ? [j.id] : []))
      : null;
  return Response.json(
    {
      review: reviewWork(approvals, hands, apps).count,
      reviewProblem: reviewProblem(approvals, hands, apps),
      status: headerStatus(health, scan.kind === "ok" && scan.body.state === "running"),
      inbox: inbox.kind === "ok" ? inbox.body.items.length > 0 : null,
      jobIds,
      jobCount: jobs.kind === "ok" ? jobs.body.pagination?.total : undefined,
      alertCount: jobs.kind === "ok" ? jobs.body.linkedin?.unique : undefined,
      matchedAlerts: jobs.kind === "ok" ? jobs.body.linkedin?.matched : undefined,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
