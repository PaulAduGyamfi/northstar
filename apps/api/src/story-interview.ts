import type { AtomView, InterviewAnswer } from "@northstar/db";
import { HeldBack } from "@northstar/llm";
import type { DraftRound, StoryDraft, StoryDraftInput } from "@northstar/profile";
import { isSpanContextValid, type Span } from "@opentelemetry/api";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// The guided story interview in the app (NS-324 slice 4, CPG-003), behind Paul's session. What
// `profile interview` does in the terminal, one step per request: the same fixed script, the same
// story-draft route through the API's gateway (the agent:story-draft switch, the anthropic breaker
// and the spend cap), the same provenance check (`draftStoryOnce` runs `validateStoryDraft`, shared
// with the command) and the same write path. Answers are saved as Paul gives them, so leaving the
// page loses nothing.
//
// The browser never supplies text that is stored as anything but his answer: the script's
// questions come from the server, a follow-up question is the one the model asked (held here),
// and an approved story is the draft held here that passed the check, never one sent back. Answers
// and stories are Paul's words: they never go into an error, span or event.

export type StoryInterviewPorts = {
  // The atom asked for (a resume atom of Paul's), or the next one to interview about; null when none.
  nextAtom: (atomId?: string) => Promise<AtomView | null>;
  // The open interview about an atom, without opening one.
  openInterviewFor: (atomId: string) => Promise<string | null>;
  // An interview of Paul's, or null.
  interview: (interviewId: string) => Promise<{ atomId: string; status: string } | null>;
  start: (atomId: string, traceId: string | null) => Promise<{ interviewId: string }>;
  answers: (interviewId: string) => Promise<InterviewAnswer[]>;
  record: (
    input: InterviewAnswer & { interviewId: string; traceId: string | null },
  ) => Promise<void>;
  // One draft and its check (draftStoryOnce on the story-draft route); throws HeldBack when held.
  draft: (evidence: StoryDraftInput) => Promise<DraftRound>;
  draftOutcome: (input: {
    interviewId: string;
    round: number;
    outcome: "drafted" | "rejected";
    reason: string | null;
    failureCount: number;
    call: Record<string, unknown>;
    traceId: string | null;
  }) => Promise<void>;
  promptVersion: number;
  approve: (input: {
    interviewId: string;
    draft: StoryDraft;
    promptVersion: number;
    model: string;
    traceId: string | null;
  }) => Promise<string>;
  abandon: (interviewId: string, traceId: string | null) => Promise<void>;
  // Paul's approved stories, for the page's list.
  stories: () => Promise<{ title: string; competencies: string[]; facts?: string }[]>;
  // The script, asked in order; the first `required` need an answer (SCRIPT, REQUIRED).
  script: readonly string[];
  required: number;
  // Rebuilds Career DNA after an approved story, as `profile interview` does; true when done.
  refreshCareerDna?: () => Promise<boolean>;
  now: () => number;
  // A random id for a held draft.
  newId: () => string;
};

// The tables have no limit on an answer; this one keeps a request small and a story readable.
const MAX_ANSWER = 4000;
// How long a draft or follow-up waits for Paul on this server; a restart forgets it, and Paul
// drafts again (his answers are stored).
const HOLD_MS = 60 * 60 * 1000;
// At most this many interviews held at once (one Paul, a few tabs).
const MAX_HELD = 20;
// At most this many draft rounds per interview while it is held (the command's loop has none, but
// there Paul types each round); a restart or an hour starts the count again.
export const MAX_ROUNDS = 10;
// An answer of 4,000 characters can take more than the default 16 KiB once encoded (letters
// outside ASCII, escaped quotes).
const ANSWER_MAX_BODY = 32 * 1024;

type Held = {
  expiresAt: number;
  // The model's follow-up questions, waiting for Paul's answers.
  followUps?: string[];
  // A draft that passed the check, waiting for Approve.
  draft?: { id: string; story: StoryDraft; model: string };
  // A draft call is running: a second click waits for it.
  drafting?: boolean;
  // Draft rounds so far in this server's memory, for the event's round number.
  rounds: number;
};

const AtomId = z.string().uuid();
const InterviewId = z.string().uuid();

const Part = z.object({ text: z.string(), quotes: z.array(z.string()) });
const DraftView = z.object({
  draftId: z.string(),
  title: z.string(),
  situation: Part,
  task: Part,
  action: Part,
  result: Part,
  competencies: z.array(z.string()),
});

