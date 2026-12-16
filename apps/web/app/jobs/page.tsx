import { ChevronDown, Link2, ListFilter, SlidersHorizontal } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import {
  JOB_VIEWS,
  JOBS_INTRO,
  JobsBody,
  jobSearch,
  matchesView,
  roleHeading,
  scoreBlock,
} from "../../src/jobs";
import { LoopsBody } from "../../src/loops";
import { radarCompanies } from "../../src/scanning";
import { SESSION_COOKIE } from "../../src/session";
import { SetupBody } from "../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { ScanStatus } from "../scan-status";
import { AddJobForm } from "./add-job-form";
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
  const { view, role, direct, href, path } = jobSearch(await searchParams);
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
        <div className="jobs-heading">
          <h1>
            {role === null ? (view === "fresh" ? "Fresh matches" : "Jobs") : roleHeading(role)}
          </h1>
          <div className="job-tools">
            <Link href={href({ direct: !direct })} data-direct={direct}>
              <ListFilter size={16} aria-hidden="true" />
              {direct ? "Show all sources" : "Show direct only"}
            </Link>
            <Link href="/settings/jobs">
              <SlidersHorizontal size={16} aria-hidden="true" />
              Job preferences
            </Link>
          </div>
        </div>
        <nav aria-label="Job matches" className="mt-3 grid grid-cols-2 gap-1 sm:flex sm:flex-wrap">
          {JOB_VIEWS.map(([key, label]) => (
            <Link
              key={key}
              href={href({ view: key })}
              prefetch={false}
              aria-current={key === view ? "page" : undefined}
              className="inline-flex min-h-(--tap) items-center justify-center rounded-full px-3 text-sub font-semibold text-ink no-underline hover:bg-hover aria-[current=page]:bg-action aria-[current=page]:text-on-action"
            >
              {label}
            </Link>
          ))}
        </nav>
        <p className="muted">
          {direct
            ? JOBS_INTRO[view]
            : {
                recent: "Strong matches and LinkedIn job alerts from the past 30 days.",
                fresh:
                  "Strong matches and LinkedIn jobs from the last 30 days without an application.",
                suggested:
                  "Jobs from the last 30 days that match some of your experience, including LinkedIn listings.",
                older:
                  "Strong matches and LinkedIn jobs over 30 days old. Northstar won’t queue them on its own.",
              }[view]}
        </p>
        {direct ? (
          <p className="muted">
            Direct only includes jobs seen on employer boards that Northstar hasn’t seen in your
            feeds or LinkedIn alerts. Other sites may also list them.
          </p>
        ) : null}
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
      {jobs.kind === "ok" ? (
        <details className="job-intake">
          <summary>
            <Link2 size={18} aria-hidden="true" />
            Add a job by link
            <ChevronDown size={16} className="job-fit-chevron" aria-hidden="true" />
          </summary>
          <AddJobForm main={false} />
        </details>
      ) : null}
      {jobs.kind === "ok" && <JobsFound key={path} initial={jobs.body} block={block} path={path} />}
    </AppShell>
  );
}
