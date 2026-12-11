import {
  applySchema,
  approvalSchema,
  type Db,
  decideApprovals,
  listPendingApprovals,
  readAnswerDraft,
  readApplicationTimeline,
  readTags,
  schema,
  setCompanyDomain,
  subscribePush,
} from "@northstar/db";
import { createTestDb, setGateClock } from "@northstar/db/testing";
import type { CandidateId, PushPayload } from "@northstar/domain";
import { GoogleReadToken } from "@northstar/gateways";
import type { DraftResult } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGoogleReadsActivities } from "./activities/google-reads.js";
import { createNotifyActivities } from "./activities/notify.js";
import type { DraftingLlm } from "./config.js";
import { dbNotifyPorts } from "./notify-ports.js";
import { CHROMIUM, GREENHOUSE_HOSTS, IN_CI, routedLaunch, stubAtsPages } from "./test/ats-pages.js";
import {
  type FormQuestions,
  fakeAts,
  loop,
  PROJECT_QUESTION,
  seedCandidate,
} from "./test/loop-harness.js";
import { answerDraftPorts, googleReadsPorts } from "./wiring.js";

// Paul's hands-off flow end to end (NS-418, parent #794): one synthetic job goes from a found
// posting to an application the company confirmed, with no step of his. The worker's own
// activities run it on PGlite:
// - the board poll finds and scores it, and the starter queues it;
// - the pipeline files a package built only from his stored details, which the Gate's built-in
//   "Your profile only" rule approves (NS-407);
// - after the undo window the decision relay signals the run, whose activity sends the form
//   through the real Apply Gateway and Playwright driver;
// - the notifier pushes "Application sent", the inbox steps read the company's confirmation
//   email and move the application to `confirmed`, and the notifier pushes that too.
// Only the ATS (its APIs and, through a browser route, its pages), Temporal, Gmail (Google's REST
// answers for gmail.googleapis.com) and the push service are fakes; a second case stands in for the
// model's drafting call. Synthetic data only. In CI a missing browser fails these tests instead of
// skipping them, as the beta test's does.

const RUN_1 = "11111111-1111-4111-8111-111111111111";
const RUN_2 = "22222222-2222-4222-8222-222222222222";
// The company's own mail domain, as Paul saved it (Settings → "Company web addresses").
const COMPANY_DOMAIN = "globex.example";
// The drafted answer: a stand-in for the model's text, never the Claude API.
const ANSWER = "I rebuilt our order services in TypeScript without stopping orders.";

let db: Db;
let close: () => Promise<void>;
let stub: ReturnType<typeof stubAtsPages>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  stub = stubAtsPages();
  await stub.start();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  const asked = new Set(stub.browserRequests);
  await stub.stop();
  await close();
  // The browser asked for nothing but the ATS's own pages (checked after cleanup, so a failure
  // here leaks no server or database into the next test).
  expect([...asked].filter((o) => !GREENHOUSE_HOSTS.some((h) => o === `https://${h}`))).toEqual([]);
});

const withBrowser = it.runIf(CHROMIUM !== null || IN_CI);

// The loop on a candidate whose watched board lists one job whose form asks `questions`.
async function handsOffLoop(questions: FormQuestions, drafting?: Parameters<typeof loop>[4]) {
  if (CHROMIUM === null) throw new Error("no Chromium for the form driver: install it first");
  stub.fault.questions = questions;
  // The built-in rule stays on: no step of Paul's (the harness pauses it for the other tests).
  const candidateId = await seedCandidate(db, ["globex"], { profileRule: true });
  const l = loop(
    db,
    candidateId,
    fakeAts(questions),
    { chromiumPath: CHROMIUM, launch: routedLaunch(stub) },
    drafting,
  );
  return { candidateId, l };
}

// A browser that turned notifications on (an invented key, never a real device's), and the push
// service faked: each push the notifier sends is recorded and answered `sent`.
async function notifier(candidateId: CandidateId) {
  await subscribePush(db, candidateId, {
    endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
    p256dh: `B${"A".repeat(86)}`,
    auth: "A".repeat(22),
  });
  const pushed: PushPayload[] = [];
  const activities = createNotifyActivities({
    ...dbNotifyPorts(db, null),
    send: async (_candidateId, _subscription, payload) => {
      pushed.push(payload);
      return "sent";
    },
  });
  return { pushed, pass: () => activities.notifyHandoffs({ candidateId }) };
}

