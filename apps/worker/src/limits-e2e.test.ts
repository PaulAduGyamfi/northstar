import { randomUUID } from "node:crypto";
import {
  type Db,
  decideApprovals,
  fitSchema,
  listPendingApprovals,
  loadApplyLimits,
  profileSchema,
  readPipelineState,
  saveFitScore,
  schema,
  setFeatureSetting,
  transitionApplication,
} from "@northstar/db";
import { createTestDb, setGateClock } from "@northstar/db/testing";
import { ApplicationId, type CandidateId } from "@northstar/domain";
import type { FormDriver, launchFormDriver, PageState } from "@northstar/gateways";
import type { FetchDeps } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPipelineActivities } from "./activities/pipeline.js";
import { createStarterActivities } from "./activities/starter.js";
import { fakeTemporal, seedCandidate } from "./test/loop-harness.js";
import { pipelinePorts, starterPorts, workerActivities } from "./wiring.js";
import { decide } from "./workflows/decide.js";
import { runPipeline } from "./workflows/pipeline-run.js";

// The queue's and the Apply Gateway's limits end to end (#794 item 39): the same-company hold
// (NS-354), the queue's daily cap (NS-280, Paul's `queue_daily_cap`) and the apply daily cap
// (APPLY-007, `APPLY_DAILY_CAP`), each through the worker's own starter, pipeline and submit
// activities on the real write paths (PGlite). Only Greenhouse's API, Temporal and the browser
// are fakes: the browser is a stand-in `FormDriver` that shows Greenhouse's form and its
// confirmation page, so the claim, the press record and the submitted move are the gateway's own.
// Synthetic data only.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// Greenhouse's questions for any posting: contact, the resume and one factual question.
const FORM = {
  questions: [
    { required: true, label: "First Name", fields: [{ name: "first_name", type: "input_text" }] },
    { required: true, label: "Last Name", fields: [{ name: "last_name", type: "input_text" }] },
    { required: true, label: "Email", fields: [{ name: "email", type: "input_text" }] },
    { required: true, label: "Resume/CV", fields: [{ name: "resume", type: "input_file" }] },
    {
      required: true,
      label: "Will you now or in the future require visa sponsorship?",
      fields: [
        {
          name: "question_1",
          type: "multi_value_single_select",
          values: [
            { label: "Yes", value: 1 },
            { label: "No", value: 0 },
          ],
        },
      ],
    },
  ],
};
const FORM_PATH =
  /^https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/[a-z]+\/jobs\/(\d+)\?questions=true$/;

// Only a posting's questions answer; anything else is a 404, and every host is public.
const fetchDeps: FetchDeps = {
  resolve: async () => ["93.184.216.34"],
  fetch: (async (input: string | URL | Request) => {
    const id = FORM_PATH.exec(String(input))?.[1];
    return id === undefined
      ? new Response("not found", { status: 404 })
      : new Response(JSON.stringify({ id: Number(id), ...FORM }), {
          headers: { "content-type": "application/json" },
        });
  }) as typeof fetch,
};

// The form as Greenhouse's page shows it, and the confirmation page after the press.
const FORM_FIELDS = [
  { name: "first_name", type: "text", required: true },
  { name: "last_name", type: "text", required: true },
  { name: "email", type: "email", required: true },
  { name: "resume", type: "file", required: true },
  { name: "question_1", type: "select", required: true, options: ["Yes", "No"] },
] as const;

// A stand-in browser for the submit: every session it opens and every press is counted.
function fakeBrowser() {
  const opened: string[] = [];
  const pressed: string[] = [];
  const launch: typeof launchFormDriver = async () => {
    let at = "";
    const driver: FormDriver = {
      async open(url) {
        opened.push(url);
        at = url;
        return { kind: "form", url, fields: FORM_FIELDS } satisfies PageState;
      },
      async fillAndSubmit(_fills, _uploads, beforeClick) {
        await beforeClick?.();
        pressed.push(at);
        return {
          kind: "page",
          url: `${at}/confirmation`,
          html: "<html><body><h1>Thank you for applying.</h1></body></html>",
          visibleText: "Thank you for applying.",
          screenshotPng: new Uint8Array([137, 80, 78, 71]),
          // As the real driver reads around a press (NS-596): the form page didn't show the
          // words, and the confirmation has no form.
          shown: { wordsBefore: "Apply for this job. Submit application.", formGone: true },
        };
      },
      async close() {},
    };
    return driver;
  };
  return { launch, opened, pressed };
}

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
// The Gate's clock, moved by each test from a fixed start.
let now: number;
// Each test's companies by name.
let companies: Map<string, string>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await seedCandidate(db, []);
  now = Date.now();
  companies = new Map();
  await setGateClock(db, new Date(now));
});

