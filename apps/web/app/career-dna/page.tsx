import {
  ArrowDown,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  FileText,
  History,
  Sprout,
} from "lucide-react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "../../src/app-shell";
import { Unreadable } from "../../src/cant-reach";
import {
  type CareerDirectionView,
  DirectionsBody,
  directionRow,
  gapLine,
  NO_DIRECTIONS,
  NO_GAPS,
  NO_REPORT_GAPS,
  NO_RESUME_DIRECTIONS,
  type ProofGap,
  trackFromGap,
} from "../../src/career-directions";
import {
  CAREER_DNA_INTRO,
  CareerDnaBody,
  type CareerDnaDimension,
  changeSummary,
  type DirectionsRead,
  dimensionRow,
  emptyReport,
  evidenceGuide,
  showDirections,
  sinceLine,
  topDirections,
  versionLine,
} from "../../src/career-dna";
import { rowId } from "../../src/career-dna-chart";
import { CareerDnaGrowthBody, growthSummaryLine, hasGrowthData } from "../../src/career-dna-growth";
import { CareerMark } from "../../src/career-mark";
import {
  NOTHING_OVERLOOKED,
  OVERLOOKED_INTRO,
  OVERLOOKED_LINK,
  OverlookedBody,
  overlookedRow,
} from "../../src/career-overlooked";
import { webConfig } from "../../src/config";
import { jobBars } from "../../src/dna-requirements";
import { GitHubProjectsBody } from "../../src/github-projects";
import { JobsBody, jobsForRole } from "../../src/jobs";
import { MotionSurface } from "../../src/motion-surface";
import { SectionNav } from "../../src/section-nav";
import { SESSION_COOKIE } from "../../src/session";
import { dotStatus, HealthBody, readApi } from "../../src/system";
import { WorkSamplesBody } from "../../src/work-samples";
import { Learning } from "../grow/learning";
import styles from "./career-dna.module.css";
import { DnaChart } from "./dna-chart";
import { GitHubProjects } from "./github-projects";
import { MakeTrack } from "./make-track";
import { Requirements } from "./requirements";
import { Sheet } from "./sheet";
import { SkillSources, SkillSourcesBody } from "./skill-sources";
import { WorkSamples } from "./work-samples";

export const dynamic = "force-dynamic";

function highlight(dimensions: CareerDnaDimension[]) {
  const strengths = dimensions
    .filter((d) => d.band === "high")
    .map((d) => dimensionRow(d).name.toLowerCase());
  if (dimensions.every((d) => d.band === "not_enough"))
    return "Add more examples from your work to see where your strengths lie.";
  if (!strengths.length) return CAREER_DNA_INTRO;
  return `Your work shows strong skills in ${new Intl.ListFormat("en").format(strengths)}.`;
}