// Every decision the Gate stored, with its request's kind, in the order they were made.
async function packageDecisions() {
  const requests = await db.select().from(approvalSchema.approvalRequest);
  const decisions = await db.select().from(approvalSchema.approvalDecision);
  return decisions
    .sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime())
    .map((d) => ({
      decidedBy: d.decidedBy,
      ruleName: d.ruleName,
      kind: requests.find((r) => r.id === d.requestId)?.kind,
    }));
}

// The company's confirmation email as Gmail's REST API answers it: delivered to the application's
// tagged address, from the company's own domain, which Gmail's own header says passed DMARC.
function fakeGmail(tagged: string) {
  const message = {
    id: "18c2a1f0e3b4d601",
    threadId: "18c2a1f0e3b4d600",
    internalDate: String(Date.now()),
    labelIds: ["INBOX"],
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "Delivered-To", value: tagged },
        { name: "From", value: `Globex Recruiting <jobs@${COMPANY_DOMAIN}>` },
        { name: "Subject", value: "Thank you for applying to Globex!" },
        { name: "Date", value: new Date().toUTCString() },
        {
          name: "Authentication-Results",
          value: `mx.google.com; dmarc=pass (p=REJECT) header.from=${COMPANY_DOMAIN}`,
        },
      ],
      body: {
        data: Buffer.from("We received your application for Backend Engineer.").toString(
          "base64url",
        ),
      },
    },
  };
  const asked: string[] = [];
  // Any other host the pass asked for (Google's token endpoint, Claude): refused and kept, so the
  // test shows the inbox pass reached Gmail alone.
  const otherHosts: string[] = [];
  const fake = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host !== "gmail.googleapis.com") {
      otherHosts.push(url.host);
      throw new TypeError("fetch failed: only Gmail answers in this test");
    }
    asked.push(url.pathname);
    if (url.pathname.endsWith("/profile")) {
      return Response.json({ emailAddress: "test@example.com" });
    }
    if (url.pathname.endsWith("/messages")) {
      return Response.json({ messages: [{ id: message.id, threadId: message.threadId }] });
    }
    if (url.pathname.includes("/threads/")) {
      return Response.json({ messages: [{ id: message.id, threadId: message.threadId }] });
    }
    if (url.pathname.endsWith(`/messages/${message.id}`)) return Response.json(message);
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { fake, asked, otherHosts };
}

// One inbox pass as the worker's Google reads loop runs it, with the stored grant's token swap
// stood in for (Google's token endpoint is not called) and Gmail answered by `gmail`.
async function inboxPass(candidateId: CandidateId, gmail: ReturnType<typeof fakeGmail>) {
  vi.stubGlobal("fetch", gmail.fake);
  const reads = createGoogleReadsActivities({
    ...googleReadsPorts(db, { googleReads: null, draftingLlm: null, featureEnv: {} }, () => {}),
    ready: () => true,
    access: async () => ({ kind: "ok", token: new GoogleReadToken("test-access-token") }),
  });
  try {
    return await reads.readGoogle({ candidateId, what: "inbox" });
  } finally {
    vi.unstubAllGlobals();
  }
}

// The application's tagged address, as the package sent it (VER-007).
async function taggedAddress(candidateId: CandidateId, applicationId: string) {
  const tag = (await readTags(db, candidateId)).find((t) => t.applicationId === applicationId);
  return `test+ns-${tag?.tag ?? ""}@example.com`;
}

