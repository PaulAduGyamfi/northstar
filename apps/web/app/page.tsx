import { Bell, Briefcase, Check, Clock } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { operatingMode } from "../src/activity";
import {
  companyPlace,
  handsIntro,
  newestMatches,
  noMatchesLine,
  postedAgo,
  segmentCounts,
} from "../src/activity-feed";
import { AppShell } from "../src/app-shell";
import { QueueBody, whoFor } from "../src/approvals";
import { CantReach, Unreadable } from "../src/cant-reach";
import {
  activitySuggestions,
  DOMAINS_HREF,
  DomainsBody,
  SUGGESTIONS_TITLE,
} from "../src/company-domains";
import { webConfig } from "../src/config";
import { DeadLettersBody } from "../src/dead-letters";
import { HandoffsBody, handoffCards } from "../src/handoffs";
import { statusView } from "../src/health";
import { ProposalsBody } from "../src/inbox";
import { InterviewsBody } from "../src/interviews";
import { jobPage } from "../src/job-page";
import { JobsBody, type JobView } from "../src/jobs";
import { LoopsBody } from "../src/loops";
import { ApplicationsBody } from "../src/pipeline";
import { isWorking } from "../src/progress";
import { KeyBody as PushKeyBody } from "../src/push";
import {
  anyRuleOn,
  RESULTS_TITLE,
  type ResultRow,
  ResultsBody,
  repliesNote,
  repliesState,
  resultRows,
  resultsNext,
  savedLine,
  showResults,
  weekLines,
} from "../src/results";
import { profileSendOn, SendForMeBody } from "../src/send-for-me";
import { readSession, SESSION_COOKIE, todayView } from "../src/session";
import { mainSetup, SetupBody, type SetupItem, todaySetup } from "../src/setup";
import { dotStatus, FeedBody, HealthBody, readApi } from "../src/system";
import { mainNote, problemLine, todayMain } from "../src/today";
import { TryAgain } from "../src/try-again";
import { ListRow, Monogram, PillLink, RowList, SectionHeader } from "../src/ui";
import { WaitingBody, waitingView } from "../src/waiting-to-send";
import { ActivityFeed } from "./activity-feed";
import { AutoApproved } from "./auto-approved";
import { CommandTrigger } from "./command-palette";
import { AddJobForm } from "./jobs/add-job-form";
import { LiveFeed } from "./live-feed";
import { NeedsYourHands } from "./needs-your-hands";
import { Notifications } from "./notifications";
import { ScanStatus } from "./scan-status";
import { SuggestionSection } from "./settings/domains/suggestion-list";
import { ThemeQuickButton } from "./theme-toggle";
import { ThisWeek } from "./this-week";

// Asked for on every request: the answer depends on Paul's session, never on a cached build.
export const dynamic = "force-dynamic";

