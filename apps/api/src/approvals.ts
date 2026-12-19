import { createHash } from "node:crypto";
import type {
  AnswerLock,
  BatchOutcome,
  EditAnswerError,
  EditError,
  EditResult,
  FeedNames,
  GenericPackageView,
  PackageAnswer,
  PackageLetter,
  PendingApproval,
  ReasonRequired,
  RuleAnswerReview,
  UndoError,
} from "@northstar/db";
import {
  APPROVAL_KINDS,
  type ApprovalKind,
  CANONICAL_QUESTIONS,
  POSTAL_ADDRESS_FIELDS,
  PROFILE_RULE_NAME,
  type Result,
} from "@northstar/domain";
import { z } from "zod";
import { approvalNeeds, NEED_CODES } from "./approval-needs.js";
import { URGENCY_REASONS, type UrgencyFacts, urgencyOf } from "./approval-urgency.js";
import { postingText, unhiddenText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { JobFit } from "./job-fit.js";
import { createReadMarks, type ReadMarks } from "./read-marks.js";
import { answerLimit, MAX_ANSWER_CHARS, namesCompany } from "./typed-answers.js";

// The approval queue (NS-139, APR-001…003, ADR-0002): what waits for Paul, and his decisions.
// Every endpoint needs his session, and these are the only callers of decideApprovals and
// undoDecision, so every decision the Gate records here is his (`decided_by = 'user'`). The body
// never names a decider: fields are picked by name, never spread. bin.ts wires the Gate
// (approval-ports.ts), tests fake it.

export type RequestFactsView = {
  formSeenBefore: boolean;
  adapter: "known" | "generic";
  newWrittenAnswers: number;
};

export type ApprovalPorts = {
  list: (kind: ApprovalKind | undefined) => Promise<PendingApproval[]>;
  // Who each listed request is for (NS-296 slice 2b): the job title and company of its
  // application, read-only. Required, so a wiring can't quietly leave the Queue nameless.
  names: (requestIds: string[]) => Promise<Map<string, FeedNames>>;
  // Which listed requests are routine (NS-353): the digest card's, decided together.
  routine: (requestIds: string[]) => Promise<string[]>;
  decide: (input: {
    requestIds: string[];
    decision: "approve" | "reject";
    reason?: string;
    batchRevisions?: ReadonlyMap<string, readonly string[]>;
  }) => Promise<Result<BatchOutcome[], ReasonRequired>>;
  undo: (decisionId: string) => Promise<Result<{ requestId: string }, UndoError>>;
  // The stored facts behind these requests (NS-419): whether the form or site went out before
  // and how many written answers count as new. A failed read only leaves the reasons coarser.
  requestFacts: (requestIds: string[]) => Promise<Map<string, RequestFactsView>>;
  // The stored times behind these requests (NS-421): an interview's start, when the company's
  // email arrived, or when the job was posted and its fit. A failed read only leaves none urgent.
  urgency: (requestIds: string[]) => Promise<Map<string, UrgencyFacts>>;
  // Which of these package requests send a resume Claude reworded (NS-422), so the card says why it
  // waits. A failed read only leaves the reason out.
  rewordedResumes: (requestIds: string[]) => Promise<string[]>;
  // Applications a rule approved that Paul can still stop (NS-416, ADR-0050): inside their undo
  // window, not undone or withdrawn. Ids, the rule and when the window ends only. Required, so
  // Activity can't quietly lose its undo.
  autoApproved: () => Promise<
    { requestId: string; decisionId: string; ruleName: string; effectiveAt: Date }[]
  >;
  // A reply draft behind an email_reply request (NS-237 slice 2), which of a batch's requests are
  // replies with no draft, and which are replies to another domain than the sender's. Required, so
  // a wiring that leaves one out doesn't compile instead of quietly turning a guard off.
  readReply: (requestId: string) => Promise<ReplyView | null>;
  missingReplies: (requestIds: string[]) => Promise<string[]>;
  otherDomainReplies: (requestIds: string[]) => Promise<string[]>;
  // NS-525: the ids that ask to publish the Career DNA card, approved only on its own card.
  cardRequests: (requestIds: string[]) => Promise<string[]>;
  // An answer draft behind an `answer` request (NS-281 slice 3b), and which of a batch's requests
  // are answers with no draft. Required for the same reason.
  readAnswer: (requestId: string) => Promise<AnswerDraftView | null>;
  missingAnswers: (requestIds: string[]) => Promise<string[]>;
  // Which of these ids are answer requests (#794 audit M1): an answer is approved only once this
  // server served its text to Paul, alone or in a batch.
  answerRequests: (requestIds: string[]) => Promise<string[]>;
  // Which of these requests are outreach notes (NS-538): approved only once the note was shown.
  outreachRequests: (requestIds: string[]) => Promise<string[]>;
  // Which of a batch's requests are application packages with no stored package of either kind
  // (NS-316, NS-336): Paul couldn't see what he approves, so it is never approved here.
  missingPackages: (requestIds: string[]) => Promise<string[]>;
  // Paul's edit of a waiting reply's body (NS-203): the Gate withdraws the old request and files
  // one pinning the edited body.
  editReply: (input: { requestId: string; body: string }) => Promise<Result<EditResult, EditError>>;
  // Paul's edit of a waiting answer (NS-203 slice 6): the waiting request is withdrawn by him and
  // his wording filed as his own answer, still waiting for his OK. The context is the answer's
  // application's company and its form field's own limit (null: the bank's), for the same checks
  // typed answers get. `reused` is false for an answer to one application's own question
  // (NS-374 item 10): it is never banked, so it may name the company, as on the typed page.
  answerContext: (
    requestId: string,
  ) => Promise<{ company: string | null; maxLength: number | null; reused: boolean }>;
  editAnswer: (input: {
    requestId: string;
    text: string;
  }) => Promise<Result<{ requestId: string }, EditAnswerError>>;
  // A waiting package's answers and Paul's edit of them (NS-203 slice 5): the Gate withdraws the
  // old request and files the edited package, every field counting as new.
  readPackage: (requestId: string) => Promise<PackageAnswer[] | null>;
  // A waiting general filler package's view (NS-336): its fields' labels and what fills each,
  // never the contact values, files, apply URL or locators. Required, so it can't be left unwired.
  readGenericPackage: (requestId: string) => Promise<GenericPackageView | null>;
  // The site and account step of each general filler package among these (NS-336, ADR-0034 item
  // 5): its card shows them, it is approved only on its own card, and never while its site can't
  // be shown (host null). Required, so a wiring that leaves it out doesn't compile.
  // An Oracle site's package also gives its e-signature (NS-391 slice 4c), shown on the card.
  sites: (requestIds: string[]) => Promise<
    {
      requestId: string;
      host: string | null;
      account: "create" | "sign_in" | null;
      oracle: { signature: string | null } | null;
    }[]
  >;
  editPackage: (input: {
    requestId: string;
    fields: Record<string, string>;
  }) => Promise<Result<EditResult, EditError>>;
  // Only a signed-in user can verify identical reusable answers for manual batch decisions.
  ruleBankedAnswers: (requestIds: string[]) => Promise<RuleAnswerReview[]>;
  answerLocks: () => Promise<AnswerLock[]>;
  setAnswerLock: (input: Pick<AnswerLock, "key" | "revision" | "locked">) => Promise<boolean>;
  // Which of these packages send Paul's own cover letter (NS-390 slice 2b): its card says so
  // without a click, and the notification's Approve page, which doesn't show it, sends him to the
  // Queue. Required, so a wiring that leaves it out doesn't compile.
  // Each says whether the letter is still Paul's current one: one he removed or replaced while it
  // waited is never approved.
  coverLetters: (requestIds: string[]) => Promise<PackageLetter[]>;
  // The later-page values Paul may tick on a waiting general filler package (NS-162 slice 3,
  // ADR-0034 item 6: APPLY-012, keyed and eligibility settings), each with its question in words and
  // his own stored value and its SHA-256; null when no generic package is stored behind the
  // request. Ticking files an edit, matched again on the server by id and that SHA-256. Required, so
  // the wiring can't leave them out.
  tickableLater: (
    requestId: string,
  ) => Promise<{ id: string; question: string; value: string; sha: string }[] | null>;
  // Each tick names a value by its id and the SHA-256 of the text Paul saw (NS-162).
  tickLater: (input: {
    requestId: string;
    ticks: { id: string; sha: string }[];
  }) => Promise<Result<EditResult, EditError>>;
  // Which of these packages send files Paul added for the job's other uploads (#794 item 11), with
  // each file's form label: the card names them, and such a package is approved only on its own
  // card, never in a batch or from the notification's Approve page. Required, as above.
  extraFiles: (requestIds: string[]) => Promise<{ requestId: string; labels: (string | null)[] }[]>;
  // Which of these packages belong to an application once offered "apply on the job site
  // yourself" (#794): Paul may already have applied there, so its card warns him, a batch never
  // carries it and the notification's Approve page sends him to the Queue. Required.
  offeredByHand: (requestIds: string[]) => Promise<string[]>;
};

// A text's SHA-256 as the API names it: 64 lowercase hex characters.
const SHA256_HEX = /^[0-9a-f]{64}$/;

const Lock = z
  .object({ key: z.string().regex(SHA256_HEX), revision: z.uuid().nullable(), locked: z.boolean() })
  .strict();

const PackageAnswers = z.object({
  answers: z.array(
    z.object({
      fieldName: z.string(),
      label: z.string(),
      value: z.string(),
      editable: z.boolean(),
      lock: Lock.optional(),
    }),
  ),
});

// A site's host as genericHost gives it: lowercased letters, digits, dots and dashes (punycode for
// any other name), at most 253 characters. Sent whole, never cut: the end of a host says who owns it.
const Host = z.string().regex(/^[a-z0-9.-]{1,253}$/);
const Account = z.enum(["create", "sign_in"]).nullable();

// What fills a field of a general filler package: a contact detail or the resume by name only,
// or the value Paul approves.
const GenericFill = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("contact"),
    field: z.enum(["firstName", "lastName", "fullName", "email", "phone"]),
  }),
  z.object({ from: z.literal("resume") }),
  // NS-390: the cover letter by name; "Show the cover letter" serves the file itself.
  z.object({ from: z.literal("cover_letter") }),
  // A part of Paul's address (NS-391 slice 4b), by name: its value never reaches the page.
  z.object({ from: z.literal("address"), field: z.enum(POSTAL_ADDRESS_FIELDS) }),
  z.object({ from: z.literal("value"), value: z.string() }),
]);

