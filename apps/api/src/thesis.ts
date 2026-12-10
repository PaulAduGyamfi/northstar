import type { SaveThesisResult, ThesisProfile, ThesisView } from "@northstar/db";
import { HeldBack } from "@northstar/llm";
import {
  INVISIBLE_IN_WORK,
  linkedinHeadline,
  type ThesisDraftResult,
  thesisProblems,
} from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// Paul's one-line positioning thesis in the app (NS-324 slice 2c, DX-009), behind his session.
// What `profile thesis set` and `profile thesis show` do from the terminal, with the command's own
// checks: `thesisProblems` (checkThesis plus unknown lines) first, then `saveApprovedThesis`, which
// also requires every cited line to be from the current resume import. Since NS-195 the page can
// also ask for drafts (`draftTheses` on the positioning-thesis route), only when Paul presses the
// button; only drafts that pass the same check come back, and nothing is saved until he saves one.
// The thesis is Paul's words: it never goes into an error, span or event, and a refusal names
// the kind of problem only, never the word that failed.

export type ThesisPorts = {
  // `YYYY-MM`: the month a current role counts up to, for "N years".
  month: () => string;
  profile: () => Promise<ThesisProfile | null>;
  current: () => Promise<ThesisView | null>;
  save: (text: string, atomIds: string[]) => Promise<SaveThesisResult>;
  // draftTheses through the API's gateway (the agent:positioning-thesis switch, the anthropic
  // breaker and the spend cap), turned on; throws HeldBack when one of them holds the call back.
  draft: (profile: ThesisProfile, asOf: string) => Promise<ThesisDraftResult>;
};

const DraftAnswer = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("drafted"),
    // Each draft passed thesisProblems against the current resume, with the lines it cites.
    theses: z.array(z.object({ text: z.string(), atomIds: z.array(z.string()) })),
    // How many drafts the check dropped.
    dropped: z.number().int().min(0),
  }),
  // No resume lines to cite, so nothing was asked.
  z.object({ status: z.literal("none") }),
  // The model refused, was cut off or answered in the wrong shape.
  z.object({ status: z.literal("failed") }),
]);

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
  // The saved thesis as Paul's LinkedIn headline (NS-231, DX-009): word for word while the
  // current resume still backs it, `stale` when it doesn't (never the failing word), null with no
  // saved thesis. Paul pastes it into LinkedIn himself; nothing writes there (ADR-0003).
  headline: z
    .discriminatedUnion("status", [
      z.object({ status: z.literal("ready"), text: z.string() }),
      z.object({ status: z.literal("stale") }),
    ])
    .nullable(),
});

// A refusal's kinds, in a fixed order, so the page can word each one.
const PROBLEM_ORDER = [
  "no_citation",
  "unknown_atom",
  "not_one_sentence",
  "unbacked_number",
  "unbacked_name",
] as const;

// A draft is model output, and a saved thesis goes into every tailored resume verbatim: one holding
// a control or invisible character (a zero-width space can also split a name past the name check)
// is dropped, never shown.
const CONTROL = /\p{Cc}/u;
const hidden = (text: string): boolean => CONTROL.test(text) || INVISIBLE_IN_WORK.test(text);

// Checked now against the current resume and month, never trusted from the day it was saved.
export function headlineOf(
  current: { text: string; atomIds: string[] } | null,
  profile: ThesisProfile | null,
  month: string,
): { status: "ready"; text: string } | { status: "stale" } | null {
  if (current === null) return null;
  if (profile === null) return { status: "stale" };
  const headline = linkedinHeadline(current, profile, month);
  return headline.ok ? { status: "ready", text: headline.text } : { status: "stale" };
}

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
            headline: headlineOf(current, profile, ports.month()),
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

  // One draft at a time: a second press while one runs would spend twice for the same answer.
  let drafting = false;
  const draft = endpoint({
    method: "POST",
    path: "/profile/thesis/draft",
    auth: "session",
    input: z.object({}),
    output: DraftAnswer,
    handler: async (_input, { span }) => {
      if (drafting) return { ok: false, status: 409, error: "busy" };
      drafting = true;
      try {
        const profile = await ports.profile();
        if (profile === null || profile.atoms.length === 0) {
          return { ok: true, body: { status: "none" as const } };
        }
        const asOf = ports.month();
        const result = await ports.draft(profile, asOf);
        span.setAttribute("thesis.draft", result.kind);
        // `off` can't happen (the port turns drafting on); if it did, it isn't "add your resume".
        if (result.kind === "skipped") {
          return {
            ok: true,
            body: {
              status: result.reason === "no_atoms" ? ("none" as const) : ("failed" as const),
            },
          };
        }
        if (result.kind === "failed") return { ok: true, body: { status: "failed" as const } };
        // Checked again here, so only a draft a save would take ever reaches the page; one with a
        // hidden character, or the same sentence twice, is dropped.
        const seen = new Set<string>();
        const theses = result.theses.filter((t) => {
          if (hidden(t.text) || seen.has(t.text)) return false;
          seen.add(t.text);
          return thesisProblems(t, profile, asOf).length === 0;
        });
        span.setAttribute("thesis.drafts", theses.length);
        return {
          ok: true,
          body: {
            status: "drafted" as const,
            theses: theses.map((t) => ({ text: t.text, atomIds: t.atomIds })),
            dropped: result.dropped + (result.theses.length - theses.length),
          },
        };
      } catch (error) {
        // The class only: a database or model error's text can quote Paul's words.
        span.setAttribute("thesis.error", errorClassOf(error));
        return error instanceof HeldBack
          ? { ok: false, status: 503, error: "paused" }
          : { ok: false, status: 503, error: "unavailable" };
      } finally {
        drafting = false;
      }
    },
  });

  return [read, save, draft];
}
