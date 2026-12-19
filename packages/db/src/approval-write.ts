import { randomUUID } from "node:crypto";
import {
  ApprovalKind,
  type AutoKind,
  BUILT_IN_KIND_RULES,
  type CandidateId,
  err,
  evaluateBuiltInKind,
  evaluatePolicies,
  evaluateProfileRule,
  type InvalidPolicySet,
  isDefaultOnKind,
  ok,
  PackageFacts,
  type PolicyOutcome,
  type PolicyRule,
  PROFILE_RULE_NAME,
  PROFILE_SEND_SWITCH,
  type ProfileSite,
  parseDomainEvent,
  parsePolicySet,
  profileSiteSwitch,
  REQUEST_KIND_OF_AUTO,
  type Result,
  revealContentSha256,
} from "@northstar/domain";
import { isSpanContextValid, type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { batchAnswers } from "./answer-locks.js";
import {
  approvalDecision,
  approvalEdit,
  approvalPolicySet,
  approvalRequest,
  approvalUndo,
  approvalWithdrawal,
} from "./approval-schema.js";
import { applicationOfferedByHand } from "./by-hand-offered-read.js";
import type { Db } from "./db.js";
import { applicationSentBackByPaul } from "./handoff-retry-write.js";
import { isSubsystemOn } from "./kill-switch-write.js";
import { resumeIsReworded } from "./reworded-resume-read.js";
import { domainEvent } from "./schema.js";

// The Approval Gate (NS-119, ADR-0002, ADR-0017): requests, Paul's policies, decisions, undo and
// the check every gateway runs before it acts. The only writer of the approval_* tables. Events
// and spans carry ids, kinds and counts only: never a reject reason or any draft text.
// No function here takes a time: the database clock (northstar_gate_now(), migration 0016)
// stamps every record and decides whether an undo window is open, so a caller's clock can't
// shorten or stretch it.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type DecisionView = {
  decisionId: string;
  requestId: string;
  decision: "approved" | "rejected";
  decidedBy: "user" | "policy";
  ruleName: string | null;
  decidedAt: Date;
  effectiveAt: Date;
};

export type PendingApproval = {
  requestId: string;
  kind: ApprovalKind;
  subject: string;
  requestedAt: Date;
  // True when this request replaced one Paul edited (NS-203 slice 3): the Queue marks it.
  edited: boolean;
};

export type InvalidRequest = { kind: "InvalidRequest"; fields: string[] };
export type IdempotencyKeyReused = { kind: "IdempotencyKeyReused" };
export type SubjectAlreadyRequested = { kind: "SubjectAlreadyRequested" };
export type ReasonRequired = { kind: "ReasonRequired" };
export type NotFound = { kind: "NotFound" };
export type AlreadyDecided = { kind: "AlreadyDecided" };
export type AlreadyUndone = { kind: "AlreadyUndone" };
export type UndoWindowClosed = { kind: "UndoWindowClosed" };
// Another request for the same subject is open, so this (older) decision stands.
export type SubjectReopened = { kind: "SubjectReopened" };
export type Rejected = { kind: "Rejected" };
export type Undone = { kind: "Undone" };
export type UndoWindowOpen = { kind: "UndoWindowOpen"; effectiveAt: Date };
export type SubjectMismatch = { kind: "SubjectMismatch" };
export type ContentChanged = { kind: "ContentChanged" };
// The request was withdrawn (NS-140): closed, neither pending nor approved.
export type Withdrawn = { kind: "Withdrawn" };
// Withdrawing: the request is already closed by a rejection, or was withdrawn before.
export type AlreadyClosed = { kind: "AlreadyClosed" };
// A gateway may only withdraw an approval whose content really changed, and only an approval.
export type ContentUnchanged = { kind: "ContentUnchanged" };
export type NotApproved = { kind: "NotApproved" };

export type RequestError = InvalidRequest | IdempotencyKeyReused | SubjectAlreadyRequested;
// NotAlone (NS-525, ADR-0081 item 2): a Career DNA card is approved only on its own card, never in
// a batch of more than one.
export type DecideError =
  | NotFound
  | AlreadyDecided
  | Withdrawn
  | { kind: "AnswerLockChanged" }
  | { kind: "NotAlone" };
export type UndoError = NotFound | AlreadyUndone | UndoWindowClosed | SubjectReopened | Withdrawn;
export type VerifyError =
  | NotFound
  | Rejected
  | Undone
  | UndoWindowOpen
  | SubjectMismatch
  | ContentChanged
  | Withdrawn;
// An edit (NS-203) of a request that is no longer waiting: decided, withdrawn or edited already.
export type NotPending = { kind: "NotPending" };
// A kind whose content can't be edited in the queue (packages, reveals).
export type NotEditable = { kind: "NotEditable" };
export type EditError = NotFound | NotPending | NotEditable | ContentUnchanged | InvalidRequest;
export type WithdrawError =
  | NotFound
  | AlreadyClosed
  | ContentUnchanged
  | NotApproved
  | UndoWindowOpen;

const Subject = z
  .string()
  .regex(/^[a-z_]+:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Uuid = z.uuid();
const RequestInput = z.object({
  kind: ApprovalKind,
  subject: Subject,
  contentSha256: Sha256,
  // Only application packages carry facts; every other kind has none to give a policy. Since
  // NS-249 they come only through requestApprovalWithFacts, i.e. the facts requestPackageApproval
  // derived from storage: requestApproval refuses any caller's facts (NFR-SEC-004, ADR-0017).
  facts: PackageFacts.nullable(),
  actor: z.string().regex(/^(agent:[a-z0-9-]+|system)$/),
  idempotencyKey: z.string().min(1).max(200),
});

// SQLSTATEs the Gate's own constraints and triggers raise (migrations 0015, 0016).
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const EXCLUSION_VIOLATION = "23P01";

const tracer = () => trace.getTracer("@northstar/db");

// Runs fn inside a span; an expected refusal marks the span with its kind, a throw with
// "DatabaseError" only (never row data).
async function inSpan<R extends { ok: true } | { ok: false; error: { kind: string } }>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<R>,
): Promise<R> {
  return tracer().startActiveSpan(name, async (span) => {
    span.setAttributes(attributes);
    try {
      const result = await fn(span);
      span.setAttribute("northstar.approval.outcome", result.ok ? "ok" : result.error.kind);
      if (!result.ok) span.setStatus({ code: SpanStatusCode.ERROR, message: result.error.kind });
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "DatabaseError" });
      throw error;
    } finally {
      span.end();
    }
  });
}

// The span is passed down explicitly (as in transitionApplication) rather than read from the
// active context, which is empty when no context manager is registered.

// The span's trace id, or null when tracing is off (an all-zero context).
function traceIdOf(span: Span): string | null {
  const context = span.spanContext();
  return isSpanContextValid(context) ? context.traceId : null;
}

// Today's live policy approvals for the candidate (NS-326): decided by a policy, not undone, on
// today's UTC date by the Gate's clock. Locks the candidate's row first, so concurrent filings
// count one after another. NO KEY UPDATE, not UPDATE: the filing's own request and event rows
// already hold a key-share lock on the candidate (their foreign keys), which UPDATE would wait on
// across two filings and deadlock; NO KEY UPDATE still waits on another filing's same lock.
// Exported for its own test only (not from the package's index).
export async function policyApprovalsToday(
  tx: Tx,
  candidateId: CandidateId,
  // ADR-0043: each kind's rules count that kind's approvals only. Packages are the default, the one
  // kind a rule could approve before.
  kind: ApprovalKind = "application_package",
  // ADR-0053: only decisions under these rule names, for rule kinds that share a request kind (a
  // nudge and a recruiter reply are both email replies). Omitted, every rule counts.
  ruleNames?: readonly string[],
  // ADR-0095 (NS-564): only the built-in "Your profile only" rule's decisions whose request's stored
  // facts name this job site, for the site's own daily limit. Omitted, every site counts.
  site?: ProfileSite,
): Promise<number> {
  await tx.execute(sql`select 1 from candidate where id = ${candidateId} for no key update`);
  const byName =
    ruleNames === undefined
      ? sql`true`
      : ruleNames.length === 0
        ? sql`false`
        : sql`d.rule_name in (${sql.join(
            ruleNames.map((n) => sql`${n}`),
            sql`, `,
          )})`;
  const bySite =
    site === undefined
      ? sql`true`
      : sql`d.rule_name = ${PROFILE_RULE_NAME} and r.facts ->> 'site' = ${site}`;
  const result = (await tx.execute(sql`
    select count(*)::int as n from ${approvalDecision} d
    join ${approvalRequest} r on r.id = d.request_id
    where d.candidate_id = ${candidateId}
      and r.kind = ${kind}
      and d.decided_by = 'policy'
      and ${byName}
      and ${bySite}
      and (d.decided_at at time zone 'UTC')::date = (northstar_gate_now() at time zone 'UTC')::date
      and not exists (select 1 from ${approvalUndo} u where u.decision_id = d.id)
  `)) as unknown as { rows: { n: number }[] };
  return result.rows[0]?.n ?? 0;
}

