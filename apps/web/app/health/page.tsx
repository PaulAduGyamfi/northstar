import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { DeadLettersBody } from "../../src/dead-letters";
import { DocumentReadiness } from "../../src/document-readiness";
import { GoogleBody } from "../../src/google-connect";
import { GoogleIntegration } from "../../src/google-integration";
import { shortTime, statusView } from "../../src/health";
import { ProposalsBody } from "../../src/inbox";
import { type LoopRow, LoopsBody, loopRows, neverStarted } from "../../src/loops";
import { ApplicationsBody } from "../../src/pipeline";
import { SESSION_COOKIE } from "../../src/session";
import { inGuide } from "../../src/setup-guide";
import { applicationCost, SpendBody, spendView } from "../../src/spend";
import { elsewhereLines } from "../../src/status-elsewhere";
import { dotStatus, HealthBody, readApi, switchList } from "../../src/system";
import { WaitingBody, waitingView } from "../../src/waiting-to-send";
import { FailureEvidence } from "./failure-evidence";
import { KillSwitches } from "./kill-switches";
import { StuckWork } from "./stuck-work";

// Asked for on every request: health changes by the minute and depends on Paul's session.
export const dynamic = "force-dynamic";

// System Health (NS-153, RES-013): every subsystem worst first, with its reason, the kill
// switches (RES-008), since NS-215 stuck work (RES-007) and since NS-219 model spend (RES-009). Signed out redirects to sign-in; nothing renders without Paul's session.
export default async function HealthPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [result, letters, spend, loops, waitingRead, apps, proposals, google, googleWrites] =
    await Promise.all([
      readApi(deps, "/system/health", HealthBody),
      readApi(deps, "/dead-letters", DeadLettersBody),
      readApi(deps, "/system/spend", SpendBody),
      readApi(deps, "/system/loops", LoopsBody),
      readApi(deps, "/system/waiting-to-send", WaitingBody),
      // What the "needs your attention" push also counts but other pages decide (#794): each read
      // apart, and one that fails adds no line.
      readApi(deps, "/applications", ApplicationsBody),
      readApi(deps, "/inbox/status-proposals", ProposalsBody),
      readApi(deps, "/settings/google", GoogleBody),
      readApi(deps, "/settings/google/writes", GoogleBody),
    ]);
  if (result.kind === "signed_out") redirect("/sign-in");
  if (result.kind !== "ok") {
    // The API answered 503 (state unreadable) or not at all: the whole system counts as down.
    return (
      <AppShell current="/health" health="down">
        <div className="card">
          <h1>Status: can't be read</h1>
          <Unreadable
            what="Your status"
            unreachable={result.kind === "unreachable"}
            note={`Nothing is lost. If it keeps happening, ${inGuide("stuck")} says what to do.`}
          />
        </div>
        <DocumentReadiness />
      </AppShell>
    );
  }
  const health = result.body;
  // Stuck items count in the headline, so it never says everything works above one; an unread
  // list is null, so it doesn't say so then either. No loop ever run means Northstar never started.
  // What waits on other pages (#794), so the headline never says everything works above it.
  const elsewhere = elsewhereLines(
    apps.kind === "ok" ? apps.body.items : null,
    proposals.kind === "ok" ? proposals.body.items.length : null,
  );
  const status = statusView(health, shortTime, {
    stuck: letters.kind === "ok" ? letters.body.items.length : null,
    neverStarted: loops.kind === "ok" && neverStarted(loops.body),
    elsewhere: elsewhere.length,
  });
  // Approved applications that can't go out now (NS-384 slice 2): never green while they wait.
  const waiting = waitingView(waitingRead, "/health");
  return (
    <AppShell current="/health" health={dotStatus(result)}>
      <div className="card">
        <h1>Status</h1>
        <p className="muted">{status.summary}</p>
        {waiting === null ? null : (
          <ul className="status-list">
            <li data-health="degraded">
              <span className="status-label status-word">Waiting</span>
              <span>{waiting.line}</span>
              {waiting.meaning === null ? null : <span>{waiting.meaning}</span>}
              {waiting.link ? <Link href={waiting.link.href}>{waiting.link.text}</Link> : null}
            </li>
          </ul>
        )}
        {elsewhere.length === 0 ? null : (
          <ul className="status-list">
            {elsewhere.map((e) => (
              <li key={e.key} data-health="degraded">
                <span className="status-label status-word">Needs you</span>
                <span>{e.line}</span>
                <Link href={e.href}>{e.text}</Link>
              </li>
            ))}
          </ul>
        )}
        {status.problems.length === 0 ? null : (
          <ul className="status-list">
            {status.problems.map((p) => (
              <li key={p.key} data-health={p.health}>
                <span className="status-label status-word">{p.label}</span>
                <span>{p.meaning}</span>
                {p.link ? <Link href={p.link.href}>{p.link.text}</Link> : null}
                {/* The server's own reason: kept one click away (#493). */}
                {p.detail === null ? null : (
                  <details className="muted">
                    <summary>Show details</summary>
                    {p.detail}
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {status.working.length === 0 ? null : (
          // Working parts need nothing from Paul, so they stay folded (NS-302).
          <details>
            <summary>
              {status.working.length === 1
                ? "Show the 1 part that's working"
                : `Show the ${status.working.length} parts that are working`}
            </summary>
            <ul className="status-list">
              {status.working.map((name) => (
                <li key={name} data-health="healthy">
                  <span className="status-label status-word">Working</span>
                  <span>{name}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {/* What waits on Paul comes first when anything is stuck (#493); hidden when clear so Status
          stays focused on health and controls. */}
      {letters.kind === "ok" ? (
        <StuckWork items={letters.body.items} card hideWhenEmpty />
      ) : (
        <div className="card" id="needs-your-attention">
          <h2>Needs your attention</h2>
          <Unreadable what="This list" />
        </div>
      )}
      <div className="card" id="pause-or-resume">
        <h2>Pause or resume</h2>
        <p className="muted">
          Pausing something stops it at its next step. You'll see the change in your activity.
        </p>
        <KillSwitches items={switchList(health)} />
      </div>
      <details className="card">
        <summary>What runs in the background</summary>
        <p id="background-work" className="muted">
          Northstar repeats these steps on its own. Your settings turn some of them on or off.
        </p>
        {/* Read apart (NS-351 slice 3): an unreadable list says so, never that a step is off. */}
        {loops.kind === "ok" ? (
          <LoopList rows={loopRows(loops.body, health)} />
        ) : (
          <Unreadable what="This list" />
        )}
      </details>
      <details className="card">
        <summary>AI help costs</summary>
        {spend.kind === "ok" ? (
          <SpendCard view={spendView(spend.body)} estimate={applicationCost(spend.body)} />
        ) : (
          <Unreadable what="Costs" />
        )}
      </details>
      {/* NS-550 slice 2: a file for whoever helps Paul with stopped applications, made on click. */}
      <FailureEvidence />
      <DocumentReadiness />
      <GoogleIntegration
        state={google.kind === "ok" ? google.body : null}
        writes={googleWrites.kind === "ok" ? googleWrites.body : null}
        health={health}
        context="all"
      />
    </AppShell>
  );
}

// Each background step: its state in words beside its color, how often it runs and when it last
// did (NS-351 slice 3).
function LoopList({ rows }: { rows: LoopRow[] }) {
  return (
    <ul className="status-list">
      {rows.map((row) => (
        <li key={row.key} data-health={row.health}>
          <span className="status-label status-word">{row.label}</span>
          <span>{row.name}</span>
          {row.lines.map((line) => (
            <span key={line} className="muted">
              {line}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

// The spend card (NS-219): usage, then each paused kind of work in words, never color alone.
function SpendCard({
  view,
  estimate,
}: {
  view: ReturnType<typeof spendView>;
  estimate: ReturnType<typeof applicationCost>;
}) {
  return (
    <>
      <p className="muted">{view.summary}</p>
      <ul className="status-list">
        {view.usage.map((line) => (
          <li key={line}>{line}</li>
        ))}
        {view.paused.map((line) => (
          <li key={line} data-health="degraded">
            <span className="status-label status-word">Paused</span>
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <h3>Estimated cost per submission</h3>
      <p>
        <strong>{estimate.summary}</strong>
      </p>
      <p className="muted">{estimate.detail}</p>
      {view.routes === null ? (
        <Unreadable what="The cost of each kind of help" />
      ) : view.routes.length > 0 ? (
        <>
          <h3>What each kind of help cost</h3>
          <ul className="status-list">
            {view.routes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
