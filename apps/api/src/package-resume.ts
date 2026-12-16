import type { PackageResume } from "@northstar/db";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The tailored resume an application request will send, as the Queue shows it before Paul
// approves (NS-318 slice 1, APR-002, TLR-003): the stored PDF itself, what changed from his
// resume in counts and skill names, and the job's requirements the resume doesn't claim. Behind
// his session, read-only. The answer is built field by field from readPackageResume, so nothing
// else from the stored version (atom ids, validation, score) reaches the page. bin.ts wires
// packages/db, tests fake it.

export type PackageResumePorts = {
  // Null for a request that isn't the server's candidate's application package.
  read: (requestId: string) => Promise<PackageResume | null>;
  // NS-413: the resume a job sends now, for its own page; null when it has none.
  readForJob?: (jobId: string) => Promise<PackageResume | null>;
  // How many pages a stored PDF has (packages/profile's pdfPageCount); null when unknown. Absent,
  // the page count is unknown and no one-page check shows.
  pages?: (pdf: Uint8Array) => Promise<number | null>;
};

// One line of the resume and where it came from (NS-413): the lines of Paul's resume it cites,
// word for word, as the tailor read them. A projects line comes from his own "work since your
// last job" list and is that line itself.
const SourcedLine = z.object({
  text: z.string(),
  from: z.array(z.string()),
});
const ResumeSection = z.object({
  kind: z.enum(["summary", "role", "work"]),
  // The role's title and employer, as on his resume; null for the summary and projects.
  title: z.string().nullable(),
  employer: z.string().nullable(),
  lines: z.array(SourcedLine),
});
// The checks a stored version passed, each only when it is known to hold.
const Checks = z.object({
  // Fits on one page: null when the PDF couldn't be counted.
  onePage: z.boolean().nullable(),
  // Every line cites lines of his resume and passed the tailor's own check when it was saved.
  fromYourResume: z.boolean(),
  // Every role it shows is one of his resume's own, so employers, titles and dates are his record's.
  factsUnchanged: z.boolean(),
  // Claude reworded the lines (NS-187) and every check passed again: the words aren't the resume's
  // own, so the page says so rather than "every line comes from your resume".
  reworded: z.boolean(),
});

const ResumeView = z.object({
  jobId: z.uuid().optional(),
  // The PDF's bytes, base64, or null when the file isn't stored.
  pdfBase64: z.string().nullable(),
  format: z.literal("docx").optional(),
  layout: z.enum(["original", "edited"]).optional(),
  // What changed, or null when no stored version is behind the PDF.
  changes: z
    .object({
      linesUsed: z.number().int(),
      linesInResume: z.number().int(),
      addedSkills: z.array(z.string()),
      projects: z.boolean(),
    })
    .nullable(),
  notClaimed: z.array(z.string()),
  // NS-413: the lines with their sources, and the checks; empty and all false when no stored
  // version is behind the PDF.
  sections: z.array(ResumeSection),
  checks: Checks,
});

// The parts of a stored TailoredResume (packages/profile) this view reads; anything else in it is
// ignored, and a version that doesn't have this shape shows no changes rather than wrong ones.
const StoredLine = z.object({ text: z.string(), atomIds: z.array(z.string()) });
const Stored = z.object({
  summary: z.array(StoredLine).optional(),
  sections: z.array(
    z.object({ roleId: z.string().nullable().optional(), lines: z.array(StoredLine) }),
  ),
  skills: z.array(z.object({ name: z.string(), added: z.boolean() })),
  notClaimed: z.array(z.string()),
  rewordedFrom: z.string().optional(),
  independentWork: z
    .object({
      entries: z.array(
        z.object({ title: z.string().optional(), lines: z.array(z.object({ text: z.string() })) }),
      ),
    })
    .optional(),
});

// Paul's own lines and a reworded line, shown as text: control and invisible formatting
// characters removed, never cut (a line is checked as one line when saved; this keeps the page
// safe from a version saved before that).
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
const plain = (text: string): string => text.replace(HIDDEN, "").trim();

// The tailor writes each as "not claimed: <requirement> (no evidence)"; the requirement is the
// employer's text, so it goes through postingText like every other posting line.
function requirementOf(note: string): string {
  return postingText(note.replace(/^not claimed:\s*/i, "").replace(/\s*\(no evidence\)$/i, ""));
}

type View = z.infer<typeof ResumeView>;

// What changed and what isn't claimed, from the stored version alone.
export function changesOf(found: PackageResume): Pick<View, "changes" | "notClaimed"> {
  const parsed = Stored.safeParse(found.resume);
  if (!parsed.success) return { changes: null, notClaimed: [] };
  const r = parsed.data;
  // Distinct resume lines (atoms) the version's body cites. The summary isn't counted, as in
  // diffResume: a line cited only there was left out of the body.
  const used = new Set(r.sections.flatMap((s) => s.lines).flatMap((l) => l.atomIds));
  return {
    changes: {
      linesUsed: used.size,
      // importLines is null only when no version is found, which the parse above already refused.
      linesInResume: found.importLines ?? 0,
      addedSkills: r.skills
        .filter((s) => s.added)
        .map((s) => postingText(s.name))
        .filter((s) => s.length > 0),
      projects: (r.independentWork?.entries.length ?? 0) > 0,
    },
    notClaimed: r.notClaimed
      .map(requirementOf)
      // Every one: these are what Paul should see before he approves (APR-002), never cut short.
      .filter((s) => s.length > 0),
  };
}