// Activity (NS-156 as Today; NS-366, issue 746, in Paul's order): "New jobs found for you", then
// Sent · In queue · Needs you with one row per application. Below them, what still needs a place
// on the home page: the next thing to do (first, #574), setup, "Finish it yourself", the event feed, this week's
// interviews and notifications. The guard is todayView (src/session.ts): signed out redirects, an
// unreachable API shows CantReach, and only Paul gets the page.
export default async function ActivityPage() {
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
    interviews,
    applications,
    sending,
    jobs,
    waitingRead,
    pushKey,
    domains,
    results,
    proposals,
    loops,
  ] = await Promise.all([
    readSession(deps),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/feed?limit=20", FeedBody),
    readApi(deps, "/handoffs", HandoffsBody),
    readApi(deps, "/approvals", QueueBody),
    readApi(deps, "/setup", SetupBody),
    readApi(deps, "/dead-letters", DeadLettersBody),
    readApi(deps, "/interviews", InterviewsBody),
    // The feed's first answer; the browser then asks again every 5 s (ActivityFeed).
    readApi(deps, "/applications", ApplicationsBody),
    readApi(deps, "/settings/send-for-me", SendForMeBody),
    readApi(deps, "/jobs?strong=true", JobsBody),
    readApi(deps, "/system/waiting-to-send", WaitingBody),
    // Whether notifications' keys are set, so the setup step never points at a missing button.
    readApi(deps, "/push/key", PushKeyBody),
    // Company addresses Northstar suggests (NS-404 slice 2), answered here with one tap.
    readApi(deps, "/settings/domains", DomainsBody),
    // "Your results" (NS-414): what Northstar did this week, and who wrote back.
    readApi(deps, "/pipeline/results", ResultsBody),
    // Emails that may change an application (NS-321), so "Heard back" says they wait (NS-425).
    readApi(deps, "/inbox/status-proposals", ProposalsBody),
    readApi(deps, "/system/loops", LoopsBody),
  ]);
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

  const cards =
    handoffs.kind === "ok"
      ? handoffCards(handoffs.body.items, handoffs.body.extensionReady === true)
      : [];
  // What's left to set up (NS-296, from NS-297's GET /setup).
  const setup = todaySetup(
    setupFacts,
    pushKey.kind === "ok" ? pushKey.body.publicKey !== null : null,
  );
  // The one next thing to do (NS-328): set up, finish a handoff, or review what waits.
  // A pause Paul chose and the browser step never take it (NS-377, `mainSetup`).
  const setupForMain = setup.kind === "read" ? mainSetup(setup.left) : null;
  const main = todayMain(
    setupForMain === null ? null : setupForMain.length,
    handoffs.kind === "ok" ? handoffs.body.items.length : null,
    approvals.kind === "ok" ? approvals.body.items.length : null,
    setupForMain === null ? null : (setupForMain[0]?.key ?? null),
    // Sending is on with no browser to send with (NS-360 slice 2).
    health.kind === "ok" &&
      health.body.subsystems.some((part) => part.kind === "setup" && part.health === "down"),
  );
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
  // The built-in "Your profile only" rule sends by itself too (ADR-0050, NS-425).
  const profileOn = profileSendOn(health.kind === "ok" ? health.body.subsystems : null);
  const mode = operatingMode(
    setupFacts.kind === "ok" ? setupFacts.body.running : null,
    sending.kind === "ok" && health.kind === "ok" ? sending.body.on : null,
    sendingPaused,
    sending.kind === "ok" && sending.body.otherRules > 0,
    profileOn,
  );
  // The Live chip's dot is green only while the API says Northstar is moving an application.
  const working =
    applications.kind === "ok" &&
    applications.body.items.some((a) => a.progress && isWorking(a.progress));
  const matches = jobs.kind === "ok" ? newestMatches(jobs.body.jobs) : [];
  const strongMatchCount =
    jobs.kind === "ok"
      ? jobs.body.jobs.filter((job) => job.fit?.band === "queue" && !job.application).length
      : null;
  const appCounts = applications.kind === "ok" ? segmentCounts(applications.body.items) : null;
  const needsYouCount =
    approvals.kind === "ok" && handoffs.kind === "ok"
      ? approvals.body.items.length + handoffs.body.items.length
      : approvals.kind === "ok"
        ? approvals.body.items.length
        : handoffs.kind === "ok"
          ? handoffs.body.items.length
          : null;
  // Approved applications that can't go out now (NS-384 slice 2), shown before the job list.
  const waiting = waitingView(waitingRead);
  // The one step "Your results" points to (NS-414); a rule it can't read is never suggested.
  const nextFromResults =
    results.kind === "ok"
      ? resultsNext(
          results.body,
          anyRuleOn(sending.kind === "ok" ? sending.body.on : null, profileOn),
          // What waits for Paul comes first (NS-432).
          {
            hands: handoffs.kind === "ok" ? handoffs.body.items.length : null,
            approvals: approvals.kind === "ok" ? approvals.body.items.length : null,
          },
        )
      : null;
  // Replies come only from Gmail (NS-425): without it they read "connect Gmail", never 0.
  const replies = repliesState(
    setupFacts.kind === "ok"
      ? { connected: setupFacts.body.googleConnected, working: setupFacts.body.googleWorking }
      : null,
    proposals.kind === "ok" ? proposals.body.items.length : null,
  );
  const note = repliesNote(replies);
  // Suggested company addresses: a few here, the rest on Settings. An unreadable list shows
  // nothing here; Settings says it can't be read.
  const suggestions = activitySuggestions(domains.kind === "ok" ? domains.body.suggestions : null);

  return (
    <AppShell current="/" health={dotStatus(health)} wide>
      <header className="apple-header">
        <div className="apple-header-title">
          <h1>Activity</h1>
          <Link
            href={
              mode.label === "Sending paused" || mode.label === "Northstar is off"
                ? "/health"
                : "/settings/send-for-me"
            }
            className="apple-mode-inline"
            data-live={mode.label === "Automatic sending on" ? "true" : "false"}
          >
            <span className="mode-dot" aria-hidden="true" />
            <span>{mode.label}</span>
          </Link>
        </div>
        <div className="activity-command-actions">
          <CommandTrigger />
          <ThemeQuickButton />
          <Link
            href="/pipeline?view=live"
            className="live-chip inline-flex min-h-(--tap) shrink-0 items-center gap-2 rounded-full border border-hairline bg-surface px-4 text-sub font-medium text-ink no-underline hover:bg-hover"
            data-working={working ? "true" : "false"}
          >
            <span className="live-chip-dot size-2 rounded-full" aria-hidden="true" />
            See progress
          </Link>
        </div>
      </header>

      <section className="apple-widgets" aria-label="At a glance">
        <Link href="/jobs" className="apple-widget" data-color="blue">
          <span className="apple-widget-top">
            <span className="apple-widget-icon" aria-hidden="true">
              <Briefcase className="size-4" strokeWidth={2.1} />
            </span>
            <span className="apple-widget-value">{strongMatchCount ?? "—"}</span>
          </span>
          <span className="apple-widget-label">Strong matches</span>
        </Link>
        <Link href="/pipeline?view=queue" className="apple-widget" data-color="indigo">
          <span className="apple-widget-top">
            <span className="apple-widget-icon" aria-hidden="true">
              <Clock className="size-4" strokeWidth={2.1} />
            </span>
            <span className="apple-widget-value">{appCounts ? appCounts.queue : "—"}</span>
          </span>
          <span className="apple-widget-label">In queue</span>
        </Link>
        <Link href="/pipeline?view=list" className="apple-widget" data-color="green">
          <span className="apple-widget-top">
            <span className="apple-widget-icon" aria-hidden="true">
              <Check className="size-4" strokeWidth={2.2} />
            </span>
            <span className="apple-widget-value">{appCounts ? appCounts.sent : "—"}</span>
          </span>
          <span className="apple-widget-label">Sent</span>
        </Link>
        <Link
          href="/approvals"
          className="apple-widget"
          data-color="orange"
          data-hot={needsYouCount !== null && needsYouCount > 0 ? "true" : "false"}
        >
          <span className="apple-widget-top">
            <span className="apple-widget-icon" aria-hidden="true">
              <Bell className="size-4" strokeWidth={2.1} />
            </span>
            <span className="apple-widget-value">{needsYouCount ?? "—"}</span>
          </span>
          <span className="apple-widget-label">Needs you</span>
        </Link>
      </section>

      {/* The one next thing to do, when it isn't just finding jobs (NS-328), first so Paul sees
          it before anything else (#574 item 3). */}
      {main.href !== "/jobs" ? (
        <section className="apple-up-next" aria-labelledby="up-next">
          <div className="up-next-copy">
            <p className="apple-up-next-kicker">Up next</p>
            <h2 id="up-next">{main.label}</h2>
            {mainNote(main, firstWaiting) ? (
              <p className="muted">{mainNote(main, firstWaiting)}</p>
            ) : null}
          </div>
          <Link href={main.href} className="primary up-next-action">
            {main.label}
          </Link>
        </section>
      ) : null}

      <div className="activity-workspace">
        <div className="activity-main">
          {/* What a rule approved, each with its two-minute Undo (NS-416); nothing while none. */}
          <AutoApproved />

          <ScanStatus initial={loops.kind === "ok" ? loops.body : null} />

          {waiting === null ? null : (
            <div className="card" id="waiting-to-send">
              <h2>{waiting.line}</h2>
              {waiting.meaning === null ? null : <p className="muted">{waiting.meaning}</p>}
              {waiting.link ? (
                <PillLink href={waiting.link.href}>{waiting.link.text}</PillLink>
              ) : null}
            </div>
          )}

          {/* A list that can't be read is said out loud, never left out (fail small). */}
          {handoffs.kind === "ok" ? null : (
            <div className="card">
              <h2>Finish it yourself</h2>
              <Unreadable
                what="Applications to finish yourself"
                unreachable={handoffs.kind === "unreachable"}
              />
            </div>
          )}
          {/* Shown only when a challenge stopped an application (NS-121). */}
          {cards.length > 0 ? (
            <div className="card" id="needs-your-hands">
              <h2>Finish it yourself</h2>
              <p className="muted">{handsIntro(cards)}</p>
              <NeedsYourHands cards={cards} />
            </div>
          ) : null}

          <section className="flex flex-col gap-3" aria-labelledby="new-jobs">
            <SectionHeader id="new-jobs">New jobs found for you</SectionHeader>
            {jobs.kind !== "ok" ? (
              <Unreadable what="New jobs" unreachable={jobs.kind === "unreachable"} />
            ) : matches.length === 0 ? (
              <p className="muted m-0">
                {noMatchesLine(setupFacts.kind === "ok" ? setupFacts.body : null)}
              </p>
            ) : (
              <RowList label="Newest matches">
                {matches.map((job) => (
                  <li key={job.id ?? job.rank}>
                    {/* Each match opens its own page (the job queue, slice 1). */}
                    {job.id === undefined ? (
                      <MatchRow job={job} />
                    ) : (
                      <Link
                        href={jobPage(job.id)}
                        className="row-link block text-ink no-underline hover:bg-hover"
                      >
                        <MatchRow job={job} />
                      </Link>
                    )}
                  </li>
                ))}
              </RowList>
            )}
            <PillLink href="/jobs">See all your jobs</PillLink>
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="your-applications">
            {/* Visible, so "Needs you 2" reads as applications, apart from To approve's count (#574
                item 2). */}
            <SectionHeader id="your-applications">Your applications</SectionHeader>
            <ActivityFeed initial={applications.kind === "ok" ? applications.body.items : null} />
          </section>

          {/* Nothing has happened yet: offer the quickest way to start (NS-323). */}
          {feed.kind === "ok" && feed.body.items.length === 0 ? (
            <div className="card">
              <AddJobForm main={false} />
            </div>
          ) : null}
        </div>

        <aside className="activity-rail" aria-label="Pulse and setup">
          {/* What Northstar did for Paul (NS-414): this week, the time saved (an estimate), who wrote
              back by job site and by resume, and one next step. Never a .primary: Up next has it.
              Hidden until the first application went out (NS-425). */}
          {results.kind === "ok" && !showResults(results.body) ? null : (
            <section className="flex flex-col gap-3" aria-labelledby="your-results">
              <SectionHeader id="your-results">{RESULTS_TITLE}</SectionHeader>
              {results.kind !== "ok" ? (
                <Unreadable what="Your results" unreachable={results.kind === "unreachable"} />
              ) : (
                <div className="card results-card">
                  {weekLines(results.body).map((line) => (
                    <p key={line} className="m-0">
                      {line}
                    </p>
                  ))}
                  {savedLine(results.body) ? (
                    <p className="muted m-0">{savedLine(results.body)}</p>
                  ) : null}
                  <ResultTable
                    title="Who wrote back, by job site"
                    rows={resultRows(results.body.bySource, "source", replies)}
                  />
                  <ResultTable
                    title="Who wrote back, by what was sent"
                    rows={resultRows(results.body.byVariant, "variant", replies)}
                  />
                  {/* One step only: replies that can't be counted yet come before the usual one. */}
                  {note ? (
                    <>
                      <p className="muted m-0">{note.line}</p>
                      <PillLink href={note.href}>{note.label}</PillLink>
                    </>
                  ) : nextFromResults ? (
                    <PillLink href={nextFromResults.href}>{nextFromResults.label}</PillLink>
                  ) : null}
                </div>
              )}
            </section>
          )}

          {/* Always mounted (it draws nothing while empty), so its answer stays after the last one. */}
          <SuggestionSection
            suggestions={suggestions.shown}
            more={
              suggestions.more
                ? { href: `${DOMAINS_HREF}#suggestions`, label: "See all suggested addresses" }
                : null
            }
            className="flex flex-col gap-3"
            labelledBy="suggested-addresses"
          >
            <SectionHeader id="suggested-addresses">{SUGGESTIONS_TITLE}</SectionHeader>
          </SuggestionSection>

          {setup.kind === "unreadable" ? (
            <div className="card">
              <h2>Get started</h2>
              <p className="muted">{setup.line}</p>
              <p>
                <TryAgain />
              </p>
            </div>
          ) : setup.left.length > 0 || setup.optional.length > 0 ? (
            <div className="card" id="get-started">
              <h2>Get started</h2>
              <p className="muted">
                {setup.left.length === 0
                  ? "You're set up. These are optional."
                  : setup.left.length === 1
                    ? "One thing left to set up."
                    : `${setup.left.length} things left to set up, in this order.`}
              </p>
              {setup.left.length > 0 ? <SetupList items={setup.left} /> : null}
              {setup.left.length > 0 && setup.optional.length > 0 ? (
                <h3 className="mt-6">Optional</h3>
              ) : null}
              {setup.optional.length > 0 ? <SetupList items={setup.optional} /> : null}
            </div>
          ) : null}

          <section aria-labelledby="this-week">
            <SectionHeader id="this-week">This week</SectionHeader>
            {interviews.kind === "ok" ? (
              <ThisWeek items={interviews.body.items} />
            ) : (
              <Unreadable what="Your interviews" />
            )}
          </section>

          <section aria-labelledby="how-sending-works">
            <SectionHeader id="how-sending-works">How Northstar is running</SectionHeader>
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
            </Link>
            <p className="muted">{mode.detail}</p>
            {problem ? (
              <p>
                {problem} <Link href="/health">See how Northstar is running</Link>
              </p>
            ) : null}
          </section>

          <section className="activity-section activity-feed" aria-labelledby="recent-activity">
            <SectionHeader id="recent-activity">What happened</SectionHeader>
            {feed.kind === "ok" ? null : (
              <Unreadable what="Your activity" note="It fills in once it can." />
            )}
            {/* Always mounted, so polling picks the feed up once the API can read it again. */}
            <LiveFeed
              initial={feed.kind === "ok" ? feed.body.items : []}
              readable={feed.kind === "ok"}
            />
          </section>

          {/* Web push (NS-193). The setup checklist's "Turn on notifications" step links here once its keys are set. */}
          <section aria-labelledby="notifications-title">
            <SectionHeader id="notifications-title">Notifications</SectionHeader>
            <div id="notifications">
              <Notifications />
            </div>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}

