import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CANT_REACH } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { DeadLettersBody } from "../../src/dead-letters";
import { partName } from "../../src/plain-words";
import { SESSION_COOKIE } from "../../src/session";
import { SpendBody, spendView } from "../../src/spend";
import { dotStatus, HealthBody, readApi, switchList } from "../../src/system";
import { KillSwitches } from "./kill-switches";
import { StuckWork } from "./stuck-work";

// Asked for on every request: health changes by the minute and depends on Paul's session.
export const dynamic = "force-dynamic";

const WORDS = { healthy: "Working", degraded: "Needs a look", down: "Stopped" } as const;

// System Health (NS-153, RES-013): every subsystem worst first, with its reason, the kill
// switches (RES-008), since NS-215 stuck work (RES-007) and since NS-219 model spend (RES-009). Signed out redirects to sign-in; nothing renders without Paul's session.
export default async function HealthPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [result, letters, spend] = await Promise.all([
    readApi(deps, "/system/health", HealthBody),
    readApi(deps, "/dead-letters", DeadLettersBody),
    readApi(deps, "/system/spend", SpendBody),
  ]);
  if (result.kind === "signed_out") redirect("/sign-in");
  if (result.kind !== "ok") {
    // The API answered 503 (state unreadable) or not at all: the whole system counts as down.
    return (
      <AppShell current="/health" health="down">
        <div className="card">
          <h1>Status: can't be read</h1>
          <p className="muted">
            {result.kind === "unreachable"
              ? CANT_REACH
              : "Northstar can't read its saved information right now. Restarting Northstar usually fixes this."}
          </p>
        </div>
      </AppShell>
    );
  }
  const health = result.body;
  return (
    <AppShell current="/health" health={dotStatus(result)}>
      <div className="card">
        <h1>Status</h1>
        <p className="muted">
          {health.overall === "healthy"
            ? "Everything is working."
            : "Some parts need a look. The rest keeps working."}
        </p>
        {health.subsystems.length === 0 ? (
          <p className="muted">Nothing has run yet.</p>
        ) : (
          <ul className="status-list">
            {health.subsystems.map((s) => (
              <li key={s.subsystem} data-health={s.health}>
                <span className="status-label">{WORDS[s.health]}</span>
                <strong>{partName(s.subsystem)}</strong>
                {/* The reason is the server's own wording: kept one click away (#493). */}
                <details className="muted">
                  <summary>Show details</summary>
                  {s.reason}
                  {s.retryAt ? `, trying again at ${new Date(s.retryAt).toLocaleTimeString()}` : ""}
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* What waits on Paul comes first: the one thing to do on this page (#493). */}
      <div className="card">
        <h2>Needs your attention</h2>
        <p className="muted">
          Things Northstar tried several times and couldn't finish. Try again, skip, or do it
          yourself.
        </p>
        {letters.kind === "ok" ? (
          <StuckWork items={letters.body.items} />
        ) : (
          <p className="muted">This list can't be read right now.</p>
        )}
      </div>
      <div className="card">
        <h2>Pause or resume</h2>
        <p className="muted">
          Pausing something stops it at its next step. You'll see the change in your activity.
        </p>
        <KillSwitches items={switchList(health)} />
      </div>
      <div className="card">
        <h2>Writing help costs</h2>
        {spend.kind === "ok" ? (
          <SpendCard view={spendView(spend.body)} />
        ) : (
          <p className="muted">Costs can't be read right now.</p>
        )}
      </div>
    </AppShell>
  );
}

// The spend card (NS-219): usage, then each paused kind of work in words, never color alone.
function SpendCard({ view }: { view: ReturnType<typeof spendView> }) {
  return (
    <>
      <p className="muted">{view.summary}</p>
      <ul className="status-list">
        {view.usage.map((line) => (
          <li key={line}>{line}</li>
        ))}
        {view.paused.map((line) => (
          <li key={line} data-health="degraded">
            <span className="status-label">Paused</span>
            <span>{line.replace(/^Paused: /, "")}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