function Role({ item }: { item: CareerDirectionView }) {
  const d = directionRow(item);
  return (
    <li>
      <Sheet
        className={styles.row}
        title={d.role}
        trigger={
          <>
            <MotionSurface className={styles.ring} role="img" aria-label={d.coverage}>
              <svg viewBox="0 0 48 48" aria-hidden="true">
                <title>Requirements met</title>
                <circle cx="24" cy="24" r="21" />
                {item.coverage !== null && (
                  <circle
                    cx="24"
                    cy="24"
                    r="21"
                    pathLength={100}
                    strokeDasharray={`${item.coverage} 100`}
                  />
                )}
              </svg>
              {item.coverage === null ? "—" : `${item.coverage}%`}
            </MotionSurface>
            <span className={styles.words}>
              <strong>{d.role}</strong>
              <span>
                {item.jobCount} {item.jobCount === 1 ? "job" : "jobs"} · {item.freshJobs} new
              </span>
            </span>
            <ChevronRight aria-hidden="true" size={17} />
          </>
        }
      >
        <p>
          {d.coverage}. {d.evidence}. {d.fresh}.
        </p>
        {d.gaps.length > 0 && (
          <>
            <h3>Skills to show in your work</h3>
            <ul>
              {d.gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          </>
        )}
        <a href={jobsForRole(d.role)} className={styles.action}>
          View jobs <ArrowUpRight aria-hidden="true" size={16} />
        </a>
      </Sheet>
    </li>
  );
}

function Proof({ gaps }: { gaps: ProofGap[] }) {
  return (
    <Sheet
      className={styles.row}
      title="What to build next"
      trigger={
        <>
          <span className={styles.icon}>
            <Sprout aria-hidden="true" size={22} />
          </span>
          <span className={styles.words}>
            <strong>Build new skills</strong>
            <span>
              {gaps.length} {gaps.length === 1 ? "area" : "areas"} to work on
            </span>
          </span>
          <ChevronRight aria-hidden="true" size={17} />
        </>
      }
    >
      <ul className={styles.list}>
        {gaps.map((gap) => {
          const g = gapLine(gap);
          const track = trackFromGap(gap);
          return (
            <li key={g.key}>
              <strong>{g.what}</strong>
              <p>{g.why}.</p>
              {track && <MakeTrack {...track} />}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

// Each read can fail independently. Keep the report available when jobs or suggestions are offline.
export default async function CareerDnaPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const deps = { apiOrigin: webConfig().apiOrigin, token, fetch };
  const [dna, directions, overlooked, health, jobs, growth, github, samples, skills] =
    await Promise.all([
      readApi(deps, "/career-dna", CareerDnaBody),
      readApi(deps, "/career-dna/directions", DirectionsBody),
      readApi(deps, "/career-dna/overlooked", OverlookedBody),
      readApi(deps, "/system/health", HealthBody),
      readApi(deps, "/jobs", JobsBody),
      readApi(deps, "/career-dna/growth", CareerDnaGrowthBody),
      readApi(deps, "/growth/github", GitHubProjectsBody),
      readApi(deps, "/growth/work-samples", WorkSamplesBody),
      readApi(deps, "/career-dna/skills", SkillSourcesBody),
    ]);
  if (dna.kind === "signed_out") redirect("/sign-in");
  const report = dna.kind === "ok" ? dna.body.report : null;
  const where = directions.kind === "ok" ? directions.body.directions : null;
  const read: DirectionsRead =
    directions.kind !== "ok" ? "unreadable" : where === null ? "no_resume" : "ok";
  const empty = emptyReport(read);
  const since = report === null ? null : sinceLine(report);
  const rolesVisible = showDirections(dna.kind === "ok", report !== null, read);
  return (
    <AppShell current="/career-dna" health={dotStatus(health)} wide>
      <SectionNav current="/career-dna" />
      <div className={styles.page} data-view="career-dna">
        <header className={styles.heading}>
          <h1>Career DNA</h1>
          {report && (
            <>
              <span className={styles.updated}>
                <CalendarDays aria-hidden="true" size={15} />
                {versionLine(report)}
              </span>
              <Sheet
                className={styles.history}
                title="What changed"
                trigger={
                  <>
                    <History size={17} aria-hidden="true" />
                    What changed
                  </>
                }
              >
                {since && <p>{since}</p>}
                <ul>
                  {changeSummary(report).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Sheet>
            </>
          )}
        </header>

        <div className={styles.dashboard}>
          {!report ? (
            <section className={styles.empty}>
              <CareerMark kind="dna" />
              {dna.kind !== "ok" ? (
                <Unreadable
                  what="Your Career DNA report"
                  unreachable={dna.kind === "unreachable"}
                />
              ) : (
                <>
                  <p>{empty.text}</p>
                  {empty.link && (
                    <a className={styles.action} href={empty.link.href}>
                      {empty.link.text}
                    </a>
                  )}
                </>
              )}
            </section>
          ) : (
            <section className={styles.profile} aria-label="Strengths at a glance">
              <div className={styles.summary}>
                <CareerMark kind="dna" />
                <div>
                  <h2>{report.label || "Your strengths"}</h2>
                  <p>{highlight(report.dimensions)}</p>
                  {!!report.dimensions.length && (
                    <a className={styles.action} href="#dimensions">
                      View evidence <ArrowDown aria-hidden="true" size={16} />
                    </a>
                  )}
                </div>
              </div>
              <DnaChart
                dimensions={report.dimensions}
                previous={report.previous?.dimensions ?? null}
              />
            </section>
          )}

          {rolesVisible && (
            <section className={styles.panel} aria-labelledby="directions">
              <h2 id="directions">Top roles</h2>
              {directions.kind !== "ok" ? (
                <Unreadable what="Directions" />
              ) : where === null ? (
                <p>{NO_RESUME_DIRECTIONS}</p>
              ) : where.list.length === 0 ? (
                <p>{NO_DIRECTIONS}</p>
              ) : (
                <>
                  <p>Percent of job requirements met</p>
                  <ul className={styles.roles}>
                    {topDirections(where.list).map((item) => (
                      <Role key={item.rank} item={item} />
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          {report && (
            <section
              className={`${styles.panel} ${styles.requirements}`}
              aria-labelledby="requirements"
            >
              <h2 id="requirements">Job requirements</h2>
              {jobs.kind === "ok" ? (
                <Requirements bars={jobBars(jobs.body.jobs)} />
              ) : (
                <Unreadable what="Job requirements" unreachable={jobs.kind === "unreachable"} />
              )}
            </section>
          )}

          {(report || (rolesVisible && where)) && (
            <section className={`${styles.panel} ${styles.steps}`} aria-labelledby="steps">
              <h2 id="steps">Next steps</h2>
              {where && (
                <>
                  {where.gaps.length > 0 ? (
                    <Proof gaps={where.gaps} />
                  ) : (
                    where.hasReport && <p>{NO_GAPS}</p>
                  )}
                  {!where.hasReport && <p>{NO_REPORT_GAPS}</p>}
                </>
              )}
              {report &&
                (overlooked.kind !== "ok" ? (
                  <Unreadable what="This list" unreachable={overlooked.kind === "unreachable"} />
                ) : (
                  <Sheet
                    className={styles.row}
                    title="Strengths missing from your resume"
                    trigger={
                      <>
                        <span className={`${styles.icon} ${styles.resume}`}>
                          <FileText size={21} aria-hidden="true" />
                        </span>
                        <span className={styles.words}>
                          <strong>Review your resume</strong>
                          <span>
                            {overlooked.body.strengths.length === 0
                              ? "Check for missed strengths"
                              : `${overlooked.body.strengths.length} ${overlooked.body.strengths.length === 1 ? "strength" : "strengths"} to add`}
                          </span>
                        </span>
                        <ChevronRight size={17} aria-hidden="true" />
                      </>
                    }
                  >
                    {overlooked.body.strengths.length === 0 ? (
                      <p>{NOTHING_OVERLOOKED}</p>
                    ) : (
                      <>
                        <p>{OVERLOOKED_INTRO}</p>
                        <ul className={styles.list}>
                          {overlooked.body.strengths.map(overlookedRow).map((r) => (
                            <li key={r.key}>
                              <strong>{r.name}</strong>
                              <p>{r.why}</p>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    <a className={styles.action} href={OVERLOOKED_LINK.href}>
                      {OVERLOOKED_LINK.text} <ArrowUpRight aria-hidden="true" size={16} />
                    </a>
                  </Sheet>
                ))}
            </section>
          )}

          <section className={`${styles.panel} ${styles.growth}`} aria-labelledby="skill-sources">
            {skills.kind === "ok" ? (
              <SkillSources skills={skills.body.skills} />
            ) : (
              <>
                <h2 id="skill-sources">Skills from your sources</h2>
                <Unreadable what="Your skills" unreachable={skills.kind === "unreachable"} />
              </>
            )}
          </section>
          <div className={styles.growth}>
            <Learning
              dna
              jobs={
                jobs.kind === "ok"
                  ? jobs.body.jobs.flatMap((j) =>
                      j.why?.missing.length
                        ? [
                            {
                              id: j.id ?? String(j.rank),
                              title: j.title ?? "Role",
                              company: j.company ?? "Company",
                              missing: j.why.missing,
                            },
                          ]
                        : [],
                    )
                  : []
              }
            />
          </div>
          <section className={`${styles.panel} ${styles.growth}`} aria-labelledby="work-samples">
            {samples.kind === "ok" ? (
              <WorkSamples items={samples.body.items} />
            ) : (
              <>
                <h2 id="work-samples">Work samples</h2>
                <Unreadable what="Your work samples" unreachable={samples.kind === "unreachable"} />
              </>
            )}
          </section>
          <section className={styles.panel} aria-labelledby="from-grow">
            <div className={styles.growthHeader}>
              <div>
                <h2 id="from-grow">Growth progress</h2>
                <p className={styles.growthSummary}>
                  {growth.kind === "ok"
                    ? growthSummaryLine(growth.body)
                    : "Courses, skills, and projects in your growth plan inform Career DNA."}
                </p>
              </div>
              <a href="/grow" className={styles.growLink}>
                Open growth plan <ArrowUpRight aria-hidden="true" size={15} />
              </a>
            </div>
            {growth.kind !== "ok" ? (
              <Unreadable what="Your growth progress" unreachable={growth.kind === "unreachable"} />
            ) : hasGrowthData(growth.body) ? (
              <div className={styles.growthContent}>
                {(growth.body.skills.length > 0 || growth.body.pendingSkillsCount > 0) && (
                  <div className={styles.growthBlock}>
                    <h3>Skills gained</h3>
                    {growth.body.skills.length > 0 && (
                      <ul className={styles.skillChips} aria-label="Skills gained from courses">
                        {growth.body.skills.map((skill) => (
                          <li
                            key={skill.id}
                            className={styles.skillChip}
                            title={`From ${skill.sectionTitle} in ${skill.courseTitle}`}
                          >
                            {skill.name}
                          </li>
                        ))}
                      </ul>
                    )}
                    {growth.body.pendingSkillsCount > 0 && (
                      <p className={styles.pendingNote}>
                        <a href="/grow">
                          {growth.body.pendingSkillsCount}{" "}
                          {growth.body.pendingSkillsCount === 1
                            ? "new skill ready"
                            : "new skills ready"}{" "}
                          to add to your growth plan
                        </a>
                      </p>
                    )}
                  </div>
                )}

                {(growth.body.courses.length > 0 || growth.body.projects.length > 0) && (
                  <div className={styles.growthBlock}>
                    <h3>Courses and projects</h3>
                    <ul className={styles.growthItems}>
                      {growth.body.courses.map((course) => (
                        <li key={course.id} className={styles.growthItem}>
                          <span className={styles.ring}>
                            <svg viewBox="0 0 48 48" aria-hidden="true">
                              <title>Course progress</title>
                              <circle cx="24" cy="24" r="21" />
                              <circle
                                cx="24"
                                cy="24"
                                r="21"
                                pathLength={100}
                                strokeDasharray={`${course.percent} 100`}
                              />
                            </svg>
                            {course.percent}%
                          </span>
                          <span className={styles.words}>
                            <strong>{course.title}</strong>
                            <span>
                              {course.totalSections > 0
                                ? `${course.completedSections} of ${course.totalSections} sections done`
                                : course.percent >= 100
                                  ? "Done"
                                  : "In progress"}
                            </span>
                          </span>
                        </li>
                      ))}
                      {growth.body.projects.map((project) => (
                        <li key={project.id} className={styles.growthItem}>
                          <span className={styles.ring}>
                            <svg viewBox="0 0 48 48" aria-hidden="true">
                              <title>Project progress</title>
                              <circle cx="24" cy="24" r="21" />
                              <circle
                                cx="24"
                                cy="24"
                                r="21"
                                pathLength={100}
                                strokeDasharray={`${project.percent} 100`}
                              />
                            </svg>
                            {project.percent}%
                          </span>
                          <span className={styles.words}>
                            <strong>{project.title}</strong>
                            <span>
                              {project.status === "done" ? "Done" : "Project in progress"}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {growth.body.milestones.length > 0 && (
                  <div className={styles.growthBlock}>
                    <h3>Completed milestones</h3>
                    <ul className={styles.milestoneList}>
                      {growth.body.milestones.slice(0, 6).map((m) => (
                        <li
                          key={`${m.trackName}:${m.title}:${m.doneOn}`}
                          className={styles.milestoneItem}
                        >
                          <strong className={styles.milestoneTitle}>{m.title}</strong>
                          <span className={styles.milestoneMeta}>
                            {m.trackName} · {m.doneOn}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
          </section>
          <section className={styles.panel} aria-labelledby="from-github">
            <h2 id="from-github">GitHub projects</h2>
            {github.kind === "ok" ? (
              <GitHubProjects projects={github.body.projects} />
            ) : (
              <Unreadable what="Your GitHub projects" unreachable={github.kind === "unreachable"} />
            )}
          </section>

          {report && report.dimensions.length > 0 && (
            <section className={`${styles.panel} ${styles.evidence}`} aria-labelledby="dimensions">
              <h2 id="dimensions">Strength breakdown</h2>
              <p>{evidenceGuide(report.dimensions)}</p>
              <table className={`stack-table ${styles.strengths}`} aria-labelledby="dimensions">
                <thead>
                  <tr>
                    <th scope="col">Strength</th>
                    <th scope="col">Current level</th>
                    {report.previous && <th scope="col">Last report</th>}
                    <th scope="col">Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {report.dimensions.map((dimension) => {
                    const d = dimensionRow(dimension);
                    const before = report.previous?.dimensions.find((p) => p.key === d.key);
                    return (
                      <tr key={d.key} id={rowId(d.key)}>
                        <td data-label="Strength">
                          <strong>{d.name}</strong>
                        </td>
                        <td data-label="Current level">
                          <span className={styles.band} data-level={dimension.band}>
                            {d.band}
                          </span>
                        </td>
                        {report.previous && (
                          <td data-label="Last report">
                            {before ? dimensionRow({ ...dimension, band: before.band }).band : "—"}
                          </td>
                        )}
                        <td data-label="Evidence">
                          {dimension.evidenceCount}{" "}
                          {dimension.evidenceCount === 1 ? "example" : "examples"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </div>
    </AppShell>
  );
}