describe("Paul's hands-off flow end to end (NS-418)", () => {
  withBrowser(
    "sends a stored-details application by the built-in rule with Claude's rewording bound, never asking it (NS-422)",
    async () => {
      // The worker binds the rewording whenever it has a Claude key. While the built-in rule is on
      // (the default) the tailor never uses it, so the resume stays Paul's own lines and the Gate
      // can send the package with no step of his.
      let asked = 0;
      const { candidateId, l } = await handsOffLoop("none", {
        reword: () => async () => {
          asked += 1;
          return "capped";
        },
      });
      await l.poll();
      await l.startPass();
      const applicationId = l.applicationOf();
      const piped = await l.runOnce(applicationId, RUN_1);
      const pending = await listPendingApprovals(db, candidateId);
      const decisions = await packageDecisions();
      await setGateClock(db, new Date(Date.now() + 3 * 60_000));
      await l.relay();
      const sent = await l.submit(applicationId);
      expect({
        asked,
        piped: piped.kind,
        pending: pending.length,
        decisions,
        sent: sent.kind === "done" && sent.outcome,
        received: stub.received.length,
      }).toEqual({
        asked: 0,
        piped: "submission_started",
        pending: 0,
        decisions: [
          { decidedBy: "policy", ruleName: "Your profile only", kind: "application_package" },
        ],
        sent: "submitted",
        received: 1,
      });
    },
    // A real Chromium on a busy CI runner: the same limit as the file's other cases.
    120_000,
  );

  withBrowser(
    "takes a job whose form asks only for his stored details from the board to a confirmed application with no step of his",
    async () => {
      const { candidateId, l } = await handsOffLoop("none");
      const notify = await notifier(candidateId);

      // 1. Found, scored and queued.
      await l.poll();
      await l.startPass();
      const applicationId = l.applicationOf();

      // 2. Filed, and approved by the built-in rule at filing: nothing waits for Paul.
      const piped = await l.runOnce(applicationId, RUN_1);
      const pending = await listPendingApprovals(db, candidateId);
      const decisions = await packageDecisions();

      // 3. Past the 2-minute undo window on the Gate's clock, the relay signals the run and its
      // activity sends the form.
      await setGateClock(db, new Date(Date.now() + 3 * 60_000));
      const relayed = await l.relay();
      const sent = await l.submit(applicationId);

      // 4. "Application sent" is pushed.
      await notify.pass();
      const pushedAfterSend = notify.pushed.map((p) => p.kind);

      // 5. The company's confirmation email: the inbox steps link it by its tag, sort it by the
      // rules and, since the company's own domain vouched for it, move the application.
      const jobs = await db.select().from(schema.job);
      await setCompanyDomain(db, {
        candidateId,
        companyId: jobs[0]?.companyId ?? "",
        domain: COMPANY_DOMAIN,
        action: "add",
      });
      const gmail = fakeGmail(await taggedAddress(candidateId, applicationId));
      const inbox = await inboxPass(candidateId, gmail);
      const timeline = await readApplicationTimeline(db, candidateId, applicationId);

      // 6. "Application confirmed" is pushed.
      await notify.pass();
      const confirmedPush = notify.pushed.find((p) => p.kind === "confirmed");

      expect({
        piped: piped.kind,
        pending: pending.length,
        decisions,
        relayed,
        sent: sent.kind === "done" && sent.outcome,
        received: stub.received.length,
        claims: (await db.select().from(applySchema.applySubmission)).length,
        pushedAfterSend,
        inbox,
        gmailAsked: gmail.asked,
        otherHosts: gmail.otherHosts,
        status: timeline?.application.status,
        confirmedPush,
      }).toEqual({
        piped: "submission_started",
        pending: 0,
        decisions: [
          { decidedBy: "policy", ruleName: "Your profile only", kind: "application_package" },
        ],
        relayed: { signalled: 1, skipped: 0, failed: 0 },
        sent: "submitted",
        received: 1,
        claims: 1,
        // The job's fresh alert too: it was posted ten minutes before the board poll found it.
        pushedAfterSend: ["applied", "fresh_job"],
        inbox: { ran: true },
        // Paul's address, the new mail, its headers, then its body (sorting reads it): nothing more.
        gmailAsked: [
          "/gmail/v1/users/me/profile",
          "/gmail/v1/users/me/messages",
          "/gmail/v1/users/me/messages/18c2a1f0e3b4d601",
          "/gmail/v1/users/me/messages/18c2a1f0e3b4d601",
        ],
        otherHosts: [],
        status: "confirmed",
        confirmedPush: { v: 1, kind: "confirmed", id: applicationId, checked: true },
      });
    },
    120_000,
  );

  withBrowser(
    "sends a job whose form asks a factual question Paul's settings answer, with no tap of his (NS-416)",
    async () => {
      const { candidateId, l } = await handsOffLoop("sponsorship");
      await l.poll();
      await l.startPass();
      const applicationId = l.applicationOf();
      const piped = await l.runOnce(applicationId, RUN_1);
      const pending = await listPendingApprovals(db, candidateId);
      await setGateClock(db, new Date(Date.now() + 3 * 60_000));
      const relayed = await l.relay();
      const sent = await l.submit(applicationId);
      const body = stub.received[0]?.toString("latin1") ?? "";
      expect({
        piped: piped.kind,
        pending: pending.length,
        decisions: await packageDecisions(),
        relayed,
        sent: sent.kind === "done" && sent.outcome,
        received: stub.received.length,
        // His stored "needs sponsorship: no", as the form's "No" (value 0).
        answered: body.includes('name="question_1"\r\n\r\n0\r\n'),
      }).toEqual({
        piped: "submission_started",
        pending: 0,
        decisions: [
          { decidedBy: "policy", ruleName: "Your profile only", kind: "application_package" },
        ],
        relayed: { signalled: 1, skipped: 0, failed: 0 },
        sent: "submitted",
        received: 1,
        answered: true,
      });
    },
    120_000,
  );

  withBrowser(
    "stops a package at a drafted answer in To approve, and Paul's one approve of it sends the application",
    async () => {
      const asked: string[] = [];
      // The worker's own drafting step, with the model's call stood in for: it answers one
      // drafted sentence citing his resume line.
      const step = answerDraftPorts(
        db,
        {
          llm: { apiKey: "test-key" },
          budget: { dailyUsd: null, monthlyUsd: null },
        } satisfies DraftingLlm,
        {
          draftWith: () => async (request) => {
            asked.push(request.question);
            return {
              kind: "drafted",
              draft: {
                sentences: [
                  {
                    text: ANSWER,
                    cites: [{ id: "atom", quote: "Built order services in TypeScript." }],
                  },
                ],
                followUps: [],
              },
              evidence: [],
              record: {},
            } as unknown as DraftResult;
          },
        },
      );
      const { candidateId, l } = await handsOffLoop("project", { step });

      // The package stops at the question the bank can't answer, and the step drafts it.
      await l.poll();
      await l.startPass();
      const applicationId = l.applicationOf();
      const stopped = await l.runOnce(applicationId, RUN_1);
      const waiting = await listPendingApprovals(db, candidateId);
      const draft = await readAnswerDraft(db, candidateId, waiting[0]?.requestId ?? "");

      // Paul's one approve, in To approve, then past its undo window.
      const decided = await decideApprovals(db, {
        candidateId,
        requestIds: waiting.map((w) => w.requestId),
        decision: "approve",
      });
      await setGateClock(db, new Date(Date.now() + 3 * 60_000));

      // The next run banks his answer, and the package that reuses it is approved by the built-in
      // rule at filing; past its undo window it is sent.
      const filed = await l.runOnce(applicationId, RUN_2);
      await setGateClock(db, new Date(Date.now() + 6 * 60_000));
      const relayed = await l.relay();
      const sent = await l.submit(applicationId);
      const body = stub.received[0]?.toString("latin1") ?? "";

      expect({
        stopped: stopped.kind,
        asked,
        waiting: waiting.map((w) => w.kind),
        draft: draft?.shortText,
        decided: decided.ok,
        filed: filed.kind,
        decisions: (await packageDecisions()).map((d) => [d.kind, d.decidedBy, d.ruleName]),
        relayed,
        sent: sent.kind === "done" && sent.outcome,
        received: stub.received.length,
        answered: body.includes(`name="question_2"\r\n\r\n${ANSWER}`),
      }).toEqual({
        stopped: "needs_human",
        asked: [PROJECT_QUESTION],
        waiting: ["answer"],
        draft: ANSWER,
        decided: true,
        filed: "submission_started",
        decisions: [
          ["answer", "user", null],
          ["application_package", "policy", "Your profile only"],
        ],
        relayed: { signalled: 1, skipped: 0, failed: 0 },
        sent: "submitted",
        received: 1,
        answered: true,
      });
    },
    120_000,
  );
});
