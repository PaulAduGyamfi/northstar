import type { SaveThesisResult, ThesisProfile, ThesisView } from "@northstar/db";
import { thesisProblems } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// Paul's one-line positioning thesis in the app (NS-324 slice 2c, DX-009), behind his session.
// What `profile thesis set` and `profile thesis show` do from the terminal, with the command's own
// checks: `thesisProblems` (checkThesis plus unknown lines) first, then `saveApprovedThesis`, which
// also requires every cited line to be from the current resume import. No model drafts here.
// The thesis is Paul's words: it never goes into an error, span or event, and a refusal names
// the kind of problem only, never the word that failed.

export type ThesisPorts = {
  // `YYYY-MM`: the month a current role counts up to, for "N years".
  month: () => string;
  profile: () => Promise<ThesisProfile | null>;
  current: () => Promise<ThesisView | null>;
  save: (text: string, atomIds: string[]) => Promise<SaveThesisResult>;
};

// The thesis table's own limit (1 to 200 characters, one line).
const MAX_THESIS = 200;
// Generous: a resume rarely has more than a hundred lines.
const MAX_CITED = 200;
const AtomId = z.string().uuid();

const View = z.object({
  // False: no resume added yet, so there is nothing to cite.
  hasResume: z.boolean(),
  // The current resume's lines, each with its id for the form (never shown on the page).
  lines: z.array(z.object({ id: z.string(), text: z.string() })),
  // The newest saved thesis, or null.
  current: z.object({ text: z.string(), atomIds: z.array(z.string()) }).nullable(),
});

// A refusal's kinds, in a fixed order, so the page can word each one.
const PROBLEM_ORDER = [
  "no_citation",
  "unknown_atom",
  "not_one_sentence",
  "unbacked_number",
  "unbacked_name",
] as const;

export function problemCodes(kinds: readonly string[]): string[] {
  return PROBLEM_ORDER.filter((k) => kinds.includes(k));
}

export function thesisEndpoints(ports: ThesisPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/thesis",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async (_input, { span }) => {
      try {
        const [profile, current] = await Promise.all([ports.profile(), ports.current()]);
        return {
          ok: true,
          body: {
            hasResume: profile !== null,
            lines: (profile?.atoms ?? []).map((a) => ({ id: a.id, text: a.quote })),
            current: current === null ? null : { text: current.text, atomIds: current.atomIds },
          },
        };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("thesis.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/profile/thesis",
    auth: "session",
    input: z.object({
      text: z.string().max(MAX_THESIS * 2),
      atomIds: z.array(AtomId).max(MAX_CITED),
    }),
    output: z.object({ status: z.enum(["saved", "unchanged"]), version: z.number() }),
    handler: async ({ text, atomIds: cited }, { span }) => {
      // Each line once, as `profile thesis set` does.
      const atomIds = [...new Set(cited)];
      const thesis = text.trim();
      if (thesis.length === 0 || thesis.length > MAX_THESIS || /[\r\n]/.test(thesis)) {
        return { ok: false, status: 400, error: "bad_shape" };
      }
      try {
        const profile = await ports.profile();
        if (profile === null) return { ok: false, status: 409, error: "no_resume" };
        // The command's own check: every number and name backed by the cited lines, the roles or
        // the skills, one sentence, at least one line, no line that isn't Paul's.
        const problems = thesisProblems({ text: thesis, atomIds }, profile, ports.month());
        if (problems.length > 0) {
          const codes = problemCodes(problems.map((p) => p.kind));
          return { ok: false, status: 400, error: `invalid:${codes.join(",")}` };
        }
        const saved = await ports.save(thesis, atomIds);
        if (!saved.ok) {
          const e = saved.error;
          return e.kind === "AtomNotCurrent"
            ? { ok: false, status: 409, error: "resume_changed" }
            : {
                ok: false,
                status: 400,
                error: e.kind === "NoAtoms" ? "invalid:no_citation" : "bad_shape",
              };
        }
        return {
          ok: true,
          body: {
            status: saved.saved ? ("saved" as const) : ("unchanged" as const),
            version: saved.version,
          },
        };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("thesis.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read, save];
}
