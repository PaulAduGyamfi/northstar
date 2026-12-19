import type { Db } from "@northstar/db";
import {
  countUngradedRecruiterMail,
  dbWindowStore,
  fileReplyDraft,
  PREFERENCE_DEFAULTS,
  type PreferenceValues,
  readDeadLetterKeys,
  readLinkCandidates,
  readLinkedThreads,
  readMailCursor,
  readNudgeCandidates,
  readPreferences,
  readRecordedMessageIds,
  readRecruiterWeightsVersion,
  readReplyCandidates,
  readTags,
  readUnclassifiedMail,
  readUngradedRecruiterMail,
  recordDeadLetter,
  recordMailClassification,
  recordMailLink,
  recordRecruiterGrade,
  saveMailCursor,
  stopOutreachFollowUps,
  suggestCompanyDomain,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { GmailAccess } from "@northstar/inbox";
import {
  classifyLinkedMail,
  createGmailClient,
  extractRecruiterFacts,
  isJobMail,
  type LinkStepDeps,
  linkNewMessage,
  mailClassifyRoute,
  pollFromCursor,
  tagFromDeliveredTo,
} from "@northstar/inbox";
import type { CallGuard, LlmGateway } from "@northstar/llm";
import { gradeRecruiterMessage } from "@northstar/sources";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import type { InboxSteps } from "./config.js";
import { runGrading, withWeights } from "./grade.js";
import { type InboxRunReport, runInbox, stopName } from "./inbox.js";
import { importAlerts } from "./linkedin-alerts.js";
import { runNudges } from "./nudge.js";
import { runReplies } from "./reply.js";
import { runStatusMoves } from "./status.js";
import { dbStatusDeps } from "./status-db.js";

// One run of `funnel inbox`'s steps (NS-238 item 1, NS-320 slice 3): link new job mail from the
// stored cursor, classify, then grade, file replies and nudges when Paul turned them on. Given a
// Gmail token by its caller: `funnel inbox` asks for consent each run (ADR-0014), and the worker
// uses the stored read-only grant (ADR-0040). Nothing here asks for consent or holds a token
// longer than the run.

// How far back the very first run reads, before a cursor is stored.
export const FIRST_RUN_DAYS = 7;

export type InboxRunDeps = {
  db: Db;
  candidateId: CandidateId;
  // The stored kill switches and breakers: the gmail and anthropic breakers, agent:* switches.
  guard: CallGuard;
  // The Claude gateway behind the guard and the spend cap; null with no Claude key (NS-374 item
  // 38): linking, rule-sorted mail, status moves and nudges still run, model sorting and grading
  // wait for a key.
  gateway: (() => LlmGateway) | null;
  access: GmailAccess;
  steps: InboxSteps;
  linkedinAlerts?: boolean;
};

export async function runInboxWith(deps: InboxRunDeps) {
  const { db, candidateId, guard, gateway, access } = deps;
  const llm = gateway === null ? null : gateway();
  // Grading reads each recruiter email with the model: nothing to grade without one.
  const config = { recruiterExtract: deps.steps.recruiterExtract && llm !== null };
  const repliesOn = deps.steps.recruiterReplies;
  const nudgesOn = deps.steps.followUpNudges;
  // Every Gmail read goes through the stored `gmail` breaker.
  const gmail = createGmailClient({
    access,
    fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    random: Math.random,
    guard,
  });
  const route = mailClassifyRoute();
  const windows = dbWindowStore(db, candidateId);
  // INB-002's pre-filter also passes mail from the company domains Paul entered (NS-252).
  const candidates = await readLinkCandidates(db, candidateId);
  const knownDomains = new Set(candidates.flatMap((c) => c.companyDomains ?? []));
  const mailbox = await gmail.profileAddress();
  // The link step's ports, shared by the poll and the relink of retried messages.
  const step: LinkStepDeps = {
    mailbox,
    openWindows: () => windows.openWindows(),
    readTags: () => readTags(db, candidateId),
    readCandidates: () => readLinkCandidates(db, candidateId),
    readLinkedThreads: () => readLinkedThreads(db, candidateId),
    record: (input) =>
      recordMailLink(db, {
        candidateId,
        ...input,
        decision: input.decision,
      }),
    // A domain Gmail vouched for on mail its tag linked, offered for Paul's Yes (NS-404).
    suggest: (input) => suggestCompanyDomain(db, { candidateId, ...input }),
  };
  const letter = async (
    kind: "mail.poll" | "mail.classify" | "mail.grade" | "mail.reply" | "mail.nudge",
    input: {
      subject: string;
      reasonCode: string;
      attempts: number;
      key: string;
    },
  ) => {
    const saved = await recordDeadLetter(db, {
      candidateId,
      kind,
      subject: input.subject,
      reasonCode: input.reasonCode,
      attempts: input.attempts,
      idempotencyKey: input.key,
    });
    // A letter that can't be stored stops the run: a silent drop would hide the message.
    if (!saved.ok) throw new Error(`dead letter refused: ${saved.error.field}`);
  };
  const report: InboxRunReport = await runInbox({
    poll: (skip) =>
      pollFromCursor(
        {
          ...step,
          gmail,
          now: () => new Date(),
          knownDomains,
          cursor: {
            read: () => readMailCursor(db, candidateId),
            save: (c) => saveMailCursor(db, { candidateId, ...c }),
          },
        },
        // The very first run reads the last 7 days; the backfill covers before that.
        { firstSince: new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000), skip },
      ),
    relink: async (gmailMessageId) => {
      const headers = await gmail.getHeaders(gmailMessageId);
      const tag = tagFromDeliveredTo(headers.deliveredTo);
      const tags = new Set((await step.readTags()).map((t) => t.tag));
      // The poll's own rule (INB-002 or a known tag): anything else isn't linked or queued.
      if (isJobMail(headers, knownDomains) || (tag.kind === "tag" && tags.has(tag.tag))) {
        await linkNewMessage(step, headers);
      }
    },
    recorded: (gmailMessageIds) => readRecordedMessageIds(db, candidateId, gmailMessageIds),
    pollLetters: () => readDeadLetterKeys(db, candidateId, "mail.poll"),
    classifyLetters: () => readDeadLetterKeys(db, candidateId, "mail.classify"),
    recordPollLetter: (key, attempts) =>
      letter("mail.poll", {
        // The message has no row yet: the letter is the candidate's.
        subject: `candidate:${candidateId}`,
        // Gmail's own failures never letter (NOT_THE_MESSAGE): this is the step's.
        reasonCode: "step_failed",
        attempts,
        key,
      }),
    recordClassifyLetter: (m, reason, key) =>
      letter("mail.classify", {
        subject: `mail_link:${m.mailLinkId}`,
        reasonCode: reason,
        attempts: 1,
        key,
      }),
    unclassified: (limit) => readUnclassifiedMail(db, candidateId, limit),
    readFull: (gmailMessageId) => gmail.getFull(gmailMessageId),
    classify: (mail) => classifyLinkedMail({ gateway: llm, route }, mail),
    modelAvailable: llm !== null,
    recordClassification: (gmailMessageId, result) =>
      recordMailClassification(db, { candidateId, gmailMessageId, result }),
    // Verification mail left alone (NS-271): the fixed outcome only, never the code.
    recordSkipped: (gmailMessageId) =>
      recordMailClassification(db, {
        candidateId,
        gmailMessageId,
        result: { outcome: "skipped", reason: "verification" },
      }),
    ungradedRecruiterMail: () => countUngradedRecruiterMail(db, candidateId),
    // A verified email moves the status by itself; anything else waits for Paul (NS-321).
    statusMoves: () =>
      runStatusMoves(
        dbStatusDeps(db, candidateId, undefined, gmail, {
          gmail,
          step,
          before: new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000),
        }),
      ),
    grading: () => {
      // Paul's current search preferences, read once a run (the defaults before he sets any).
      let prefs: Promise<PreferenceValues> | undefined;
      // The newest learned weights and their version, also read once a run (NS-238 item 3).
      let weights: ReturnType<typeof readRecruiterWeightsVersion> | undefined;
      return runGrading({
        enabled: config.recruiterExtract,
        gradeLetters: () => readDeadLetterKeys(db, candidateId, "mail.grade"),
        ungraded: (limit) => readUngradedRecruiterMail(db, candidateId, limit),
        readFull: (gmailMessageId) => gmail.getFull(gmailMessageId),
        // The route behind its switch, the anthropic breaker and the spend cap.
        extract: (body) => {
          // Never reached: grading is off without a model.
          if (llm === null) throw new Error("NoClaudeKey");
          return extractRecruiterFacts({ gateway: llm, enabled: true }, body);
        },
        grade: async (facts, body) => {
          prefs ??= readPreferences(db, candidateId).then((p) => p ?? PREFERENCE_DEFAULTS);
          weights ??= readRecruiterWeightsVersion(db, candidateId);
          const p = await prefs;
          // The grader's own (learning compares Paul's letter with it), and with his learned
          // weights beside it when any exist: what the Inbox shows. Caps still apply.
          return withWeights((w) => gradeRecruiterMessage(facts, p, body, w), await weights);
        },
        record: (gmailMessageId, g) =>
          recordRecruiterGrade(db, {
            candidateId,
            gmailMessageId,
            // Field by field: the grade input is strict.
            grade: {
              grade: g.grade,
              points: g.points,
              reasons: g.reasons,
              confidence: g.confidence,
            },
            ...(g.weighted ? { weighted: g.weighted } : {}),
          }),
        recordGradeLetter: (m, reason, key) =>
          letter("mail.grade", {
            subject: `mail_link:${m.mailLinkId}`,
            reasonCode: reason,
            attempts: 1,
            key,
          }),
      });
    },
    // Reply drafts by grade: filed with the Gate for Paul's approval, never sent (REC-002).
    replies: async () => {
      // Loaded only when the step is on: the profile package is large, and other commands
      // never need it.
      // Off, runReplies returns before building anything, so the stand-in is never called.
      const build = repliesOn
        ? (await import("@northstar/profile")).recruiterReplyPackage
        : () => ({ ok: false as const, error: { kind: "ArchiveSuggested" as const } });
      return runReplies({
        enabled: repliesOn,
        now: () => new Date(),
        replyLetters: () => readDeadLetterKeys(db, candidateId, "mail.reply"),
        candidates: (since, limit) => readReplyCandidates(db, candidateId, { since, limit }),
        // Headers only, through the same `gmail` breaker; never a body.
        threadMessageIds: (threadId) => gmail.threadMessageIds(threadId),
        getHeaders: (gmailMessageId) => gmail.getHeaders(gmailMessageId),
        getReplyHeaders: (gmailMessageId) => gmail.getReplyHeaders(gmailMessageId),
        build: (input) => build(input),
        file: (reply) => fileReplyDraft(db, { candidateId, reply }),
        recordReplyLetter: (m, reason, key) =>
          letter("mail.reply", {
            subject: `mail_link:${m.mailLinkId}`,
            reasonCode: reason,
            attempts: 1,
            key,
          }),
      });
    },
    nudges: async () => {
      // Loaded only when the step is on, as for the replies; off, runNudges returns before
      // building anything, so the stand-in is never called.
      const build = nudgesOn
        ? (await import("@northstar/profile")).nudgePackage
        : () => ({ ok: false as const, error: { kind: "InvalidReply" as const } });
      return runNudges({
        enabled: nudgesOn,
        now: () => new Date(),
        nudgeLetters: () => readDeadLetterKeys(db, candidateId, "mail.nudge"),
        candidates: () => readNudgeCandidates(db, candidateId),
        // Headers only, through the same `gmail` breaker; never a body.
        threadMessageIds: (threadId) => gmail.threadMessageIds(threadId),
        getHeaders: (gmailMessageId) => gmail.getHeaders(gmailMessageId),
        getReplyHeaders: (gmailMessageId) => gmail.getReplyHeaders(gmailMessageId),
        build: (input) => {
          const built = build(input);
          // By kind only: the package goes on to the filing port.
          return built.ok
            ? built
            : {
                ok: false as const,
                error: {
                  kind:
                    built.error.kind === "NoReplyAddress"
                      ? ("NoReplyAddress" as const)
                      : ("InvalidReply" as const),
                },
              };
        },
        file: (nudge) => fileReplyDraft(db, { candidateId, reply: nudge }),
        recordNudgeLetter: (due, reason, key) =>
          letter("mail.nudge", {
            subject: `application:${due.applicationId}`,
            reasonCode: reason,
            attempts: 1,
            key,
          }),
      });
    },
  });
  // NS-538 slice 4c-3 (OUT-006): after linking, close every open outreach follow-up whose company
  // wrote back from its own domain. Every pass that gets this far, whatever this one linked, so a
  // reply linked by an earlier pass whose stop failed (or that threw first) is still caught.
  await withFollowUpStop(report, () => stopOutreachFollowUps(db, candidateId));
  // Keep alert failures independent of the ordinary inbox cursor and classification.
  if (deps.linkedinAlerts) {
    try {
      if (await guard.isOn("source:feed"))
        await importAlerts(db, candidateId, gmail, mailbox, new Date());
    } catch (error) {
      report.alertsStoppedBy = stopName(error);
    }
  }
  return report;
}

// Runs the outreach follow-up stop in its own span: a count only, never a person, company or
// address. Its failure is its own line (the error's name), never the inbox pass's.
export async function stopFollowUpsStep(stop: () => Promise<number>): Promise<string | null> {
  return trace
    .getTracer("@northstar/funnel")
    .startActiveSpan("outreach.follow_up_stop", async (span) => {
      try {
        span.setAttribute("northstar.outreach.follow_ups_stopped", await stop());
        return null;
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        return stopName(error);
      } finally {
        span.end();
      }
    });
}

// Runs the stop on a finished inbox run and copies a failure into its report (`outreachStoppedBy`,
// read by the worker's `inboxStops` as the `outreach` step). runInboxWith's one use of it.
export async function withFollowUpStop(
  report: InboxRunReport,
  stop: () => Promise<number>,
): Promise<InboxRunReport> {
  const stopped = await stopFollowUpsStep(stop);
  if (stopped !== null) report.outreachStoppedBy = stopped;
  return report;
}
