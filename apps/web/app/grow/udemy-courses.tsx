"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, isTimeout, TIMED_OUT_MESSAGE } from "../../src/client-fetch";
import { safeHref } from "../../src/handoffs";
import { Icon } from "../../src/icons";
import { REACH_FAILED } from "../../src/plain-words";
import {
  courseProgressLine,
  type LearnedSkillBody,
  sectionStatusWords,
  skillDecisionWords,
  syncedAgoLine,
  type UdemyCoursesBody,
  watchTimeLine,
} from "../../src/udemy";
import styles from "./grow.module.css";

type Props = {
  initial: UdemyCoursesBody;
  nowIso: string;
};

export function UdemyCourses({ initial, nowIso }: Props) {
  const router = useRouter();
  const [skills, setSkills] = useState<LearnedSkillBody[]>(initial.skills);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const now = new Date(nowIso);

  const pendingSkills = skills.filter((s) => s.status === "pending");
  const addedSkills = skills.filter((s) => s.status === "added");

  async function decide(skillId: string, decision: "add" | "dismiss") {
    setBusyId(skillId);
    setNotice(null);
    try {
      const res = await apiFetch("/api/growth/skills/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ skillId, decision }),
      });
      setNotice(skillDecisionWords(res.status, decision));
      if (res.ok) {
        const nextStatus = decision === "add" ? "added" : "dismissed";
        setSkills((prev) => prev.map((s) => (s.id === skillId ? { ...s, status: nextStatus } : s)));
        router.refresh();
      }
    } catch (caught) {
      setNotice(isTimeout(caught) ? TIMED_OUT_MESSAGE : REACH_FAILED);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      {pendingSkills.length > 0 || addedSkills.length > 0 ? (
        <section className={`card ${styles.courseSection}`} aria-labelledby="course-skills">
          <div className={styles.heading}>
            <span className="icon-chip">
              <Icon name="sparkle" />
            </span>
            <h2 id="course-skills">Skills from your courses</h2>
          </div>

          {notice ? (
            <p className={`muted ${styles.courseNote}`} role="status" aria-live="polite">
              {notice}
            </p>
          ) : null}

          {pendingSkills.length > 0 ? (
            <ul className={styles.skillList}>
              {pendingSkills.map((skill) => (
                <li key={skill.id} className={styles.skillRow}>
                  <div className={styles.skillMeta}>
                    <strong>{skill.name}</strong>
                    <span className="muted">
                      From {skill.sectionTitle} in {skill.courseTitle}
                    </span>
                  </div>
                  <div className={styles.skillActions}>
                    <button
                      type="button"
                      disabled={busyId === skill.id}
                      onClick={() => void decide(skill.id, "add")}
                    >
                      Add to my skills
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busyId === skill.id}
                      onClick={() => void decide(skill.id, "dismiss")}
                    >
                      Dismiss
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}

          {addedSkills.length > 0 ? (
            <div className={styles.addedSkills}>
              <p className={`muted ${styles.addedSkillsLabel}`}>
                Used in job matching and Career DNA.{" "}
                <Link href="/career-dna" className="link-arrow">
                  See Career DNA
                </Link>
              </p>
              <div className={styles.skillChips}>
                {addedSkills.map((skill) => (
                  <span key={skill.id} className="badge" data-tone="good">
                    {skill.name}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className={`card ${styles.courseSection}`} aria-labelledby="udemy-courses">
        <div className={styles.heading}>
          <span className="icon-chip">
            <Icon name="check" />
          </span>
          <h2 id="udemy-courses">Udemy courses</h2>
        </div>

        {initial.courses.length === 0 ? (
          <p className={`muted ${styles.courseNote}`}>
            Open a Udemy course in Chrome. Choose Sync Udemy course in the extension. Finished
            sections unlock skills you can add here.
          </p>
        ) : (
          <div className={styles.courseGrid}>
            {initial.courses.map((course) => {
              const href = safeHref(course.courseUrl);
              const watchTime = watchTimeLine(course);
              const doneSections = course.sections.filter(
                (s) => s.totalLectures > 0 && s.completedLectures >= s.totalLectures,
              ).length;
              return (
                <article key={course.id} className={styles.courseCard}>
                  <div className={styles.courseHeader}>
                    <div>
                      <h3>{course.title}</h3>
                      <p className={styles.trackMeta}>
                        <span className="badge" data-tone={course.percent >= 100 ? "good" : "info"}>
                          {course.percent >= 100 ? "Done" : "In progress"}
                        </span>
                        <span className="muted">{syncedAgoLine(course.lastSyncedAt, now)}</span>
                      </p>
                    </div>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`link-arrow ${styles.link}`}
                      >
                        Open course
                      </a>
                    ) : null}
                  </div>

                  <div className={styles.progress}>
                    <span>{courseProgressLine(course)}</span>
                    <progress
                      value={course.percent}
                      max={100}
                      aria-label={`${course.title} done`}
                    />
                    {watchTime ? <span className="muted">{watchTime}</span> : null}
                  </div>

                  {course.sections.length > 0 ? (
                    <details className={styles.sectionDetails}>
                      <summary>
                        Sections ({doneSections} of {course.sections.length} done)
                      </summary>
                      <ul className={styles.sectionList}>
                        {course.sections.map((section) => {
                          const state = sectionStatusWords(section);
                          const tone =
                            state === "Done" ? "good" : state === "In progress" ? "info" : "muted";
                          return (
                            <li key={section.position} className={styles.sectionRow}>
                              <span className={styles.sectionTitle}>{section.title}</span>
                              <span className={styles.sectionCounts}>
                                <span className="muted">
                                  {section.completedLectures}/{section.totalLectures}
                                </span>
                                <span className="badge" data-tone={tone}>
                                  {state}
                                </span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
