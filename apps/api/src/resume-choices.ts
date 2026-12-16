import type { PackageResume, ResumeChoices } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Paul steers one job's resume (NS-413 slice 2) from the job's page: always keep a line of his
// resume, leave one out, or leave off a skill Northstar added for the job. Behind his session.
// The choices are checked against the resume the job sends now (its lines and its skills), stored
// as ids and hashes only, and the job is tailored again at once. bin.ts wires packages/db and
// packages/profile; tests fake them.

export type ResumeChoicesPorts = {
  originalOnly: () => Promise<boolean>;
  // The resume the job sends now (readJobResume); null when it has none.
  readForJob: (jobId: string) => Promise<PackageResume | null>;
  // The choices in force (readResumeChoices).
  read: (jobId: string) => Promise<ResumeChoices>;
  // Stores them (setResumeChoices): changed or not, or refused.
  save: (
    jobId: string,
    choices: ResumeChoices,
  ) => Promise<{ ok: true; changed: boolean } | { ok: false; reason: "not_found" | "invalid" }>;
  // Tailors the job again with the stored choices (tailorForJob): its kind only.
  retailor: (jobId: string) => Promise<"tailored" | "invalid" | "refused">;
  // A skill's stored hash (packages/profile's skillSha256).
  skillId: (name: string) => string;
};

// One line of Paul's resume as the page offers it: its id is a form value only, never shown.
const ChoiceLine = z.object({
  id: z.string(),
  text: z.string(),
  proposed: z.string().optional(),
  state: z.enum(["auto", "keep", "leave_out"]),
});
const ChoiceSkill = z.object({ id: z.string(), name: z.string(), off: z.boolean() });
const ChoicesView = z.object({
  preservesLayout: z.literal(true).optional(),
  lines: z.array(ChoiceLine),
  skills: z.array(ChoiceSkill),
});
type ChoicesView = z.infer<typeof ChoicesView>;

// Control and invisible formatting characters out of a line shown as text (as postingText does).
const plain = (s: string): string => s.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

const AddedSkills = z.object({
  skills: z.array(z.object({ name: z.string(), added: z.boolean() })),
});

// What the page may offer for this resume: every line of the import it came from, with the
// choice in force, and each skill Northstar added for the job or Paul already left off.
export function choicesView(
  found: PackageResume,
  choices: ResumeChoices,
  skillId: (name: string) => string,
): ChoicesView {
  const keep = new Set(choices.keep);
  const leaveOut = new Set(choices.leaveOut);
  const preservesLayout = found.resume?.layout === "edited" || found.resume?.layout === "original";
  const proposed = new Map<string, string>();
  if (preservesLayout) {
    const sections = z
      .array(
        z.object({ lines: z.array(z.object({ atomIds: z.array(z.string()), text: z.string() })) }),
      )
      .safeParse(found.resume?.sections);
    if (sections.success)
      for (const section of sections.data)
        for (const line of section.lines) {
          const id = line.atomIds[0];
          if (
            id &&
            line.atomIds.length === 1 &&
            found.sourceLines[id] &&
            plain(line.text) !== plain(found.sourceLines[id] ?? "")
          )
            proposed.set(id, plain(line.text));
        }
  }
  const lines = Object.entries(found.sourceLines).map(([id, text]) => ({
    id,
    text: plain(text),
    ...(proposed.has(id) ? { proposed: proposed.get(id) } : {}),
    state: keep.has(id)
      ? ("keep" as const)
      : leaveOut.has(id)
        ? ("leave_out" as const)
        : ("auto" as const),
  }));
  const parsed = AddedSkills.safeParse(found.resume);
  const added = parsed.success ? parsed.data.skills.filter((s) => s.added) : [];
  const skills: ChoicesView["skills"] = [];
  const seen = new Set<string>();
  for (const [name, off] of [
    ...added.map((s) => [s.name, false] as const),
    ...found.droppedSkills.map((s) => [s, true] as const),
  ]) {
    const id = skillId(name);
    if (seen.has(id)) continue;
    seen.add(id);
    skills.push({ id, name: plain(name), off });
  }
  return { lines, skills, ...(preservesLayout ? { preservesLayout: true as const } : {}) };
}

