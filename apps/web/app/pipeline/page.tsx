import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { rowPill } from "../../src/activity-feed";
import { AppShell } from "../../src/app-shell";
import { ApplicationRow } from "../../src/application-row";
import { CHIPS, type ChipKey, liveMarks } from "../../src/applications";
import { QueueBody } from "../../src/approvals";
import { undoDeadline } from "../../src/auto-submit-blockers";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { JobGrade } from "../../src/job-grade";
import { PickupTime } from "../../src/pickup-time";
import {
  ApplicationsBody,
  BAND_WORDS,
  boardColumns,
  FIT_BANDS,
  filterQuery,
  type PageAction,
  PIPELINE_EMPTY,
  parseFilters,
  pipelineAction,
  pipelineView,
  SOURCES,
  sourceWords,
  tableRows,
  watchPickup,
} from "../../src/pipeline";
import { isWorking } from "../../src/progress";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { StatusPill } from "../../src/ui";
import { retryStatusRead } from "../../src/visible-refresh";
import { WarmQueueBody, warmByApplication } from "../../src/warm-queue";
import { ProgressBar } from "../progress-bar";
import { RefreshWhileWorking } from "../refresh-while-working";
import { ApplicationsView } from "./applications-view";

// Asked for on every request: statuses change as the pipeline runs, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The pipeline board (NS-168, DSH-001): Paul's applications by status, in words (UX-020).
// Read-only. Signed out redirects to sign-in; nothing renders without his session. Since NS-207
// also filters (in the URL, applied by the API) and a table view.
// The page's one main action, as a link styled as the main button.
function PrimaryLink({ action }: { action: PageAction }) {
  return (
    <p>
      <Link href={action.href} className="primary">
        {action.label}
      </Link>
    </p>
  );
}

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const { filters, view } = parseFilters(params);
  const register = params.view !== "board" && params.view !== "table";
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [apps, health, queue, warmRead, drafting] = await Promise.all([
    readApi(deps, `/applications${filterQuery(filters)}`, ApplicationsBody),
    readApi(deps, "/system/health", HealthBody),
    // The main action's count is the Queue's own list, as on Today (NS-301).
    readApi(deps, "/approvals", QueueBody),
    // Warm paths for the queue (NS-570), read apart: a failed read flags nothing.
    readApi(deps, "/network/queue", WarmQueueBody),
    // "Ask them first" shows only while drafting a note can follow; a failed read offers nothing.
    readApi(deps, "/outreach/drafting", z.object({ on: z.boolean() })),
  ]);
  const warm = warmByApplication(warmRead.kind === "ok" ? warmRead.body : null);
  const askFirst = drafting.kind === "ok" && drafting.body.on;
  if (apps.kind === "signed_out") redirect("/sign-in");
  const now = Date.now();
  const filtered = filterQuery(filters) !== "";
  const shown = apps.kind === "ok" ? pipelineView(apps.body.items.length, filtered) : null;
  const action = pipelineAction(queue.kind === "ok" ? queue.body.items.length : null);
  // The Live | List view (NS-366) shows when there are applications to show; it has its own title.
  const showsView = register && apps.kind === "ok" && apps.body.items.length > 0;
  // Live when asked for, or when Northstar is working on something and List wasn't asked for.
  const initialView =
    params.view === "queue"
      ? "queue"
      : params.view === "live" ||
          (params.view !== "list" && apps.kind === "ok" && liveMarks(apps.body.items).length > 0)
        ? "live"
        : "list";
  // Activity's old lane names still land on their chip ("attention" is Needs you).
  const lane = typeof params.lane === "string" ? params.lane : "";
  const initialChip: ChipKey =
    lane === "attention" ? "needs" : (CHIPS.find((c) => c.key === lane)?.key ?? "all");
  // The title (unless the view draws its own), the review link and View options.
  const heading = (
    <div className="workspace-heading">
      <div className="activity-heading">
        {showsView ? null : <h1>Applications</h1>}
        {shown !== "empty" && queue.kind === "ok" && queue.body.items.length > 0 ? (
          <Link href={action.href} className="mode-link">
            {action.label}
          </Link>
        ) : null}
      </div>
      {apps.kind !== "ok" ? (
        <Unreadable what="Your applications" unreachable={apps.kind === "unreachable"} />
      ) : shown === "empty" ? (
        // A first visit (NS-301): what will appear here, and the one way to start. No filters
        // or views yet: there is nothing to filter.
        <>
          <p>{PIPELINE_EMPTY}</p>
          <PrimaryLink action={action} />
        </>
      ) : (
        <>
          {shown === "no_match" ? (
            <p className="muted">No applications match these filters.</p>
          ) : null}
          {/* A GET form, so the filters live in the URL and a view can be bookmarked. Folded
                away until Paul wants it (NS-301); open while a filter is set. */}
          <details className="fold" open={filtered}>
            <summary>View options</summary>
            <form method="get" action="/pipeline" className="filters">
              <label>
                Company
                <input name="company" defaultValue={filters.company ?? ""} maxLength={100} />
              </label>
              <label>
                How well it matches
                <select name="band" defaultValue={filters.band ?? ""}>
                  <option value="">Any</option>
                  {FIT_BANDS.map((b) => (
                    <option key={b} value={b}>
                      {BAND_WORDS[b]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Job site
                <select name="source" defaultValue={filters.source ?? ""}>
                  <option value="">Any</option>
                  {SOURCES.map((src) => (
                    <option key={src} value={src}>
                      {sourceWords(src)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Started on or after
                <input type="date" name="from" defaultValue={filters.from ?? ""} />
              </label>
              <label>
                Started on or before
                <input type="date" name="to" defaultValue={filters.to ?? ""} />
              </label>
              {!register ? <input type="hidden" name="view" value={view} /> : null}
              {/* Filtering from the Queue view stays on it (NS-405 slice 3). */}
              {register && params.view === "queue" ? (
                <input type="hidden" name="view" value="queue" />
              ) : null}
              <button type="submit">Filter</button> <Link href="/pipeline">Clear</Link>
            </form>
            <div className="workspace-links">
              <Link
                href={`/pipeline${filterQuery(filters)}`}
                aria-current={register ? "page" : undefined}
              >
                Live and list
              </Link>
              <Link
                href={`/pipeline${filterQuery(filters)}${filtered ? "&" : "?"}view=board`}
                aria-current={!register && view === "board" ? "page" : undefined}
              >
                Board
              </Link>
              <Link
                href={`/pipeline${filterQuery(filters, "table")}`}
                aria-current={!register && view === "table" ? "page" : undefined}
              >
                Table
              </Link>
              <Link href="/pipeline/metrics">Metrics</Link>
            </div>
          </details>
        </>
      )}
    </div>
  );
  return (
    <AppShell current="/pipeline" health={dotStatus(health)} wide>
      {showsView && apps.kind === "ok" ? (
        // Live | List with its own title (NS-366); the review link and View options sit under it.
        <ApplicationsView
          key={JSON.stringify(params)}
          initial={apps.body.items}
          initialView={initialView}
          initialChip={initialChip}
          pollPath={`/api/applications${filterQuery(filters)}`}
          filtered={filtered}
          warm={warm}
          askFirst={askFirst}
        >
          {heading}
        </ApplicationsView>
      ) : (
        heading
      )}
      {retryStatusRead(apps) ||
      (!showsView &&
        apps.kind === "ok" &&
        apps.body.items.some((item) => {
          const until = undoDeadline(item.blocker);
          return (
            watchPickup(item) || isWorking(item.progress) || (until && Date.parse(until) > now)
          );
        })) ? (
        <RefreshWhileWorking />
      ) : null}
      {!register && apps.kind === "ok" && view === "table" && apps.body.items.length > 0 ? (
        <div className="card">
          <table className="stack-table">
            <thead>
              <tr>
                <th scope="col">Job</th>
                <th scope="col">Company</th>
                <th scope="col">Status</th>
                <th scope="col">Fit</th>
                <th scope="col">Last change</th>
              </tr>
            </thead>
            <tbody>
              {tableRows(apps.body.items, now).map((r) => {
                const status = rowPill(r.application);
                return (
                  <tr key={r.applicationId}>
                    <td data-label="Job">
                      <Link href={`/pipeline/${r.applicationId}`}>{r.title}</Link>
                    </td>
                    <td data-label="Company">{r.company}</td>
                    <td data-label="Status">
                      <StatusPill tone={status.tone}>{status.words}</StatusPill>
                      <PickupTime app={r.application} />
                      {r.now &&
                      r.now !== status.words &&
                      !r.application.pickup &&
                      !r.application.blocker ? (
                        <span className="progress-now">{r.now}</span>
                      ) : null}
                    </td>
                    <td data-label="Fit">
                      <JobGrade score={r.application.fitScore} band={r.application.fitBand} />
                    </td>
                    <td data-label="Last change" className="muted">
                      {r.changed}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {!register && apps.kind === "ok" && view === "board"
        ? boardColumns(apps.body.items).map((column) => (
            <div className="card" key={column.word}>
              <h2>
                {column.items.some((a) => a.blocker?.stage === "approved_waiting")
                  ? "Approval"
                  : column.word}{" "}
                ({column.items.length})
              </h2>
              <ul className="row-list m-0 list-none p-0">
                {column.items.map((a) => (
                  <li key={a.applicationId}>
                    <Link
                      className="row-link block text-ink no-underline hover:bg-hover"
                      href={`/pipeline/${a.applicationId}`}
                    >
                      <ApplicationRow app={a} now={now} />
                    </Link>
                    {isWorking(a.progress) && !a.pickup ? (
                      <ProgressBar progress={a.progress} />
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))
        : null}
    </AppShell>
  );
}
