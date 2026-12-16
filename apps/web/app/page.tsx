import {
  ArrowUpRight,
  BriefcaseBusiness,
  CalendarDays,
  ChevronRight,
  Hand,
  History,
  Layers,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  UserRound,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { operatingMode } from "../src/activity";
import {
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
import { LetterOffer } from "../src/cover-letter";
import { CoverLetterOffer } from "../src/cover-letter-offer";
import { DeadLettersBody } from "../src/dead-letters";
import { HandoffsBody, handoffCards } from "../src/handoffs";
import { statusView } from "../src/health";
import { ProposalsBody } from "../src/inbox";
import { InterviewsBody } from "../src/interviews";
import { JobGrade } from "../src/job-grade";
import { jobPage } from "../src/job-page";
import { freshMatch, JobsBody, type JobView, jobLocation } from "../src/jobs";
import { LoopsBody } from "../src/loops";
import { MotionSurface } from "../src/motion-surface";
import { reviewWork } from "../src/nav-status";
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
import { radarCompanies } from "../src/scanning";
import { profileSendOn, SendForMeBody } from "../src/send-for-me";
import { readSession, SESSION_COOKIE, todayView } from "../src/session";
import { mainSetup, SetupBody, type SetupItem, todaySetup } from "../src/setup";
import { activitySetup, hasQuestions, SETUP_LATER } from "../src/setup-flow";
import { dotStatus, FeedBody, HealthBody, readApi } from "../src/system";
import { mainNote, problemLine, todayMain } from "../src/today";
import { TryAgain } from "../src/try-again";
import { ListRow, Monogram, PillLink, RowList, SectionHeader } from "../src/ui";
import { WaitingBody, waitingView } from "../src/waiting-to-send";
import { ActivityFeed } from "./activity-feed";
import { ActivitySetup } from "./activity-setup";
import { RequestGrade } from "./approvals/request-grade";
import { AutoApproved } from "./auto-approved";
import { StuckWork } from "./health/stuck-work";
import { AddJobForm } from "./jobs/add-job-form";
import { LiveFeed } from "./live-feed";
import { NeedsYourHands } from "./needs-your-hands";
import hands from "./needs-your-hands.module.css";
import { ScanStatus } from "./scan-status";
import { SuggestionSection } from "./settings/domains/suggestion-list";
import { ThisWeek } from "./this-week";

// Asked for on every request: the answer depends on Paul's session, never on a cached build.
export const dynamic = "force-dynamic";

// Activity (NS-156 as Today; NS-366, issue 746, in Paul's order): "Fresh matches", then
// Sent · In queue · Needs you with one row per application. Below them, what still needs a place
// on the home page: the next thing to do (first, #574), setup, "Finish it yourself", the event feed, this week's
// interviews and notifications. The guard is todayView (src/session.ts): signed out redirects, an
// unreachable API shows CantReach, and only Paul gets the page.
export default async function ActivityPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  const manual = (await searchParams)?.setup === "1";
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
    offer,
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
    readApi(deps, "/jobs?view=fresh&strong=true", JobsBody),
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
    readApi(deps, "/profile/cover-letter/offer", LetterOffer),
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
      ? handoffCards(
          handoffs.body.items,
          handoffs.body.extensionReady === true,
          applications.kind === "ok" ? applications.body.items : [],
        )
      : [];
  // What's left to set up (NS-296, from NS-297's GET /setup).
  // Without the queue, don't mistake a returning user for a new one. Keep the ordinary
  // setup links available alongside manual reentry until that read recovers.
  const showGuide = manual || applications.kind === "ok";
  const setup = activitySetup(
    todaySetup(setupFacts, pushKey.kind === "ok" ? pushKey.body.publicKey !== null : null),
    showGuide,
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
    applications.body.items.some((a) => !a.pickup && isWorking(a.progress));
  const matches = jobs.kind === "ok" ? newestMatches(jobs.body.jobs, 3) : [];
  const strongMatchCount =
    jobs.kind === "ok"
      ? (jobs.body.pagination?.total ?? jobs.body.jobs.filter(freshMatch).length)
      : null;
  const appCounts = applications.kind === "ok" ? segmentCounts(applications.body.items) : null;
  const needsYouCount = reviewWork(approvals, handoffs, applications).count;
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

  const nextAction =
    main.href !== "/jobs" ? (
      <section className="up-next-banner" aria-labelledby="up-next">
        <div className="up-next-copy">
          <p className="up-next-eyebrow">Up next</p>
          <h2 id="up-next">{main.label}</h2>
          {mainNote(main, firstWaiting) ? (
            <p className="muted">
              {mainNote(main, firstWaiting)}{" "}
              {main.href === "/approvals" &&
              firstWaiting &&
              approvals.kind === "ok" &&
              approvals.body.items[0] ? (
                <RequestGrade item={approvals.body.items[0]} />
              ) : null}
            </p>
          ) : null}
        </div>
        <Link href={main.href} className="primary up-next-action">
          {main.href === "#needs-your-hands" ? "Review steps" : main.label}
        </Link>
      </section>
    ) : null;
  return (
    <AppShell current="/" health={dotStatus(health)}>
      <MotionSurface as="header" className="activity-command">
        <div className="activity-command-title">
          <h1>Your activity</h1>
          <p className="activity-command-sub">{mode.label}</p>
        </div>
        <Link
          href="/pipeline?view=live"
          className="live-chip inline-flex min-h-(--tap) shrink-0 items-center gap-2 rounded-full border border-hairline bg-track px-4 text-sub font-medium text-ink no-underline hover:bg-hover"
          data-working={working ? "true" : "false"}
        >
          <span className="live-chip-dot size-2 rounded-full" aria-hidden="true" />
          See progress <ArrowUpRight size={17} aria-hidden="true" />
        </Link>
      </MotionSurface>
      {offer.kind === "ok" && offer.body.show && <CoverLetterOffer />}

      <section className="kpi-grid" aria-label="At a glance">
        <Link href="/jobs?fresh=true" className="kpi-card" data-accent="sky">
          <span className="shortcut">
            <Sparkles aria-hidden="true" size={21} />
          </span>
          <span className="kpi-label">Strong matches</span>
          <span className="kpi-value">{strongMatchCount ?? "—"}</span>
        </Link>
        <Link href="/pipeline?view=list&lane=queue" className="kpi-card" data-accent="indigo">
          <span className="shortcut">
            <Layers aria-hidden="true" size={21} />
          </span>
          <span className="kpi-label">In queue</span>
          <span className="kpi-value">{appCounts ? appCounts.queue : "—"}</span>
        </Link>
        <Link href="/pipeline?view=list&lane=sent" className="kpi-card" data-accent="success">
          <span className="shortcut">
            <Send aria-hidden="true" size={21} />
          </span>
          <span className="kpi-label">Sent</span>
          <span className="kpi-value">{appCounts ? appCounts.sent : "—"}</span>
        </Link>
        <Link
          href="/approvals"
          className="kpi-card"
          data-accent="needs"
          data-hot={needsYouCount !== null && needsYouCount > 0 ? "true" : "false"}
        >
          <span className="shortcut">
            <Hand aria-hidden="true" size={21} />
          </span>
          <span className="kpi-label">Needs review</span>
          <span className="kpi-value">{needsYouCount ?? "—"}</span>
        </Link>
      </section>

      {/* Keep time-sensitive undo controls ahead of even a long setup step. */}
      <AutoApproved />
      {showGuide && setupFacts.kind === "ok" ? (
        <ActivitySetup
          key={manual ? "manual" : "automatic"}
          facts={setupFacts.body}
          mode={mode}
          manual={manual}
          later={jar.get(SETUP_LATER)?.value === "1"}
          returning={applications.kind !== "ok" || applications.body.items.length > 0}
          questions={
            applications.kind === "ok" &&
            applications.body.items.some((app) => hasQuestions(app.progress))
          }
          match={
            matches[0]?.id
              ? {
                  href: jobPage(matches[0].id),
                  label:
                    [matches[0].title, matches[0].company].filter(Boolean).join(" at ") ||
                    "your match",
                }
              : null
          }
        >
          {nextAction}
        </ActivitySetup>
      ) : (
        nextAction
      )}

      <div className="mt-5">
        <ScanStatus
          initial={loops.kind === "ok" ? loops.body : null}
          companies={radarCompanies(jobs.kind === "ok" ? jobs.body.jobs : [])}
        />
      </div>
      <div className="activity-shortcuts">
        <Link href="/settings/profile">
          <UserRound size={17} aria-hidden="true" />
          My profile
        </Link>
        <Link href="/interviews">
          <CalendarDays size={17} aria-hidden="true" />
          Interviews
        </Link>
        <Link href="/career-dna">
          <Sparkles size={17} aria-hidden="true" />
          Career DNA
        </Link>
        <Link href="/grow">
          <Sprout size={17} aria-hidden="true" />
          Grow
        </Link>
        <Link href="/health#pause-or-resume">
          <SlidersHorizontal size={17} aria-hidden="true" />
          Pause or resume
        </Link>
      </div>

      {/* A list that can't be read is said out loud, never left out (fail small). */}
      {handoffs.kind === "ok" ? null : (
        <div className="card mt-8">
          <h2>Finish it yourself</h2>
          <Unreadable
            what="Applications to finish yourself"
            unreachable={handoffs.kind === "unreachable"}
          />
        </div>
      )}
      {/* Keep unresolved steps visible even when application details could not be read. */}
      {cards.length > 0 ? (
        <section
          className={`card mt-8 ${hands.section}`}
          id="needs-your-hands"
          aria-labelledby="finish-title"
        >
          <h2 id="finish-title">
            Finish it yourself <span className={hands.count}>{cards.length}</span>
          </h2>
          <p className={hands.intro}>{handsIntro(cards)}</p>
          <NeedsYourHands cards={cards} />
        </section>
      ) : null}

      {/* Stuck work surfaced right on Activity when anything needs Paul; hidden when clear. */}
      {stuck.kind === "ok" ? (
        <StuckWork items={stuck.body.items} card hideWhenEmpty className="mt-8" />
      ) : (
        <div className="card mt-8" id="needs-your-attention">
          <h2>Needs your attention</h2>
          <Unreadable
            what="Items needing your attention"
            unreachable={stuck.kind === "unreachable"}
          />
        </div>
      )}

      {waiting === null ? null : (
        <div className={`card${main.href !== "/jobs" ? " mt-8" : ""}`} id="waiting-to-send">
          <h2>{waiting.line}</h2>
          {waiting.meaning === null ? null : <p className="muted">{waiting.meaning}</p>}
          {waiting.link ? <PillLink href={waiting.link.href}>{waiting.link.text}</PillLink> : null}
        </div>
      )}

      <section
        className={`flex flex-col gap-3${
          main.href !== "/jobs" ||
          waiting !== null ||
          cards.length > 0 ||
          stuck.kind !== "ok" ||
          stuck.body.items.length > 0
            ? " mt-8"
            : ""
        }`}
        aria-labelledby="new-jobs"
      >
        <SectionHeader id="new-jobs">Fresh matches</SectionHeader>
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

      <details className="home-group" name="home-panel">
        <summary>
          <BriefcaseBusiness aria-hidden="true" size={19} />
          Applications
          <ChevronRight aria-hidden="true" size={17} />
        </summary>{" "}
        <section className="flex flex-col gap-3" aria-label="Your applications">
          {/* Visible, so "Needs you 2" reads as applications, apart from Review's count (#574
            item 2). */}

          <ActivityFeed initial={applications.kind === "ok" ? applications.body.items : null} />
        </section>
      </details>
      <details className="home-group" name="home-panel">
        <summary>
          <CalendarDays aria-hidden="true" size={19} />
          This week & results
          <ChevronRight aria-hidden="true" size={17} />
        </summary>{" "}
        <section className="mt-8" aria-labelledby="this-week">
          <SectionHeader id="this-week">Interviews</SectionHeader>
          {interviews.kind === "ok" ? (
            <ThisWeek items={interviews.body.items} />
          ) : (
            <Unreadable what="Your interviews" />
          )}
        </section>
        {/* What Northstar did for Paul (NS-414): this week, the time saved (an estimate), who wrote
          back by job site and by resume, and one next step. Never a .primary: Up next has it.
          Hidden until the first application went out (NS-425). */}
        {results.kind === "ok" && !showResults(results.body) ? null : (
          <section className="mt-8 flex flex-col gap-3" aria-labelledby="your-results">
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
      </details>
      <details className="home-group" name="home-panel">
        <summary>
          <History aria-hidden="true" size={19} />
          Activity history
          <ChevronRight aria-hidden="true" size={17} />
        </summary>{" "}
        <section className="activity-section activity-feed" aria-label="Recent activity">
          {feed.kind === "ok" ? null : (
            <Unreadable what="Your activity" note="It fills in once it can." />
          )}
          {/* Always mounted, so polling picks the feed up once the API can read it again. */}
          <LiveFeed
            initial={feed.kind === "ok" ? feed.body.items : []}
            readable={feed.kind === "ok"}
          />
        </section>
      </details>
      {/* Required help stays visible: a note-only setup action must never target a closed panel. */}
      {setup.kind === "unreadable" ? (
        <div className="card mt-8">
          <h2>Get started</h2>
          <p className="muted">{setup.line}</p>
          <p>
            <TryAgain />
          </p>
        </div>
      ) : setup.left.length > 0 ? (
        <div className="card mt-8" id="get-started">
          <h2>Get started</h2>
          <p className="muted">
            {setup.left.length === 1
              ? "One thing left to set up."
              : `${setup.left.length} things left to set up, in this order.`}
          </p>
          <SetupList items={setup.left} />
        </div>
      ) : null}
      <details className="home-group" name="home-panel">
        <summary>
          <SlidersHorizontal aria-hidden="true" size={19} />
          Setup & automation
          <ChevronRight aria-hidden="true" size={17} />
        </summary>{" "}
        {/* Always mounted (it draws nothing while empty), so its answer stays after the last one. */}
        <SuggestionSection
          suggestions={suggestions.shown}
          more={
            suggestions.more
              ? { href: `${DOMAINS_HREF}#suggestions`, label: "See all suggested addresses" }
              : null
          }
          className="mt-8 flex flex-col gap-3"
          labelledBy="suggested-addresses"
        >
          <SectionHeader id="suggested-addresses">{SUGGESTIONS_TITLE}</SectionHeader>
        </SuggestionSection>
        {setup.kind === "read" && setup.optional.length > 0 ? (
          <div className="card mt-8">
            <h2>Optional setup</h2>
            <SetupList items={setup.optional} />
          </div>
        ) : null}
        <section className="mt-8" aria-labelledby="how-sending-works">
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
        {/* Nothing has happened yet: offer the quickest way to start (NS-323). */}
        {feed.kind === "ok" && feed.body.items.length === 0 ? (
          <div className="card mt-8">
            <AddJobForm main={false} />
          </div>
        ) : null}
      </details>
    </AppShell>
  );
}

// One new match's row: its company's mark, title, company and place, and when it was posted.
function MatchRow({ job }: { job: JobView }) {
  return (
    <ListRow
      lead={<Monogram name={job.company ?? job.title ?? ""} />}
      title={
        <>
          {job.company && <span className="employer">{job.company}</span>}
          {job.title ?? "Job opening"}
        </>
      }
      subtitle={jobLocation(job)}
      trailing={
        <>
          <JobGrade score={job.fit?.score} band={job.fit?.band} />
          <span className="posting-age">
            {job.firstSeenOnly ? "First seen " : ""}
            {job.firstSeenOnly ? postedAgo(job.ageHours).toLowerCase() : postedAgo(job.ageHours)}
            {job.id && <ChevronRight size={17} aria-hidden="true" />}
          </span>
        </>
      }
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
