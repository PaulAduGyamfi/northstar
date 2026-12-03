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
  // Laid out like a dashboard (NS-328 slice 4d; finished in NS-340): a greeting with the account
  // menu, the one next step as a full-width hero, colored number tiles, then the work in a main
  // column (setup, what needs Paul, what Northstar is doing, the activity) beside this week and
  // notifications. On a phone it is one column in that order.
  return (
    <AppShell current="/" health={dotStatus(health)} wide>
      <header className="today-head enter">
        <div className="today-hello">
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
        </div>
        {/* Account actions, needed rarely, behind the round picture (NS-340). */}
        <details className="account-menu">
          <summary>
            <span className="avatar avatar-me" aria-hidden="true">
              <Icon name="user" />
            </span>
            <span className="visually-hidden">Your account</span>
          </summary>
          <div className="account-menu-panel card">
            <p className="eyebrow">Your account</p>
            <div className="account-actions">
              <AddPasskey />
              <SignOutButton />
            </div>
          </div>
        </details>
      </header>
      <section className="up-next enter" aria-labelledby="up-next">
        <div className="up-next-text">
          <h2 id="up-next" className="eyebrow">
            Up next
          </h2>
          <p className="up-next-line">{upNextLine(main, firstWaiting)}</p>
          {/* The one next step that matters most (NS-328). */}
          <p>
            <Link href={main.href} className="primary hero-button">
              {main.label}
              <Icon name="arrow" />
            </Link>
          </p>
        </div>
        <HeroArt />
      </section>
      <ul className="tiles enter">
        {tiles.map((tile) => (
          <li
            key={tile.label}
            className={tile.href ? "card tile lift" : "card tile"}
            data-accent={tile.accent}
          >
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
            {tile.bars.length > 0 ? <FunnelBars bars={tile.bars} /> : null}
            <p className="muted tile-about">{tile.about}</p>
          </li>
        ))}
      </ul>
      <div className="today-grid">
        <div className="today-main enter">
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
          <section className="card" aria-labelledby="working-now">
            <h2 id="working-now" className="card-title">
              <span className="live-dot" />
              Working on now
            </h2>
            {/* Always mounted, so polling picks the list up once the API can read it again; it
                says the list can't be read until then. */}
            <WorkingNow initial={applications.kind === "ok" ? applications.body.items : null} />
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
        <aside className="today-side enter">
          <section className="card" aria-labelledby="this-week">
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
          <section className="card" aria-labelledby="notifications-title">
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

// The hero's picture (NS-340): a north star over rising paths, in the theme's own colors. Pure
// decoration: the hero's words say everything.
function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 200 160" aria-hidden="true" focusable="false">
      <path d="M20 150 C70 120, 110 120, 190 70" className="hero-art-path" />
      <path d="M10 150 C60 135, 120 130, 190 105" className="hero-art-path hero-art-path-2" />
      <circle cx="132" cy="62" r="46" className="hero-art-halo" />
      <path d="M132 22l9 31 31 9-31 9-9 31-9-31-31-9 31-9z" className="hero-art-star" />
      <circle cx="58" cy="40" r="4" className="hero-art-dot" />
      <circle cx="176" cy="28" r="3" className="hero-art-dot" />
      <circle cx="84" cy="88" r="2.5" className="hero-art-dot" />
    </svg>
  );
}

// How far applications got, as five small bars (NS-340); the tile's number says the count.
function FunnelBars({ bars }: { bars: number[] }) {
  const width = 100 / bars.length;
  return (
    <svg className="funnel-bars" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      {bars.map((h, i) => (
        <rect
          // The funnel's stages never change order.
          // biome-ignore lint/suspicious/noArrayIndexKey: one bar per stage, in a fixed order.
          key={i}
          x={i * width + 2}
          y={40 - (h * 40) / 100}
          width={width - 4}
          height={(h * 40) / 100}
          rx="2"
        />
      ))}
    </svg>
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
