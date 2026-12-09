import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { applicationLane, needsInput, operatingMode } from "../src/activity";
import { AppShell } from "../src/app-shell";
import { QueueBody, whoFor } from "../src/approvals";
import { CantReach, Unreadable } from "../src/cant-reach";
import { webConfig } from "../src/config";
import { DeadLettersBody } from "../src/dead-letters";
import { HandoffsBody, handoffCards } from "../src/handoffs";
import { statusView } from "../src/health";
import { Icon } from "../src/icons";
import { InterviewsBody } from "../src/interviews";
import { JobsBody, postedWords } from "../src/jobs";
import { MetricsBody } from "../src/metrics";
import { ApplicationsBody, cardTitle, changedAgo, STATUS_WORDS } from "../src/pipeline";
import { needsLinks } from "../src/progress";
import { SendForMeBody } from "../src/send-for-me";
import { readSession, SESSION_COOKIE, todayView } from "../src/session";
import { SetupBody, todaySetup } from "../src/setup";
import { dotStatus, FeedBody, HealthBody, readApi } from "../src/system";
import { mainNote, problemLine, todayMain, todayTiles } from "../src/today";
import { TryAgain } from "../src/try-again";
import { AddJobForm } from "./jobs/add-job-form";
import { LiveFeed } from "./live-feed";
import { NeedsYourHands } from "./needs-your-hands";
import { Notifications } from "./notifications";
import { ThisWeek } from "./this-week";
import { WorkingNow } from "./working-now";

// Asked for on every request: the answer depends on Paul's session, never on a cached build.
export const dynamic = "force-dynamic";

