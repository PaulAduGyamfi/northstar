import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CANT_REACH } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import {
  ApplicationsBody,
  BAND_WORDS,
  boardColumns,
  cardTitle,
  changedAgo,
  FIT_BANDS,
  filterQuery,
  parseFilters,
  SOURCES,
  tableRows,
} from "../../src/pipeline";
import { siteName } from "../../src/plain-words";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";

// Asked for on every request: statuses change as the pipeline runs, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The pipeline board (NS-168, DSH-001): Paul's applications by status, in words (UX-020).
// Read-only. Signed out redirects to sign-in; nothing renders without his session. Since NS-207
// also filters (in the URL, applied by the API) and a table view.
export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { filters, view } = parseFilters(await searchParams);
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [apps, health] = await Promise.all([
    readApi(deps, `/applications${filterQuery(filters)}`, ApplicationsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (apps.kind === "signed_out") redirect("/sign-in");
  const now = Date.now();
  return (
    <AppShell current="/pipeline" health={dotStatus(health)}>
      <div className="card">
        <h1>Pipeline</h1>
        {apps.kind !== "ok" ? (
          <p className="muted">
            {apps.kind === "unreachable" ? CANT_REACH : "The pipeline can't be read right now."}
          </p>
        ) : apps.body.items.length === 0 ? (
          <p className="muted">
            {filterQuery(filters) === ""
              ? "No applications yet. Jobs you ask Northstar to prepare show up here."
              : "No applications match these filters."}
          </p>
        ) : null}
        {/* A GET form, so the filters live in the URL and a view can be bookmarked. Shown only
              when the pipeline could be read: an unreachable API shows nothing else (web.md). */}
        {apps.kind === "ok" ? (
          <>
            <form method="get" action="/pipeline" className="filters">
              <label>
                Company{" "}
                <input name="company" defaultValue={filters.company ?? ""} maxLength={100} />
              </label>
              <label>
                Fit{" "}
                <select name="band" defaultValue={filters.band ?? ""}>
                  <option value="">any</option>
                  {FIT_BANDS.map((b) => (
                    <option key={b} value={b}>
                      {BAND_WORDS[b]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Source{" "}
                <select name="source" defaultValue={filters.source ?? ""}>
                  <option value="">any</option>
                  {SOURCES.map((src) => (
                    <option key={src} value={src}>
                      {src === "other" ? "somewhere else" : siteName(src)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                From <input type="date" name="from" defaultValue={filters.from ?? ""} />
              </label>
              <label>
                To <input type="date" name="to" defaultValue={filters.to ?? ""} />
              </label>
              {view === "table" ? <input type="hidden" name="view" value="table" /> : null}
              <button type="submit">Filter</button> <Link href="/pipeline">Clear</Link>
            </form>
            <p>
              <Link href="/pipeline/metrics">Funnel and reply rates</Link>
            </p>
            <p>
              View:{" "}
              {view === "board" ? (
                <strong>Board</strong>
              ) : (
                <Link href={`/pipeline${filterQuery(filters)}`}>Board</Link>
              )}{" "}
              ·{" "}
              {view === "table" ? (
                <strong>Table</strong>
              ) : (
                <Link href={`/pipeline${filterQuery(filters, "table")}`}>Table</Link>
              )}
            </p>
          </>
        ) : null}
      </div>
      {apps.kind === "ok" && view === "table" && apps.body.items.length > 0 ? (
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
              {tableRows(apps.body.items, now).map((r) => (
                <tr key={r.applicationId}>
                  <td data-label="Job">
                    <Link href={`/pipeline/${r.applicationId}`}>{r.title}</Link>
                  </td>
                  <td data-label="Company">{r.company}</td>
                  <td data-label="Status">
                    <span className="status-label">{r.status}</span>
                  </td>
                  <td data-label="Fit">{r.fit}</td>
                  <td data-label="Last change" className="muted">
                    {r.changed}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {apps.kind === "ok" && view === "board"
        ? boardColumns(apps.body.items).map((column) => (
            <div className="card" key={column.word}>
              <h2>
                <span className="status-label">{column.word}</span> {column.items.length}
              </h2>
              <ul className="switch-list">
                {column.items.map((a) => (
                  <li key={a.applicationId}>
                    <Link href={`/pipeline/${a.applicationId}`}>{cardTitle(a)}</Link>
                    <span className="muted">{changedAgo(a.updatedAt, now)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        : null}
    </AppShell>
  );
}
