import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../src/app-shell";
import { QueueBody } from "../src/approvals";
import { CantReach, Unreadable } from "../src/cant-reach";
import { webConfig } from "../src/config";
import { DeadLettersBody } from "../src/dead-letters";
import { HandoffsBody, handoffCards } from "../src/handoffs";
import { statusView } from "../src/health";
import { readSession, SESSION_COOKIE, todayView } from "../src/session";
import { SetupBody, todaySetup } from "../src/setup";
import { dotStatus, FeedBody, HealthBody, readApi } from "../src/system";
import { problemLine, todayCounts, todayMain } from "../src/today";
import { TryAgain } from "../src/try-again";
import { AddPasskey } from "./add-passkey";
import { AddJobForm } from "./jobs/add-job-form";
import { LiveFeed } from "./live-feed";
import { NeedsYourHands } from "./needs-your-hands";
import { Notifications } from "./notifications";
import { SignOutButton } from "./sign-out-button";

// Asked for on every request: the answer depends on Paul's session, never on a cached build.
export const dynamic = "force-dynamic";

// Today (NS-156). The guard is todayView (src/session.ts): signed out redirects, an unreachable
// API shows a notice, and only Paul gets the page. Since NS-153 it also shows the health dot and
// the live activity feed. Since NS-296 it opens with whether Northstar is running and, until
// everything is set up, what to do next; the account buttons sit at the bottom.
export default async function TodayPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [session, health, feed, handoffs, approvals, setupFacts, stuck] = await Promise.all([
    readSession(deps),
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/feed?limit=20", FeedBody),
    readApi(deps, "/handoffs", HandoffsBody),
    readApi(deps, "/approvals", QueueBody),
    readApi(deps, "/setup", SetupBody),
    readApi(deps, "/dead-letters", DeadLettersBody),
  ]);
  // What needs Paul (NS-207, DSH-003), counted from the same lists their pages show.
  const counts = todayCounts(approvals, handoffs);
  const cards = handoffs.kind === "ok" ? handoffCards(handoffs.body.items) : [];
  // Whether Northstar is running and what's left to set up (NS-296, from NS-297's GET /setup).
  const setup = todaySetup(setupFacts);
  const main = todayMain(
    setup.kind === "read" ? setup.left.length : null,
    handoffs.kind === "ok" ? handoffs.body.items.length : null,
    approvals.kind === "ok" ? approvals.body.items.length : null,
  );
  // What needs a look: Status's own count, plus the items stuck under "Needs your attention".
  const problem = problemLine(
    health.kind === "ok" && stuck.kind === "ok"
      ? statusView(health.body, () => "").needs + stuck.body.items.length
      : health.kind === "ok"
        ? statusView(health.body, () => "").needs
        : null,
  );
  const view = todayView(session);
  if ("redirect" in view) redirect(view.redirect);
  if (view.render === "unreachable") {
    return (
      <AppShell current="/">
        <div className="card">
          <h1>Today</h1>
          <CantReach />
        </div>
      </AppShell>
    );
  }
  return (
    <AppShell current="/" health={dotStatus(health)}>
      <div className="card">
        <h1>Today</h1>
        {setup.kind === "read" ? <p className="running-line">{setup.running}</p> : null}
        {/* A problem never hides behind "Northstar is running." (NS-328). */}
        {problem ? (
          <p>
            {problem} <Link href="/health">See what to do</Link>
          </p>
        ) : null}
        {/* The one next step that matters most (NS-328). */}
        <p>
          <Link href={main.href} className="primary">
            {main.label}
          </Link>
        </p>
      </div>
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
                  <Link href={item.step.href}>{item.step.label}</Link>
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
      <div className="card">
        <h2>What needs you</h2>
        <ul className="switch-list">
          {counts.map((c) => (
            <li key={c.label}>
              {c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
              <span className={/^\d+$/.test(c.value) ? "status-label" : "muted"}>{c.value}</span>
            </li>
          ))}
        </ul>
      </div>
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
      {/* Nothing has happened yet: offer the quickest way to start (NS-323). */}
      {feed.kind === "ok" && feed.body.items.length === 0 ? (
        <div className="card">
          <AddJobForm main={false} />
        </div>
      ) : null}
      <div className="card">
        <h2>Activity</h2>
        {feed.kind === "ok" ? null : (
          <Unreadable what="Your activity" note="It fills in once it can." />
        )}
        {/* Always mounted, so polling picks the feed up once the API can read it again. */}
        <LiveFeed initial={feed.kind === "ok" ? feed.body.items : []} />
      </div>
      {/* Account and this browser's settings: needed rarely, so last and quiet (NS-296). */}
      <div className="card">
        <h2>Your account</h2>
        {/* Web push (NS-193): a notification when something is waiting for Paul. The setup
            checklist's "Turn on notifications" step links here. */}
        <div id="notifications">
          <Notifications />
        </div>
        <div className="account-actions">
          <AddPasskey />
          <SignOutButton />
        </div>
      </div>
    </AppShell>
  );
}
