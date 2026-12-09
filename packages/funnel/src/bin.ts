import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  acquireCall,
  connectDb,
  dbCalendarLedger,
  dbMailLedger,
  dbSpendMeter,
  isSubsystemOn,
  knownGmailIds,
  latestFactsCheck,
  listInterviews,
  loadDbConfig,
  proposeInterviewPrep,
  readApprovedPrepPlans,
  readApprovedReplies,
  readDeadLetterKeys,
  readFeatureSettings,
  readFunnelMessages,
  readManualRows,
  readPrepPlan,
  readPrepProposal,
  readReplyDraft,
  recordCallOutcome,
  recordDeadLetter,
  recordFunnelEvent,
  requestPrepPlanApproval,
  resolveReview,
  saveFunnelMessages,
  setManualRows,
  soleCandidate,
  verifyApproval,
  withdrawApproval,
} from "@northstar/db";
import {
  authorizeCalendar,
  authorizeGmail,
  createCalendarClient,
  createGmailClient,
  googleTokenEndpoint,
  loadGoogleConfig,
  mailClassifyRoute,
} from "@northstar/inbox";
import {
  type CallGuard,
  createAnthropicClient,
  createLlmGateway,
  loadLlmBudget,
  loadLlmConfig,
} from "@northstar/llm";
import { sql } from "drizzle-orm";
import { createAsker } from "./ask.js";
import { runBackfill } from "./backfill.js";
import { main } from "./cli.js";
import { loadInboxSteps, loadPrepConfig } from "./config.js";
import { runDrafts } from "./drafts.js";
import { runInboxWith } from "./inbox-run.js";
import { runInterviewsWith } from "./interviews-run.js";
import { calendarBusyIntervals, runPrep } from "./prep.js";
import { Baselines } from "./report.js";