const GenericPackageBody = z.object({
  // The site that receives what is typed (the apply URL's host only), and what approving also does
  // to an account there.
  host: Host,
  account: Account,
  fields: z.array(
    z.object({ label: z.string().nullable(), required: z.boolean(), fill: GenericFill }),
  ),
  laterPages: z.array(z.object({ fill: GenericFill, maxUses: z.number() })),
  // An Oracle site's e-signature (NS-391 slice 4b): Paul's own name as the Gate made it, or null
  // when the run signs nothing; null for any other package.
  oracle: z.object({ signature: z.string().nullable() }).nullable(),
});

// An edit names at most this many fields (a form's own bound, job-form-write.ts) and each value at
// most the package schema's 10,000 characters; the Gate's own checks decide the rest. The body
// itself is capped at EDIT_PACKAGE_MAX_BODY, room for several full answers in any script; a larger
// edit is a 413, which the Queue words as "save fewer at a time".
const MAX_EDITED_FIELDS = 200;
const EDIT_PACKAGE_MAX_BODY = 256 * 1024;
const EditedFields = z
  .record(z.string().min(1).max(200), z.string().min(1).max(10_000))
  .refine((fields) => Object.keys(fields).length <= MAX_EDITED_FIELDS);

// What Paul sees of a reply before he approves it: who it goes to (and whether that is another
// domain than the sender's), the subject and the body, never the thread headers.
export type ReplyView = {
  to: string;
  replyToOtherDomain: boolean;
  subject: string;
  body: string;
  cites: string[];
  followUps: string[];
};

const Reply = z.object({
  to: z.string(),
  replyToOtherDomain: z.boolean(),
  subject: z.string(),
  body: z.string(),
  cites: z.array(z.string()),
  followUps: z.array(z.string()),
});

// What the port hands over of a stored answer draft (NS-281 slice 3b): the canonical question it
// answers, its kind, its texts and how many stories and atoms it cites. Never an id.
export type AnswerDraftView = {
  canonicalId: string;
  kind: "reusable_narrative" | "company_specific" | "this_application";
  // The employer's question, for a `this_application` answer only (NS-374 item 10). Untrusted.
  question?: string | null;
  shortText: string;
  longText: string | null;
  storyCount: number;
  atomCount: number;
  // NS-341: Paul typed it himself (its request was filed as his), so it cites nothing.
  writtenByYou?: boolean;
};

