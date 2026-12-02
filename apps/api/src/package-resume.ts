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
};

const ResumeView = z.object({
  // The PDF's bytes, base64, or null when the file isn't stored.
  pdfBase64: z.string().nullable(),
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
});

// The parts of a stored TailoredResume (packages/profile) this view reads; anything else in it is
// ignored, and a version that doesn't have this shape shows no changes rather than wrong ones.
const Stored = z.object({
  sections: z.array(z.object({ lines: z.array(z.object({ atomIds: z.array(z.string()) })) })),
  skills: z.array(z.object({ name: z.string(), added: z.boolean() })),
  notClaimed: z.array(z.string()),
  independentWork: z.object({ entries: z.array(z.unknown()) }).optional(),
});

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
      const { changes, notClaimed } = changesOf(found);
      return {
        ok: true,
        body: {
          pdfBase64: found.pdf === null ? null : Buffer.from(found.pdf).toString("base64"),
          changes,
          notClaimed,
        },
      };
    },
  });
  return [view];
}