// Entry point for `pnpm --filter @northstar/funnel funnel …`. The only place in this package that
// reads process.env (DATABASE_URL, GOOGLE_OAUTH_CLIENT_*, ANTHROPIC_API_KEY from .env.app, NS-235). Paul runs
// it; agents never do (it reads his real mail and calendar and prints his real funnel).
const { db, close } = connectDb(loadDbConfig(process.env));
// Paul's keyboard, opened only when `review` asks (an open readline keeps the process waiting).
let asker: ReturnType<typeof createAsker> | undefined;
try {
  // Fail before contacting Google or the model if the database isn't reachable.
  await db.execute(sql`select 1`);
  const candidateId = await soleCandidate(db);
  // The stored kill switches and breakers (NS-174): agent:mail-classify and the anthropic and
  // gmail breakers. Every check reads Postgres, so a switch flipped in the app holds the next call.
  const guard: CallGuard = {
    isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
    acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
    report: async (dependency, outcome, probeToken) => {
      await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
    },
  };
  const print = (line: string) => console.log(printable(line));
  // The Claude gateway behind the stored switch and breaker and the LLM spend cap (NS-176,
  // ADR-0021): low routes such as mail-classify pause first, fresh ones run longest.
  const gateway = () =>
    createLlmGateway({
      client: createAnthropicClient(
        loadLlmConfig({ ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }),
      ),
      now: () => performance.now(),
      guard,
      budget: {
        caps: loadLlmBudget({
          LLM_DAILY_CAP_USD: process.env.LLM_DAILY_CAP_USD,
          LLM_MONTHLY_CAP_USD: process.env.LLM_MONTHLY_CAP_USD,
          LLM_ROUTE_DAILY_CAPS_USD: process.env.LLM_ROUTE_DAILY_CAPS_USD,
        }),
        meter: dbSpendMeter(db, () => candidateId),
      },
    });
  // ADR-0014: read-only Gmail consent on this run, the token in memory until the process ends.
  const gmailAccess = () =>
    authorizeGmail({
      config: loadGoogleConfig(process.env),
      fetchToken: googleTokenEndpoint(fetch),
      timeoutMs: 120_000,
      openBrowser: async (url) => {
        print("Opening Google's consent page (read-only Gmail). If it doesn't open, visit:");
        print(url);
        openInBrowser(url);
      },
    });
  // dist/bin.js → the package root, where the committed baselines live.
  const baselines = Baselines.parse(
    JSON.parse(await readFile(new URL("../funnel-baselines.json", import.meta.url), "utf8")),
  );
  process.exitCode = await main({
    argv: process.argv.slice(2),
    print,
    ask: (question) => {
      asker ??= createAsker({ input: process.stdin, output: process.stdout });
      return asker.question(printable(question));
    },
    now: () => new Date(),
    baselines,
    runBackfill: async (options, counts) => {
      const access = await gmailAccess();
      return runBackfill(
        {
          gmail: createGmailClient({
            access,
            fetch,
            sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
            random: Math.random,
            guard,
          }),
          gateway: gateway(),
          route: mailClassifyRoute(),
          store: {
            knownIds: (ids) => knownGmailIds(db, candidateId, ids),
            save: async (m) => {
              await saveFunnelMessages(db, candidateId, [m]);
            },
            messages: () => readFunnelMessages(db, candidateId),
          },
          print,
        },
        options,
        counts,
      );
    },
    runInterviews: async () => {
      // ADR-0026: consent on this run, the token in memory until the process ends, never stored.
      const access = await authorizeCalendar({
        config: loadGoogleConfig(process.env),
        fetchToken: googleTokenEndpoint(fetch),
        timeoutMs: 120_000,
        openBrowser: async (url) => {
          print("Opening Google's consent page (read-only Calendar). If it doesn't open, visit:");
          print(url);
          openInBrowser(url);
        },
      });
      return runInterviewsWith({ db, candidateId, guard, access });
    },
    runPrep: async ({ busyFromCalendar }) => {
      // A bad or missing zone or working hours stops the run before anything is planned.
      const config = loadPrepConfig(process.env);
      return runPrep({
        config,
        now: () => new Date(),
        interviews: () => listInterviews(db, candidateId),
        proposalOf: async (detectionId) => {
          const stored = await readPrepProposal(db, candidateId, detectionId);
          return stored === null ? null : { proposalId: stored.proposalId, blocks: stored.blocks };
        },
        propose: async (detectionId, request) => {
          const proposed = await proposeInterviewPrep(db, { candidateId, detectionId, request });
          return proposed.ok
            ? {
                ok: true,
                value: {
                  proposalId: proposed.value.proposal.proposalId,
                  blocks: proposed.value.proposal.blocks,
                },
              }
            : proposed;
        },
        file: (proposalId) => requestPrepPlanApproval(db, { candidateId, proposalId }),
        approved: () => readApprovedPrepPlans(db, candidateId),
        letters: () => readDeadLetterKeys(db, candidateId, "calendar.prep_write"),
        recordLetter: async (plan, reason, key) => {
          const saved = await recordDeadLetter(db, {
            candidateId,
            kind: "calendar.prep_write",
            subject: `approval_decision:${plan.decisionId}`,
            reasonCode: reason,
            attempts: 1,
            idempotencyKey: key,
          });
          // A letter that can't be stored stops the run: a silent drop would hide the plan.
          if (!saved.ok) throw new Error(`dead letter refused: ${saved.error.field}`);
        },
        // Only with --busy-from-calendar (slice 7): read-only consent on this run (ADR-0026), the
        // token kept in this call alone, and start and end times only out of each event.
        calendarBusy: busyFromCalendar
          ? async (window) => {
              const access = await authorizeCalendar({
                config: loadGoogleConfig(process.env),
                fetchToken: googleTokenEndpoint(fetch),
                timeoutMs: 120_000,
                openBrowser: async (url) => {
                  print(
                    "Opening Google's consent page (read-only Calendar, for your busy time). If it doesn't open, visit:",
                  );
                  print(url);
                  openInBrowser(url);
                },
              });
              // Every read goes through the stored `calendar` breaker.
              const events = await createCalendarClient({
                access,
                fetch,
                sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
                random: Math.random,
                guard,
              }).listBusy(window);
              // Times and dates only (cancelled events already left out); an all-day event is
              // busy for that whole day in Paul's zone (NS-359).
              return calendarBusyIntervals(events, config.timeZone);
            }
          : undefined,
        consent: async () => {
          // Loaded only when an approved plan is waiting, so other funnel commands never load the
          // Calendar writer (or its browser dependency).
          const { authorizeCalendarWrite, writePrepPlan } = await import("@northstar/gateways");
          // ADR-0031: calendar.app.created only, on this run; the token lives in this closure
          // until the process ends and is never stored (#400).
          const access = await authorizeCalendarWrite({
            config: loadGoogleConfig(process.env),
            timeoutMs: 120_000,
            openBrowser: async (url) => {
              print(
                "Opening Google's consent page (your Northstar calendar only). If it doesn't open, visit:",
              );
              print(url);
              openInBrowser(url);
            },
          });
          const ports = {
            readPrepPlan: (owner: typeof candidateId, requestId: string) =>
              readPrepPlan(db, owner, requestId),
            verifyApproval: (input: Parameters<typeof verifyApproval>[1]) =>
              verifyApproval(db, input),
            withdrawApproval: (input: Parameters<typeof withdrawApproval>[1]) =>
              withdrawApproval(db, input),
            ...dbCalendarLedger(db),
            // The stored calendar_writes switch and calendar breaker, asked per request.
            guard: () => guard,
          };
          return (plan) =>
            writePrepPlan(ports, access, {
              candidateId,
              decisionId: plan.decisionId,
              requestId: plan.requestId,
            });
        },
      });
    },
    runDrafts: () =>
      runDrafts({
        approved: () => readApprovedReplies(db, candidateId),
        letters: () => readDeadLetterKeys(db, candidateId, "mail.draft_write"),
        recordLetter: async (reply, reason, key) => {
          const saved = await recordDeadLetter(db, {
            candidateId,
            kind: "mail.draft_write",
            subject: `approval_decision:${reply.decisionId}`,
            reasonCode: reason,
            attempts: 1,
            idempotencyKey: key,
          });
          // A letter that can't be stored stops the run: a silent drop would hide the reply.
          if (!saved.ok) throw new Error(`dead letter refused: ${saved.error.field}`);
        },
        switchOn: () => isSubsystemOn(db, candidateId, "gmail_drafts"),
        consent: async () => {
          // Loaded only when an approved reply is waiting, so other funnel commands never load
          // the Mail Gateway's writer.
          const { authorizeCompose, writeReplyDraft } = await import("@northstar/gateways");
          // ADR-0025: gmail.compose only, on this run; the token lives in this closure until the
          // process ends and is never stored (#400). It can create drafts, never send them.
          const access = await authorizeCompose({
            config: loadGoogleConfig(process.env),
            timeoutMs: 120_000,
            openBrowser: async (url) => {
              print(
                "Opening Google's consent page (Gmail drafts only; nothing is sent). If it doesn't open, visit:",
              );
              print(url);
              openInBrowser(url);
            },
          });
          const ports = {
            readReplyDraft: (owner: typeof candidateId, requestId: string) =>
              readReplyDraft(db, owner, requestId),
            verifyApproval: (input: Parameters<typeof verifyApproval>[1]) =>
              verifyApproval(db, input),
            ...dbMailLedger(db),
            // The stored gmail_drafts switch and gmail breaker, asked per request.
            guard: () => guard,
          };
          return (reply) =>
            writeReplyDraft(ports, access, {
              candidateId,
              decisionId: reply.decisionId,
              requestId: reply.requestId,
            });
        },
      }),
    runInbox: async () => {
      // The steps in effect (NS-319 slice 4): Paul's settings in the app win over the file's.
      // A bad RECRUITER_EXTRACT, RECRUITER_REPLIES or FOLLOW_UP_NUDGES, or a setting read that
      // fails, stops the run before Google is asked anything; nothing ever counts as on by error.
      const steps = await loadInboxSteps(process.env, () => readFeatureSettings(db, candidateId));
      const access = await gmailAccess();
      return runInboxWith({ db, candidateId, guard, gateway, access, steps });
    },
    // pnpm runs scripts from the package folder; resolve the path from where Paul ran pnpm.
    readText: (path) => readFile(resolve(process.env.INIT_CWD ?? process.cwd(), path), "utf8"),
    setManualRows: (input) => setManualRows(db, { candidateId, ...input }),
    readMessages: () => readFunnelMessages(db, candidateId),
    readManualRows: () => readManualRows(db, candidateId),
    latestFactsCheck: () => latestFactsCheck(db, candidateId),
    resolveReview: (messageId, decision) => resolveReview(db, { candidateId, messageId, decision }),
    recordEvent: (type, reason, payload) =>
      recordFunnelEvent(db, { candidateId, type, reason, payload }),
  });
} catch (error) {
  // Never let Node print the raw error: a database error's detail can quote a row.
  console.error(`funnel: ${error instanceof Error ? error.name : "an unknown error"}`);
  process.exitCode = 1;
} finally {
  asker?.close();
  await close();
}

// Best effort: the URL is printed too. execFile passes it as one argument, with no shell.
function openInBrowser(url: string): void {
  const command =
    process.platform === "darwin"
      ? "/usr/bin/open"
      : process.platform === "win32"
        ? // A full path: Windows searches the current folder first, so a bare name could pick up
          // a planted program.
          `${process.env.SystemRoot ?? "C:\\Windows"}\\explorer.exe`
        : "xdg-open";
  execFile(command, [url], () => {});
}

// Company and role names come from emails (untrusted): drop control characters before they reach
// Paul's terminal, so an escape sequence can't rewrite the screen. Tabs and newlines stay.
function printable(text: string): string {
  // Also invisible direction and zero-width characters, so an email's name can't reorder a line.
  return text.replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g,
    "",
  );
}