// One new match's row: its company's mark, title, company and place, and when it was posted.
function MatchRow({ job }: { job: JobView }) {
  return (
    <ListRow
      lead={<Monogram name={job.company ?? job.title ?? ""} />}
      title={job.title ?? "Job opening"}
      subtitle={companyPlace(job.company, job.location)}
      trailing={<span>{postedAgo(job.ageHours)}</span>}
    />
  );
}

// One "Your results" list: each job site or resume with who wrote back and who asked to
// interview. Nothing when there is no row yet.
function ResultTable({ title, rows }: { title: string; rows: readonly ResultRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="mt-4">{title}</h3>
      <ul className="results-list">
        {rows.map((row) => (
          <li key={row.label}>
            <strong>{row.label}</strong>
            <span className="muted">{row.replies}</span>
            <span className="muted">{row.interviews}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// One list of setup steps: each one's title, why, and the one place that does it.
function SetupList({ items }: { items: readonly SetupItem[] }) {
  return (
    <ol className="setup-list">
      {items.map((item) => (
        <li key={item.key}>
          <strong>{item.title}</strong>
          <p className="muted">{item.why}</p>
          {item.step.kind === "page" ? (
            <Link href={item.step.href} className="link-arrow">
              {item.step.label}
            </Link>
          ) : (
            <p>{item.step.label}</p>
          )}
        </li>
      ))}
    </ol>
  );
}