const Ids = z.array(z.string().max(100)).max(200);

export function resumeChoicesEndpoints(ports: ResumeChoicesPorts): AnyEndpoint[] {
  // The view the page builds its choices from, or why there is none.
  const load = async (
    jobId: string,
  ): Promise<
    | { ok: true; view: ChoicesView; choices: ResumeChoices }
    | { ok: false; status: 404 | 409 | 503; error: string }
  > => {
    let found: PackageResume | null;
    let choices: ResumeChoices;
    try {
      if (await ports.originalOnly()) return { ok: false, status: 409, error: "original_only" };
      found = await ports.readForJob(jobId);
      choices = await ports.read(jobId);
    } catch {
      // The store couldn't be read: say so, never "no resume".
      return { ok: false, status: 503, error: "unavailable" };
    }
    if (found === null || found.resume === null) {
      return { ok: false, status: 404, error: "not_found" };
    }
    return { ok: true, view: choicesView(found, choices, ports.skillId), choices };
  };

  const view = endpoint({
    method: "GET",
    path: "/jobs/resume/choices",
    auth: "session",
    input: z.object({ jobId: z.uuid() }),
    output: ChoicesView,
    handler: async ({ jobId }) => {
      const loaded = await load(jobId);
      if (!loaded.ok) return loaded;
      return { ok: true, body: loaded.view };
    },
  });

  // One at a time: a second save while one tailors would race it.
  let busy = false;
  const save = endpoint({
    method: "POST",
    path: "/jobs/resume/choices",
    auth: "session",
    input: z.object({ jobId: z.uuid(), keep: Ids, leaveOut: Ids, leaveOffSkills: Ids }),
    output: z.object({
      changed: z.boolean(),
      tailoring: z.enum(["tailored", "invalid", "refused", "failed"]),
    }),
    handler: async (input) => {
      if (busy) return { ok: false, status: 409, error: "busy" };
      busy = true;
      try {
        const loaded = await load(input.jobId);
        if (!loaded.ok) return loaded;
        const lineIds = new Set(loaded.view.lines.map((l) => l.id));
        const skillIds = new Set(loaded.view.skills.map((s) => s.id));
        // Only lines and skills the page was offered: never an id the server didn't give.
        if (![...input.keep, ...input.leaveOut].every((id) => lineIds.has(id))) {
          return { ok: false, status: 400, error: "unknown_line" };
        }
        if (!input.leaveOffSkills.every((id) => skillIds.has(id))) {
          return { ok: false, status: 400, error: "unknown_skill" };
        }
        if (input.keep.some((id) => input.leaveOut.includes(id))) {
          return { ok: false, status: 400, error: "keep_and_leave_out" };
        }
        let saved: Awaited<ReturnType<ResumeChoicesPorts["save"]>>;
        try {
          saved = await ports.save(input.jobId, {
            keep: input.keep,
            leaveOut: input.leaveOut,
            dropSkillSha256: input.leaveOffSkills,
          });
        } catch {
          return { ok: false, status: 503, error: "unavailable" };
        }
        if (!saved.ok) {
          return saved.reason === "not_found"
            ? { ok: false, status: 404, error: "not_found" }
            : { ok: false, status: 400, error: "invalid" };
        }
        let tailoring: "tailored" | "invalid" | "refused" | "failed";
        try {
          tailoring = await ports.retailor(input.jobId);
        } catch {
          // The choices are stored; the worker's next tailoring uses them.
          tailoring = "failed";
        }
        return { ok: true, body: { changed: saved.changed, tailoring } };
      } finally {
        busy = false;
      }
    },
  });
  return [view, save];
}