afterEach(() => close());

// A ready Greenhouse job at a company, first seen `hoursAgo`, whose newest Fit Score is in the
// queue band. Returns the job's id.
async function queueBandJob(company: string, postingId: string, hoursAgo: number) {
  let companyId = companies.get(company);
  if (companyId === undefined) {
    const [co] = await db.insert(schema.company).values({ candidateId, name: company }).returning();
    if (!co) throw new Error("no company");
    companyId = co.id;
    companies.set(company, companyId);
  }
  const board = company.toLowerCase();
  const url = `https://boards.greenhouse.io/${board}/jobs/${postingId}`;
  const [j] = await db
    .insert(schema.job)
    .values({
      candidateId,
      companyId,
      title: "Backend Engineer",
      url,
      status: "ready",
      firstSeenAt: new Date(now - hoursAgo * HOUR_MS),
    })
    .returning();
  if (!j) throw new Error("no job");
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId: j.id,
    url,
    method: "ats_api",
    ats: "greenhouse",
    atsPostingId: postingId,
  });
  const [pref] = await db
    .select({ id: fitSchema.searchPreference.id })
    .from(fitSchema.searchPreference);
  const [source] = await db
    .select({ id: profileSchema.profileSource.id })
    .from(profileSchema.profileSource);
  await saveFitScore(db, {
    candidateId,
    now: new Date(),
    jobId: j.id,
    preferenceId: pref?.id ?? "",
    preferenceVersion: 1,
    profileSourceId: source?.id ?? "",
    jobFingerprint: randomUUID().replaceAll("-", "").padEnd(64, "0"),
    score: 90,
    band: "queue",
    reason: "ok",
    stretch: false,
    components: {},
    evidence: {},
  });
  return j.id;
}

// The worker's steps as it binds them, over the fake Greenhouse, Temporal and browser, with the
// given apply limits (the settings file's `APPLY_*` values).
function worker(applyEnv: Record<string, string> = {}) {
  const temporal = fakeTemporal();
  const browser = fakeBrowser();
  const starter = createStarterActivities(starterPorts(db, {}, () => temporal.port));
  const steps = createPipelineActivities(pipelinePorts(db, () => temporal.port, fetchDeps));
  const activities = workerActivities(
    db,
    { chromiumPath: "/fake/chromium", applyLimits: loadApplyLimits(applyEnv), push: null },
    browser.launch,
    () => {},
    () => temporal.port,
  );
  const applyBrowser =
    activities.applyBrowser ??
    (() => {
      throw new Error("no browser pool activities");
    })();

  // The applications the starter queued, by their pipeline runs' ids.
  const queued = () =>
    temporal.started.filter((id) => id.startsWith("pipeline:")).map((id) => id.split(":")[1] ?? "");

  // One pipeline run, as the workflow runs it, with no retries: every step here answers.
  const runOnce = (applicationId: string) => {
    const args = { candidateId, applicationId };
    return runPipeline({
      tailor: () => steps.tailorResume(args),
      form: () => steps.readJobForm(args),
      prepare: () => steps.preparePackage(args),
      start: (packageSha256) => steps.startSubmission({ ...args, packageSha256 }),
      letter: async () => {
        throw new Error("no letter expected");
      },
      failureOf: () => "failed",
      stop: (code) => {
        throw new Error(`stopped: ${code}`);
      },
    });
  };

  // The submit activity for an application's approved round, with the decision the relay
  // signalled to its run.
  const submit = async (applicationId: string) => {
    const state = await readPipelineState(db, candidateId, applicationId);
    const workflowId = `submission:${applicationId}:${state?.packageSha256}`;
    const approval = temporal.signals.find(
      (s) => s.workflowId === workflowId && s.name === "approval",
    );
    const decisionId = (approval?.args[0] as { decisionId: string } | undefined)?.decisionId ?? "";
    return applyBrowser.submitApplication({
      candidateId,
      applicationId,
      decisionId,
      packageSha256: state?.packageSha256 ?? "",
    });
  };

  return {
    temporal,
    browser,
    queued,
    startPass: () => starter.startPipelines({ candidateId }),
    runOnce,
    relay: () => activities.pipeline.relayPackageDecisions({ candidateId }),
    submit,
  };
}

const statusOf = async (applicationId: string) =>
  (await readPipelineState(db, candidateId, applicationId))?.status;