// Today (NS-156). The guard is todayView (src/session.ts): signed out redirects, an unreachable
// API shows a notice, and only Paul gets the page. Since NS-153 it also shows the health dot and
// the live activity feed. Since NS-296 it opens with whether Northstar is running and, until
// everything is set up, what to do next; the account buttons sit at the bottom.
export default async function TodayPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [
    session,
    health,
    feed,
    handoffs,
    approvals,
    setupFacts,
    stuck,
    metrics,
    interviews,
    applications,
    sending,
    jobs,
  ] = await Promise.all([
    readSession(deps),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/feed?limit=20", FeedBody),
    readApi(deps, "/handoffs", HandoffsBody),
    readApi(deps, "/approvals", QueueBody),
    readApi(deps, "/setup", SetupBody),
    readApi(deps, "/dead-letters", DeadLettersBody),
    readApi(deps, "/pipeline/metrics", MetricsBody),
    readApi(deps, "/interviews", InterviewsBody),
    // "Working on now" (NS-318 slice 2b): the first answer, then the browser asks every 5 s.
    readApi(deps, "/applications", ApplicationsBody),
    readApi(deps, "/settings/send-for-me", SendForMeBody),
    readApi(deps, "/jobs", JobsBody),
  ]);
  // The number tiles (NS-328 slice 4d), counted from the same lists and report their pages show.
  const tiles = todayTiles(approvals, handoffs, metrics);
  const cards = handoffs.kind === "ok" ? handoffCards(handoffs.body.items) : [];
  // Whether Northstar is running and what's left to set up (NS-296, from NS-297's GET /setup).
  const setup = todaySetup(setupFacts);
  const main = todayMain(
    setup.kind === "read" ? setup.left.length : null,
    handoffs.kind === "ok" ? handoffs.body.items.length : null,
    approvals.kind === "ok" ? approvals.body.items.length : null,
    setup.kind === "read" ? (setup.left[0]?.key ?? null) : null,
    // Sending is on with no browser to send with (NS-360 slice 2).
    health.kind === "ok" &&
      health.body.subsystems.some((part) => part.kind === "setup" && part.health === "down"),
  );
  // Who the oldest waiting request is for, so "Up next" names it (text only, from the Queue).
  const firstWaiting =
    approvals.kind === "ok" && approvals.body.items[0] ? whoFor(approvals.body.items[0]) : null;
  // What needs a look: Status's own count, plus the items stuck under "Needs your attention".
  const problem = problemLine(
    health.kind === "ok" && stuck.kind === "ok"
      ? statusView(health.body, () => "").needs + stuck.body.items.length
      : health.kind === "ok"
        ? statusView(health.body, () => "").needs
        : null,
  );
  const sendingPaused =
    health.kind === "ok" &&
    health.body.subsystems.some(
      (part) =>
        part.kind === "switch" && part.subsystem === "auto_apply" && part.health !== "healthy",
    );
  const mode = operatingMode(
    setupFacts.kind === "ok" ? setupFacts.body.running : null,
    sending.kind === "ok" && health.kind === "ok" ? sending.body.on : null,
    sendingPaused,
    sending.kind === "ok" && sending.body.otherRules > 0,
  );
  const loaded = applications.kind === "ok" ? applications.body.items : null;
  const queued = loaded?.filter((application) => applicationLane(application) === "queue").length;
  const blockedApps = loaded?.filter(needsInput) ?? [];
  const recentSent = loaded
    ?.filter((application) => applicationLane(application) === "sent")
    .slice(0, 4);
  const now = Date.now();
  const view = todayView(session);
  if ("redirect" in view) redirect(view.redirect);
  if (view.render === "unreachable") {
    return (
      <AppShell current="/">
        <div className="card">
          <h1>Activity</h1>
          <CantReach />
        </div>
      </AppShell>
    );
  }
  return (
    <AppShell current="/" health={dotStatus(health)} wide>
      <header className="workspace-heading activity-heading">
        <div>
          <h1>Activity</h1>
        </div>
        <Link
          href={
            mode.label === "Sending paused" || mode.label === "Northstar is off"
              ? "/health"
              : "/settings/send-for-me"
          }
          className="mode-link"
          data-live={mode.label === "Automatic sending on"}
        >
          <span className="mode-dot" aria-hidden="true" />
          {mode.label}
          <Icon name="chevron" />
        </Link>
      </header>
      <div className="operating-note">
        <p className="muted">{mode.detail}</p>
        {problem ? (
          <p>
            {problem} <Link href="/health">View system status</Link>
          </p>
        ) : null}
      </div>
      <ul className="activity-summary card">
        <li>
          <Link href="/pipeline?lane=sent">
            <strong>
              {tiles.find((tile) => tile.label === "Applications sent")?.value ?? "Unavailable"}
            </strong>
            <span>Applications sent</span>
          </Link>
        </li>
        <li>
          <Link href="/pipeline?lane=queue">
            <strong>{queued ?? "Unavailable"}</strong>
            <span>In this queue</span>
          </Link>
        </li>
        <li>
          <Link href="/approvals">
            <strong>{approvals.kind === "ok" ? approvals.body.items.length : "Unavailable"}</strong>
            <span>Awaiting review</span>
          </Link>
        </li>
      </ul>
      <div className="today-grid">
        <div className="today-main">
          {main.href !== "/jobs" || blockedApps.length > 0 ? (
            <section className="attention-panel" aria-labelledby="attention-heading">
              <h2 id="attention-heading">Needs your attention</h2>
              <div className="grouped-list attention-list">
                {main.href !== "/jobs" ? (
                  <Link href={main.href} className="attention-row">
                    <span className="list-symbol" data-tone="warn">
                      <Icon name="inbox" />
                    </span>
                    <span>
                      <strong>{main.label}</strong>
                      {mainNote(main, firstWaiting) ? (
                        <small>{mainNote(main, firstWaiting)}</small>
                      ) : null}
                    </span>
                    <Icon name="chevron" />
                  </Link>
                ) : null}
                {blockedApps.slice(0, 3).map((application) => {
                  const base = `/pipeline/${encodeURIComponent(application.applicationId)}`;
                  const fixes = needsLinks(
                    application.progress?.needs ?? null,
                    application.applicationId,
                  );
                  const answers = fixes.find((fix) => fix.href === `${base}/answers`);
                  const action = answers ?? { href: base, label: "See what it needs" };
                  return (
                    <Link
                      key={application.applicationId}
                      href={action.href}
                      className="attention-row"
                    >
                      <span className="list-symbol" data-tone="warn">
                        <Icon name="alert" />
                      </span>
                      <span>
                        <strong>{cardTitle(application)}</strong>
                        <small>{action.label}</small>
                      </span>
                      <Icon name="chevron" />
                    </Link>
                  );
                })}
                {blockedApps.length > 3 ? (
                  <Link href="/pipeline?lane=attention">See all that need you</Link>
                ) : null}
              </div>
            </section>
          ) : null}

          {setup.kind === "unreadable" ? (
            <div className="card">
              <h2>Get started</h2>
              <p className="muted">{setup.line}</p>
              <p>
                <TryAgain />
              </p>
            </div>
          ) : setup.left.length > 0 ? (
            <div className="card" id="get-started">
              <h2>Get started</h2>
              <p className="muted">
                {setup.left.length === 1
                  ? "One thing left to set up."
                  : `${setup.left.length} things left to set up, in this order.`}
              </p>
              <ol className="setup-list">
                {setup.left.map((item) => (
                  <li key={item.key}>
                    <strong>{item.title}</strong>
                    <p className="muted">{item.why}</p>
                    {item.step.kind === "page" ? (
                      <Link href={item.step.href} className="link-arrow">
                        {item.step.label}
                      </Link>
                    ) : (
                      <>
                        <p>{item.step.label}</p>
                        {item.step.commands.map((command) => (
                          <pre key={command} className="command">
                            <code>{command}</code>
                          </pre>
                        ))}
                      </>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {/* A list that can't be read is said out loud, never left out (fail small). */}
          {handoffs.kind === "ok" ? null : (
            <div className="card">
              <h2>Needs your hands</h2>
              <Unreadable
                what="Applications that need your hands"
                unreachable={handoffs.kind === "unreachable"}
              />
            </div>
          )}
          {/* Shown only when a challenge stopped an application (NS-121). */}
          {cards.length > 0 ? (
            <div className="card" id="needs-your-hands">
              <h2>Needs your hands</h2>
              <p className="muted">
                A check only you can pass stopped these. Open the page, finish it yourself, then say
                what happened.
              </p>
              <NeedsYourHands cards={cards} />
            </div>
          ) : null}
          <section className="activity-section" aria-labelledby="working-now">
            <h2 id="working-now" className="card-title">
              Application progress
            </h2>
            <div className="grouped-list progress-list">
              <WorkingNow initial={applications.kind === "ok" ? applications.body.items : null} />
            </div>
          </section>
          {/* Nothing has happened yet: offer the quickest way to start (NS-323). Up next keeps
              the page's one main button. */}
          {feed.kind === "ok" && feed.body.items.length === 0 ? (
            <div className="card">
              <AddJobForm main={false} />
            </div>
          ) : null}
          <section className="activity-section activity-feed" aria-labelledby="recent-activity">
            <h2 id="recent-activity">Recent activity</h2>
            {feed.kind === "ok" ? null : (
              <Unreadable what="Your activity" note="It fills in once it can." />
            )}
            {/* Always mounted, so polling picks the feed up once the API can read it again. */}
            <LiveFeed initial={feed.kind === "ok" ? feed.body.items : []} />
          </section>
        </div>
        <aside className="today-side">
          {jobs.kind === "ok" && jobs.body.jobs.length > 0 ? (
            <section className="activity-section" aria-labelledby="job-matches">
              <h2 id="job-matches" className="card-title">
                Jobs found for you
              </h2>
              <ul className="register-rows grouped-list">
                {jobs.body.jobs.slice(0, 4).map((job) => (
                  <li className="activity-job" key={job.id ?? job.rank}>
                    <strong>{job.title ?? "Job opening"}</strong>
                    <small>
                      {[job.company, job.location, postedWords(job.ageHours)]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </li>
                ))}
              </ul>
              <Link href="/jobs">See all jobs</Link>
            </section>
          ) : null}
          {recentSent && recentSent.length > 0 ? (
            <section className="activity-section" aria-labelledby="recent-sent">
              <h2 id="recent-sent" className="card-title">
                Latest sent updates
              </h2>
              <ul className="register-rows grouped-list">
                {recentSent.map((application) => (
                  <li key={application.applicationId}>
                    <Link
                      className="attention-row"
                      href={`/pipeline/${encodeURIComponent(application.applicationId)}`}
                    >
                      <span>
                        <strong>{cardTitle(application)}</strong>
                        <small>
                          {STATUS_WORDS[application.status]} ·{" "}
                          {changedAgo(application.updatedAt, now)}
                        </small>
                      </span>
                      <Icon name="chevron" />
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href="/pipeline?lane=sent">See sent applications</Link>
            </section>
          ) : null}
          <section className="activity-section" aria-labelledby="this-week">
            <h2 id="this-week" className="card-title">
              <Icon name="calendar" />
              This week
            </h2>
            {interviews.kind === "ok" ? (
              <ThisWeek items={interviews.body.items} />
            ) : (
              <Unreadable what="Your interviews" />
            )}
          </section>
          {/* Web push (NS-193): a notification when something is waiting for Paul. The setup
              checklist's "Turn on notifications" step links here. */}
          <section className="activity-section" aria-labelledby="notifications-title">
            <h2 id="notifications-title" className="card-title">
              <Icon name="inbox" />
              Notifications
            </h2>
            <div id="notifications">
              <Notifications />
            </div>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
