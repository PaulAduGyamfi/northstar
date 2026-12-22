import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../../src/app-shell";
import { Unreadable } from "../../../src/cant-reach";
import { webConfig } from "../../../src/config";
import { Icon } from "../../../src/icons";
import {
  fromMail,
  keyWords,
  MAIL_NOT_CONNECTED,
  METRICS_EMPTY,
  MetricsBody,
  medianText,
  metricsEmpty,
  NOT_MEASURED,
  rateText,
  STAGE_WORDS,
  stageCount,
  stepText,
} from "../../../src/metrics";
import { SESSION_COOKIE } from "../../../src/session";
import { SetupBody } from "../../../src/setup";
import { dotStatus, HealthBody, readApi } from "../../../src/system";
import { BackfillSection } from "./backfill-section";
import { CheckTimeSection } from "./check-time-section";
import { DiagnosticsSection } from "./diagnostics-section";
import { LatencySection } from "./latency-section";
import styles from "./metrics.module.css";
import { TimeToApplySection } from "./time-to-apply-section";
import { TrackerSection } from "./tracker-section";

// Asked for on every request: the numbers move as applications do, and it needs Paul's session.
export const dynamic = "force-dynamic";

// Pipeline metrics (NS-208, DSH-002, DSH-004): the funnel with its rates, the times in stage and
// the response rate by source, fit band and time to apply. Every rate shows its count; too few
// data points say so (DX-003). Read-only.
export default async function MetricsPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [metrics, health, setup] = await Promise.all([
    readApi(deps, "/pipeline/metrics", MetricsBody),
    readApi(deps, "/system/health", HealthBody),
    // Whether Gmail is connected (NS-425): replies come only from it.
    readApi(deps, "/setup", SetupBody),
  ]);
  if (metrics.kind === "signed_out") redirect("/sign-in");
  if (metrics.kind !== "ok") {
    return (
      <AppShell current="/pipeline" health={dotStatus(health)}>
        <div className={`card ${styles.hero}`}>
          <MetricsHeading />
          <Unreadable what="These numbers" unreachable={metrics.kind === "unreachable"} />
        </div>
      </AppShell>
    );
  }
  const m = metrics.body;
  // A first visit (NS-301): one plain line and the way to start, not rows of zeros.
  if (metricsEmpty(m)) {
    return (
      <AppShell current="/pipeline" health={dotStatus(health)}>
        <div className={`card ${styles.hero}`}>
          <MetricsHeading />
          <p>{METRICS_EMPTY}</p>
          <p>
            <Link href="/jobs" className="primary">
              Find jobs to apply to
            </Link>
          </p>
          <p>
            <Link href="/pipeline" className={styles.back}>
              Back to Applications
            </Link>
          </p>
        </div>
        <DiagnosticsSection />
        <TimeToApplySection />
        <CheckTimeSection />
        <LatencySection />
        <TrackerSection />
        <BackfillSection />
      </AppShell>
    );
  }
  // Unknown reads as measured: it never says Gmail is off without knowing.
  const gmail = setup.kind !== "ok" || (setup.body.googleConnected && setup.body.googleWorking);
  const breakdowns: [string, typeof m.responseBy.source][] = [
    ["By job site", m.responseBy.source],
    ["By how well the job matched", m.responseBy.band],
    ["By how soon you applied", m.responseBy.timeToApply],
  ];
  return (
    <AppShell current="/pipeline" health={dotStatus(health)}>
      <div className={styles.layout}>
        <div className={`card ${styles.hero}`}>
          <MetricsHeading />
          <Link href="/pipeline" className={styles.back}>
            Back to Applications
          </Link>
        </div>
        <section className={`card ${styles.panel}`} aria-labelledby="metrics-funnel">
          <h2 id="metrics-funnel">From found to offer</h2>
          <ul className={`switch-list ${styles.rows}`}>
            {m.funnel.map((f) => (
              <li key={f.stage}>
                {/* The step and its count together, so the number reads with its name. */}
                <span>
                  {STAGE_WORDS[f.stage]}: <strong>{stageCount(f.stage, f.count, gmail)}</strong>
                </span>
                {f.fromPrevious && (gmail || !fromMail(f.stage) || f.count > 0) ? (
                  <span className="muted">{stepText(f.fromPrevious)}</span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="muted">Here screens and onsites both count as interviewing.</p>
          {gmail ? null : (
            <p>
              {MAIL_NOT_CONNECTED} <Link href="/settings/google">Connect Gmail and Calendar</Link>
            </p>
          )}
        </section>
        <section className={`card ${styles.panel}`} aria-labelledby="metrics-timing">
          <h2 id="metrics-timing">How long things take</h2>
          <p className="muted">The typical time, from your own applications.</p>
          <ul className={`switch-list ${styles.rows}`}>
            <li>
              <span>Found to applied</span>
              <span>{medianText(m.timeInStage.toApply)}</span>
            </li>
            <li>
              <span>Applied to first reply</span>
              <span>
                {gmail || m.timeInStage.toResponse.n > 0
                  ? medianText(m.timeInStage.toResponse)
                  : NOT_MEASURED}
              </span>
            </li>
          </ul>
        </section>
        <section className={`card ${styles.panel}`} aria-labelledby="metrics-replies">
          <h2 id="metrics-replies">Who replies</h2>
          <p className="muted">Replies (good or bad) out of applications sent.</p>
          {gmail ? null : <p>{MAIL_NOT_CONNECTED}</p>}
          {breakdowns.map(([title, groups]) => (
            <div key={title} className={styles.breakdown}>
              <h3>{title}</h3>
              {groups.length === 0 ? (
                <p className="muted">No applications sent yet.</p>
              ) : (
                <ul className={`switch-list ${styles.rows}`}>
                  {groups.map((g) => (
                    <li key={g.key}>
                      <span>{keyWords(g.key)}</span>
                      {/* A 0 without Gmail isn't measured; a count above 0 is real (NS-425). */}
                      <span>{!gmail && g.rate.k === 0 ? NOT_MEASURED : rateText(g.rate)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
        <DiagnosticsSection />
        <TimeToApplySection />
        <CheckTimeSection />
        <LatencySection />
        <TrackerSection />
        <BackfillSection />
      </div>
    </AppShell>
  );
}

function MetricsHeading() {
  return (
    <div className={styles.heading}>
      <span className="icon-chip">
        <Icon name="briefcase" />
      </span>
      <h1>How your applications are doing</h1>
    </div>
  );
}
