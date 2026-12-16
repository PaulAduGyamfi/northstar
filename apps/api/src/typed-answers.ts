import { decodeGreenhouseSelection, fieldAnswerId } from "@northstar/domain";
import { z } from "zod";
import { unhiddenText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Answers Paul types himself for the questions an application stopped at (NS-341, ANS-005). The
// list comes from the pipeline's reader. It includes questions Paul can answer and names other
// fields that stopped the form. Inline approval and saving for later review both go through the
// Approval Gate. The browser names a field, and the server reads its current question, kind and
// options again before using the answer. Session only.

export type WaitingQuestion = {
  fieldName: string;
  options?: string[];
  multiple?: true;
  unavailableReason?: string;
  canonicalId: string;
  // The known question's own wording.
  question: string;
  sourceQuestion?: string;
  maxLength: number | null;
  confidence: number;
  // reusable_narrative or company_specific (narrativeKindOf); null leaves it out. Since NS-374
  // item 10 also this_application: a question no known question matches, answered for this
  // application only and never banked; `question` is then the employer's own words (untrusted).
  kind: "reusable_narrative" | "company_specific" | "this_application" | null;
};

type SavedAnswer = {
  answerId: string;
  fieldName: string;
  canonicalId: string;
  question: string;
  text: string;
};
export type TypedAnswerPorts = {
  reuse?: (
    applicationId: string,
  ) => Promise<Map<string, { id: string; scope: string; count: number; hint?: string }>>;
  saved?: (applicationId: string) => Promise<SavedAnswer[]>;
  saveNow?: (input: {
    applicationId: string;
    fieldName: string;
    canonicalId: string;
    question: string;
    text: string;
    draftCanonicalId: string;
    requestId?: string | undefined;
  }) => Promise<SavedAnswer | null>;
  wake?: (applicationId: string, fieldName: string) => Promise<boolean>;
  // The questions the application is waiting on that Paul can answer, or [] when none (or it
  // isn't his, or it isn't waiting any more).
  questions: (applicationId: string) => Promise<WaitingQuestion[]>;
  // The known questions an answer for this application already waits on (not rejected or
  // withdrawn), by canonical id.
  waiting: (applicationId: string) => Promise<Set<string>>;
  drafts?: (id: string) => Promise<
    {
      canonicalId: string;
      requestId: string;
      text: string;
      approved: boolean;
      decisionId?: string | null;
      effective?: boolean;
      effectiveAt?: Date | null;
    }[]
  >;
  review?: (
    input: Parameters<TypedAnswerPorts["file"]>[0] & { requestId?: string | undefined },
  ) => Promise<boolean>;
  // Which "Answers for application forms" answers the application's form waits on (#794), each
  // setting's catalog key once with why (missingSettingsForApplication). Optional: unbound, none.
  settings?: (applicationId: string) => Promise<{ field: string; reason: MissingSettingReason }[]>;
  // The application's company name as stored, or null.
  company: (applicationId: string) => Promise<string | null>;
  file: (input: {
    applicationId: string;
    fieldName: string;
    canonicalId: string;
    kind: "reusable_narrative" | "company_specific" | "this_application";
    // The employer's question, stored with an answer for this application only.
    question?: string | null;
    confidence: number;
    text: string;
  }) => Promise<{ ok: true } | { ok: false; code: string }>;
};

// The bank's own bound (answer_draft.short_text).
export const MAX_ANSWER_CHARS = 5000;

const SavedAnswerShape = z.object({
  answerId: z.uuid(),
  fieldName: z.string(),
  canonicalId: z.string(),
  question: z.string(),
  text: z.string(),
});
const AnswerApproval = z.object({
  decisionId: z.uuid(),
  effective: z.boolean(),
  effectiveAt: z.iso.datetime().optional(),
});
const Question = z.object({
  fieldName: z.string(),
  options: z.array(z.string()).optional(),
  multiple: z.literal(true).optional(),
  choiceVersion: z.string().optional(),
  confirmationVersion: z.string().optional(),
  savedAnswer: SavedAnswerShape.optional(),
  reuse: z
    .object({
      id: z.string(),
      scope: z.string(),
      hint: z.string().optional(),
      count: z.number().int().positive(),
    })
    .optional(),
  question: z.string(),
  maxLength: z.number().int().nullable(),
  waiting: z.boolean(),
  draft: z.object({ requestId: z.uuid(), text: z.string() }).optional(),
  approval: AnswerApproval.optional(),
});

// Why a factual answer is missing (packages/pipeline's MissingSettingReason).
const MISSING_REASONS = ["no_setting", "no_qualifier", "form_mismatch"] as const;
export type MissingSettingReason = (typeof MISSING_REASONS)[number];
const MissingSetting = z.object({
  // A catalog key only (snake_case), never a label, value or qualifier.
  field: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  reason: z.enum(MISSING_REASONS),
});

const confirmationVersion = (q: WaitingQuestion) =>
  q.options ? q.canonicalId : fieldAnswerId(q.fieldName, q.sourceQuestion ?? q.question);
const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

// Only the questions with a known kind: the bank stores no other.
const answerable = (qs: WaitingQuestion[]) =>
  qs.filter(
    (q) =>
      q.kind !== null &&
      q.unavailableReason === undefined &&
      (!q.multiple || (q.kind === "this_application" && q.options !== undefined)),
  );

// What the page shows as the question: the known question's wording, or for an answer for this
// application only (NS-374 item 10) the employer's own words with hidden characters removed.
const shownQuestion = (q: WaitingQuestion) =>
  q.sourceQuestion !== undefined
    ? Array.from(unhiddenText(q.sourceQuestion)).slice(0, 1000).join("").trim()
    : q.kind === "this_application" || q.unavailableReason !== undefined
      ? Array.from(unhiddenText(q.question)).slice(0, 1000).join("").trim()
      : q.question;

// Whether the answer names the company itself (any case, as a whole word or phrase). An approved
// answer is banked for its question and reused on later applications to other companies (the
// bank keeps the newest per question), so the name must be written as {company}, which each
// application fills with its own company (adaptAnswer). Review of NS-341: a named company would
// otherwise reach another company's form.
export function namesCompany(text: string, company: string | null): boolean {
  const name = company?.trim().toLowerCase() ?? "";
  if (name.length === 0) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(
    text.toLowerCase(),
  );
}

// The longest answer the form takes: its own limit, never over the bank's.
export const answerLimit = (maxLength: number | null) =>
  Math.min(maxLength ?? MAX_ANSWER_CHARS, MAX_ANSWER_CHARS);

// An optional count of other matches must never block the job's questions.
async function reuseFor(ports: TypedAnswerPorts, id: string) {
  if (!ports.reuse) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ports.reuse(id),
      new Promise<undefined>((done) => {
        timer = setTimeout(() => done(undefined), 900);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export function typedAnswerEndpoints(ports: TypedAnswerPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/applications/questions",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    output: z.object({
      questions: z.array(Question),
      saved: z.array(SavedAnswerShape).optional(),
      settings: z.array(MissingSetting).optional(),
      blockedFields: z
        .array(z.object({ fieldName: z.string(), question: z.string(), reason: z.string() }))
        .optional(),
    }),
    handler: async ({ id }) => {
      try {
        const [qs, waiting, drafts, settings, saved] = await Promise.all([
          ports.questions(id),
          ports.waiting(id),
          ports.drafts?.(id) ?? [],
          ports.settings?.(id) ?? [],
          ports.saved?.(id) ?? [],
        ]);
        // Common answers are optional. A failed lookup cannot hide a job's own questions.
        const reusable = answerable(qs).length ? await reuseFor(ports, id) : undefined;
        const byQuestion = new Map(drafts.map((draft) => [draft.canonicalId, draft]));
        const blockedFields = qs.flatMap((q) =>
          q.unavailableReason === undefined
            ? []
            : [
                {
                  fieldName: q.fieldName,
                  question: shownQuestion(q) || "Unlabelled required field",
                  reason: q.unavailableReason,
                },
              ],
        );
        return {
          ok: true,
          body: {
            saved,
            questions: answerable(qs).map((q) => {
              const draft = byQuestion.get(q.canonicalId);
              const savedAnswer = saved.find(
                (a) => a.fieldName === q.fieldName && a.canonicalId === confirmationVersion(q),
              );
              const reuse =
                !draft && !savedAnswer && !waiting.has(q.canonicalId)
                  ? reusable?.get(confirmationVersion(q))
                  : undefined;
              return {
                ...(reuse ? { reuse } : {}),
                fieldName: q.fieldName,
                confirmationVersion: confirmationVersion(q),
                ...(q.multiple ? { multiple: true as const } : {}),
                ...(savedAnswer ? { savedAnswer } : {}),
                question: shownQuestion(q),
                maxLength: q.maxLength,
                waiting: draft?.approved ?? waiting.has(q.canonicalId),
                ...(draft ? { draft: { requestId: draft.requestId, text: draft.text } } : {}),
                ...(draft?.approved && draft.decisionId
                  ? {
                      approval: {
                        decisionId: draft.decisionId,
                        effective: draft.effective === true,
                        effectiveAt: draft.effectiveAt?.toISOString(),
                      },
                    }
                  : {}),
                ...(q.options === undefined
                  ? {}
                  : { options: q.options, choiceVersion: q.canonicalId }),
              };
            }),
            // Only when some answer is missing, so the list reads as before otherwise.
            ...(settings.length > 0
              ? { settings: settings.map(({ field, reason }) => ({ field, reason })) }
              : {}),
            ...(blockedFields.length > 0 ? { blockedFields } : {}),
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  const answerInput = z.object({
    applicationId: z.uuid(),
    fieldName: z.string().min(1).max(200),
    text: z.string().max(MAX_ANSWER_CHARS * 2),
    choiceVersion: z
      .string()
      .regex(/^field-[a-f0-9]{16}$/)
      .optional(),
  });
  const save = endpoint({
    method: "POST",
    path: "/applications/answer",
    auth: "session",
    input: answerInput.extend({
      approve: z.literal(true).optional(),
      saveNow: z.literal(true).optional(),
      confirmationVersion: z
        .string()
        .regex(/^field-[a-f0-9]{16}$/)
        .optional(),
      requestId: z.uuid().optional(),
    }),
    output: z.union([
      z.object({ status: z.literal("saved"), answer: SavedAnswerShape, startedNow: z.boolean() }),
      z.object({ status: z.literal("filed") }),
      AnswerApproval.extend({ status: z.literal("approved"), requestId: z.uuid() }),
    ]),
    handler: async ({
      applicationId,
      fieldName,
      text,
      choiceVersion,
      approve,
      requestId,
      saveNow,
      confirmationVersion: version,
    }) => {
      try {
        const question = answerable(await ports.questions(applicationId)).find(
          (q) => q.fieldName === fieldName,
        );
        if (!question || question.kind === null) {
          return { ok: false, status: 404, error: "not_waiting" };
        }
        if (choiceVersion !== (question.options === undefined ? undefined : question.canonicalId)) {
          return { ok: false, status: 409, error: "answer_changed" };
        }
        // A checkbox answer binds the exact labels and their order. Even surrounding
        // whitespace would change the answer the applicant confirmed.
        const trimmed = question.multiple ? text : text.trim();
        if (trimmed.length === 0) return { ok: false, status: 400, error: "invalid:empty" };
        if (
          question.options !== undefined &&
          (question.multiple
            ? decodeGreenhouseSelection(question.options, text) === null
            : !question.options.includes(text))
        ) {
          return { ok: false, status: 400, error: "invalid:option" };
        }
        if (trimmed.length > answerLimit(question.maxLength)) {
          return { ok: false, status: 400, error: "invalid:too_long" };
        }
        const draft =
          requestId && approve
            ? (await ports.drafts?.(applicationId))?.find(
                (d) => d.requestId === requestId && d.canonicalId === question.canonicalId,
              )
            : undefined;
        // The company's name matters only for an answer reused on other applications; an answer for
        // this application only is never banked, so it may name the company (NS-374 item 10).
        if (
          !saveNow &&
          question.kind !== "this_application" &&
          draft?.text !== trimmed &&
          namesCompany(trimmed, await ports.company(applicationId))
        ) {
          return { ok: false, status: 400, error: "invalid:names_company" };
        }
        const input = {
          applicationId,
          fieldName,
          canonicalId: question.canonicalId,
          kind: question.kind,
          // The employer's question as assembly will compare it (never the cleaned one shown).
          ...(question.kind === "this_application" ? { question: question.question } : {}),
          confidence: question.confidence,
          text: trimmed,
        };
        if (saveNow) {
          if (!ports.saveNow || version !== confirmationVersion(question))
            return { ok: false, status: 409, error: "question_changed" };
          const answer = await ports.saveNow({
            applicationId,
            fieldName,
            canonicalId: version,
            question: question.sourceQuestion ?? question.question,
            text: trimmed,
            draftCanonicalId: question.canonicalId,
            requestId,
          });
          if (!answer) return { ok: false, status: 409, error: "answer_changed" };
          const startedNow = await ports.wake?.(applicationId, fieldName).catch(() => false);
          return {
            ok: true,
            body: { status: "saved" as const, answer, startedNow: startedNow === true },
          };
        }
        if (approve) {
          if (!ports.review || !(await ports.review({ ...input, requestId })))
            return { ok: false, status: 409, error: "answer_changed" };
          const saved = (await ports.drafts?.(applicationId))?.find(
            (d) =>
              d.canonicalId === question.canonicalId &&
              d.text === trimmed &&
              d.approved &&
              d.decisionId,
          );
          if (!saved?.decisionId) return unavailable;
          return {
            ok: true,
            body: {
              status: "approved" as const,
              requestId: saved.requestId,
              decisionId: saved.decisionId,
              effective: saved.effective === true,
              effectiveAt: saved.effectiveAt?.toISOString(),
            },
          };
        }
        if ((await ports.waiting(applicationId)).has(question.canonicalId)) {
          return { ok: false, status: 409, error: "already_waiting" };
        }
        const filed = await ports.file(input);
        // Another save for the question landed first (checked again under the application's lock);
        // any other refusal is the Gate's, by code only, never the text.
        if (!filed.ok) {
          return filed.code === "AlreadyWaiting"
            ? { ok: false, status: 409, error: "already_waiting" }
            : { ok: false, status: 400, error: "invalid:refused" };
        }
        return { ok: true, body: { status: "filed" as const } };
      } catch {
        return unavailable;
      }
    },
  });

  return [list, save];
}
