import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { CANT_REACH } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import {
  keyWords,
  METRICS_EMPTY,
  MetricsBody,
  medianText,
  metricsEmpty,
  rateText,
  STAGE_WORDS,
} from "../../../src/metrics";
import { SESSION_COOKIE } from "../../../src/session";
import { dotStatus, HealthBody, readApi } from "../../../src/system";

// Asked for on every request: the numbers move as applications do, and it needs Paul's session.
export const dynamic = "force-dynamic";

// Pipeline metrics (NS-208, DSH-002, DSH-004): the funnel with its rates, the times in stage and
// the response rate by source, fit band and time to apply. Every rate shows its count; too few
// data points say so (DX-003). Read-only.
export default async function MetricsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [metrics, health] = await Promise.all([
    readApi(deps, "/pipeline/metrics", MetricsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (metrics.kind === "signed_out") redirect("/sign-in");
  if (metrics.kind !== "ok") {
    return (
      <AppShell current="/pipeline" health={dotStatus(health)}>
        <div className="card">
          <h1>How your applications are doing</h1>
          <p className="muted">
            {metrics.kind === "unreachable" ? CANT_REACH : "The metrics can't be read right now."}
          </p>
        </div>
      </AppShell>
    );
  }
  const m = metrics.body;
  // A first visit (NS-301): one plain line and the way to start, not rows of zeros.
  if (metricsEmpty(m)) {
    return (
      <AppShell current="/pipeline" health={dotStatus(health)}>
        <div className="card">
          <h1>How your applications are doing</h1>
          <p>{METRICS_EMPTY}</p>
          <p>
            <Link href="/jobs" className="primary">
              Find jobs to apply to
            </Link>
          </p>
          <p>
            <Link href="/pipeline">Back to the pipeline</Link>
          </p>
        </div>
      </AppShell>
    );
  }
  const breakdowns: [string, typeof m.responseBy.source][] = [
    ["By job site", m.responseBy.source],
    ["By how well the job matched", m.responseBy.band],
    ["By how soon you applied", m.responseBy.timeToApply],
  ];
  return (
    <AppShell current="/pipeline" health={dotStatus(health)}>
      <div className="card">
        <h1>How your applications are doing</h1>
        <p>
          <Link href="/pipeline">Back to the pipeline</Link>
        </p>
        <h2>From found to offer</h2>
        <ul className="switch-list">
          {m.funnel.map((f) => (
            <li key={f.stage}>
              {/* The step and its count together, so the number reads with its name. */}
              <span>
                {STAGE_WORDS[f.stage]}: <strong>{f.count}</strong>
              </span>
              {f.fromPrevious ? (
                <span className="muted">{rateText(f.fromPrevious)} of the step before</span>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="muted">
          Screens and onsites aren't told apart yet: both count as interviewing.
        </p>
      </div>
      <div className="card">
        <h2>How long things take</h2>
        <p className="muted">The typical time, from your own applications.</p>
        <ul className="switch-list">
          <li>
            <span>Found to applied</span>
            <span>{medianText(m.timeInStage.toApply)}</span>
          </li>
          <li>
            <span>Applied to first reply</span>
            <span>{medianText(m.timeInStage.toResponse)}</span>
          </li>
        </ul>
      </div>
      <div className="card">
        <h2>Who replies</h2>
        <p className="muted">Replies (good or bad) out of applications sent.</p>
        {breakdowns.map(([title, groups]) => (
          <div key={title}>
            <h3>{title}</h3>
            {groups.length === 0 ? (
              <p className="muted">No applications sent yet.</p>
            ) : (
              <ul className="switch-list">
                {groups.map((g) => (
                  <li key={g.key}>
                    <span>{keyWords(g.key)}</span>
                    <span>{rateText(g.rate)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </AppShell>
  );
}