const Answer = z.object({
  // The canon's own wording, or null for an id the canon doesn't know. For an answer for this
  // application only (NS-374 item 10), the employer's own question with hidden characters removed.
  question: z.string().nullable(),
  kind: z.enum(["reusable_narrative", "company_specific", "this_application"]),
  shortText: z.string(),
  longText: z.string().nullable(),
  storyCount: z.number().int().nonnegative(),
  atomCount: z.number().int().nonnegative(),
  // Sent only when true (NS-341): a drafted answer's view is unchanged.
  writtenByYou: z.literal(true).optional(),
});

// The employer's question as the page shows it (NS-374 item 10): its hidden and control
// characters removed, at most the 1,000 characters it is stored with, or null when nothing is left.
function employerQuestion(text: string | null | undefined): string | null {
  if (!text) return null;
  const shown = Array.from(unhiddenText(text)).slice(0, 1000).join("").trim();
  return shown.length > 0 ? shown : null;
}

// A canon wording's slots ({company}, {skill}…) read as "the company", "the skill" on the page.
const QUESTION_TEXT = new Map<string, string>(
  CANONICAL_QUESTIONS.map((q) => [q.id, q.text.replace(/\{([a-z]+)\}/g, "the $1")]),
);

// One call decides at most this many: "approve all" over a longer queue sends several calls.
export const MAX_BATCH = 100;

const Kind = z.enum(APPROVAL_KINDS);

const Queue = z.object({
  items: z.array(
    z.object({
      requestId: z.string(),
      kind: Kind,
      subject: z.string(),
      requestedAt: z.string(),
      // The request replaced one Paul edited (NS-203 slice 3).
      edited: z.boolean(),
      // Who it is for (NS-296 slice 2b): words from the job posting, or null when unknown.
      fit: JobFit,
      jobTitle: z.string().nullable(),
      company: z.string().nullable(),
      // An application for any career site (NS-336, ADR-0034 item 5): the site that gets Paul's
      // details and any account step, shown on the card without a click; null for any other.
      // A null host: the site can't be shown, so the card says it can't be approved here.
      // An Oracle site's package also carries its e-signature (NS-391 slice 4c): approving lets
      // Northstar sign with it, so the card shows it without a click.
      site: z
        .object({
          host: Host.nullable(),
          account: Account,
          oracle: z.object({ signature: z.string().nullable() }).nullable(),
        })
        .nullable(),
      // A routine request (NS-353): the Queue gathers these into its digest card.
      routine: z.boolean(),
      // On a single card, always show rule-saved answers first. A manual batch may use
      // explicit locks for exact matches (ADR-0067).
      readAnswersFirst: z.boolean(),
      verifiedForBatch: z.literal(true).optional(),
      // It sends Paul's own cover letter (NS-390): `current` while it is still his letter,
      // `changed` once he removed or replaced it (never approved then), null for none.
      coverLetter: z.enum(["current", "changed"]).nullable(),
      // The letter it sends is one Northstar drafted from Paul's stories (NS-390 slice 3), not his
      // own file: approved only once "Show the cover letter" served it to him.
      coverLetterDrafted: z.boolean(),
      // The labels of the files Paul added that the package sends (#794 item 11), or null.
      extraFiles: z.array(z.string()).nullable(),
      // Its application was once offered "apply on the job site yourself" (#794): Paul may have
      // applied already. Sent only when true.
      byHandOffered: z.literal(true).optional(),
      // Why it needs Paul (NS-419): reason codes, riskiest first, and how many written answers
      // count as new. Worked out by plain code from what this list read; never a value.
      needs: z.array(z.enum(NEED_CODES)),
      newAnswers: z.number().int().min(0),
      // Why it is urgent (NS-421), from stored times only, or null: the page orders by it.
      urgency: z
        .object({
          reason: z.enum(URGENCY_REASONS),
          at: z.string().datetime(),
          fit: z.number().int().min(0).max(100).nullable(),
        })
        .nullable(),
    }),
  ),
});

const Decide = z.object({
  requestIds: z.array(z.uuid()).min(1).max(MAX_BATCH),
  decision: z.enum(["approve", "reject"]),
  // A reject reason is stored by the Gate (it feeds learning) and never put in an event or span.
  reason: z.string().max(500).optional(),
  // Several cards chosen together (NS-419: "Approve all in this group", "Decide several at
  // once"), even when only one is sent: every approve-alone check runs, as for a batch.
  batch: z.boolean().optional(),
});

const Outcome = z.union([
  z.object({
    requestId: z.string(),
    outcome: z.enum(["approved", "rejected"]),
    decisionId: z.string(),
    effectiveAt: z.string(),
  }),
  z.object({
    requestId: z.string(),
    // missing_draft: an email reply with no stored draft is never approved (NS-237 slice 2).
    // approve_alone: a reply to another domain than the sender's is approved only on its own.
    // missing_answer: an answer with no stored draft is never approved (NS-281 slice 3b).
    // missing_package: a package Paul can't see in the Queue is never approved (NS-316).
    outcome: z.enum([
      "not_found",
      "already_decided",
      "missing_draft",
      "approve_alone",
      // approve_alone_card: a Career DNA card is approved only on its own card (NS-525).
      "approve_alone_card",
      "missing_answer",
      "missing_package",
      // approve_alone_site: an application for a site with no ready-made form is approved only on
      // its own card, where Paul read which site gets his details (NS-336).
      "approve_alone_site",
      // approve_alone_answers: at least one rule-saved answer lacks a current lock.
      "approve_alone_answers",
      // read_answers_first: such a package, alone, whose answers this server hasn't shown Paul.
      "read_answers_first",
      // letter_changed: a package sending a cover letter Paul has since removed or replaced
      // (NS-390): never approved; he turns it down and prepares it again.
      "letter_changed",
      // approve_alone_letter: a package sending his cover letter is approved only on its own card.
      "approve_alone_letter",
      // read_letter_first: a package sending a letter Northstar drafted, alone, whose letter this
      // server hasn't shown Paul (NS-390 slice 3).
      "read_letter_first",
      // approve_alone_files: a package sending files Paul added is approved only on its own card.
      "approve_alone_files",
      // approve_alone_by_hand: a package whose application was once offered "apply on the job
      // site yourself" is approved only on its own card, which warns he may have applied (#794).
      "approve_alone_by_hand",
      // read_answer_first: an answer whose text this server hasn't shown Paul (#794 audit M1). A
      // drafted answer he approves is banked and later counts as his reuse, so he reads it first.
      "read_answer_first",
      // read_note_first: an outreach note this server hasn't shown Paul (NS-538, ADR-0085 item 2).
      "read_note_first",
    ]),
  }),
]);

