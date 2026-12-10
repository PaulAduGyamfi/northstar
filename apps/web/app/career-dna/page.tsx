import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import {
  DirectionsBody,
  directionRow,
  gapLine,
  NO_DIRECTIONS,
  NO_GAPS,
  NO_REPORT_GAPS,
  NO_RESUME_DIRECTIONS,
  trackFromGap,
} from "../../src/career-directions";
import {
  CAREER_DNA_INTRO,
  CareerDnaBody,
  changeSummary,
  type DirectionsRead,
  dimensionRow,
  emptyReport,
  showDirections,
  sinceLine,
  topDirections,
  versionLine,
} from "../../src/career-dna";
import { rowId } from "../../src/career-dna-chart";
import {
  NOTHING_OVERLOOKED,
  OVERLOOKED_INTRO,
  OVERLOOKED_LINK,
  OverlookedBody,
  overlookedRow,
} from "../../src/career-overlooked";
import { webConfig } from "../../src/config";
import { Icon } from "../../src/icons";
import { jobsForRole } from "../../src/jobs";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import styles from "./career-dna.module.css";
import { DnaChart } from "./dna-chart";
import { MakeTrack } from "./make-track";

// Asked for on every request: a rebuilt report shows at once, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The Career DNA page (NS-130 slice 8, DNA-001/008), read-only: the newest stored report in words
// (each dimension's band and how many items back it) and what changed since the last version.
// Signed out redirects to sign-in; nothing renders without his session. Since slice 9 also the
// directions Paul's work points to and the proof to build (DNA-004/006), read separately so a
// failure there never hides the report. Since slice 13 the report is a chart in its own card, with
// the last report as an outline, and the strengths are a table each chart point links to. There
// is nothing to post or save it elsewhere (Paul, 2026-12-02).
export default async function CareerDnaPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [dna, directions, overlooked, health] = await Promise.all([
    readApi(deps, "/career-dna", CareerDnaBody),
    readApi(deps, "/career-dna/directions", DirectionsBody),
    // Strengths the resume doesn't show yet (slice 15), read apart so it fails alone.
    readApi(deps, "/career-dna/overlooked", OverlookedBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (dna.kind === "signed_out") redirect("/sign-in");
  const report = dna.kind === "ok" ? dna.body.report : null;
  const where = directions.kind === "ok" ? directions.body.directions : null;
  const read: DirectionsRead =
    directions.kind !== "ok" ? "unreadable" : where === null ? "no_resume" : "ok";
  const empty = emptyReport(read);
  const since = report === null ? null : sinceLine(report);
  return (
    <AppShell current="/career-dna" health={dotStatus(health)}>
      <div className={styles.page}>
        <div className={`card ${styles.hero}`}>
          <div className={styles.summary}>
            <div className={styles.heading}>
              <span className="icon-chip">
                <Icon name="sparkle" />
              </span>
              <h1>Career DNA</h1>
            </div>
            {dna.kind !== "ok" ? (
              <Unreadable what="Your Career DNA report" unreachable={dna.kind === "unreachable"} />
            ) : report === null ? (
              <>
                <p>{empty.text}</p>
                {empty.link === null ? null : (
                  <a className="primary" href={empty.link.href}>
                    {empty.link.text}
                  </a>
                )}
              </>
            ) : (
              <>
                <p className="muted">{CAREER_DNA_INTRO}</p>
                {report.label === null ? null : (
                  <p className={`dna-archetype ${styles.archetype}`}>{report.label}</p>
                )}
                <p className={`muted ${styles.updated}`}>{versionLine(report)}</p>
              </>
            )}
          </div>
          {report === null ? null : (
            <DnaChart
              dimensions={report.dimensions}
              previous={report.previous?.dimensions ?? null}
            />
          )}
        </div>
        {report === null ? null : (
          <>
            <section className="card" aria-labelledby="dimensions">
              <div className={styles.heading}>
                <span className="icon-chip">
                  <Icon name="check" />
                </span>
                <h2 id="dimensions">Your strengths</h2>
              </div>
              <table
                className={`stack-table dna-table ${styles.strengths}`}
                aria-labelledby="dimensions"
              >
                <thead>
                  <tr>
                    <th scope="col">Strength</th>
                    <th scope="col">Level</th>
                    <th scope="col">Backed by</th>
                  </tr>
                </thead>
                <tbody>
                  {report.dimensions.map(dimensionRow).map((d) => (
                    // The id each chart point links to.
                    <tr key={d.key} id={rowId(d.key)}>
                      <td data-label="Strength">{d.name}</td>
                      <td data-label="Level">
                        <span className="badge" data-tone="quiet">
                          {d.band}
                        </span>
                      </td>
                      <td data-label="Backed by">{d.evidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="card" aria-labelledby="overlooked">
              <div className={styles.heading}>
                <span className="icon-chip">
                  <Icon name="sparkle" />
                </span>
                <h2 id="overlooked">Strengths your resume doesn't show yet</h2>
              </div>
              {overlooked.kind !== "ok" ? (
                <Unreadable what="This list" unreachable={overlooked.kind === "unreachable"} />
              ) : overlooked.body.strengths.length === 0 ? (
                <p className="muted">{NOTHING_OVERLOOKED}</p>
              ) : (
                <>
                  <p className="muted">{OVERLOOKED_INTRO}</p>
                  <ul className={styles.rows}>
                    {overlooked.body.strengths.map(overlookedRow).map((r) => (
                      <li key={r.key} className={styles.row}>
                        <strong>{r.name}</strong>
                        <p className="muted">{r.why}</p>
                      </li>
                    ))}
                  </ul>
                  <a className="link-arrow" href={OVERLOOKED_LINK.href}>
                    {OVERLOOKED_LINK.text}
                  </a>
                </>
              )}
            </section>
            <section className="card" aria-labelledby="changes">
              <div className={styles.heading}>
                <span className="icon-chip">
                  <Icon name="clock" />
                </span>
                <h2 id="changes">What changed</h2>
              </div>
              {since === null ? null : <p className="muted">{since}</p>}
              <ul className={styles.changes}>
                {changeSummary(report).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          </>
        )}
        {!showDirections(dna.kind === "ok", report !== null, read) ? null : (
          <>
            <section className="card" aria-labelledby="directions">
              <div className={styles.heading}>
                <span className="icon-chip">
                  <Icon name="briefcase" />
                </span>
                <h2 id="directions">Roles your work points to</h2>
              </div>
              {directions.kind !== "ok" ? (
                <Unreadable what="Directions" />
              ) : where === null ? (
                <p className="muted">{NO_RESUME_DIRECTIONS}</p>
              ) : where.list.length === 0 ? (
                <p className="muted">{NO_DIRECTIONS}</p>
              ) : (
                <ul className={styles.rows}>
                  {topDirections(where.list)
                    .map(directionRow)
                    .map((d) => (
                      <li key={d.key} className={styles.row}>
                        <a href={jobsForRole(d.role)} className={`link-arrow ${styles.roleLink}`}>
                          {d.role}
                        </a>
                        <p>
                          {d.coverage}. {d.evidence}. {d.fresh}.
                        </p>
                        {d.gaps.length === 0 ? null : (
                          <p className="muted">Asked for, not yet proven: {d.gaps.join(", ")}.</p>
                        )}
                      </li>
                    ))}
                </ul>
              )}
            </section>
            {where === null ? null : (
              <section className="card" aria-labelledby="proof">
                <div className={styles.heading}>
                  <span className="icon-chip">
                    <Icon name="sparkle" />
                  </span>
                  <h2 id="proof">What to build next</h2>
                </div>
                {where.gaps.length === 0 ? (
                  <p className="muted">{NO_GAPS}</p>
                ) : (
                  <ul className={styles.rows}>
                    {where.gaps.map((gap) => {
                      const g = gapLine(gap);
                      const track = trackFromGap(gap);
                      return (
                        <li key={g.key} className={styles.row}>
                          <strong>{g.what}</strong>
                          <p className="muted">{g.why}</p>
                          {track === null ? null : <MakeTrack {...track} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {where.hasReport ? null : <p className="muted">{NO_REPORT_GAPS}</p>}
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