// Each line with the resume lines it cites (NS-413), in the resume's own order: summary, roles,
// then projects. A line whose sources can't all be found shows the ones that can.
export function sectionsOf(found: PackageResume): View["sections"] {
  const parsed = Stored.safeParse(found.resume);
  if (!parsed.success) return [];
  const r = parsed.data;
  // Older unchanged attachments can carry line edits in their structured view.
  // The original file contains only the imported quotes.
  const original = found.resume?.layout === "original";
  const sourced = (line: z.infer<typeof StoredLine>) => ({
    text: plain(
      original
        ? line.atomIds.length === 1 && line.atomIds[0]
          ? (found.sourceLines[line.atomIds[0]] ?? "")
          : ""
        : line.text,
    ),
    from: line.atomIds
      .map((id) => found.sourceLines[id])
      .filter((s): s is string => s !== undefined)
      .map(plain)
      .filter((s) => s.length > 0),
  });
  const sections: View["sections"] = [];
  const summary = (original ? [] : (r.summary ?? [])).map(sourced).filter((l) => l.text.length > 0);
  if (summary.length > 0)
    sections.push({ kind: "summary", title: null, employer: null, lines: summary });
  for (const section of r.sections) {
    const known = section.roleId ? found.roles[section.roleId] : undefined;
    const lines = section.lines.map(sourced).filter((l) => l.text.length > 0);
    if (lines.length === 0) continue;
    sections.push({
      kind: "role",
      title: known ? plain(known.title) : null,
      employer: known ? plain(known.employer) : null,
      lines,
    });
  }
  for (const entry of original ? [] : (r.independentWork?.entries ?? [])) {
    const lines = entry.lines
      .map((l) => plain(l.text))
      .filter((t) => t.length > 0)
      // Its own line from his work list, word for word (validateTailoredResume checks it).
      .map((text) => ({ text, from: [text] }));
    if (lines.length === 0) continue;
    sections.push({
      kind: "work",
      title: entry.title ? plain(entry.title) : null,
      employer: null,
      lines,
    });
  }
  return sections;
}

// The checks the stored version is known to pass. Each is false (or null) when it can't be shown.
export function checksOf(found: PackageResume, pages: number | null): View["checks"] {
  const parsed = Stored.safeParse(found.resume);
  if (!parsed.success)
    return { onePage: null, fromYourResume: false, factsUnchanged: false, reworded: false };
  const r = parsed.data;
  const cited = [...(r.summary ?? []), ...r.sections.flatMap((s) => s.lines)].flatMap(
    (l) => l.atomIds,
  );
  return {
    onePage: pages === null ? null : pages === 1,
    fromYourResume:
      found.validationOk && cited.length > 0 && cited.every((id) => id in found.sourceLines),
    // Holds by construction too: a render takes each role's employer, title and dates from the
    // resume by its id, so a role the import has can't show other facts.
    factsUnchanged:
      found.validationOk && r.sections.every((s) => s.roleId == null || s.roleId in found.roles),
    reworded: typeof r.rewordedFrom === "string",
  };
}

// The whole view of one stored resume, as both routes answer it.
async function viewOf(found: PackageResume, ports: PackageResumePorts): Promise<View> {
  const { changes, notClaimed } = changesOf(found);
  let pages: number | null = null;
  const docx = found.pdf?.[0] === 80 && found.pdf[1] === 75;
  const layout = found.resume?.layout;
  if (!docx && found.pdf !== null && ports.pages) {
    try {
      pages = await ports.pages(found.pdf);
    } catch {
      // Unknown, never a guess.
      pages = null;
    }
  }
  return {
    ...(found.jobId ? { jobId: found.jobId } : {}),
    ...(docx ? { format: "docx" as const } : {}),
    ...(layout === "original" || layout === "edited" ? { layout } : {}),
    pdfBase64: found.pdf === null ? null : Buffer.from(found.pdf).toString("base64"),
    changes,
    notClaimed,
    sections: sectionsOf(found),
    checks: checksOf(found, pages),
  };
}

export function packageResumeEndpoints(ports: PackageResumePorts): AnyEndpoint[] {
  const view = endpoint({
    method: "GET",
    path: "/approvals/resume",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: ResumeView,
    handler: async ({ requestId }) => {
      let found: PackageResume | null;
      try {
        found = await ports.read(requestId);
      } catch {
        // The store couldn't be read: say so, never "no such resume".
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      return { ok: true, body: await viewOf(found, ports) };
    },
  });
  const readForJob = ports.readForJob;
  if (!readForJob) return [view];
  // The job's own page (NS-413): the resume it sends now, with the same view.
  const forJob = endpoint({
    method: "GET",
    path: "/jobs/resume",
    auth: "session",
    input: z.object({ jobId: z.uuid() }),
    output: ResumeView,
    handler: async ({ jobId }) => {
      let found: PackageResume | null;
      try {
        found = await readForJob(jobId);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      return { ok: true, body: await viewOf(found, ports) };
    },
  });
  return [view, forJob];
}
