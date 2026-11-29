import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { CANT_REACH } from "../../src/cant-reach";
import {
  DirectionsBody,
  directionRow,
  gapLine,
  NO_DIRECTIONS,
  NO_GAPS,
  NO_REPORT_GAPS,
  NO_RESUME_DIRECTIONS,
} from "../../src/career-directions";
import {
  CAREER_DNA_INTRO,
  CareerDnaBody,
  changeSummary,
  type DirectionsRead,
  dimensionRow,
  emptyReport,
  showDirections,
  versionLine,
} from "../../src/career-dna";
import { webConfig } from "../../src/config";
import { jobsForRole } from "../../src/jobs";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";

// Asked for on every request: a rebuilt report shows at once, and it depends on Paul's session.
export const dynamic = "force-dynamic";

// The Career DNA page (NS-130 slice 8, DNA-001/008), read-only: the newest stored report in words
// (each dimension's band and how many items back it) and what changed since the last version.
// Signed out redirects to sign-in; nothing renders without his session. No chart yet (radar or
// bars is Paul's call), and no nav link: the nav's five tabs are fixed. Since slice 9 also the
// directions Paul's work points to and the proof to build (DNA-004/006), read separately so a
// failure there never hides the report.
export default async function CareerDnaPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [dna, directions, health] = await Promise.all([
    readApi(deps, "/career-dna", CareerDnaBody),
    readApi(deps, "/career-dna/directions", DirectionsBody),
    readApi(deps, "/system/health", HealthBody),
  ]);
  if (dna.kind === "signed_out") redirect("/sign-in");
  const report = dna.kind === "ok" ? dna.body.report : null;
  const where = directions.kind === "ok" ? directions.body.directions : null;
  const read: DirectionsRead =
    directions.kind !== "ok" ? "unreadable" : where === null ? "no_resume" : "ok";
  const empty = emptyReport(read);
  return (
    <AppShell current="/career-dna" health={dotStatus(health)}>
      <div className="card">
        <h1>Career DNA</h1>
        {dna.kind !== "ok" ? (
          <p className="muted">
            {dna.kind === "unreachable"
              ? CANT_REACH
              : "Your Career DNA report can't be read right now."}
          </p>
        ) : report === null ? (
          <>
            <p>{empty.text}</p>
            {empty.link === null ? null : (
              <p>
                <a className="primary" href={empty.link.href}>
                  {empty.link.text}
                </a>
              </p>
            )}
          </>
        ) : (
          <>
            <p className="muted">{CAREER_DNA_INTRO}</p>
            {report.label === null ? null : (
              <p>
                <strong>{report.label}</strong>
              </p>
            )}
            <p className="muted">{versionLine(report)}</p>
          </>
        )}
      </div>
      {report === null ? null : (
        <>
          <section className="card" aria-labelledby="dimensions">
            <h2 id="dimensions">Your strengths</h2>
            <ul>
              {report.dimensions.map(dimensionRow).map((d) => (
                <li key={d.key}>
                  {d.name}: <span className="status-label">{d.band}</span> · {d.evidence}
                </li>
              ))}
            </ul>
          </section>
          <section className="card" aria-labelledby="changes">
            <h2 id="changes">What changed</h2>
            <ul>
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
            <h2 id="directions">Roles your work points to</h2>
            {directions.kind !== "ok" ? (
              <p className="muted">Directions can't be read right now.</p>
            ) : where === null ? (
              <p className="muted">{NO_RESUME_DIRECTIONS}</p>
            ) : where.list.length === 0 ? (
              <p className="muted">{NO_DIRECTIONS}</p>
            ) : (
              <ul>
                {where.list.map(directionRow).map((d) => (
                  <li key={d.key}>
                    <a href={jobsForRole(d.role)}>
                      <strong>{d.role}</strong>
                    </a>
                    : {d.coverage}. {d.evidence}. {d.fresh}.
                    {d.gaps.length === 0 ? null : (
                      <> Asked for, not yet proven: {d.gaps.join(", ")}.</>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {where === null ? null : (
            <section className="card" aria-labelledby="proof">
              <h2 id="proof">What to build next</h2>
              {where.gaps.length === 0 ? (
                <p className="muted">{NO_GAPS}</p>
              ) : (
                <ul>
                  {where.gaps.map(gapLine).map((g) => (
                    <li key={g.key}>
                      {g.what} <span className="muted">· {g.why}</span>
                    </li>
                  ))}
                </ul>
              )}
              {where.hasReport ? null : <p className="muted">{NO_REPORT_GAPS}</p>}
            </section>
          )}
        </>
      )}
    </AppShell>
  );
}
