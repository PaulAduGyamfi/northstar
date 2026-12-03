import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../src/app-shell";
import { QueueBody, whoFor } from "../src/approvals";
import { CantReach, Unreadable } from "../src/cant-reach";
import { webConfig } from "../src/config";
import { CountUp } from "../src/count-up";
import { DeadLettersBody } from "../src/dead-letters";
import { HandoffsBody, handoffCards } from "../src/handoffs";
import { statusView } from "../src/health";
import { Icon, type IconName } from "../src/icons";
import { InterviewsBody } from "../src/interviews";
import { MetricsBody } from "../src/metrics";
import { ApplicationsBody } from "../src/pipeline";
import { readSession, SESSION_COOKIE, todayView } from "../src/session";
import { SetupBody, todaySetup } from "../src/setup";
import { dotStatus, FeedBody, HealthBody, readApi } from "../src/system";
import { problemLine, todayMain, todayTiles, upNextLine } from "../src/today";
import { TryAgain } from "../src/try-again";
import { AddPasskey } from "./add-passkey";
import { Greeting } from "./greeting";
import { AddJobForm } from "./jobs/add-job-form";
import { LiveFeed } from "./live-feed";
import { NeedsYourHands } from "./needs-your-hands";
import { Notifications } from "./notifications";
import { SignOutButton } from "./sign-out-button";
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
  // Laid out like a dashboard (NS-328 slice 4d): a greeting, the one next step as the "Up next"
  // card, three number tiles, setup while it isn't done, this week's interviews and the activity;
  // the account sits beside them on a wide screen and below them on a phone.
  return (
    <AppShell current="/" health={dotStatus(health)}>
      <header className="today-head enter">
        <Greeting />
        {setup.kind === "read" ? (
          <p className="running-line">
            <span className="live-dot" />
            {setup.running}
          </p>
        ) : null}
        {/* A problem never hides behind "Northstar is running." (NS-328). */}
        {problem ? (
          <p>
            {problem}{" "}
            <Link href="/health" className="link-arrow">
              See what to do
            </Link>
          </p>
        ) : null}
      </header>
      <div className="today-grid">
        <div className="today-main enter">
          <section className="card up-next" aria-labelledby="up-next">
            <h2 id="up-next" className="eyebrow">
              <span className="icon-chip">
                <Icon name="sparkle" />
              </span>
              Up next
            </h2>
            <p className="up-next-line">{upNextLine(main, firstWaiting)}</p>
            {/* The one next step that matters most (NS-328). */}
            <p>
              <Link href={main.href} className="primary">
                {main.label}
              </Link>
            </p>
          </section>
          <ul className="tiles">
            {tiles.map((tile) => (
              <li key={tile.label} className={tile.href ? "card tile lift" : "card tile"}>
                {/* A tile with nothing to open (no handoffs waiting) is plain text, not a link. */}
                {tile.href ? (
                  <Link href={tile.href} className="tile-link">
                    <TileBody value={tile.value} label={tile.label} icon={tile.icon} />
                  </Link>
                ) : (
                  <span className="tile-link">
                    <TileBody value={tile.value} label={tile.label} icon={tile.icon} />
                  </span>
                )}
                <p className="muted tile-about">{tile.about}</p>
              </li>
            ))}
          </ul>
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
          <section className="card" aria-labelledby="working-now">
            <h2 id="working-now">Working on now</h2>
            {/* Always mounted, so polling picks the list up once the API can read it again; it
                says the list can't be read until then. */}
            <WorkingNow initial={applications.kind === "ok" ? applications.body.items : null} />
          </section>
          <section className="card" aria-labelledby="this-week">
            <h2 id="this-week">This week</h2>
            {interviews.kind === "ok" ? (
              <ThisWeek items={interviews.body.items} />
            ) : (
              <Unreadable what="Your interviews" />
            )}
          </section>
          {/* Nothing has happened yet: offer the quickest way to start (NS-323). Up next keeps
              the page's one main button. */}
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
        </div>
        <aside className="today-side">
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
        </aside>
      </div>
    </AppShell>
  );
}

// A tile's big number (or, when it can't be read, a sentence) and what it counts.
// A number counts up when the page opens (NS-340); a sentence shows as it is.
function TileBody({ value, label, icon }: { value: string; label: string; icon: IconName }) {
  return (
    <>
      <span className="icon-chip tile-icon">
        <Icon name={icon} />
      </span>
      {/^\d+$/.test(value) ? (
        <CountUp value={Number(value)} className="tile-value" />
      ) : (
        <span className="tile-value muted">{value}</span>
      )}
      <span className="tile-label">{label}</span>
    </>
  );
}
