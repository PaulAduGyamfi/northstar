import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CANT_REACH } from "../../src/cant-reach";
import { webConfig } from "../../src/config";
import { GROW_EMPTY, GrowBody, reviewLines, trackCard, weekDay, weekLine } from "../../src/grow";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { CheckInForm } from "./check-in-form";
import { PlanButton } from "./plan-button";
import { ReviewButton } from "./review-button";

// Asked for on every request: a check-in shows at once, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The Grow tab (NS-214, GRW-005…007): each track's week in words, a 10-second check-in, and last
// week's review. Signed out redirects to sign-in; nothing renders without his session. Progress is
// counted, never shamed (UX-032).
export default async function GrowPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [grow, health] = await Promise.all([
    readApi(deps, "/growth", GrowBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (grow.kind === "signed_out") redirect("/sign-in");
  return (
    <AppShell current="/grow" health={dotStatus(health)}>
      <div className="card">
        <h1>Grow</h1>
        {grow.kind !== "ok" ? (
          <p className="muted">
            {grow.kind === "unreachable" ? CANT_REACH : "Your skills can't be read right now."}
          </p>
        ) : grow.body.tracks.length === 0 ? (
          <>
            <p>{GROW_EMPTY}</p>
            <p>
              <Link href="/grow/tracks">Add your skills and projects</Link>
            </p>
          </>
        ) : (
          <>
            <p className="muted">{weekLine(grow.body.weekStart, grow.body.planStored)}</p>
            {/* NS-324: plan the week and change the list here, not from the terminal. */}
            {/* Always there once you have skills: its answer stays on screen after the page
                refreshes, and a second press says the week is already planned. */}
            <PlanButton />
            <p>
              <Link href="/grow/tracks">Change your skills and projects</Link>
            </p>
          </>
        )}
      </div>
      {grow.kind === "ok" && grow.body.tracks.length > 0 ? (
        <>
          <section className="card" aria-labelledby="check-in">
            <h2 id="check-in">Log time you spent</h2>
            <CheckInForm tracks={grow.body.tracks.map((t) => ({ key: t.key, name: t.name }))} />
          </section>
          {grow.body.tracks.map(trackCard).map((c) => (
            <section key={c.key} className="card">
              <h2>{c.name}</h2>
              <p>
                {c.kind} · <span className="status-label">{c.status}</span>
              </p>
              {c.percent !== null ? (
                <p>
                  <progress value={c.percent} max={100} aria-label={`${c.name} done`} /> {c.percent}
                  % done
                </p>
              ) : null}
              <ul>
                <li>{c.minutes}</li>
                <li>{c.touched}</li>
                {c.atRisk ? (
                  <li>
                    <span className="status-label">{c.atRisk}</span>
                  </li>
                ) : null}
                {c.streak ? <li>{c.streak}</li> : null}
                {c.pace ? <li>{c.pace}</li> : null}
              </ul>
            </section>
          ))}
        </>
      ) : null}
      {/* Last week matters once there is something to look back on (NS-301): no skills and no
          review means a newcomer sees only what Grow is for. */}
      {grow.kind === "ok" && (grow.body.tracks.length > 0 || grow.body.lastWeek.review !== null) ? (
        <section className="card" aria-labelledby="review">
          <h2 id="review">Last week, from {weekDay(grow.body.lastWeek.weekStart)}</h2>
          {grow.body.lastWeek.review === null ? (
            <>
              <p className="muted">Not reviewed yet.</p>
              <ReviewButton />
            </>
          ) : (
            <ul>
              {reviewLines(grow.body.lastWeek.review).map((line, i) => (
                // A fixed, read-only list: its place is its key, since two lines may read alike.
                // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders.
                <li key={i}>{line}</li>
              ))}
              {reviewLines(grow.body.lastWeek.review).length === 0 ? (
                <li>Nothing was planned or logged that week.</li>
              ) : null}
            </ul>
          )}
        </section>
      ) : null}
    </AppShell>
  );
}