const View = z.object({
  // Null when every resume line has a story or was skipped, or no resume is added.
  atom: z
    .object({
      id: z.string(),
      line: z.string(),
      employer: z.string().nullable(),
      title: z.string().nullable(),
    })
    .nullable(),
  // The open interview about it, or null before Paul starts.
  interviewId: z.string().nullable(),
  // The script with what Paul answered, then any follow-ups he answered.
  questions: z.array(
    z.object({
      position: z.number(),
      question: z.string(),
      required: z.boolean(),
      answer: z.string().nullable(),
    }),
  ),
  // Follow-up questions waiting for an answer (positions after the script), or null.
  followUps: z.array(z.object({ position: z.number(), question: z.string() })).nullable(),
  // A checked draft waiting for Approve, or null.
  draft: DraftView.nullable(),
  stories: z.array(
    z.object({
      title: z.string(),
      competencies: z.array(z.string()),
      facts: z.string().optional(),
    }),
  ),
});

const Drafted = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("draft"), draft: DraftView }),
  z.object({
    kind: z.literal("follow_ups"),
    followUps: z.array(z.object({ position: z.number(), question: z.string() })),
  }),
  // Thrown away: the model's outcome kind, or `provenance` with the parts that failed (names only:
  // the problem text may quote the invented words).
  z.object({
    kind: z.literal("rejected"),
    reason: z.enum(["provenance", "refused", "cut_off", "malformed"]),
    parts: z.array(z.string()),
  }),
]);

const traceIdOf = (span: Span): string | null => {
  const context = span.spanContext();
  return isSpanContextValid(context) ? context.traceId : null;
};

// Reason codes the page words; the gateway's outcome kinds stay inside.
const REJECTED: Record<string, "refused" | "cut_off"> = {
  Refused: "refused",
  Truncated: "cut_off",
};