// What each refusal of an undo means to the page.
const UNDO_ERRORS: Record<UndoError["kind"], { status: 404 | 409; error: string }> = {
  NotFound: { status: 404, error: "not_found" },
  AlreadyUndone: { status: 409, error: "already_undone" },
  UndoWindowClosed: { status: 409, error: "undo_window_closed" },
  SubjectReopened: { status: 409, error: "subject_reopened" },
  // The request was withdrawn (NS-140): closed, so its decision stays as it is.
  Withdrawn: { status: 409, error: "withdrawn" },
};

// What each refusal of an edit means to the page (NS-203). Never the body.
const EDIT_ERRORS: Record<EditError["kind"], { status: 400 | 404 | 409; error: string }> = {
  NotFound: { status: 404, error: "not_found" },
  NotPending: { status: 409, error: "not_pending" },
  NotEditable: { status: 409, error: "not_editable" },
  ContentUnchanged: { status: 409, error: "unchanged" },
  InvalidRequest: { status: 400, error: "invalid_body" },
};

const ANSWER_EDIT_ERRORS: Record<
  EditAnswerError["kind"],
  { status: 400 | 404 | 409; error: string }
> = {
  NotFound: { status: 404, error: "not_found" },
  NotPending: { status: 409, error: "not_pending" },
  Unchanged: { status: 409, error: "unchanged" },
  Refused: { status: 400, error: "invalid:refused" },
};

// One request id in its one written form (lowercase), so the same request is never two strings.
// Only the case matters here: the id must still match a stored request.
const LowerUuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

// How long a package's answers count as read after this server served them (NS-365), and how many
// such marks it keeps. In memory only: a restart forgets them, so Paul shows the answers again.
export const ANSWERS_READ_MS = 30 * 60 * 1000;
const MAX_ANSWERS_READ = 500;

