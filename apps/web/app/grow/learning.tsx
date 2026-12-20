"use client";
import { Award, BookOpen, FileSpreadsheet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";
import { apiFetch } from "../../src/client-fetch";
import { dataUrlBase64 } from "../../src/resume";
import styles from "./learning.module.css";

const exportFiles = ["Certifications.csv", "Courses.csv", "Projects.csv", "Publications.csv"];
function showDay(day: string) {
  return new Date(day).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });
}
const path = "/api/growth/evidence";
const candidates = z.array(
  z.object({ title: z.string(), code: z.string().optional(), project: z.string().optional() }),
);

import { type JobGap, learningMatches } from "../../src/learning-matches";

const ledger = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      body: z.object({
        title: z.string(),
        issuer: z.string().optional(),
        sourceKind: z.string(),
        evidenceTier: z.string(),
        issuedAt: z.string().optional(),
        expiresAt: z.string().optional(),
        attributionMode: z.string(),
        confirmationState: z.string(),
        skills: z.array(z.string()),
        confirmedSkills: z.array(z.string()),
        metadata: z.object({
          term: z.string().optional(),
          code: z.string().optional(),
          program: z.string().optional(),
          project: z.string().optional(),
          modules: z.array(z.string()).optional(),
        }),
      }),
    }),
  ),
  coverage: z
    .array(
      z.object({
        family: z.string(),
        score: z.number(),
        matched: z.number(),
        total: z.number(),
        missing: z.array(z.string()),
      }),
    )
    .default([]),
  support: z.array(z.object({ skill: z.string(), tier: z.string(), weight: z.number() })),
});
type Ledger = z.infer<typeof ledger>;
const labels: Record<string, string> = {
  college: "Course",
  capstone: "Capstone",
  verified_credential: "Credential verified at import",
  applied_project: "Applied project",
  coursework: "Coursework",
  learning: "Learning",
  credly: "Credly",
  accredible: "Accredible",
  linkedin_courses: "LinkedIn course",
  linkedin_publications: "LinkedIn publication",
  linkedin_projects: "LinkedIn project",
  linkedin_certifications: "LinkedIn certificate",
  linkedin_learning: "LinkedIn Learning",
  edx: "edX",
  datacamp: "DataCamp",
};
function label(value: string) {
  return labels[value] ?? value.charAt(0).toUpperCase() + value.slice(1);
}
async function post(data: unknown, url = path) {
  const res = await apiFetch(
    url,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) },
    fetch,
    45000,
  );
  const body = await res.json();
  if (!res.ok) throw Error(body.error ?? "failed");
  return body;
}
const messages: Record<string, string> = {
  unavailable:
    "Could not check or save this record. If checking Gmail, check your connection or retry later.",
  no_public_badge: "No public badge found. Try a public badge link or add a course instead.",
  stale: "This item changed. Reload to see the latest version.",
  limit: "Try a smaller set of courses.",
  protected: "Use an unlocked PDF.",
  missing_reader: "Scanned pages need a local reader. Try a searchable PDF.",
  invalid_evidence: "Check the details and leave out private details.",
  unreadable: "Use a readable PDF or type your course below.",
};
function fileData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(dataUrlBase64(String(reader.result)) ?? "");
    reader.onerror = () => reject(Error("unreadable"));
    reader.readAsDataURL(file);
  });
}
const empty = { institution: "", program: "", code: "", term: "", title: "", project: "" };
const fields = {
  institution: "School",
  program: "Degree or program",
  code: "Course code",
  term: "Term completed",
  title: "Course title",
  project: "Capstone or thesis work",
};
export function Learning({ dna = false, jobs = [] }: { dna?: boolean; jobs?: JobGap[] }) {
  const [field, setField] = useState("");
  const router = useRouter();
  const [data, setData] = useState<Ledger>();
  const [tab, setTab] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, say] = useState("");
  const [form, setForm] = useState(empty);
  const [skills, setSkills] = useState("");
  const [lines, setLines] = useState<z.infer<typeof candidates>>([]);
  const [topic, setTopic] = useState("");
  const [moduleTopic, setModuleTopic] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void apiFetch(path, { signal: abort.signal, cache: "no-store" })
      .then((r) => r.json())
      .then((r) => {
        if (!abort.signal.aborted) setData(ledger.parse(r));
      })
      .catch(() => {
        if (!abort.signal.aborted) say("Could not load your learning. Reload to try again.");
      });
    return () => abort.abort();
  }, []);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    say("");
    try {
      await task();
    } catch (error) {
      say(
        messages[error instanceof Error ? error.message : ""] ??
          "Could not finish. Check the details and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(input: unknown) {
    const result = await post(input);
    setData(ledger.parse(await (await apiFetch(path, { cache: "no-store" })).json()));
    say(
      !result.changed
        ? "Already up to date."
        : result.later
          ? "Saved. Career DNA will catch up later."
          : result.skipped
            ? "Saved. Some rows were missing a safe title."
            : "Saved.",
    );
    router.refresh();
  }
  const selected =
    data?.coverage.find((c) => c.family === field) ??
    data?.coverage.find((c) => c.family === "shared");
  const matches = dna && data ? learningMatches(jobs, data.support) : [];
  const pending = data?.items.filter((x) => x.body.confirmationState === "pending").length ?? 0;
  const tabs = [
    ["badge", "Badge", Award],
    ["academic", "Course or PDF", BookOpen],
    ["export", "LinkedIn export", FileSpreadsheet],
  ] as const;
  return (
    <section className={"card " + styles.panel} id="learning">
      <div>
        <h2>{dna ? "Learning and applied skills" : "Courses and credentials"}</h2>
        <p className="muted">
          {pending ? pending + " to review. " : ""}Choose the skills that count toward Career DNA.
          Courses show learning, even when a job still needs hands-on experience.
        </p>
      </div>
      {!dna && (
        <p className="muted">
          Open your course outline in Chrome. Choose Sync course progress in the extension. Reload
          here to review.
        </p>
      )}
      {dna && selected && (
        <div>
          <label>
            Field
            <select value={selected.family} onChange={(e) => setField(e.target.value)}>
              {data?.coverage.map((c) => (
                <option key={c.family} value={c.family}>
                  {label(c.family)}
                </option>
              ))}
            </select>
          </label>
          <p>
            {selected.matched} of {selected.total} skills have support from these items. Weighted
            score: {selected.score}%.
          </p>
          <small>Each skill counts once. A course adds less than hands-on work.</small>
          {selected.missing.length > 0 && (
            <details>
              <summary>Skills to build</summary>
              {selected.missing.join(", ")}
            </details>
          )}
        </div>
      )}
      {matches.length > 0 && (
        <details>
          <summary>Job gaps with related skills ({matches.length})</summary>
          <p>
            These roles ask for skills your work history does not show. Check what each job needs.
          </p>
          {matches.map((j) => (
            <p key={j.id}>
              <strong>
                {j.title} · {j.company}
              </strong>{" "}
              {j.skills.map((s) => s.skill + " (" + label(s.tier) + ")").join(", ")}
            </p>
          ))}
        </details>
      )}
      {dna && data?.support.length ? (
        <div className={styles.row}>
          {data.support.map((s) => (
            <span key={s.skill}>
              {s.skill} · {label(s.tier)}
            </span>
          ))}
        </div>
      ) : null}
      <div className={styles.row}>
        {tabs.map(([key, title, Icon]) => (
          <button
            type="button"
            key={key}
            disabled={busy}
            aria-expanded={tab === key}
            onClick={() => {
              setTab(tab === key ? "" : key);
              say("");
            }}
          >
            <Icon size={17} aria-hidden="true" />
            {title}
          </button>
        ))}
      </div>
      {tab === "badge" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const inputs = new FormData(e.currentTarget),
              url = inputs.get("badge"),
              verifyMailbox = inputs.has("verify");
            void run(() => save({ action: "badge", url, verifyMailbox }));
          }}
        >
          <label>
            Public Credly or credential.net link
            <input type="url" required name="badge" placeholder="https://www.credly.com/badges/…" />
          </label>
          <div className={styles.row}>
            <label>
              <input type="checkbox" name="verify" />
              Check the badge recipient against my connected Gmail address
            </label>
          </div>
          <p>
            Northstar compares the address locally. It never sends your Gmail address to the badge
            site. Without a match the badge counts as learning.
          </p>
          <button disabled={busy} type="submit">
            Check badge
          </button>
        </form>
      )}
      {tab === "academic" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const course = Object.fromEntries(
                Object.entries(form)
                  .map(([k, v]) => [k, v.trim()])
                  .filter(([, v]) => v),
              );
              await save({
                action: "academic",
                course,
                skills: skills
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              });
              setForm({ ...form, code: "", title: "", project: "" });
              setSkills("");
              setTopic("");
            });
          }}
        >
          <label>
            Transcript or syllabus (PDF, up to 5 MB)
            <input
              type="file"
              accept=".pdf"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                void run(async () => {
                  setLines([]);
                  if (file.size > 5242880) throw Error("limit");
                  const r = await post(
                    { contentBase64: await fileData(file) },
                    "/api/growth/course-preview",
                  );
                  const found = candidates.parse(r.courses);
                  setLines(found);
                  say(
                    found.length
                      ? "Select a completed course. Check the spelling and remove any private details."
                      : "No courses found. Type the details below.",
                  );
                });
              }}
            />
          </label>
          <small>
            Northstar reads the PDF locally. Check each course before saving. Leave out grades and
            student numbers.
          </small>
          {lines.length > 0 && (
            <div className={styles.row}>
              {lines.map((line) => (
                <button
                  type="button"
                  key={(line.code ?? "") + line.title}
                  onClick={() => {
                    setForm({
                      ...form,
                      title: line.title,
                      code: line.code ?? "",
                      project: line.project ?? "",
                    });
                    setSkills("");
                    setTopic("");
                  }}
                >
                  {line.code} {line.title}
                </button>
              ))}
            </div>
          )}
          <div className={styles.grid}>
            {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
              <label key={k}>
                {fields[k]}
                {k === "institution" || k === "title" ? " *" : ""}
                <input
                  required={k === "institution" || k === "title"}
                  value={form[k]}
                  maxLength={180}
                  onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label>
            Skills, separated by commas
            <input value={skills} onChange={(e) => setSkills(e.target.value)} />
          </label>
          <details>
            <summary>Get suggestions for a topic</summary>
            <label>
              <input
                type="checkbox"
                checked={moduleTopic}
                onChange={(e) => setModuleTopic(e.target.checked)}
              />
              This is a course module
            </label>
            <label>
              Only this topic may be sent to the AI service. Leave out private details.
              <input maxLength={64} value={topic} onChange={(e) => setTopic(e.target.value)} />
            </label>
            <button
              type="button"
              disabled={!topic.trim() || busy}
              onClick={() =>
                void run(async () => {
                  const result = await post(
                    { topic, allowModel: true, kind: moduleTopic ? "module" : "academic" },
                    path + "/topic",
                  );
                  setSkills(
                    [
                      ...new Set([
                        ...skills
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                        ...z.array(z.string()).parse(result.skills),
                      ]),
                    ].join(", "),
                  );
                  say(
                    result.skills.length
                      ? "Check the suggested skills before saving."
                      : "No skills found. Add your own above.",
                  );
                })
              }
            >
              Suggest skills
            </button>
          </details>
          <button disabled={busy} type="submit">
            Save completed course
          </button>
        </form>
      )}
      {tab === "export" && (
        <label>
          Choose a file ({exportFiles.join(", ")}) from your LinkedIn export. Northstar reads the
          file locally.
          <input
            disabled={busy}
            type="file"
            accept=".csv"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file)
                void run(async () => {
                  if (file.size > 1048576) throw Error("limit");
                  await save({ action: "export", file: file.name, csv: await file.text() });
                });
            }}
          />
        </label>
      )}
      <div role="status" aria-live="polite">
        {busy ? "Working…" : message}
      </div>
      {data?.items.map(({ id, body: b }) => {
        const reviewing = b.confirmationState === "pending";
        return (
          <article key={id}>
            <small>
              {[label(b.sourceKind), b.issuer, b.metadata.program, b.metadata.code, b.metadata.term]
                .filter(Boolean)
                .join(" · ")}
            </small>
            <h3>{b.title}</h3>
            {b.metadata.project && <p>{b.metadata.project}</p>}
            <p className="muted">
              {label(b.evidenceTier)}
              {b.attributionMode === "public_record" ? " · Ownership unverified" : ""}
              {b.issuedAt ? " · Issued " + showDay(b.issuedAt) : ""}
              {b.expiresAt
                ? (Date.parse(b.expiresAt) + 86400000 <= Date.now()
                    ? " · Expired "
                    : " · Expires ") + showDay(b.expiresAt)
                : ""}
              {b.metadata.modules ? " · " + b.metadata.modules.length + " completed topics" : ""}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const selected = new FormData(e.currentTarget).getAll("skill");
                if (!selected.length) {
                  say("Choose a skill or remove this item.");
                  return;
                }
                void run(() => save({ action: "review", id, skills: selected }));
              }}
            >
              <div className={styles.row}>
                {(reviewing ? b.skills : b.confirmedSkills).map((s) =>
                  reviewing ? (
                    <label key={s}>
                      <input type="checkbox" name="skill" defaultChecked value={s} />
                      {s}
                    </label>
                  ) : (
                    <span key={s}>{s}</span>
                  ),
                )}
              </div>
              {reviewing && !b.skills.length && (
                <p>No skills found. Add a course with your own skills.</p>
              )}
              <div className={styles.row}>
                {reviewing && b.skills.length > 0 && (
                  <button type="submit" disabled={busy}>
                    Confirm skills
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => save({ action: "remove", id }))}
                >
                  {reviewing ? "Dismiss" : "Remove"}
                </button>
              </div>
            </form>
          </article>
        );
      })}
    </section>
  );
}
