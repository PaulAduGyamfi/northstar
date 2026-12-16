import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { JobsBody, jobSearch, matchesView, roleHeading, scoreBlock } from "../../src/jobs";
import { LoopsBody } from "../../src/loops";
import { radarCompanies } from "../../src/scanning";
import { SESSION_COOKIE } from "../../src/session";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { ScanStatus } from "../scan-status";
import { JobsHeader } from "./add-job-form";
import { JobsFound } from "./jobs-found";

// Asked for on every request: a new or re-scored strong match shows at once, behind Paul's session.
export const dynamic = "force-dynamic";

// The jobs page (NS-130 slice 10, SRC-013): recent strong matches first,
// each with where it is, how fresh, how well it fits and a link to the posting.
// `?role=` narrows it to one role family; each direction on /career-dna links here. Read-only.
// Since slice 11 each job lists why it scored as it did (UX-014), under its score.
// Signed out redirects to sign-in. Jobs is one of the nav's five tabs (NS-328).
// Since NS-293 each job without an application has "Prepare an application", and one with an
// application links to it in My applications.
export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { view, role, path } = jobSearch(await searchParams);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [jobs, health, setup, loops] = await Promise.all([
    readApi(deps, path, JobsBody),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/setup", SetupBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
  if (jobs.kind === "signed_out") redirect("/sign-in");
  const pagination = jobs.kind === "ok" ? jobs.body.pagination : undefined;
  const list =
    jobs.kind !== "ok"
      ? []
      : pagination
        ? jobs.body.jobs
        : jobs.body.jobs.filter((job) => matchesView(job, view));
  // Unreadable setup blocks nothing, so an unknown never asks for what Paul added (NS-312).
  const block = scoreBlock(setup.kind === "ok" ? setup.body : null);
  return (
    <AppShell current="/jobs" health={dotStatus(health)} wide>
      <div className="workspace-heading">
        <JobsHeader
          title={role === null ? "Jobs" : roleHeading(role)}
          canAdd={jobs.kind === "ok"}
        />
        {role === null ? null : (
          <p>
            <a href="/jobs">All jobs</a>
          </p>
        )}
        {jobs.kind !== "ok" ? (
          <Unreadable what="Your jobs" unreachable={jobs.kind === "unreachable"} />
        ) : null}
      </div>
      <ScanStatus
        initial={loops.kind === "ok" ? loops.body : null}
        companies={radarCompanies(list)}
      />
      {jobs.kind === "ok" && <JobsFound key={path} initial={jobs.body} block={block} path={path} />}
    </AppShell>
  );
}