export function approvalEndpoints(
  ports: ApprovalPorts,
  now: () => number = Date.now,
  // Drafted cover letters "Show the cover letter" served to Paul (NS-390 slice 3), shared with
  // packageCoverLetterEndpoints, which marks them.
  lettersRead: ReadMarks = createReadMarks(now, ANSWERS_READ_MS),
  // Outreach notes GET /approvals/outreach served to Paul (NS-538), shared with outreachEndpoints,
  // which marks them: the page's own hold on Approve is a convenience, so the server holds the rule
  // (ADR-0085 item 2: he sees the address, and whether it is a guess, before he approves).
  notesRead: ReadMarks = createReadMarks(now, ANSWERS_READ_MS),
): AnyEndpoint[] {
  // Packages whose answers this server has served to Paul's session (GET /approvals/package or
  // /approvals/generic-package), by lowercase request id, with when. A package sending an answer
  // a rule banked needs this check on its own card (ADR-0046): the page's own hold
  // on Approve is only a convenience, so the server holds the rule.
  // Since #794's audit it also holds answer requests whose text GET /approvals/answer served;
  // the ids are distinct requests, so a mark never unlocks another request.
  const answersRead = new Map<string, number>();
  const markRead = (requestId: string) => {
    const id = requestId.toLowerCase();
    answersRead.delete(id);
    answersRead.set(id, now());
    // The oldest mark goes first once there are too many.
    if (answersRead.size > MAX_ANSWERS_READ) {
      const oldest = answersRead.keys().next().value;
      if (oldest !== undefined) answersRead.delete(oldest);
    }
  };
  const wasRead = (requestId: string) => {
    const at = answersRead.get(requestId.toLowerCase());
    return at !== undefined && now() - at <= ANSWERS_READ_MS;
  };
  const lockReads = createReadMarks(now, ANSWERS_READ_MS);
  const markKey = (session: string, lock: z.infer<typeof Lock>) =>
    createHash("sha256")
      .update(JSON.stringify([session, lock.key, lock.revision]))
      .digest("hex");
  const locks = endpoint({
    method: "GET",
    path: "/approvals/answer-locks",
    auth: "session",
    input: z.object({}),
    output: z.object({ items: z.array(Lock.extend({ question: z.string(), text: z.string() })) }),
    handler: async () => ({ ok: true, body: { items: await ports.answerLocks() } }),
  });
  const toggleLock = endpoint({
    method: "POST",
    path: "/approvals/answer-locks",
    auth: "session",
    input: Lock,
    output: z.object({ locked: z.boolean() }),
    handler: async (input, { session }) => {
      if (input.locked && (!session || !lockReads.wasRead(markKey(session, input))))
        return { ok: false, status: 409, error: "read_answers_first" };
      return (await ports.setAnswerLock(input))
        ? { ok: true, body: { locked: input.locked } }
        : { ok: false, status: 409, error: "stale_answer" };
    },
  });
  const list = endpoint({
    method: "GET",
    path: "/approvals",
    auth: "session",
    input: z.object({ kind: Kind.optional() }),
    output: Queue,
    handler: async ({ kind }, { span }) => {
      let pending: PendingApproval[];
      try {
        pending = await ports.list(kind);
      } catch {
        // The queue can't be read (Postgres down): the page says so.
        return { ok: false, status: 503, error: "unavailable" };
      }
      // Names never fail the queue: when they can't be read, every request shows without one.
      let names = new Map<string, FeedNames>();
      try {
        names = await ports.names(pending.map((p) => p.requestId));
      } catch (error) {
        span.setAttribute(
          "northstar.approvals.names_error",
          error instanceof Error ? error.name : "Error",
        );
      }
      // Routine never fails the queue either: when it can't be read, every request is one by one.
      let routine = new Set<string>();
      try {
        routine = new Set(await ports.routine(pending.map((p) => p.requestId)));
        span.setAttribute("northstar.approvals.routine", routine.size);
      } catch (error) {
        span.setAttribute(
          "northstar.approvals.routine_error",
          error instanceof Error ? error.name : "Error",
        );
      }
      // An any-career-site application's card names its site without a click (ADR-0034 item 5).
      // Unlike names, a failed read fails the queue: such a card must never show without its site.
      let sites: Map<
        string,
        {
          host: string | null;
          account: "create" | "sign_in" | null;
          oracle: { signature: string | null } | null;
        }
      >;
      try {
        const found = await ports.sites(
          pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
        );
        sites = new Map(
          found.map((x) => [x.requestId, { host: x.host, account: x.account, oracle: x.oracle }]),
        );
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // A package sending an answer a rule banked: its card asks Paul to read the answers before
      // Approve (NS-365). A failed read fails the queue, as for sites: never a card without it.
      let ruleBanked: Map<string, boolean>;
      try {
        const reviews = await ports.ruleBankedAnswers(
          pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
        );
        ruleBanked = new Map(reviews.map((r) => [r.requestId, r.verified]));
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // A package sending Paul's cover letter: its card says so (NS-390). A failed read fails the
      // queue, as for sites: never a card that sends a file without saying so.
      let letters: Map<string, PackageLetter>;
      try {
        letters = new Map(
          (
            await ports.coverLetters(
              pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
            )
          ).map((l) => [l.requestId, l]),
        );
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // A package sending files Paul added (#794 item 11): its card names them. A failed read fails
      // the queue, as for letters.
      let extras: Map<string, (string | null)[]>;
      try {
        extras = new Map(
          (
            await ports.extraFiles(
              pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
            )
          ).map((e) => [e.requestId, e.labels]),
        );
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // An application once offered "apply on the job site yourself" (#794): its card warns Paul.
      // A failed read fails the queue, as for letters: never a card without the warning.
      let byHand: Set<string>;
      try {
        byHand = new Set(
          await ports.offeredByHand(
            pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
          ),
        );
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // The reasons never fail the queue: when the stored facts can't be read, they come from the
      // flags above alone (NS-419).
      let facts = new Map<string, RequestFactsView>();
      try {
        facts = await ports.requestFacts(
          pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
        );
      } catch (error) {
        span.setAttribute(
          "northstar.approvals.facts_error",
          error instanceof Error ? error.name : "Error",
        );
      }
      // Urgency never fails the queue either (NS-421): a failed read leaves every card in order.
      let times = new Map<string, UrgencyFacts>();
      try {
        times = await ports.urgency(pending.map((p) => p.requestId));
      } catch (error) {
        span.setAttribute(
          "northstar.approvals.urgency_error",
          error instanceof Error ? error.name : "Error",
        );
      }
      let reworded = new Set<string>();
      try {
        reworded = new Set(
          await ports.rewordedResumes(
            pending.filter((p) => p.kind === "application_package").map((p) => p.requestId),
          ),
        );
      } catch (error) {
        span.setAttribute(
          "northstar.approvals.reworded_error",
          error instanceof Error ? error.name : "Error",
        );
      }
      const at = now();
      const needsOf = (p: PendingApproval) =>
        approvalNeeds({
          kind: p.kind,
          edited: p.edited,
          site: sites.get(p.requestId) ?? null,
          readAnswersFirst: ruleBanked.get(p.requestId) === false,
          coverLetter: !letters.has(p.requestId)
            ? null
            : letters.get(p.requestId)?.current
              ? "current"
              : "changed",
          coverLetterDrafted: letters.get(p.requestId)?.drafted === true,
          extraFiles: extras.get(p.requestId) ?? null,
          byHandOffered: byHand.has(p.requestId),
          rewordedResume: reworded.has(p.requestId),
          facts: facts.get(p.requestId) ?? null,
        });
      // Posting text: hidden characters removed and cut, as every page that shows it.
      const shown = (text: string | null | undefined) => (text ? postingText(text) || null : null);
      return {
        ok: true,
        body: {
          items: pending.map((p) => ({
            requestId: p.requestId,
            kind: p.kind,
            subject: p.subject,
            requestedAt: p.requestedAt.toISOString(),
            edited: p.edited,
            fit: names.get(p.requestId)?.fit,
            jobTitle: shown(names.get(p.requestId)?.jobTitle),
            company: shown(names.get(p.requestId)?.company),
            site: sites.get(p.requestId) ?? null,
            routine: routine.has(p.requestId),
            readAnswersFirst: ruleBanked.has(p.requestId),
            ...(ruleBanked.get(p.requestId) ? { verifiedForBatch: true as const } : {}),
            coverLetter: !letters.has(p.requestId)
              ? null
              : letters.get(p.requestId)?.current
                ? ("current" as const)
                : ("changed" as const),
            coverLetterDrafted: letters.get(p.requestId)?.drafted === true,
            extraFiles:
              extras.get(p.requestId)?.map((label) => shown(label) ?? "A file the job asks for") ??
              null,
            ...(byHand.has(p.requestId) ? { byHandOffered: true as const } : {}),
            needs: needsOf(p),
            newAnswers: facts.get(p.requestId)?.newWrittenAnswers ?? 0,
            urgency: urgencyOf(p.kind, times.get(p.requestId), at),
          })),
        },
      };
    },
  });

  const decide = endpoint({
    method: "POST",
    path: "/approvals/decide",
    auth: "session",
    input: Decide,
    output: z.object({ outcomes: z.array(Outcome) }),
    handler: async ({ requestIds: sent, decision, reason, batch }) => {
      // One written form (lowercase) before any check: the stores answer ids in lowercase and the
      // database's uuid ignores case, so an uppercase id would match no refusal below and still
      // be decided (NS-390 slice 3's security review).
      const requestIds = sent.map((id) => id.toLowerCase());
      // A batch: more than one id, or cards chosen together from a list (NS-419), even one. Only a
      // single card Paul opened is approved under the one-card rules.
      const asBatch = requestIds.length > 1 || batch === true;
      // Approving a reply Paul can't see is refused before the Gate: it stays in the queue. A
      // reject still goes through, so an empty one can be cleared.
      const approving = decision === "approve";
      const missing = new Set(approving ? await ports.missingReplies(requestIds) : []);
      // The same for an answer: nothing behind it to show Paul or to bank (NS-281 slice 3b).
      const missingAnswer = new Set(approving ? await ports.missingAnswers(requestIds) : []);
      // An answer, alone or in a batch, only once this server served its text (#794 audit M1):
      // "Show the answer" on its card or on the Quick items card, within ANSWERS_READ_MS.
      const unreadNote = new Set(
        approving
          ? (await ports.outreachRequests(requestIds)).filter((id) => !notesRead.wasRead(id))
          : [],
      );
      const unreadAnswer = new Set(
        approving ? (await ports.answerRequests(requestIds)).filter((id) => !wasRead(id)) : [],
      );
      // And for a package with no stored package, deterministic or general filler: Paul couldn't
      // see what he approves (NS-316, NS-336).
      const missingPackage = new Set(approving ? await ports.missingPackages(requestIds) : []);
      // A reply to another domain than the sender's is approved only on its own, so Paul has its
      // warning in front of him; a batch never carries one through (NS-237 slice 2).
      const alone = new Set(approving && asBatch ? await ports.otherDomainReplies(requestIds) : []);
      // A Career DNA card (ADR-0081 item 2): a public page under Paul's name is approved only on
      // its own card, after its preview, never in a batch, even a batch of one.
      const aloneCard = new Set(approving && asBatch ? await ports.cardRequests(requestIds) : []);
      // An application for any career site: its card names the site that gets his details, so a
      // batch never carries one through, and one whose site can't be shown is never approved
      // (NS-336, ADR-0034 item 5).
      const sites = approving ? await ports.sites(requestIds) : [];
      for (const site of sites) if (site.host === null) missingPackage.add(site.requestId);
      const aloneSite = new Set(asBatch ? sites.map((x) => x.requestId) : []);
      // Re-read locks at decision time. A single-card approval still needs its own preview.
      const ruleBanked = approving ? await ports.ruleBankedAnswers(requestIds) : [];
      const aloneAnswers = new Set(
        asBatch ? ruleBanked.filter((r) => !r.verified).map((r) => r.requestId) : [],
      );
      const unread = new Set(
        !asBatch ? ruleBanked.map((r) => r.requestId).filter((id) => !wasRead(id)) : [],
      );
      // A package sending Paul's cover letter (NS-390): never in a batch, where its letter isn't
      // shown, and never once he removed or replaced that letter, which would send a file he
      // stopped using.
      const letters = approving ? await ports.coverLetters(requestIds) : [];
      const letterChanged = new Set(letters.filter((l) => !l.current).map((l) => l.requestId));
      const aloneLetter = new Set(asBatch ? letters.map((l) => l.requestId) : []);
      // A package sending files Paul added (#794 item 11): never in a batch, where they aren't named.
      const aloneFiles = new Set(
        approving && asBatch ? (await ports.extraFiles(requestIds)).map((e) => e.requestId) : [],
      );
      // A package whose application was offered "apply on the job site yourself" (#794): never in
      // a batch, where its warning isn't shown.
      const aloneByHand = new Set(
        approving && asBatch ? await ports.offeredByHand(requestIds) : [],
      );
      // A letter Northstar drafted (NS-390 slice 3): alone, only once this server served it to him.
      const unreadLetter = new Set(
        !asBatch
          ? letters
              .filter((l) => l.drafted && !lettersRead.wasRead(l.requestId))
              .map((l) => l.requestId)
          : [],
      );
      const outcomeOf = (id: string) =>
        missing.has(id)
          ? ("missing_draft" as const)
          : missingAnswer.has(id)
            ? ("missing_answer" as const)
            : unreadNote.has(id)
              ? ("read_note_first" as const)
              : unreadAnswer.has(id)
                ? ("read_answer_first" as const)
                : missingPackage.has(id)
                  ? ("missing_package" as const)
                  : aloneCard.has(id)
                    ? ("approve_alone_card" as const)
                    : alone.has(id)
                      ? ("approve_alone" as const)
                      : aloneSite.has(id)
                        ? ("approve_alone_site" as const)
                        : aloneAnswers.has(id)
                          ? ("approve_alone_answers" as const)
                          : unread.has(id)
                            ? ("read_answers_first" as const)
                            : letterChanged.has(id)
                              ? ("letter_changed" as const)
                              : aloneLetter.has(id)
                                ? ("approve_alone_letter" as const)
                                : unreadLetter.has(id)
                                  ? ("read_letter_first" as const)
                                  : aloneFiles.has(id)
                                    ? ("approve_alone_files" as const)
                                    : aloneByHand.has(id)
                                      ? ("approve_alone_by_hand" as const)
                                      : null;
      const toDecide = requestIds.filter((id) => outcomeOf(id) === null);
      // Refusals come first, then the Gate's outcomes: the page counts them, never relies on order.
      const refused = requestIds.flatMap((requestId) => {
        const outcome = outcomeOf(requestId);
        return outcome === null ? [] : [{ requestId, outcome }];
      });
      if (toDecide.length === 0) return { ok: true, body: { outcomes: refused } };
      const batchRevisions = new Map<string, string[]>();
      if (asBatch) {
        for (const review of ruleBanked) {
          if (review.verified && toDecide.includes(review.requestId))
            batchRevisions.set(
              review.requestId,
              review.offers.map((o) => o.revision ?? ""),
            );
        }
      }
      const r = await ports.decide({
        ...(batchRevisions.size ? { batchRevisions } : {}),
        requestIds: toDecide,
        decision,
        ...(reason === undefined ? {} : { reason }),
      });
      if (!r.ok) return { ok: false, status: 400, error: "reason_required" };
      return {
        ok: true,
        body: {
          outcomes: [
            ...refused,
            ...r.value.map((o) =>
              o.result.ok
                ? {
                    requestId: o.requestId,
                    outcome: o.result.value.decision,
                    decisionId: o.result.value.decisionId,
                    effectiveAt: o.result.value.effectiveAt.toISOString(),
                  }
                : {
                    requestId: o.requestId,
                    // A withdrawn request (NS-140) has left the queue: to the page it is gone.
                    outcome:
                      o.result.error.kind === "AnswerLockChanged"
                        ? ("approve_alone_answers" as const)
                        : o.result.error.kind === "NotAlone"
                          ? ("approve_alone_card" as const)
                          : o.result.error.kind === "AlreadyDecided"
                            ? ("already_decided" as const)
                            : ("not_found" as const),
                  },
            ),
          ],
        },
      };
    },
  });

  const reply = endpoint({
    method: "GET",
    path: "/approvals/reply",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: Reply,
    handler: async ({ requestId }) => {
      const found = await ports.readReply(requestId);
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      // Field by field: nothing else from the stored row reaches the page.
      return {
        ok: true,
        body: {
          to: found.to,
          replyToOtherDomain: found.replyToOtherDomain,
          subject: found.subject,
          body: found.body,
          cites: found.cites,
          followUps: found.followUps,
        },
      };
    },
  });

  // A waiting answer's stored draft (NS-281 slice 3b): the question in the canon's words, the texts
  // Paul approves, and counts of what it cites, never an id.
  const answer = endpoint({
    method: "GET",
    path: "/approvals/answer",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: Answer,
    handler: async ({ requestId }) => {
      const found = await ports.readAnswer(requestId);
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      // Its text reaches Paul now, so it may be approved (#794 audit M1).
      markRead(requestId);
      return {
        ok: true,
        body: {
          question:
            found.kind === "this_application"
              ? employerQuestion(found.question)
              : (QUESTION_TEXT.get(found.canonicalId) ?? null),
          kind: found.kind,
          shortText: found.shortText,
          longText: found.longText,
          storyCount: found.storyCount,
          atomCount: found.atomCount,
          ...(found.writtenByYou === true ? { writtenByYou: true as const } : {}),
        },
      };
    },
  });

  const undo = endpoint({
    method: "POST",
    path: "/approvals/undo",
    auth: "session",
    input: z.object({ decisionId: z.uuid() }),
    output: z.object({ requestId: z.string() }),
    handler: async ({ decisionId }) => {
      const r = await ports.undo(decisionId);
      if (!r.ok) {
        const e = UNDO_ERRORS[r.error.kind];
        return { ok: false, status: e.status, error: e.error };
      }
      return { ok: true, body: { requestId: r.value.requestId } };
    },
  });

  // Paul edits a waiting reply's body before approving it (NS-203, APR-002). The recipient,
  // subject and thread headers stay as filed; only the body is his to change here.
  const editReply = endpoint({
    method: "POST",
    path: "/approvals/edit-reply",
    auth: "session",
    // The Gate's own checks decide what a body may hold; this only bounds the request's size.
    input: z.object({ requestId: z.uuid(), body: z.string().min(1).max(10_000) }),
    output: z.object({ requestId: z.string() }),
    handler: async ({ requestId, body }) => {
      const r = await ports.editReply({ requestId, body });
      if (!r.ok) {
        const e = EDIT_ERRORS[r.error.kind];
        return { ok: false, status: e.status, error: e.error };
      }
      return { ok: true, body: { requestId: r.value.requestId } };
    },
  });

  // Paul edits a waiting answer's text before approving it (NS-203 slice 6, APR-002). The edited
  // answer is his own (it cites nothing) and waits in To approve; a banked answer is reused on
  // later applications, so it may not name this one's company (as typed answers, NS-341).
  const editAnswer = endpoint({
    method: "POST",
    path: "/approvals/edit-answer",
    auth: "session",
    input: z.object({ requestId: z.uuid(), text: z.string().max(MAX_ANSWER_CHARS * 2) }),
    output: z.object({ requestId: z.string() }),
    handler: async ({ requestId, text }) => {
      const trimmed = text.trim();
      if (trimmed.length === 0) return { ok: false, status: 400, error: "invalid:empty" };
      const context = await ports.answerContext(requestId);
      if (trimmed.length > answerLimit(context.maxLength)) {
        return { ok: false, status: 400, error: "invalid:too_long" };
      }
      if (context.reused && namesCompany(trimmed, context.company)) {
        return { ok: false, status: 400, error: "invalid:names_company" };
      }
      const r = await ports.editAnswer({ requestId, text: trimmed });
      if (!r.ok) {
        const e = ANSWER_EDIT_ERRORS[r.error.kind];
        return { ok: false, status: e.status, error: e.error };
      }
      return { ok: true, body: { requestId: r.value.requestId } };
    },
  });

  // A waiting package's answers (NS-203 slice 5): labels, values and which ones Paul may edit,
  // never the contact details, files or apply URL.
  const packageAnswers = endpoint({
    method: "GET",
    path: "/approvals/package",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: PackageAnswers,
    handler: async ({ requestId }, { session }) => {
      let found: Awaited<ReturnType<ApprovalPorts["readPackage"]>>;
      try {
        found = await ports.readPackage(requestId);
      } catch {
        // The package can't be read (Postgres down): a 503 the page words, never a 500 (NS-430).
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      const [review] = await ports.ruleBankedAnswers([requestId.toLowerCase()]);
      const lockFor = (a: PackageAnswer) => {
        const offer = review?.offers.find(
          (o) => o.fieldName === a.fieldName && o.question === a.label && o.text === a.value,
        );
        if (!offer || !a.editable || !session) return {};
        const { key, revision, locked } = offer;
        const lock = { key, revision, locked };
        lockReads.mark(markKey(session, lock));
        return { lock };
      };
      markRead(requestId);
      // Field by field: nothing else from the stored package reaches the page.
      return {
        ok: true,
        body: {
          answers: found.map((a) => ({
            fieldName: a.fieldName,
            label: a.label,
            value: a.value,
            editable: a.editable,
            ...lockFor(a),
          })),
        },
      };
    },
  });

  // A waiting general filler package (NS-336, ADR-0034 item 5): each mapped field's label and what
  // fills it, then the values later pages may use. Labels are the employer's text, cleaned by
  // postingText; a contact detail or the resume is named, never its value.
  const genericPackage = endpoint({
    method: "GET",
    path: "/approvals/generic-package",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: GenericPackageBody,
    handler: async ({ requestId }) => {
      const found = await ports.readGenericPackage(requestId);
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      markRead(requestId);
      // Field by field, by kind: a contact detail, file or address part by name, never its value.
      const fill = (f: (typeof found.fields)[number]["fill"]) => {
        switch (f.from) {
          case "contact":
            return { from: "contact" as const, field: f.field };
          case "resume":
            return { from: "resume" as const };
          case "cover_letter":
            return { from: "cover_letter" as const };
          case "address":
            return { from: "address" as const, field: f.field };
          case "value":
            return { from: "value" as const, value: f.value };
        }
      };
      // Field by field: nothing else from the stored package reaches the page.
      return {
        ok: true,
        body: {
          // Whole, never through postingText, which cuts at 200 characters (the Host check holds it).
          host: found.host,
          account: found.account,
          fields: found.fields.map((f) => {
            const label = f.label === null ? "" : postingText(f.label);
            return { label: label === "" ? null : label, required: f.required, fill: fill(f.fill) };
          }),
          laterPages: found.laterPages.map((v) => ({ fill: fill(v.fill), maxUses: v.maxUses })),
          oracle: found.oracle === null ? null : { signature: found.oracle.signature },
        },
      };
    },
  });

  // The later-page values Paul may tick on a waiting general filler package (NS-162 slice 3):
  // only his own stored settings, with the canonical question each answers.
  const tickable = endpoint({
    method: "GET",
    path: "/approvals/generic-package/tickable",
    auth: "session",
    input: z.object({ requestId: z.uuid() }),
    output: z.object({
      tickable: z.array(
        z.object({
          id: z.string(),
          question: z.string(),
          value: z.string(),
          sha: z.string().regex(SHA256_HEX),
        }),
      ),
    }),
    handler: async ({ requestId }) => {
      const found = await ports.tickableLater(requestId);
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      return {
        ok: true,
        body: {
          tickable: found.map((t) => ({
            id: t.id,
            question: t.question,
            value: t.value,
            sha: t.sha,
          })),
        },
      };
    },
  });

  // Paul ticks later-page values on a waiting general filler package (NS-162 slice 3, ADR-0034
  // item 6): the Gate files the edited package as a new request, still waiting for his OK.
  const tickLater = endpoint({
    method: "POST",
    path: "/approvals/tick-later",
    auth: "session",
    input: z.object({
      requestId: z.uuid(),
      // Each tick names the value's id and the SHA-256 of the text the page showed.
      ticks: z
        .array(z.object({ id: z.string().min(1).max(200), sha: z.string().regex(SHA256_HEX) }))
        .min(1)
        .max(20),
    }),
    output: z.object({ requestId: z.string() }),
    handler: async ({ requestId, ticks }) => {
      const r = await ports.tickLater({ requestId, ticks });
      if (!r.ok) {
        const e = EDIT_ERRORS[r.error.kind];
        return { ok: false, status: e.status, error: e.error };
      }
      return { ok: true, body: { requestId: r.value.requestId } };
    },
  });

  // Paul edits a waiting package's text answers before approving it (NS-203 slice 5, APR-002).
  const editPackage = endpoint({
    method: "POST",
    path: "/approvals/edit-package",
    auth: "session",
    maxBodyBytes: EDIT_PACKAGE_MAX_BODY,
    input: z.object({ requestId: z.uuid(), fields: EditedFields }),
    output: z.object({ requestId: z.string() }),
    handler: async ({ requestId, fields }) => {
      const r = await ports.editPackage({ requestId, fields });
      if (!r.ok) {
        const e = EDIT_ERRORS[r.error.kind];
        return { ok: false, status: e.status, error: e.error };
      }
      return { ok: true, body: { requestId: r.value.requestId } };
    },
  });

  // Approve one application from its notification's page (NS-325, ADR-0041 as Paul accepted it):
  // inside his session, exactly one id, and only while that request is a pending application
  // package with a stored package to show. Kind and state come from storage, never the page. The
  // page never calls this on load: Paul presses a button naming the job. The undo window is the
  // Gate's own, as for the Queue.
  const approveOne = endpoint({
    method: "POST",
    path: "/approvals/approve",
    auth: "session",
    input: z.object({ requestId: LowerUuid }),
    output: z.object({ decisionId: z.string(), effectiveAt: z.string() }),
    handler: async ({ requestId }, { span }) => {
      // Any link can open the page, so the span names the route, never "notification".
      span.setAttribute("northstar.approve.via", "approve_page");
      let pending: PendingApproval[];
      let missing: string[];
      let sites: { requestId: string }[];
      let ruleBanked: RuleAnswerReview[];
      let letters: PackageLetter[];
      let extras: { requestId: string }[];
      let byHand: string[];
      try {
        pending = await ports.list("application_package");
        missing = await ports.missingPackages([requestId]);
        sites = await ports.sites([requestId]);
        ruleBanked = await ports.ruleBankedAnswers([requestId]);
        letters = await ports.coverLetters([requestId]);
        extras = await ports.extraFiles([requestId]);
        byHand = await ports.offeredByHand([requestId]);
      } catch {
        // Storage couldn't be read: say so, never "not pending", and decide nothing.
        span.setAttribute("northstar.approve.outcome", "unavailable");
        return { ok: false, status: 503, error: "unavailable" };
      }
      // The kind is checked again here, not only trusted to the port's filter.
      if (!pending.some((p) => p.requestId === requestId && p.kind === "application_package")) {
        span.setAttribute("northstar.approve.outcome", "not_pending");
        return { ok: false, status: 404, error: "not_pending" };
      }
      if (missing.length > 0) {
        span.setAttribute("northstar.approve.outcome", "missing_package");
        return { ok: false, status: 409, error: "missing_package" };
      }
      // An application for any career site (NS-336) is approved only on its Queue card, which names
      // the site that gets Paul's details (ADR-0034 item 5); this page doesn't.
      // So is one sending an answer a rule banked: this page doesn't show the answers (NS-365).
      // And one sending Paul's cover letter: this page doesn't show it either (NS-390).
      // And one sending files Paul added (#794 item 11): this page doesn't name them.
      // And one whose application was offered "apply on the job site yourself" (#794): this page
      // doesn't warn that Paul may have applied already.
      if (
        sites.length > 0 ||
        ruleBanked.length > 0 ||
        letters.length > 0 ||
        extras.length > 0 ||
        byHand.length > 0
      ) {
        span.setAttribute("northstar.approve.outcome", "approve_in_queue");
        return { ok: false, status: 409, error: "approve_in_queue" };
      }
      const r = await ports.decide({ requestIds: [requestId], decision: "approve" });
      const one = r.ok ? r.value[0] : undefined;
      if (one === undefined || !one.result.ok) {
        // Decided or withdrawn meanwhile: it has left the queue.
        const decided =
          one !== undefined && !one.result.ok && one.result.error.kind === "AlreadyDecided";
        span.setAttribute("northstar.approve.outcome", decided ? "already_decided" : "not_pending");
        return decided
          ? { ok: false, status: 409, error: "already_decided" }
          : { ok: false, status: 404, error: "not_pending" };
      }
      span.setAttribute("northstar.approve.outcome", "approved");
      return {
        ok: true,
        body: {
          decisionId: one.result.value.decisionId,
          effectiveAt: one.result.value.effectiveAt.toISOString(),
        },
      };
    },
  });

  // What a rule approved that Paul can still stop (NS-416): Activity shows each with its job and
  // the undo countdown, and undoing it is the Queue's own POST /approvals/undo. Read-only.
  const autoApproved = endpoint({
    method: "GET",
    path: "/approvals/auto-approved",
    auth: "session",
    input: z.object({}),
    output: z.object({
      items: z.array(
        z.object({
          requestId: z.string(),
          decisionId: z.string(),
          byProfileRule: z.boolean(),
          effectiveAt: z.string(),
          fit: JobFit,
          jobTitle: z.string().nullable(),
          company: z.string().nullable(),
        }),
      ),
    }),
    handler: async () => {
      let found: Awaited<ReturnType<ApprovalPorts["autoApproved"]>>;
      let names: Awaited<ReturnType<ApprovalPorts["names"]>>;
      try {
        found = await ports.autoApproved();
        names = await ports.names(found.map((f) => f.requestId));
      } catch {
        // Never "nothing to stop" when it couldn't be read.
        return { ok: false, status: 503, error: "unavailable" };
      }
      const shown = (text: string | null | undefined) => (text ? postingText(text) || null : null);
      return {
        ok: true,
        body: {
          items: found.map((f) => ({
            requestId: f.requestId,
            decisionId: f.decisionId,
            // Which rule: the built-in one, or one Paul saved (never his rule's name, his words).
            byProfileRule: f.ruleName === PROFILE_RULE_NAME,
            effectiveAt: f.effectiveAt.toISOString(),
            fit: names.get(f.requestId)?.fit,
            jobTitle: shown(names.get(f.requestId)?.jobTitle),
            company: shown(names.get(f.requestId)?.company),
          })),
        },
      };
    },
  });

  return [
    list,
    decide,
    undo,
    autoApproved,
    reply,
    answer,
    editReply,
    editAnswer,
    packageAnswers,
    locks,
    toggleLock,
    genericPackage,
    tickable,
    tickLater,
    editPackage,
    approveOne,
  ];
}