// Each test's database holds one candidate, so every row read here is its own.
const jobOf = async (applicationId: string) =>
  (
    await db
      .select({ id: schema.application.id, jobId: schema.application.jobId })
      .from(schema.application)
  ).find((row) => row.id === applicationId)?.jobId;

describe("the same-company hold end to end (NS-354, #794 item 39)", () => {
  it("queues only the freshest of two jobs at one company, holds the other while that application is open, and queues it once it closes", async () => {
    const older = await queueBandJob("Globex", "4100001", 3);
    const fresher = await queueBandJob("Globex", "4100002", 1);
    const w = worker();

    const first = await w.startPass();
    const [applicationId = ""] = w.queued();
    const whileOpen = await w.startPass();
    // Paul withdraws the first application: it is closed, so the company is free again.
    const closed = await transitionApplication(db, {
      candidateId,
      applicationId: ApplicationId.parse(applicationId),
      from: "queued",
      to: "withdrawn",
      actor: "user",
      reason: "Paul withdrew it",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${applicationId}:withdraw`,
    });
    const afterClose = await w.startPass();
    const [, secondId = ""] = w.queued();

    expect([
      first.on && [first.queue.queued, first.queue.sameCompany],
      await jobOf(applicationId),
      whileOpen.on && [whileOpen.queue.queued, whileOpen.queue.sameCompany],
      closed.ok,
      afterClose.on && [afterClose.queue.queued, afterClose.queue.sameCompany],
      await jobOf(secondId),
    ]).toEqual([[1, 1], fresher, [0, 1], true, [1, 0], older]);
  });
});

describe("the queue's daily cap end to end (NS-280, #794 item 39)", () => {
  it("queues no more than Paul's daily cap in a UTC day, across passes, and the rest the next day", async () => {
    await queueBandJob("Globex", "4200001", 1);
    await queueBandJob("Initech", "4200002", 2);
    await queueBandJob("Umbrella", "4200003", 3);
    await setFeatureSetting(db, { candidateId, key: "queue_daily_cap", value: 2 });
    const w = worker();

    const first = await w.startPass();
    const sameDay = await w.startPass();
    await setGateClock(db, new Date(now + DAY_MS));
    const nextDay = await w.startPass();

    expect([
      first.on && first.queue.queued,
      sameDay.on && sameDay.queue.queued,
      nextDay.on && nextDay.queue.queued,
      w.queued().length,
    ]).toEqual([2, 0, 1, 3]);
  });
});

describe("the apply daily cap end to end (APPLY-007, #794 item 39)", () => {
  it("sends one application under a cap of one, makes the second wait until a day after the first, opening no browser for it, and sends it then", async () => {
    await queueBandJob("Globex", "4300001", 1);
    await queueBandJob("Initech", "4300002", 2);
    const w = worker({ APPLY_DAILY_CAP: "1" });

    // Both are queued, prepared and filed, and Paul approves both.
    await w.startPass();
    const [firstId = "", secondId = ""] = w.queued();
    await w.runOnce(firstId);
    await w.runOnce(secondId);
    const pending = await listPendingApprovals(db, candidateId, "application_package");
    await decideApprovals(db, {
      candidateId,
      requestIds: pending.map((p) => p.requestId),
      decision: "approve",
    });
    // Past the undo window, so the relay signals both runs.
    await setGateClock(db, new Date(now + 3 * 60_000));
    await w.relay();

    const sent = await w.submit(firstId);
    // Past the 90-second gap, so only the day's cap stands in the way.
    const claimedAt = now + 3 * 60_000;
    await setGateClock(db, new Date(now + 10 * 60_000));
    const capped = await w.submit(secondId);
    const opensWhileCapped = w.browser.opened.length;
    // A day after the first claim, the cap frees up.
    await setGateClock(db, new Date(claimedAt + DAY_MS + 60_000));
    const later = await w.submit(secondId);

    expect([
      pending.length,
      sent.kind === "done" && sent.outcome,
      await statusOf(firstId),
      capped.kind === "refused" && capped.refusal,
      // The wait runs to a day after the first claim, never a short retry. The worker measures
      // it on its own clock, which is about ten minutes behind the Gate's here.
      capped.kind === "refused" && (capped.waitMs ?? 0) > DAY_MS - HOUR_MS,
      decide(capped, 0).kind,
      opensWhileCapped,
      later.kind === "done" && later.outcome,
      await statusOf(secondId),
      w.browser.pressed.length,
    ]).toEqual([
      2,
      "submitted",
      "submitted",
      "DailyCapReached",
      true,
      "wait",
      1,
      "submitted",
      "submitted",
      2,
    ]);
  });
});