export function storyInterviewEndpoints(ports: StoryInterviewPorts): AnyEndpoint[] {
  const held = new Map<string, Held>();
  const live = (interviewId: string): Held | undefined => {
    const h = held.get(interviewId);
    if (h !== undefined && h.expiresAt <= ports.now()) {
      held.delete(interviewId);
      return undefined;
    }
    return h;
  };
  const hold = (interviewId: string): Held => {
    const existing = live(interviewId);
    if (existing !== undefined) return existing;
    // Make room: the oldest first (a Map keeps insertion order).
    for (const [key, entry] of held) {
      if (held.size < MAX_HELD) break;
      // A draft still running keeps its entry, so its busy flag holds.
      if (entry.drafting !== true) held.delete(key);
    }
    const h: Held = { expiresAt: ports.now() + HOLD_MS, rounds: 0 };
    held.set(interviewId, h);
    return h;
  };

  const draftView = (d: { id: string; story: StoryDraft }) => ({
    draftId: d.id,
    title: d.story.title,
    situation: d.story.situation,
    task: d.story.task,
    action: d.story.action,
    result: d.story.result,
    competencies: d.story.competencies,
  });

  const followUpView = (h: Held | undefined) =>
    h?.followUps === undefined
      ? null
      : h.followUps.map((question, k) => ({ position: ports.script.length + k, question }));

  const unavailable = (span: Span, error: unknown) => {
    // The class only: a database error's text can quote Paul's answers.
    span.setAttribute("interview.error", errorClassOf(error));
    const paused = error instanceof HeldBack;
    return { ok: false as const, status: 503 as const, error: paused ? "paused" : "unavailable" };
  };

  // An interview of Paul's that is still open, else why not.
  const openInterview = async (interviewId: string) => {
    const found = await ports.interview(interviewId);
    if (found === null) return { ok: false as const, status: 404 as const, error: "not_found" };
    if (found.status !== "open")
      return { ok: false as const, status: 409 as const, error: "closed" };
    return { ok: true as const, atomId: found.atomId };
  };

  const read = endpoint({
    method: "GET",
    path: "/profile/interview",
    auth: "session",
    input: z.object({ atom: AtomId.optional() }),
    output: View,
    handler: async ({ atom: asked }, { span }) => {
      try {
        const [atom, stories] = await Promise.all([ports.nextAtom(asked), ports.stories()]);
        if (atom === null) {
          return {
            ok: true,
            body: {
              atom: null,
              interviewId: null,
              questions: [],
              followUps: null,
              draft: null,
              stories,
            },
          };
        }
        const interviewId = await ports.openInterviewFor(atom.id);
        const given = interviewId === null ? [] : await ports.answers(interviewId);
        const byPosition = new Map(given.map((a) => [a.position, a]));
        const questions = [
          ...ports.script.map((question, position) => ({
            position,
            question,
            required: position < ports.required,
            answer: byPosition.get(position)?.answer ?? null,
          })),
          // Follow-ups Paul answered, with the question as it was asked.
          ...given
            .filter((a) => a.position >= ports.script.length)
            .map((a) => ({
              position: a.position,
              question: a.question,
              required: false,
              answer: a.answer,
            })),
        ];
        const h = interviewId === null ? undefined : live(interviewId);
        // A follow-up already answered isn't asked again.
        const followUps = followUpView(h)?.filter((f) => !byPosition.has(f.position)) ?? null;
        return {
          ok: true,
          body: {
            atom: {
              id: atom.id,
              line: atom.sourceQuote,
              employer: atom.employer,
              title: atom.title,
            },
            interviewId,
            questions,
            followUps: followUps !== null && followUps.length > 0 ? followUps : null,
            draft: h?.draft === undefined ? null : draftView(h.draft),
            stories,
          },
        };
      } catch (error) {
        return unavailable(span, error);
      }
    },
  });

  const start = endpoint({
    method: "POST",
    path: "/profile/interview/start",
    auth: "session",
    input: z.object({ atomId: AtomId }),
    output: z.object({ interviewId: z.string() }),
    handler: async ({ atomId }, { span }) => {
      try {
        // Only a resume line of Paul's (nextAtomForInterview's own lookup).
        const atom = await ports.nextAtom(atomId);
        if (atom === null) return { ok: false, status: 404 as const, error: "not_found" };
        const { interviewId } = await ports.start(atom.id, traceIdOf(span));
        return { ok: true, body: { interviewId } };
      } catch (error) {
        return unavailable(span, error);
      }
    },
  });

  const answer = endpoint({
    method: "POST",
    path: "/profile/interview/answer",
    auth: "session",
    maxBodyBytes: ANSWER_MAX_BODY,
    input: z.object({
      interviewId: InterviewId,
      position: z.number().int().nonnegative().max(20),
      answer: z.string().max(MAX_ANSWER),
    }),
    output: z.object({ status: z.literal("saved") }),
    handler: async ({ interviewId, position, answer: given }, { span }) => {
      const text = given.trim();
      try {
        const open = await openInterview(interviewId);
        if (!open.ok) return open;
        // The question is the script's, or the follow-up the model asked; never the browser's.
        let question: string | undefined;
        if (position < ports.script.length) {
          question = ports.script[position];
          if (text === "" && position < ports.required) {
            return { ok: false, status: 400 as const, error: "empty" };
          }
        } else {
          question = live(interviewId)?.followUps?.[position - ports.script.length];
          // The follow-ups were forgotten (a restart, or an hour passed): Paul drafts again.
          if (question === undefined) return { ok: false, status: 409 as const, error: "expired" };
          // A follow-up may be left empty, as the command allows: Paul can move on to the draft.
        }
        if (question === undefined)
          return { ok: false, status: 400 as const, error: "bad_position" };
        // The first answer at a position stays (recordAnswer is a no-op the second time).
        await ports.record({
          interviewId,
          position,
          question,
          answer: text,
          traceId: traceIdOf(span),
        });
        return { ok: true, body: { status: "saved" as const } };
      } catch (error) {
        return unavailable(span, error);
      }
    },
  });

  const draft = endpoint({
    method: "POST",
    path: "/profile/interview/draft",
    auth: "session",
    input: z.object({ interviewId: InterviewId }),
    output: Drafted,
    handler: async ({ interviewId }, { span }) => {
      const traceId = traceIdOf(span);
      let h: Held | undefined;
      try {
        const open = await openInterview(interviewId);
        if (!open.ok) return open;
        const atom = await ports.nextAtom(open.atomId);
        if (atom === null) return { ok: false, status: 404 as const, error: "not_found" };
        const given = await ports.answers(interviewId);
        const positions = new Set(given.map((a) => a.position));
        // Every script question answered first (an optional one may be empty).
        if (!ports.script.every((_, p) => positions.has(p))) {
          return { ok: false, status: 409 as const, error: "not_finished" };
        }
        const entry = hold(interviewId);
        if (entry.drafting === true) return { ok: false, status: 409 as const, error: "busy" };
        // Each click is Paul's, but nothing else bounds redrafting when no spend cap is set.
        if (entry.rounds >= MAX_ROUNDS) {
          return { ok: false, status: 409 as const, error: "too_many_rounds" };
        }
        // Only the request that set the flag clears it (a refused one never touches it).
        h = entry;
        h.drafting = true;
        h.rounds += 1;
        const evidence: StoryDraftInput = {
          atom: { id: atom.id, what: atom.what, sourceQuote: atom.sourceQuote },
          answers: given,
        };
        const round = await ports.draft(evidence);
        const call = { ...round.record };
        if (round.kind === "rejected") {
          await ports.draftOutcome({
            interviewId,
            round: h.rounds,
            outcome: "rejected",
            reason: round.reason,
            failureCount: round.failures.length,
            call,
            traceId,
          });
          span.setAttribute("interview.outcome", "rejected");
          const reason: "provenance" | "refused" | "cut_off" | "malformed" =
            round.reason === "provenance" ? "provenance" : (REJECTED[round.reason] ?? "malformed");
          return {
            ok: true,
            body: {
              kind: "rejected" as const,
              reason,
              parts: [...new Set(round.failures.map((f) => f.item))],
            },
          };
        }
        await ports.draftOutcome({
          interviewId,
          round: h.rounds,
          outcome: "drafted",
          reason: null,
          failureCount: 0,
          call,
          traceId,
        });
        // Follow-ups once per interview, as the command asks them: only before any is answered.
        const followUpsDone = given.some((a) => a.position >= ports.script.length);
        if (!followUpsDone && round.draft.followUps.length > 0) {
          h.followUps = round.draft.followUps;
          // An hour from now, so new questions get the whole hour.
          h.expiresAt = ports.now() + HOLD_MS;
          h.draft = undefined;
          span.setAttribute("interview.outcome", "follow_ups");
          return {
            ok: true,
            body: { kind: "follow_ups" as const, followUps: followUpView(h) ?? [] },
          };
        }
        h.followUps = undefined;
        h.draft = { id: ports.newId(), story: round.draft, model: round.record.modelServed };
        // An hour from now, so a new draft gets the whole hour.
        h.expiresAt = ports.now() + HOLD_MS;
        span.setAttribute("interview.outcome", "drafted");
        return { ok: true, body: { kind: "draft" as const, draft: draftView(h.draft) } };
      } catch (error) {
        return unavailable(span, error);
      } finally {
        if (h !== undefined) h.drafting = false;
      }
    },
  });

  const approve = endpoint({
    method: "POST",
    path: "/profile/interview/approve",
    auth: "session",
    input: z.object({ interviewId: InterviewId, draftId: z.string().min(1).max(100) }),
    output: z.object({ status: z.literal("saved"), careerDnaLater: z.literal(true).optional() }),
    handler: async ({ interviewId, draftId }, { span }) => {
      try {
        const open = await openInterview(interviewId);
        if (!open.ok) return open;
        const h = live(interviewId);
        // Only the draft this server checked and showed: never one the browser sends.
        if (h?.draft === undefined || h.draft.id !== draftId) {
          return { ok: false, status: 409 as const, error: "expired" };
        }
        const ready = h.draft;
        await ports.approve({
          interviewId,
          draft: ready.story,
          promptVersion: ports.promptVersion,
          model: ready.model,
          traceId: traceIdOf(span),
        });
        // Saved once: the interview is closed, so the held draft goes.
        held.delete(interviewId);
        // As `profile interview` does after an approved story; a failure never undoes the story.
        let careerDnaLater = false;
        if (ports.refreshCareerDna !== undefined) {
          try {
            careerDnaLater = !(await ports.refreshCareerDna());
          } catch (error) {
            span.setAttribute("interview.career_dna_error", errorClassOf(error));
            careerDnaLater = true;
          }
        }
        return {
          ok: true,
          body: {
            status: "saved" as const,
            ...(careerDnaLater ? { careerDnaLater: true as const } : {}),
          },
        };
      } catch (error) {
        return unavailable(span, error);
      }
    },
  });

  const skip = endpoint({
    method: "POST",
    path: "/profile/interview/skip",
    auth: "session",
    input: z.object({ interviewId: InterviewId }),
    output: z.object({ status: z.literal("skipped") }),
    handler: async ({ interviewId }, { span }) => {
      try {
        const open = await openInterview(interviewId);
        if (!open.ok) return open;
        await ports.abandon(interviewId, traceIdOf(span));
        held.delete(interviewId);
        return { ok: true, body: { status: "skipped" as const } };
      } catch (error) {
        return unavailable(span, error);
      }
    },
  });

  return [read, start, answer, draft, approve, skip];
}
