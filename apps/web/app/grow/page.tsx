import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AiProjectsBody } from "../../src/ai-projects";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import { CareerMark } from "../../src/career-mark";
import { webConfig } from "../../src/config";
import { GROW_EMPTY, GrowBody, reviewLines, trackCard, weekDay, weekLine } from "../../src/grow";
import { Icon } from "../../src/icons";
import { SectionNav } from "../../src/section-nav";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { UdemyCoursesBody } from "../../src/udemy";
import { AiProjects } from "./ai-projects";
import styles from "./grow.module.css";
import { Learning } from "./learning";
import { PlanButton } from "./plan-button";
import { ReviewButton } from "./review-button";
import { UdemyCourses } from "./udemy-courses";

// Asked for on every request: progress and tracked items show at once, behind Paul's session.
export const dynamic = "force-dynamic";

// The growth plan (NS-214, GRW-005…009): Udemy courses, tracked AI artifact projects, each track's
// week in words, and last week's review. Signed out redirects to sign-in; nothing renders without
// his session. Progress is counted, never shamed (UX-032).
export default async function GrowPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [grow, courses, projects, health] = await Promise.all([
    readApi(deps, "/growth", GrowBody),
    readApi(deps, "/growth/courses", UdemyCoursesBody),
    readApi(deps, "/growth/projects", AiProjectsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (grow.kind === "signed_out") redirect("/sign-in");
  const nowIso = new Date().toISOString();
  return (
    <AppShell current="/grow" health={dotStatus(health)}>
      <SectionNav current="/grow" />
      <div className={styles.page}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.heading}>
            <CareerMark kind="growth" />
            <h1>Growth plan</h1>
          </div>
          {grow.kind !== "ok" ? (
            <Unreadable what="Your skills" unreachable={grow.kind === "unreachable"} />
          ) : grow.body.tracks.length === 0 ? (
            <>
              <p>{GROW_EMPTY}</p>
              <Link href="/grow/tracks" className={`link-arrow ${styles.link}`}>
                Add your skills and projects
              </Link>
            </>
          ) : (
            <>
              <p className="muted">{weekLine(grow.body.weekStart, grow.body.planStored)}</p>
              {/* NS-324: plan the week and change the list here, not from the terminal. */}
              <div className={styles.weekActions}>
                <div>
                  <PlanButton />
                </div>
                <Link href="/grow/tracks" className={`link-arrow ${styles.link}`}>
                  Change your skills and projects
                </Link>
              </div>
            </>
          )}
        </div>
        {projects.kind === "ok" ? (
          <AiProjects initial={projects.body.projects} nowIso={nowIso} />
        ) : null}
        <Learning />
        {courses.kind === "ok" ? <UdemyCourses initial={courses.body} nowIso={nowIso} /> : null}
        {grow.kind === "ok" && grow.body.tracks.length > 0 ? (
          <div className={styles.trackGrid}>
            {grow.body.tracks.map(trackCard).map((c) => (
              <section key={c.key} className={`card ${styles.track}`}>
                <h2>{c.name}</h2>
                <p className={styles.trackMeta}>
                  <span className="muted">{c.kind}</span>
                  <span className="badge" data-tone="info">
                    {c.status}
                  </span>
                </p>
                {c.percent !== null ? (
                  <p className={styles.progress}>
                    <span>{c.percent}% done</span>
                    <progress value={c.percent} max={100} aria-label={`${c.name} done`} />
                  </p>
                ) : null}
                <ul className={styles.facts}>
                  <li>{c.minutes}</li>
                  <li>{c.touched}</li>
                  {c.atRisk ? (
                    <li>
                      <span className="badge" data-tone="warn">
                        {c.atRisk}
                      </span>
                    </li>
                  ) : null}
                  {c.streak ? <li>{c.streak}</li> : null}
                  {c.pace ? <li>{c.pace}</li> : null}
                </ul>
              </section>
            ))}
          </div>
        ) : null}
        {/* Last week matters once there is something to look back on (NS-301): no skills and no
          review means a newcomer sees only what the growth plan is for. */}
        {grow.kind === "ok" &&
        (grow.body.tracks.length > 0 || grow.body.lastWeek.review !== null) ? (
          <section className="card" aria-labelledby="review">
            <div className={styles.heading}>
              <span className="icon-chip">
                <Icon name="calendar" />
              </span>
              <h2 id="review">Last week, from {weekDay(grow.body.lastWeek.weekStart)}</h2>
            </div>
            {grow.body.lastWeek.review === null ? (
              <>
                <p className="muted">Not reviewed yet.</p>
                <ReviewButton />
              </>
            ) : (
              <ul className={styles.facts}>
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
      </div>
    </AppShell>
  );
}