// The names a rule kind's approvals are counted by (ADR-0053): Paul's rules of that kind, and its
// built-in rule when it has one. A rule of the kind he renamed earlier today isn't counted; the
// app saves each kind's rule under one fixed name (KIND_RULE_NAMES), so that needs a hand-made set.
function kindRuleNames(rules: readonly PolicyRule[], kind: AutoKind): string[] {
  const names = rules.filter((r) => r.kind === kind).map((r) => r.name);
  if (isDefaultOnKind(kind)) names.push(BUILT_IN_KIND_RULES[kind].name);
  return names;
}

// The Gate's clock (northstar_gate_now(), migration 0016). Both drivers return { rows }.
async function gateNow(tx: Tx): Promise<Date> {
  const result = (await tx.execute(sql`select northstar_gate_now() as now`)) as unknown as {
    rows: { now: Date | string }[];
  };
  const value = result.rows[0]?.now;
  if (value === undefined) throw new Error("northstar_gate_now() returned no row");
  return new Date(value);
}

async function appendEvent(
  tx: Tx,
  span: Span,
  e: {
    candidateId: CandidateId;
    aggregate: string;
    type: string;
    actor: string;
    reason: string;
    payload: Record<string, unknown>;
    idempotencyKey: string;
    at: Date;
  },
): Promise<void> {
  const parsed = parseDomainEvent({
    id: randomUUID(),
    candidateId: e.candidateId,
    aggregate: e.aggregate,
    type: e.type,
    actor: e.actor,
    reason: e.reason,
    inputsSummary: "",
    payload: e.payload,
    links: [],
    traceId: traceIdOf(span),
    idempotencyKey: e.idempotencyKey,
    occurredAt: e.at,
  });
  // Every field here is built by this module, so a bad event is a bug, not an input error.
  if (!parsed.ok) throw new Error(`invalid approval event: ${parsed.error.fields.join(", ")}`);
  await tx.insert(domainEvent).values(parsed.value);
}

const toDecisionView = (r: typeof approvalDecision.$inferSelect): DecisionView => ({
  decisionId: r.id,
  requestId: r.requestId,
  decision: r.decision as DecisionView["decision"],
  decidedBy: r.decidedBy as DecisionView["decidedBy"],
  ruleName: r.ruleName,
  decidedAt: r.decidedAt,
  effectiveAt: r.effectiveAt,
});

// The decision on a request that hasn't been undone, if any.
async function liveDecision(tx: Tx, requestId: string): Promise<DecisionView | null> {
  const [row] = await tx
    .select()
    .from(approvalDecision)
    .where(
      and(
        eq(approvalDecision.requestId, requestId),
        sql`not exists (select 1 from ${approvalUndo} where ${approvalUndo.decisionId} = ${approvalDecision.id})`,
      ),
    );
  return row ? toDecisionView(row) : null;
}

// A request is withdrawn (NS-140) once it has a withdrawal row: closed for good.
const notWithdrawn = sql`not exists (
  select 1 from ${approvalWithdrawal} w where w.request_id = ${approvalRequest.id}
)`;

async function isWithdrawn(tx: Tx, requestId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: approvalWithdrawal.id })
    .from(approvalWithdrawal)
    .where(eq(approvalWithdrawal.requestId, requestId));
  return row !== undefined;
}

async function decisionWithdrawn(tx: Tx, decisionId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: approvalWithdrawal.id })
    .from(approvalWithdrawal)
    .innerJoin(approvalDecision, eq(approvalDecision.requestId, approvalWithdrawal.requestId))
    .where(eq(approvalDecision.id, decisionId));
  return row !== undefined;
}

// The policy set in force: the newest one for this candidate, or null if Paul never set one.
// Its rules are checked again on the way out: a row that no longer parses (written by hand, or
// by an older schema) counts as no rules, so everything waits for Paul instead of a missing
// field silently passing a condition.
async function currentPolicySet(
  tx: Tx,
  candidateId: CandidateId,
  span?: Span,
): Promise<{ id: string; rules: PolicyRule[] } | null> {
  const [row] = await tx
    .select({ id: approvalPolicySet.id, rules: approvalPolicySet.rules })
    .from(approvalPolicySet)
    .where(eq(approvalPolicySet.candidateId, candidateId))
    .orderBy(desc(approvalPolicySet.version))
    .limit(1);
  if (!row) return null;
  const parsed = parsePolicySet(row.rules);
  if (!parsed.ok) {
    span?.setAttribute("northstar.approval.policy_set_invalid", true);
    return { id: row.id, rules: [] };
  }
  return { id: row.id, rules: parsed.value };
}

// Has Paul ever rejected this subject, undone a decision on it, or withdrawn it? Then no policy
// may approve it.
async function declinedBefore(tx: Tx, candidateId: CandidateId, subject: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: approvalDecision.id })
    .from(approvalDecision)
    .innerJoin(approvalRequest, eq(approvalRequest.id, approvalDecision.requestId))
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.subject, subject),
        sql`(${approvalDecision.decision} = 'rejected' or exists (
          select 1 from ${approvalUndo} where ${approvalUndo.decisionId} = ${approvalDecision.id}))`,
      ),
    )
    .limit(1);
  if (row) return true;
  // A subject Paul withdrew (NS-140) counts the same: he took it back, so it waits for him.
  const [withdrawn] = await tx
    .select({ id: approvalWithdrawal.id })
    .from(approvalWithdrawal)
    .innerJoin(approvalRequest, eq(approvalRequest.id, approvalWithdrawal.requestId))
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.subject, subject),
        eq(approvalWithdrawal.withdrawnBy, "user"),
      ),
    )
    .limit(1);
  return withdrawn !== undefined;
}

