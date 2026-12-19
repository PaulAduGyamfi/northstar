import { DnaChart } from "@web/app/career-dna/dna-chart";
import { rowId } from "@web/src/career-dna-chart";
import { CareerMark } from "@web/src/career-mark";
import { SectionNav } from "@web/src/section-nav";
import { jobs } from "../examples";
import Link from "./navigation";
import { act } from "./state";

const dimensions = [
  ["systems", "Design systems", "high", jobs[0].proof],
  ["research", "Research", "high", jobs[1].proof],
  ["tools", "Engineering", "medium", jobs[2].proof],
  [
    "lead",
    "Leadership",
    "low",
    "You coordinated three teams, but your resume doesn’t mention managing direct reports.",
  ],
  ["testing", "Testing", "medium", jobs[3].proof],
  ["access", "Accessibility", "high", "You tested the booking flow with screen reader users."],
].map(([key, label, band, evidence]) => ({ key, label, band, evidence, evidenceCount: 1 }));
const previous = dimensions.map((d) => ({
  key: d.key,
  band: d.band === "high" ? "medium" : "low",
}));
const plan = [
  "Ask a teammate which part of the design system is hardest to use.",
  "Lead a 20-minute workshop on that component.",
  "Collect feedback and record one thing the team can now do faster.",
];

export function Career({ growth, tasks }) {
  return (
    <>
      <SectionNav current={growth ? "/grow" : "/career-dna"} />
      {growth ? (
        <section className="card sample-detail">
          <div className="sample-career">
            <CareerMark kind="growth" />
            <h1>Growth plan</h1>
          </div>
          <h2>Practice leading a team</h2>
          <p>
            A design lead role calls for leadership experience. Try leading a small project this
            week.
          </p>
          <progress value={tasks.length} max={plan.length} aria-label="Project progress" />
          <p role="status">
            {tasks.length} of {plan.length} steps complete
          </p>
          {plan.map((text, i) => (
            <label className="sample-task" key={text}>
              <input type="checkbox" checked={tasks.includes(i)} onChange={() => act(i, "task")} />
              {text}
            </label>
          ))}
          {tasks.length === plan.length && (
            <p>Project complete! Keep your team’s feedback as evidence for your next interview.</p>
          )}
          <Link href="/jobs/notion">See the Design Systems Lead role</Link>
        </section>
      ) : (
        <section className="card sample-detail" data-view="career-dna">
          <div className="sample-career">
            <CareerMark kind="dna" />
            <h1>Career DNA</h1>
          </div>
          <p>
            Alex’s strongest skills come from building design systems and testing them with real
            users. Select a skill to see the evidence.
          </p>
          <div className="sample-evidence">
            <DnaChart dimensions={dimensions} previous={previous} />
            <div>
              {dimensions.map((d) => (
                <details id={rowId(d.key)} key={d.key}>
                  <summary>
                    {d.label} · {d.band}
                  </summary>
                  <p>{d.evidence}</p>
                </details>
              ))}
            </div>
          </div>
          <Link className="primary" href="/grow">
            Build leadership skills
          </Link>
        </section>
      )}
    </>
  );
}
