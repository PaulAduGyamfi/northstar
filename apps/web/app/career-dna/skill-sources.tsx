import { z } from "zod";
import styles from "./career-dna.module.css";

const labels = {
  resume: "Resume",
  github: "GitHub",
  sample: "Work sample",
  linkedin: "LinkedIn",
  site: "Personal site",
  story: "Approved story",
  course: "Course",
  project: "Project notes",
  track: "Completed track",
};
export const SkillSourcesBody = z.object({
  skills: z.array(
    z.object({ name: z.string().min(1).max(80), sources: z.array(z.enum(labelsKeys())).min(1) }),
  ),
});
function labelsKeys() {
  return Object.keys(labels) as (keyof typeof labels)[];
}
type Skills = z.infer<typeof SkillSourcesBody>;
function SkillRows({ skills }: Skills) {
  return (
    <ul className={styles.skillGrid}>
      {skills.map((s) => (
        <li key={s.name}>
          <strong>{s.name}</strong>
          <span>{s.sources.map((source) => labels[source]).join(" · ")}</span>
        </li>
      ))}
    </ul>
  );
}
export function SkillSources({ skills }: Skills) {
  const more = skills.length - 6;
  return (
    <>
      <h2 id="skill-sources">Skills from your sources</h2>
      {skills.length === 0 ? (
        <p>
          Add a resume or work sample, or sync a GitHub project with your own commits. Skills will
          appear here with their sources.
        </p>
      ) : (
        <>
          <p>
            {skills.length} {skills.length === 1 ? "skill" : "skills"} found. Skills that appear in
            several sources come first.
          </p>
          <SkillRows skills={skills.slice(0, 6)} />
          {more > 0 && (
            <details className={styles.moreSkills}>
              <summary>
                <span>
                  Show {more} more {more === 1 ? "skill" : "skills"}
                </span>
                <span>Show fewer skills</span>
              </summary>
              <SkillRows skills={skills.slice(6)} />
            </details>
          )}
        </>
      )}
    </>
  );
}