// Has Paul rejected, undone a decision on, or withdrawn any earlier package for this application
// (NS-293)? Each round has its own package id and so its own subject, which declinedBefore can't
// see across. The earlier rounds are found through their stored packages (application_package,
// written in the same transaction as each request); the round being filed has none yet. A generic
// round (NS-316 slice 5) is stored in generic_application_package and counts the same, so a round
// Paul turned down on one path keeps every later round of that application waiting for him.
async function applicationDeclinedBefore(
  tx: Tx,
  candidateId: CandidateId,
  applicationId: string,
): Promise<boolean> {
  const result = (await tx.execute(sql`
    select 1 as yes
    from (
      select request_id, candidate_id, application_id from application_package
      union all
      select request_id, candidate_id, application_id from generic_application_package
    ) p
    where p.candidate_id = ${candidateId} and p.application_id = ${applicationId}
      and (
        exists (
          select 1 from approval_decision d
          where d.request_id = p.request_id and d.candidate_id = p.candidate_id
            and (d.decision = 'rejected'
              or exists (select 1 from approval_undo u where u.decision_id = d.id)))
        or exists (
          select 1 from approval_withdrawal w
          where w.request_id = p.request_id and w.candidate_id = p.candidate_id
            and w.withdrawn_by = 'user'))
    limit 1
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

async function insertDecision(
  tx: Tx,
  span: Span,
  values: Omit<typeof approvalDecision.$inferInsert, "decidedAt" | "effectiveAt">,
  candidateId: CandidateId,
  actor: string,
): Promise<DecisionView> {
  // The trigger overwrites both times from the database clock; these only satisfy NOT NULL.
  const now = await gateNow(tx);
  const [row] = await tx
    .insert(approvalDecision)
    .values({ ...values, decidedAt: now, effectiveAt: now })
    .returning();
  if (!row) throw new Error("approval_decision insert returned no row");
  const view = toDecisionView(row);
  await appendEvent(tx, span, {
    candidateId,
    // Every event about a request is keyed by it, so the feed shows one request's history.
    aggregate: `approval:${view.requestId}`,
    type: "approval.decided",
    actor,
    reason:
      view.decidedBy === "policy"
        ? "Auto-approved by policy; it can be undone until it takes effect"
        : `Paul ${view.decision} it`,
    payload: {
      decisionId: view.decisionId,
      decision: view.decision,
      decidedBy: view.decidedBy,
      ruleName: view.ruleName,
      effectiveAt: view.effectiveAt.toISOString(),
    },
    idempotencyKey: `approval_decision:${view.decisionId}`,
    at: view.decidedAt,
  });
  return view;
}

export type RequestResult = {
  requestId: string;
  // Why it was or wasn't auto-approved; null on a replay (the first call already decided).
  outcome: PolicyOutcome | null;
  // The policy's decision when one auto-approved it, else null (it waits for Paul).
  decision: DecisionView | null;
  replayed: boolean;
};

type RequestInputs = {
  candidateId: CandidateId;
  kind: ApprovalKind;
  subject: string;
  contentSha256: string;
  // Always null from callers (NS-249): an application package's policy facts come only from
  // what the Gate reads itself (requestPackageApproval), never from a producer.
  facts: null;
  actor: string;
  idempotencyKey: string;
};

// Puts something in Paul's queue (APR-001) and runs his policies on it (ADR-0002 item 2). The
// same idempotency key twice returns the first request and writes nothing. A subject already
// pending or approved can't be requested again; one Paul rejected may be, and then always waits
// for him. Facts are refused for every kind (NS-249): a package filed here has none, so it always
// waits for Paul, and with no stored package it can never be submitted. Packages go through
// requestPackageApproval.
export async function requestApproval(
  db: Db,
  input: RequestInputs,
): Promise<Result<RequestResult, RequestError>> {
  return fileRequest(db, input, false);
}

// requestPackageApproval's way in (NS-213, NS-249): the facts it derived from storage. Exported
// from this module for package-approval.ts only, never from the package's index, so no code
// outside packages/db can hand the Gate facts.
//
// `applicationId` is the package's own application (NS-293): once Paul has rejected, undone or
// withdrawn any earlier package for it, a new round (a new package id, so a new subject) still
// always waits for him, so "Prepare it again" can never let a policy approve what he turned down.
export function requestApprovalWithFacts(
  db: Db,
  input: Omit<RequestInputs, "facts"> & { kind: "application_package"; facts: PackageFacts },
  applicationId: string,
  // The SHA-256 of the resume PDF the package sends: a reworded one (NS-187) never takes a rule.
  resumeSha256: string,
): Promise<Result<RequestResult, RequestError>> {
  return fileRequest(db, input, true, applicationId, false, null, resumeSha256);
}

// ADR-0043's way in: a request the calling write path found eligible for one of the new rule
// kinds, from storage, inside its own transaction (a prep plan from a stored proposal, a reply that
// is exactly a nudge to the company's own domain, since NS-365 an answer draft whose grounding the
// Gate re-checked against stored evidence). Never with facts. Exported from this module for
// prep-plan-write.ts, reply-write.ts and answer-draft-write.ts only, never from the package's
// index, so no producer can mark its own request eligible.
export function requestApprovalIfEligible(
  db: Db,
  input: RequestInputs,
  eligible: AutoKind | null,
): Promise<Result<RequestResult, RequestError>> {
  return fileRequest(db, input, false, null, false, eligible);
}

// An answer Paul typed himself (NS-341): the one way besides his own edit (editRequest) that a
// request is filed as `user`, so the Queue can say the words are his. Only an `answer`, never with
// facts, and it waits for him like any answer. Exported from this module for
// answer-draft-write.ts only, never from the package's index.
export function requestTypedAnswer(
  db: Db,
  input: Omit<RequestInputs, "facts" | "actor" | "kind">,
): Promise<Result<RequestResult, RequestError>> {
  return fileRequest(
    db,
    { ...input, kind: "answer", facts: null, actor: "system" },
    false,
    null,
    true,
  );
}

// Paul's click to publish his Career DNA card (NS-525, ADR-0081 item 2): filed as `user`, like a
// typed answer, with no facts, and never decided by a rule (migration 0138's guard). Exported from
// this module for career-dna-publish-write.ts only, never from the package's index.
export function requestCardApproval(
  db: Db,
  input: Omit<RequestInputs, "facts" | "actor" | "kind">,
): Promise<Result<RequestResult, RequestError>> {
  return fileRequest(
    db,
    { ...input, kind: "career_dna_publish", facts: null, actor: "system" },
    false,
    null,
    true,
  );
}

// `allowFacts` is true only for requestApprovalWithFacts. The check runs on the parsed copy, the
// one stored and evaluated: a caller outside TypeScript, a cast, or an object whose `facts` reads
// differently the second time can't get facts past it.
async function fileRequest(
  db: Db,
  input: Omit<RequestInputs, "facts"> & { facts: PackageFacts | null },
  allowFacts: boolean,
  applicationId: string | null = null,
  // True only for requestTypedAnswer and requestCardApproval: Paul's own words or click, filed
  // as `user`.
  byPaul = false,
  // ADR-0043: the rule kind the caller's write path found this request eligible for.
  eligible: AutoKind | null = null,
  // Only requestApprovalWithFacts: the package's resume PDF, checked for rewording (#794).
  resumeSha256: string | null = null,
): Promise<Result<RequestResult, RequestError>> {
  return inSpan("approval.request", { "northstar.approval.kind": input.kind }, async (span) => {
    const checked = RequestInput.safeParse(input);
    if (!checked.success) {
      const fields = [...new Set(checked.error.issues.map((i) => i.path.join(".")))];
      return err({ kind: "InvalidRequest", fields });
    }
    // RequestInput's actors describe producers; only this path sets Paul's, after the checks, and
    // only on an answer or his card (its parsed kind, not the caller's).
    if (byPaul && checked.data.kind !== "answer" && checked.data.kind !== "career_dna_publish") {
      return err({ kind: "InvalidRequest", fields: ["kind"] });
    }
    const parsed = byPaul ? { ...checked, data: { ...checked.data, actor: "user" } } : checked;
    if (parsed.data.facts !== null && (!allowFacts || parsed.data.kind !== "application_package")) {
      return err({ kind: "InvalidRequest", fields: ["facts"] });
    }
    // A reveal is filed, decided and used in one transaction by revealSealedSecret (NS-182,
    // ADR-0024), never through the queue: an agent must not be able to put one before Paul.
    if (parsed.data.kind === "vault_reveal") {
      return err({ kind: "InvalidRequest", fields: ["kind"] });
    }
    // Publishing the Career DNA card is filed only by Paul's own click, through requestCardPublish
    // (career-dna-publish-write.ts, ADR-0081 item 2), with its stored view: never by a producer.
    if (parsed.data.kind === "career_dna_publish" && !byPaul) {
      return err({ kind: "InvalidRequest", fields: ["kind"] });
    }
    try {
      return await requestOnce(
        db,
        span,
        input.candidateId,
        parsed.data,
        applicationId,
        eligible,
        resumeSha256,
      );
    } catch (error) {
      const code = pgCode(error);
      // A concurrent call committed first. With the same key (23505), or with the same key and
      // subject (the subject trigger fires before the key's unique check, 23P01), this call is
      // its replay; running again checks the key first and returns the first request, or
      // reports SubjectAlreadyRequested as a value when it was a different request.
      if (code === UNIQUE_VIOLATION || code === EXCLUSION_VIOLATION) {
        return requestOnce(
          db,
          span,
          input.candidateId,
          parsed.data,
          applicationId,
          eligible,
          resumeSha256,
        );
      }
      throw error;
    }
  });
}

async function requestOnce(
  db: Db,
  span: Span,
  candidateId: CandidateId,
  req: z.infer<typeof RequestInput>,
  applicationId: string | null,
  eligible: AutoKind | null,
  resumeSha256: string | null,
): Promise<Result<RequestResult, RequestError>> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(approvalRequest)
      .where(
        and(
          eq(approvalRequest.candidateId, candidateId),
          eq(approvalRequest.idempotencyKey, req.idempotencyKey),
        ),
      );
    if (existing) {
      // Facts are not compared: they describe the content, which the hash already pins.
      const same =
        existing.kind === req.kind &&
        existing.subject === req.subject &&
        existing.contentSha256 === req.contentSha256;
      if (!same) return err({ kind: "IdempotencyKeyReused" } as const);
      const decision = await liveDecision(tx, existing.id);
      return ok({ requestId: existing.id, outcome: null, decision, replayed: true });
    }

    // Same rule as the insert trigger, checked first so the usual case is a value, not a throw.
    const [open] = await tx
      .select({ id: approvalRequest.id })
      .from(approvalRequest)
      .where(
        and(
          eq(approvalRequest.candidateId, candidateId),
          eq(approvalRequest.subject, req.subject),
          notWithdrawn,
          sql`not exists (
            select 1 from ${approvalDecision} d
            where d.request_id = ${approvalRequest.id} and d.decision = 'rejected'
              and not exists (select 1 from ${approvalUndo} u where u.decision_id = d.id)
          )`,
        ),
      )
      .limit(1);
    if (open) return err({ kind: "SubjectAlreadyRequested" } as const);

    // requested_at is overwritten by the trigger from the database clock.
    const now = await gateNow(tx);
    const [row] = await tx
      .insert(approvalRequest)
      .values({
        candidateId,
        kind: req.kind,
        subject: req.subject,
        contentSha256: req.contentSha256,
        facts: req.facts,
        actor: req.actor,
        idempotencyKey: req.idempotencyKey,
        requestedAt: now,
      })
      .returning({ id: approvalRequest.id, requestedAt: approvalRequest.requestedAt });
    if (!row) throw new Error("approval_request insert returned no row");
    await appendEvent(tx, span, {
      candidateId,
      aggregate: `approval:${row.id}`,
      type: "approval.requested",
      actor: req.actor,
      reason: "Waiting for approval",
      payload: { kind: req.kind, subject: req.subject },
      idempotencyKey: `approval_request:${row.id}`,
      at: row.requestedAt,
    });

    // Plain code decides whether Paul may be skipped; no set means everything waits.
    const set = await currentPolicySet(tx, candidateId, span);
    // Only a rule with a daily limit needs today's count (NS-326); counted under the candidate's
    // row lock, so two filings at once can't both take the last place. Only a request a rule could
    // approve (a package, or one its write path found eligible, ADR-0043) takes the lock.
    // The rule kind that could approve this request: a package's own, or the one its write path
    // found it eligible for (ADR-0043). Only that kind's rules and approvals count.
    const ruleKind = req.kind === "application_package" ? "application_package" : eligible;
    const limited =
      ruleKind !== null &&
      (set?.rules ?? []).some((r) => r.kind === ruleKind && r.maxPerDay !== undefined);
    // A nudge and a recruiter reply are both email replies (ADR-0053): each kind's limit counts its
    // own rules' approvals by name. Other kinds count by request kind, as before.
    const countNames =
      eligible !== null && REQUEST_KIND_OF_AUTO[eligible] === "email_reply"
        ? kindRuleNames(set?.rules ?? [], eligible)
        : undefined;
    const approvedToday = limited
      ? await policyApprovalsToday(tx, candidateId, req.kind, countNames)
      : 0;
    // ADR-0053: a fixed-text kind is off while Paul has paused its switch, his own rule included.
    // Read here, in the filing transaction; a switch with no row is on.
    const defaultOn = eligible !== null && isDefaultOnKind(eligible) ? eligible : null;
    const kindPaused =
      defaultOn !== null &&
      !(await isSubsystemOn(
        tx as unknown as Db,
        candidateId,
        BUILT_IN_KIND_RULES[defaultOn].pauseSwitch,
      ));
    let outcome: PolicyOutcome = kindPaused
      ? { auto: false, why: "kind_paused" }
      : evaluatePolicies(req.kind, req.facts, set?.rules ?? [], approvedToday, eligible);
    // ADR-0053: with no rule of Paul's for the kind, its built-in rule may approve it, within its
    // own daily limit. A rule of his that reached its limit keeps the request waiting.
    let builtIn = false;
    if (defaultOn !== null && !outcome.auto && outcome.why === "no_policies") {
      outcome = evaluateBuiltInKind(
        defaultOn,
        await policyApprovalsToday(tx, candidateId, req.kind, countNames),
      );
      builtIn = outcome.auto;
    }
    // ADR-0050: when none of Paul's own rules took a package, the built-in "Your profile only"
    // rule may: every value is one he stored or approved, as the Gate derived it (`profileOnly`).
    // It is on unless he paused its switch, read here in the filing transaction.
    // A daily limit Paul set on his own rule binds it too: the built-in rule never sends past it.
    const paulsLimitReached =
      !outcome.auto &&
      Array.isArray(outcome.why) &&
      outcome.why.some((miss) => miss.failed.includes("daily_limit"));
    if (
      !outcome.auto &&
      !paulsLimitReached &&
      req.kind === "application_package" &&
      req.facts?.profileOnly === true &&
      (await isSubsystemOn(tx as unknown as Db, candidateId, PROFILE_SEND_SWITCH))
    ) {
      // ADR-0093: only on a site Paul switched on (no row is off), read in the same transaction
      // as the database's own check reads it.
      const site = req.facts.site ?? null;
      const siteOn =
        site !== null &&
        (await isSubsystemOn(tx as unknown as Db, candidateId, profileSiteSwitch(site)));
      // ADR-0095: the site's own daily limit, counted under the same candidate lock.
      const siteToday =
        siteOn && site !== null
          ? await policyApprovalsToday(tx, candidateId, req.kind, undefined, site)
          : 0;
      const profile = evaluateProfileRule(
        req.facts,
        await policyApprovalsToday(tx, candidateId, req.kind),
        siteOn ? [site] : [],
        siteToday,
      );
      if (profile.auto) {
        outcome = profile;
        builtIn = true;
      }
    }
    if (
      outcome.auto &&
      ((await declinedBefore(tx, candidateId, req.subject)) ||
        (applicationId !== null &&
          (await applicationDeclinedBefore(tx, candidateId, applicationId))))
    ) {
      outcome = { auto: false, why: "declined_before" };
    }
    // The checks run in order and the first that holds is the reason given; any one keeps it waiting.
    // A round of an application that was once offered "apply on the job site yourself" (#794):
    // Paul may already have applied there, so a rule never sends it again for him.
    if (
      outcome.auto &&
      applicationId !== null &&
      (await applicationOfferedByHand(tx, candidateId, applicationId))
    ) {
      outcome = { auto: false, why: "offered_by_hand" };
    }
    // A round of an application Paul sent back from a form's stop (NS-420): it may have gone
    // already, by Northstar's press or by his own hand on the site the card opened, so a rule
    // never sends it again; it waits for his own OK.
    if (
      outcome.auto &&
      applicationId !== null &&
      (await applicationSentBackByPaul(tx, candidateId, applicationId))
    ) {
      outcome = { auto: false, why: "sent_back_by_you" };
    }
    // A package whose resume Claude reworded (NS-187) waits for Paul (#794): the producer stops
    // rewording while a package rule is saved, but a version reworded before the rule was saved
    // can still be the newest one a round files (a form read retried for an hour, a crash resume,
    // a requeued round). The Gate reads it from storage here, never from the producer's word.
    if (
      outcome.auto &&
      applicationId !== null &&
      resumeSha256 !== null &&
      (await resumeIsReworded(tx, candidateId, applicationId, resumeSha256))
    ) {
      outcome = { auto: false, why: "reworded_resume" };
    }
    // A built-in rule lives in no policy set (migrations 0155 and 0158 allow only those names with
    // none).
    if (!outcome.auto || (!set && !builtIn)) {
      return ok({ requestId: row.id, outcome, decision: null, replayed: false });
    }
    const decision = await insertDecision(
      tx,
      span,
      {
        candidateId,
        requestId: row.id,
        decision: "approved",
        decidedBy: "policy",
        policySetId: builtIn ? null : (set?.id ?? null),
        ruleName: outcome.rule,
      },
      candidateId,
      "system",
    );
    return ok({ requestId: row.id, outcome, decision, replayed: false });
  });
}

// Replaces Paul's auto-approve rules with a new set. The old set stays for the audit trail. An
// empty set turns auto-approval off for new requests; an auto-approval still in its undo window
// stays (Paul can undo it).
export async function setApprovalPolicies(
  db: Db,
  input: { candidateId: CandidateId; rules: unknown },
): Promise<Result<{ policySetId: string; version: number }, InvalidPolicySet>> {
  return inSpan("approval.policies_set", {}, async (span) => {
    const parsed = parsePolicySet(input.rules);
    if (!parsed.ok) return parsed;
    return db.transaction(async (tx) => {
      // created_at is overwritten by the trigger from the database clock.
      const [row] = await tx
        .insert(approvalPolicySet)
        .values({ candidateId: input.candidateId, rules: parsed.value, createdAt: new Date(0) })
        .returning({
          id: approvalPolicySet.id,
          version: approvalPolicySet.version,
          createdAt: approvalPolicySet.createdAt,
        });
      if (!row) throw new Error("approval_policy_set insert returned no row");
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `approval_policy_set:${row.id}`,
        type: "approval.policies_set",
        actor: "user",
        reason:
          parsed.value.length === 0 ? "Auto-approval turned off" : "Auto-approve rules updated",
        payload: { rules: parsed.value.length, version: row.version },
        idempotencyKey: `approval_policy_set:${row.id}`,
        at: row.createdAt,
      });
      return ok({ policySetId: row.id, version: row.version });
    });
  });
}

// The rules in force, for showing Paul. An empty list when he never set any.
export async function readApprovalPolicies(
  db: Db,
  candidateId: CandidateId,
): Promise<PolicyRule[]> {
  return db.transaction(async (tx) => (await currentPolicySet(tx, candidateId))?.rules ?? []);
}

// One queue for everything waiting for Paul (APR-001): requests with no live decision, oldest
// first. Pass a kind to see only that kind.
export async function listPendingApprovals(
  db: Db,
  candidateId: CandidateId,
  kind?: ApprovalKind,
): Promise<PendingApproval[]> {
  const rows = await db
    .select({
      requestId: approvalRequest.id,
      kind: approvalRequest.kind,
      subject: approvalRequest.subject,
      requestedAt: approvalRequest.requestedAt,
      // An approval_edit row names this request as the new one: Paul edited the one it replaced.
      // The outer columns are written out with their table: in a select list Drizzle leaves the
      // table off, and inside the subquery a bare "id" would be approval_edit's own.
      edited: sql<boolean>`exists (
        select 1 from ${approvalEdit} e
        where e.request_id = "approval_request"."id"
          and e.candidate_id = "approval_request"."candidate_id"
      )`,
    })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        kind ? eq(approvalRequest.kind, kind) : undefined,
        // Reveals are decided as they are filed (ADR-0024); one never waits in the queue.
        sql`${approvalRequest.kind} <> 'vault_reveal'`,
        notWithdrawn,
        sql`not exists (
          select 1 from ${approvalDecision} d
          where d.request_id = ${approvalRequest.id}
            and not exists (select 1 from ${approvalUndo} u where u.decision_id = d.id)
        )`,
      ),
    )
    .orderBy(asc(approvalRequest.requestedAt), asc(approvalRequest.id));
  return rows.map((r) => ({ ...r, kind: r.kind as ApprovalKind, edited: r.edited === true }));
}

export type BatchOutcome = { requestId: string; result: Result<DecisionView, DecideError> };

// Paul approves or rejects one or many requests (APR-002, APPLY-005: "approve all" is the pending
// list's ids). Each request gets its own outcome and its own transaction, so one bad id never
// sinks the rest. A rejection needs a reason; it is stored, never put in an event or span.
export async function decideApprovals(
  db: Db,
  input: {
    candidateId: CandidateId;
    requestIds: readonly string[];
    decision: "approve" | "reject";
    reason?: string;
    // Supplied only by the server for packages requiring verified answer locks.
    batchRevisions?: ReadonlyMap<string, readonly string[]>;
  },
): Promise<Result<BatchOutcome[], ReasonRequired>> {
  const reason = input.reason?.trim() ?? "";
  if (input.decision === "reject" && reason.length === 0) {
    return err({ kind: "ReasonRequired" });
  }
  const outcomes: BatchOutcome[] = [];
  // The same id twice in one batch is decided once.
  const ids = [...new Set(input.requestIds)];
  for (const requestId of ids) {
    const result = await inSpan(
      "approval.decide",
      { "northstar.approval.decision": input.decision },
      (span) =>
        decideOne(
          db,
          span,
          input,
          requestId,
          reason,
          input.batchRevisions?.get(requestId),
          ids.length > 1,
        ),
    );
    outcomes.push({ requestId, result });
  }
  return ok(outcomes);
}

async function decideOne(
  db: Db,
  span: Span,
  input: { candidateId: CandidateId; decision: "approve" | "reject" },
  requestId: string,
  reason: string,
  revisions?: readonly string[],
  inBatch = false,
): Promise<Result<DecisionView, DecideError>> {
  if (!Uuid.safeParse(requestId).success) return err({ kind: "NotFound" });
  try {
    return await db.transaction(async (tx) => {
      // Lock the request so two deciders are serialized (the insert trigger locks it too).
      const [request] = await tx
        .select({ id: approvalRequest.id, kind: approvalRequest.kind })
        .from(approvalRequest)
        .where(
          and(
            eq(approvalRequest.id, requestId),
            eq(approvalRequest.candidateId, input.candidateId),
          ),
        )
        .for("update");
      // A reveal is never decided from the queue (ADR-0024): it isn't in it.
      if (!request || request.kind === "vault_reveal") return err({ kind: "NotFound" } as const);
      span.setAttribute("northstar.approval.kind", request.kind);
      // ADR-0081 item 2: a public card is decided only alone, after its own preview.
      if (inBatch && request.kind === "career_dna_publish") {
        return err({ kind: "NotAlone" } as const);
      }
      if (await isWithdrawn(tx, requestId)) return err({ kind: "Withdrawn" } as const);
      if (await liveDecision(tx, requestId)) return err({ kind: "AlreadyDecided" } as const);
      if (input.decision === "approve" && revisions) {
        // A later item in the same batch may have lost a lock in another tab.
        // Serialize with setAnswerLock and check the exact event revisions again.
        await tx.execute(
          sql`select 1 from candidate where id = ${input.candidateId} for no key update`,
        );
        const current = new Set(
          (await batchAnswers(tx, input.candidateId))
            .filter((a) => a.locked)
            .map((a) => a.revision),
        );
        if (!revisions.length || !revisions.every((id) => current.has(id)))
          return err({ kind: "AnswerLockChanged" } as const);
      }
      const view = await insertDecision(
        tx,
        span,
        {
          candidateId: input.candidateId,
          requestId,
          decision: input.decision === "approve" ? "approved" : "rejected",
          decidedBy: "user",
          reason: input.decision === "reject" ? reason : null,
        },
        input.candidateId,
        "user",
      );
      return ok(view);
    });
  } catch (error) {
    // The one-live-decision trigger refused a decision that raced in after our check.
    if (pgCode(error) === UNIQUE_VIOLATION) return err({ kind: "AlreadyDecided" });
    // The decision trigger refused it: only on a withdrawn request (its other check failures
    // apply to policy decisions only).
    if (pgCode(error) === CHECK_VIOLATION) return err({ kind: "Withdrawn" });
    throw error;
  }
}

// Paul takes a decision back inside its undo window; the request is pending again. The window is
// judged by the database clock, here and in the trigger.
export async function undoDecision(
  db: Db,
  input: { candidateId: CandidateId; decisionId: string },
): Promise<Result<{ requestId: string }, UndoError>> {
  return inSpan("approval.undo", {}, async (span) => {
    if (!Uuid.safeParse(input.decisionId).success) return err({ kind: "NotFound" });
    try {
      return await undoOnce(db, span, input);
    } catch (error) {
      const code = pgCode(error);
      // A concurrent undo of the same decision committed first.
      if (code === UNIQUE_VIOLATION) return err({ kind: "AlreadyUndone" });
      // The trigger refused it: the request was withdrawn in the meantime, or the window closed.
      if (code === CHECK_VIOLATION) {
        const withdrawn = await db.transaction((tx) => decisionWithdrawn(tx, input.decisionId));
        return err({ kind: withdrawn ? "Withdrawn" : "UndoWindowClosed" });
      }
      // A request for the same subject opened between our check and the insert.
      if (code === EXCLUSION_VIOLATION) return err({ kind: "SubjectReopened" });
      throw error;
    }
  });
}

async function undoOnce(
  db: Db,
  span: Span,
  input: { candidateId: CandidateId; decisionId: string },
): Promise<Result<{ requestId: string }, UndoError>> {
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({
        decision: approvalDecision,
        kind: approvalRequest.kind,
        subject: approvalRequest.subject,
      })
      .from(approvalDecision)
      .innerJoin(approvalRequest, eq(approvalRequest.id, approvalDecision.requestId))
      .where(
        and(
          eq(approvalDecision.id, input.decisionId),
          eq(approvalDecision.candidateId, input.candidateId),
        ),
      );
    if (!found) return err({ kind: "NotFound" } as const);
    const decision = found.decision;
    span.setAttribute("northstar.approval.kind", found.kind);
    // A withdrawn request is closed: its decision can't be taken back into the queue.
    if (await isWithdrawn(tx, decision.requestId)) return err({ kind: "Withdrawn" } as const);
    const [undone] = await tx
      .select({ id: approvalUndo.id })
      .from(approvalUndo)
      .where(eq(approvalUndo.decisionId, decision.id));
    if (undone) return err({ kind: "AlreadyUndone" } as const);
    const now = await gateNow(tx);
    if (now.getTime() >= decision.effectiveAt.getTime()) {
      return err({ kind: "UndoWindowClosed" } as const);
    }
    // Same rule as the undo trigger: undoing this would reopen its request while another request
    // for the subject is open (only possible after this decision rejected it).
    const [otherOpen] = await tx
      .select({ id: approvalRequest.id })
      .from(approvalRequest)
      .where(
        and(
          eq(approvalRequest.candidateId, input.candidateId),
          eq(approvalRequest.subject, found.subject),
          sql`${approvalRequest.id} <> ${decision.requestId}`,
          notWithdrawn,
          sql`not exists (
            select 1 from ${approvalDecision} d
            where d.request_id = ${approvalRequest.id} and d.decision = 'rejected'
              and not exists (select 1 from ${approvalUndo} u where u.decision_id = d.id)
          )`,
        ),
      )
      .limit(1);
    if (otherOpen) return err({ kind: "SubjectReopened" } as const);
    // undone_at is overwritten by the trigger from the database clock.
    const [row] = await tx
      .insert(approvalUndo)
      .values({ candidateId: input.candidateId, decisionId: decision.id, undoneAt: now })
      .returning({ id: approvalUndo.id, undoneAt: approvalUndo.undoneAt });
    if (!row) throw new Error("approval_undo insert returned no row");
    await appendEvent(tx, span, {
      candidateId: input.candidateId,
      aggregate: `approval:${decision.requestId}`,
      type: "approval.undone",
      actor: "user",
      reason: "Paul undid the decision; it is waiting again",
      payload: { decisionId: decision.id, undoId: row.id },
      idempotencyKey: `approval_undo:${row.id}`,
      at: row.undoneAt,
    });
    return ok({ requestId: decision.requestId });
  });
}

export type VerifiedApproval = {
  decisionId: string;
  requestId: string;
  decidedBy: "user" | "policy";
  // The rule that decided it (null for Paul's own decision). A gateway that sends only under one
  // named rule reads it here (ADR-0050); a caller that leaves it out reads as no rule.
  ruleName?: string | null;
  effectiveAt: Date;
};

// What every gateway calls at the moment it acts (ADR-0002 item 3, APR-004). The id is the
// approvalId or policyDecisionId the caller was handed; it is looked up here, never trusted. Only
// a live approval of this exact kind, subject and content (the SHA-256 of what the gateway is
// about to send), past its undo window by the database clock, passes. Fails closed: anything else
// is a named refusal. It can be called any number of times, so a gateway's idempotency key must
// come from the decision id: one approval, one send.
export async function verifyApproval(
  db: Db,
  input: {
    candidateId: CandidateId;
    decisionId: string;
    kind: ApprovalKind;
    subject: string;
    contentSha256: string;
  },
): Promise<Result<VerifiedApproval, VerifyError>> {
  return inSpan("approval.verify", { "northstar.approval.kind": input.kind }, async () => {
    if (!Uuid.safeParse(input.decisionId).success) return err({ kind: "NotFound" });
    return db.transaction(async (tx) => {
      // Lock the decision row: an undo locks it too (migration 0016), so an undo committing at the
      // edge of the window and this check never overlap. Whichever comes first, the other sees it.
      await tx
        .select({ id: approvalDecision.id })
        .from(approvalDecision)
        .where(
          and(
            eq(approvalDecision.id, input.decisionId),
            eq(approvalDecision.candidateId, input.candidateId),
          ),
        )
        .for("update");
      const [row] = await tx
        .select({
          decision: approvalDecision,
          kind: approvalRequest.kind,
          subject: approvalRequest.subject,
          contentSha256: approvalRequest.contentSha256,
          undoId: approvalUndo.id,
          // Judged by the database clock, the same one that stamped effective_at.
          effective: sql<boolean>`${approvalDecision.effectiveAt} <= northstar_gate_now()`,
        })
        .from(approvalDecision)
        .innerJoin(approvalRequest, eq(approvalRequest.id, approvalDecision.requestId))
        .leftJoin(approvalUndo, eq(approvalUndo.decisionId, approvalDecision.id))
        .where(
          and(
            eq(approvalDecision.id, input.decisionId),
            eq(approvalDecision.candidateId, input.candidateId),
          ),
        );
      if (!row) return err({ kind: "NotFound" });
      if (row.kind !== input.kind || row.subject !== input.subject) {
        return err({ kind: "SubjectMismatch" });
      }
      // Withdrawn first: a closed request refuses whatever content is offered.
      if (await isWithdrawn(tx, row.decision.requestId)) return err({ kind: "Withdrawn" });
      if (row.contentSha256 !== input.contentSha256) return err({ kind: "ContentChanged" });
      if (row.undoId !== null) return err({ kind: "Undone" });
      if (row.decision.decision !== "approved") return err({ kind: "Rejected" });
      if (row.effective !== true) {
        return err({ kind: "UndoWindowOpen", effectiveAt: row.decision.effectiveAt });
      }
      return ok({
        decisionId: row.decision.id,
        requestId: row.decision.requestId,
        decidedBy: row.decision.decidedBy as VerifiedApproval["decidedBy"],
        ruleName: row.decision.ruleName,
        effectiveAt: row.decision.effectiveAt,
      });
    });
  });
}

// The request a decision belongs to (NS-211), read-only. A gateway holds only the decision id it
// was handed; when verifyApproval refuses with ContentChanged, this gives it the request id
// withdrawApproval needs. Scoped by candidate: another candidate's decision is NotFound. It
// proves nothing about the approval: withdrawApproval re-checks everything itself.
export async function requestOfDecision(
  db: Db,
  input: { candidateId: CandidateId; decisionId: string },
): Promise<Result<{ requestId: string }, NotFound>> {
  return inSpan("approval.request_of", {}, async () => {
    if (!Uuid.safeParse(input.decisionId).success) return err({ kind: "NotFound" });
    const [row] = await db
      .select({ requestId: approvalDecision.requestId })
      .from(approvalDecision)
      .where(
        and(
          eq(approvalDecision.id, input.decisionId),
          eq(approvalDecision.candidateId, input.candidateId),
        ),
      );
    return row ? ok({ requestId: row.requestId }) : err({ kind: "NotFound" });
  });
}

// The Postgres error code (SQLSTATE) of a failed query; Drizzle wraps driver errors in a cause.
function pgCode(error: unknown): string | null {
  const own = (error as { code?: unknown }).code;
  const cause = (error as { cause?: { code?: unknown } }).cause?.code;
  const code = typeof own === "string" ? own : cause;
  return typeof code === "string" ? code : null;
}

export type WithdrawInput =
  | { candidateId: CandidateId; requestId: string; by: "user" }
  // A gateway proves the content changed: the SHA-256 of what it now holds must differ from the
  // approved content. It never asserts it.
  | { candidateId: CandidateId; requestId: string; by: "gateway"; newContentSha256: string }
  // The job's posting closed, so the application can never go out (NS-239). Only an
  // application_package request, and never Paul's withdrawal for the policy rule.
  | {
      candidateId: CandidateId;
      requestId: string;
      by: "system";
      cancelledInterview?: boolean;
      // NS-538 slice 4c-3: an outreach follow-up whose company answered (migration 0194's guard
      // checks the company's own email is linked).
      companyReplied?: boolean;
    };

// Why each withdrawer closes a request: the only reason the database pairs with it.
const WITHDRAW_REASON = {
  user: "paul",
  gateway: "content_changed",
  system: "posting_closed",
} as const;
const WITHDRAW_SENTENCE = {
  user: "Paul withdrew it; it can be asked for again",
  gateway: "Withdrawn because the approved content changed; it can be asked for again",
  system: "Closed because the job's posting closed",
} as const;

export type WithdrawResult = { withdrawalId: string; requestId: string; decisionId: string | null };

// Closes a request (NS-140, APR-004): Paul withdraws a pending or approved request, a gateway
// withdraws an approval whose content changed for good, or (NS-239) the system closes an
// application package's request because the job's posting closed. A withdrawn request is neither pending nor
// approved: verifyApproval refuses it, it leaves the queue, and its subject may be requested
// again (after Paul's withdrawal, that request always waits for him). The trigger (migration
// 0037) takes the same locks an undo does, so a withdrawal and a gateway's check never overlap.
export async function withdrawApproval(
  db: Db,
  input: WithdrawInput,
): Promise<Result<WithdrawResult, WithdrawError>> {
  return inSpan(
    "approval.withdraw",
    { "northstar.approval.withdrawn_by": input.by },
    async (span) => {
      if (!Uuid.safeParse(input.requestId).success) return err({ kind: "NotFound" });
      if (input.by === "gateway" && !Sha256.safeParse(input.newContentSha256).success) {
        return err({ kind: "NotFound" });
      }
      try {
        return await withdrawOnce(db, span, input);
      } catch (error) {
        const code = pgCode(error);
        // A concurrent withdrawal of the same request committed first.
        if (code === UNIQUE_VIOLATION) return err({ kind: "AlreadyClosed" });
        // The trigger refused it: rejected (closed) in the meantime, or no longer an approval.
        if (code === CHECK_VIOLATION) {
          // A system withdrawal the trigger refuses is of the wrong kind (the code checks first).
          if (input.by === "system") return err({ kind: "NotFound" });
          return err({ kind: input.by === "gateway" ? "NotApproved" : "AlreadyClosed" });
        }
        throw error;
      }
    },
  );
}

async function withdrawOnce(
  db: Db,
  span: Span,
  input: WithdrawInput,
  // Set by editRequest (NS-203): Paul withdrew it because he edited it, which the feed says.
  edited = false,
): Promise<Result<WithdrawResult, WithdrawError>> {
  return db.transaction(async (tx) => {
    const [request] = await tx
      .select({
        id: approvalRequest.id,
        kind: approvalRequest.kind,
        contentSha256: approvalRequest.contentSha256,
      })
      .from(approvalRequest)
      .where(
        and(
          eq(approvalRequest.id, input.requestId),
          eq(approvalRequest.candidateId, input.candidateId),
        ),
      );
    // A reveal (ADR-0024) is approved and used in one transaction and is never in the queue:
    // there is nothing to withdraw, for anyone (NS-246; migration 0095 refuses it too).
    if (!request || request.kind === "vault_reveal") return err({ kind: "NotFound" } as const);
    span.setAttribute("northstar.approval.kind", request.kind);
    // Only an application can have a posting that closed (the trigger refuses it too).
    if (
      input.by === "system" &&
      request.kind !==
        (input.cancelledInterview
          ? "prep_plan"
          : input.companyReplied
            ? "outreach"
            : "application_package")
    ) {
      return err({ kind: "NotFound" } as const);
    }
    if (await isWithdrawn(tx, request.id)) return err({ kind: "AlreadyClosed" } as const);
    const live = await liveDecision(tx, request.id);
    if (live?.decision === "rejected") return err({ kind: "AlreadyClosed" } as const);
    if (input.by === "gateway") {
      if (live?.decision !== "approved") return err({ kind: "NotApproved" } as const);
      // Inside the undo window the approval is still Paul's to undo; a gateway meets changed
      // content only when it acts, after the window (the trigger checks this too).
      if ((await gateNow(tx)).getTime() < live.effectiveAt.getTime()) {
        return err({ kind: "UndoWindowOpen", effectiveAt: live.effectiveAt } as const);
      }
      if (input.newContentSha256 === request.contentSha256) {
        return err({ kind: "ContentUnchanged" } as const);
      }
    }
    // withdrawn_at is overwritten by the trigger from the database clock.
    const now = await gateNow(tx);
    const [row] = await tx
      .insert(approvalWithdrawal)
      .values({
        candidateId: input.candidateId,
        requestId: request.id,
        withdrawnBy: input.by,
        reason:
          input.by === "system" && input.cancelledInterview
            ? "interview_cancelled"
            : input.by === "system" && input.companyReplied
              ? "company_replied"
              : WITHDRAW_REASON[input.by],
        withdrawnAt: now,
      })
      .returning({ id: approvalWithdrawal.id, withdrawnAt: approvalWithdrawal.withdrawnAt });
    if (!row) throw new Error("approval_withdrawal insert returned no row");
    // Read again now the trigger holds the locks: a decision that committed after the first read
    // (Paul approving while he withdraws) is the one this withdrawal closed.
    const closed = await liveDecision(tx, request.id);
    await appendEvent(tx, span, {
      candidateId: input.candidateId,
      aggregate: `approval:${request.id}`,
      type: "approval.withdrawn",
      actor: input.by === "user" ? "user" : "system",
      reason:
        input.by === "system" && input.cancelledInterview
          ? "The interview was cancelled"
          : input.by === "system" && input.companyReplied
            ? "The company wrote back, so the follow-up wasn't needed"
            : WITHDRAW_SENTENCE[input.by],
      // Ids and codes only: never content or its hashes.
      payload: {
        withdrawalId: row.id,
        decisionId: closed?.decisionId ?? null,
        withdrawnBy: input.by,
        // The reason the row holds, so the feed words each system closure as itself.
        reason:
          input.by === "system" && input.cancelledInterview
            ? "interview_cancelled"
            : input.by === "system" && input.companyReplied
              ? "company_replied"
              : WITHDRAW_REASON[input.by],
        ...(edited ? { edited: true } : {}),
      },
      idempotencyKey: `approval_withdrawal:${row.id}`,
      at: row.withdrawnAt,
    });
    return ok({
      withdrawalId: row.id,
      requestId: request.id,
      decisionId: live?.decisionId ?? null,
    });
  });
}

// The kinds editRequest accepts (NS-203). The approval_edit trigger names the same list. A reply
// is edited with no facts (editReplyDraft); a package only with the facts the Gate derived for the
// edited package (editPackage, slice 4), so no other caller can edit one.
const EDITABLE_KINDS = new Set<string>(["email_reply", "application_package"]);

type EditInput = {
  candidateId: CandidateId;
  requestId: string;
  newContentSha256: string;
  // Only editPackage passes these (NS-203 slice 4): the edited package's facts, derived from
  // storage with no bank claims, so every field counts as `new`.
  packageFacts?: PackageFacts;
};

export type EditResult = { requestId: string; previousRequestId: string; replayed: boolean };

// Rolls an edit's transaction back with a value: thrown inside it, caught outside it.
class EditRollback extends Error {
  constructor(readonly error: EditError) {
    super("approval edit rolled back");
  }
}

// Paul edits a waiting request (NS-203, APR-002). An edit is a new request (ADR-0017: one
// request is one send), so in one transaction the old request is withdrawn by Paul, a new one
// with the same kind and subject pins the edited content, and approval_edit links the two. Only
// a pending request of an allowlisted kind (a reply, or a package with its facts derived again)
// can be edited; a reveal never waits in the queue. Not exported from the package: editReplyDraft
// and editPackage are its only callers and store the edited content in the same transaction.
// Repeating a committed edit returns its new request.
export async function editRequest(
  db: Db,
  input: EditInput,
): Promise<Result<EditResult, EditError>> {
  return inSpan("approval.edit", {}, async (span) => {
    if (!Uuid.safeParse(input.requestId).success) return err({ kind: "NotFound" });
    if (!Sha256.safeParse(input.newContentSha256).success) {
      return err({ kind: "InvalidRequest", fields: ["newContentSha256"] });
    }
    try {
      return await db.transaction((tx) => editOnce(tx, span, input));
    } catch (error) {
      if (error instanceof EditRollback) return err(error.error);
      const code = pgCode(error);
      // A concurrent edit, withdrawal or decision of the same request committed first. The
      // approval_edit trigger's own refusals use another code (23000), so a broken link throws.
      if (code === UNIQUE_VIOLATION || code === CHECK_VIOLATION || code === EXCLUSION_VIOLATION) {
        span.setAttribute("northstar.approval.edit_refused_code", code);
        return err({ kind: "NotPending" });
      }
      throw error;
    }
  });
}

async function editOnce(
  tx: Tx,
  span: Span,
  input: EditInput,
): Promise<Result<EditResult, EditError>> {
  const scoped = tx as unknown as Db;
  const [request] = await tx
    .select()
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.id, input.requestId),
        eq(approvalRequest.candidateId, input.candidateId),
      ),
    );
  if (!request) return err({ kind: "NotFound" });
  span.setAttribute("northstar.approval.kind", request.kind);
  // An allowlist: a kind is editable only once it has its own edit path that stores the edited
  // content behind the new request (today reply drafts, editReplyDraft). Any other kind could
  // otherwise get a new hash with nothing behind it, recorded as Paul's.
  if (!EDITABLE_KINDS.has(request.kind)) return err({ kind: "NotEditable" });
  // A package edit carries the facts derived for the edited package, and only a package edit
  // does: a package filed again without them would have no facts, and a reply has none.
  if ((request.kind === "application_package") !== (input.packageFacts !== undefined)) {
    return err({ kind: "NotEditable" });
  }
  // A retried edit that already committed: the same edited content returns its new request.
  const [done] = await tx
    .select({ requestId: approvalEdit.requestId, sha: approvalRequest.contentSha256 })
    .from(approvalEdit)
    .innerJoin(approvalRequest, eq(approvalRequest.id, approvalEdit.requestId))
    .where(eq(approvalEdit.previousRequestId, request.id));
  if (done) {
    if (done.sha !== input.newContentSha256) return err({ kind: "NotPending" });
    return ok({ requestId: done.requestId, previousRequestId: request.id, replayed: true });
  }
  if ((await isWithdrawn(tx, request.id)) || (await liveDecision(tx, request.id)) !== null) {
    return err({ kind: "NotPending" });
  }
  if (input.newContentSha256 === request.contentSha256) return err({ kind: "ContentUnchanged" });

  const withdrawn = await withdrawOnce(
    scoped,
    span,
    { candidateId: input.candidateId, requestId: request.id, by: "user" },
    true,
  );
  if (!withdrawn.ok) throw new EditRollback({ kind: "NotPending" });
  // The withdrawal's trigger now holds the request's locks: a decision that committed after the
  // first read means Paul decided while editing, so nothing of the edit stays.
  if ((await liveDecision(tx, request.id)) !== null) {
    throw new EditRollback({ kind: "NotPending" });
  }
  // The same kind and subject, so the edit replaces exactly what the old request would have let
  // out. A reply has no facts; a package has the facts derived for it, in which every answer is
  // `new`, so no policy can approve it, and one that did would roll the edit back below.
  const filed = await requestOnce(
    scoped,
    span,
    input.candidateId,
    {
      kind: request.kind as ApprovalKind,
      subject: request.subject,
      contentSha256: input.newContentSha256,
      facts: input.packageFacts ?? null,
      // Paul's own edit: deliberately outside RequestInput's agent/system actors, which describe
      // producers. Only this path files a request as `user`.
      actor: "user",
      idempotencyKey: `edit:${request.id}`,
    },
    // Same subject, which Paul just withdrew, so declinedBefore already keeps it waiting.
    null,
    // Paul's own edit is never eligible for an ADR-0043 rule: it waits for him.
    null,
    // No resume check: an edit never takes a rule (any decision rolls it back above).
    null,
  );
  if (!filed.ok || filed.value.decision !== null) throw new EditRollback({ kind: "NotPending" });
  // edited_at is overwritten by the trigger from the database clock.
  await tx.insert(approvalEdit).values({
    candidateId: input.candidateId,
    previousRequestId: request.id,
    requestId: filed.value.requestId,
    editedAt: await gateNow(tx),
  });
  return ok({ requestId: filed.value.requestId, previousRequestId: request.id, replayed: false });
}

// Files and approves one `vault_reveal` for Paul inside the caller's transaction (NS-182,
// ADR-0024). Only revealSealedSecret (vault-write.ts) calls it, after his fresh passkey check in
// the API; it is not exported from the package. The request names the tenant by its content hash
// and is filed by `system`; the decision is Paul's and takes effect at once (migration 0057).
export async function approveRevealWithin(
  tx: Tx,
  span: Span,
  candidateId: CandidateId,
  tenantKey: string,
): Promise<string> {
  const id = randomUUID();
  const now = await gateNow(tx);
  const [row] = await tx
    .insert(approvalRequest)
    .values({
      candidateId,
      kind: "vault_reveal",
      subject: `vault_reveal:${id}`,
      contentSha256: revealContentSha256(tenantKey),
      facts: null,
      actor: "system",
      idempotencyKey: `vault_reveal:${id}`,
      requestedAt: now,
    })
    .returning({ id: approvalRequest.id, requestedAt: approvalRequest.requestedAt });
  if (!row) throw new Error("approval_request insert returned no row");
  await appendEvent(tx, span, {
    candidateId,
    aggregate: `approval:${row.id}`,
    type: "approval.requested",
    actor: "system",
    reason: "Paul asked to see a password",
    payload: { kind: "vault_reveal", subject: `vault_reveal:${id}` },
    idempotencyKey: `approval_request:${row.id}`,
    at: row.requestedAt,
  });
  const view = await insertDecision(
    tx,
    span,
    { candidateId, requestId: row.id, decision: "approved", decidedBy: "user", reason: null },
    candidateId,
    "user",
  );
  return view.decisionId;
}
