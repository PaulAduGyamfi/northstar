import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import {
  approvalEndpoints,
  createApi,
  createSessions,
  dbApprovalPorts,
  packageResumeEndpoints,
  pipelineEndpoints,
  systemEndpoints,
} from "@northstar/api";
import {
  addWatch,
  applySchema,
  canPrepareAgain,
  type Db,
  fitSchema,
  listApplications,
  loadApplyLimits,
  PREFERENCE_DEFAULTS,
  readApplicationTimeline,
  readFeatureSettings,
  readFeed,
  readFeedAfter,
  readFeedNames,
  readPackageResume,
  readPipelineState,
  readSystemHealth,
  requeueTurnedDown,
  savePreferences,
  schema,
  setContact,
  setFeatureSetting,
  setKillSwitch,
  setProfileSetting,
  tailorSchema,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb, setGateClock } from "@northstar/db/testing";
import { CandidateId, pipelineMetrics } from "@northstar/domain";
import { type BrowserLauncher, launchFormDriver } from "@northstar/gateways";
import { pdfToText } from "@northstar/profile";
import type { FetchDeps } from "@northstar/sources";
import { chromium } from "playwright-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoardPollActivities } from "./activities/board-poll.js";
import { createPipelineActivities } from "./activities/pipeline.js";
import { createStarterActivities } from "./activities/starter.js";
import { browserPool } from "./browser-pool.js";
import type { TemporalPort } from "./client.js";
import { applyBrowserOn } from "./features.js";
import { deadProxy } from "./test/dead-proxy.js";
import { pauseProfileRule } from "./test/loop-harness.js";
import { boardPollPorts, pipelinePorts, starterPorts, workerActivities } from "./wiring.js";
import { runPipeline } from "./workflows/pipeline-run.js";

// The beta acceptance test (NS-332, #605): one synthetic job from a stub Greenhouse board to a
// submitted application, through the real code paths. The worker's board poll finds and scores it,
// the starter queues it (job_pipeline turned on through the stored feature setting, NS-319), the
// pipeline's activities tailor the resume, read the form and file the package, the API's own
// endpoints serve it to To approve and take Paul's approval, the decision relay signals the
// submission run, and the run's activity drives the real Apply Gateway and Playwright form driver,
// in the pre-installed Chromium, against a Greenhouse-shaped form served on 127.0.0.1. The API then
// shows the submitted application and its feed lines, as My applications and Today read them.
// Only the ATS and Temporal are stubs: the ATS's APIs through a fake FetchDeps, its web pages
// through a browser route that hands Greenhouse's hosts to the 127.0.0.1 stub and aborts every
// other request, and Temporal through a fake port that records starts and signals. Synthetic data.

// The browser: NORTHSTAR_E2E_CHROMIUM, else the pre-installed one in cloud sessions, else the
// build playwright-core installs for itself (what CI installs, ADR-0028). In CI a missing browser
// fails the test instead of skipping it, so the loop can never pass there unchecked.
const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const IN_CI = process.env.CI === "true";
const WEB = "http://northstar.localhost:3100";
const SIGNIN_KEY = "synthetic-sign-in-key-for-the-beta-test";

// Greenhouse's own hosts (the adapter's): the only ones the stub answers for.
const GREENHOUSE_HOSTS = ["boards.greenhouse.io", "job-boards.greenhouse.io"];
const POSTING_PATH = "/globex/jobs/4012345";
const APPLY_URL = `https://job-boards.greenhouse.io${POSTING_PATH}`;
const BOARD_URL =
  "https://boards-api.greenhouse.io/v1/boards/globex/jobs?content=true&pay_transparency=true";
const FORM_URL = "https://boards-api.greenhouse.io/v1/boards/globex/jobs/4012345?questions=true";

// The board: one fresh posting asking for what the synthetic resume shows.
// Built when the board is read, so the posting is ten minutes old at the poll however long setup
// took (the feed's "Posted 10 min ago" line is asserted exactly).
const board = () => ({
  jobs: [
    {
      id: 4012345,
      title: "Backend Engineer",
      company_name: "Globex",
      absolute_url: APPLY_URL,
      location: { name: "Remote" },
      content:
        "<p>Requirements:</p><ul><li>Experience with TypeScript</li><li>Experience with PostgreSQL</li></ul>",
      first_published: new Date(Date.now() - 10 * 60_000).toISOString(),
    },
  ],
});

// Greenhouse's application questions for the posting: the contact fields, the resume and one
// factual question.
const FORM = {
  id: 4012345,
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

// The application page the browser sees: a plain Greenhouse-shaped form that posts to the
// posting's confirmation page.
const FORM_PAGE = `<!doctype html><html><head><title>Backend Engineer at Globex</title></head><body>
<h1>Backend Engineer</h1>
<form id="application_form" method="post" action="${POSTING_PATH}/confirmation" enctype="multipart/form-data">
  <label for="first_name">First Name</label><input id="first_name" name="first_name" type="text" required>
  <label for="last_name">Last Name</label><input id="last_name" name="last_name" type="text" required>
  <label for="email">Email</label><input id="email" name="email" type="email" required>
  <label for="resume">Resume/CV</label><input id="resume" name="resume" type="file" required>
  <label for="question_1">Will you now or in the future require visa sponsorship?</label>
  <select id="question_1" name="question_1" required>
    <option value="">Select...</option><option value="1">Yes</option><option value="0">No</option>
  </select>
  <button type="submit">Submit application</button>
</form></body></html>`;
const CONFIRMATION_PAGE = `<!doctype html><html><body><h1>Thank you for applying.</h1>
<p>Your application has been submitted.</p></body></html>`;

// The ATS's web pages on 127.0.0.1: the form, and the confirmation that keeps what was sent.
type Received = { body: Buffer; contentType: string };
function stubAts() {
  const received: Received[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = (req.url ?? "/").split("?")[0];
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.method === "GET" && path === POSTING_PATH) {
        res.end(FORM_PAGE);
      } else if (req.method === "POST" && path === `${POSTING_PATH}/confirmation`) {
        received.push({
          body: Buffer.concat(chunks),
          contentType: String(req.headers["content-type"] ?? ""),
        });
        res.end(CONFIRMATION_PAGE);
      } else {
        res.statusCode = 404;
        res.end("not found");
      }
    });
  });
  return { server, received };
}

// The real Chromium, with one route on each context: Greenhouse's own hosts go to the 127.0.0.1
// stub, and anything else is aborted, so the browser never reaches the network.
function routedChromium(stubOrigin: () => string, browserRequests: string[]): BrowserLauncher {
  return {
    async launch(options) {
      // A dead loopback proxy too (NS-491): the route answers first, and anything it misses
      // (the browser's own background requests) goes nowhere.
      const browser = await chromium.launch({ ...options, proxy: { server: await deadProxy() } });
      return {
        async newContext(contextOptions) {
          const context = await browser.newContext(contextOptions);
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            browserRequests.push(`${request.method()} ${url.host}${url.pathname}`);
            if (url.protocol !== "https:" || !GREENHOUSE_HOSTS.includes(url.host)) {
              await route.abort();
              return;
            }
            const body = request.postDataBuffer();
            const answer = await fetch(`${stubOrigin()}${url.pathname}${url.search}`, {
              method: request.method(),
              headers: { "content-type": (await request.allHeaders())["content-type"] ?? "" },
              ...(body === null ? {} : { body }),
            });
            await route.fulfill({
              status: answer.status,
              contentType: answer.headers.get("content-type") ?? "text/html",
              body: Buffer.from(await answer.arrayBuffer()),
            });
          });
          return context;
        },
        close: () => browser.close(),
      };
    },
  };
}

// The ATS's JSON APIs: only the board and the posting's questions answer; every host is public.
function fakeWeb() {
  const requests: string[] = [];
  const deps: FetchDeps = {
    resolve: async () => ["93.184.216.34"],
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      requests.push(url);
      const json = url === BOARD_URL ? board() : url === FORM_URL ? FORM : null;
      return json === null
        ? new Response("not found", { status: 404 })
        : new Response(JSON.stringify(json), { headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  };
  return { deps, requests };
}

// A Temporal that remembers every workflow it started and every signal, and reports each
// submission run as waiting until it has a decision, as the submission workflow's query does.
function fakeTemporal() {
  const started: string[] = [];
  const signals: { workflowId: string; name: string; args: unknown[] }[] = [];
  const port: TemporalPort = {
    async start(_type, { workflowId }) {
      if (started.includes(workflowId)) return { started: false };
      started.push(workflowId);
      return { started: true };
    },
    async signal(workflowId, name, args) {
      if (!started.includes(workflowId)) return { delivered: false };
      signals.push({ workflowId, name, args });
      return { delivered: true };
    },
    async waiting(workflowId) {
      return started.includes(workflowId) && !signals.some((s) => s.workflowId === workflowId);
    },
    async known(workflowId) {
      return started.includes(workflowId);
    },
  };
  return { port, started, signals };
}

// The API as bin.ts builds the endpoints this loop uses: the Queue, the resume it sends,
// My applications and the feed, behind Paul's sign-in, on 127.0.0.1.
function startApi(db: Db, candidateId: CandidateId) {
  const candidate = async () => candidateId;
  const config = {
    signinKeySha256: createHash("sha256").update(SIGNIN_KEY).digest("hex"),
    port: 0,
    webOrigin: WEB,
  };
  const server = createServer();
  const listening = new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
  const handlerFor = (port: number) =>
    createApi({
      config: { ...config, port },
      sessions: createSessions(Date.now),
      extra: [
        ...approvalEndpoints(dbApprovalPorts(db, candidate)),
        ...packageResumeEndpoints({
          read: async (requestId) => readPackageResume(db, candidateId, requestId),
        }),
        ...pipelineEndpoints({
          list: async (filter) => listApplications(db, candidateId, filter),
          timeline: async (id) => readApplicationTimeline(db, candidateId, id),
          metrics: async () => pipelineMetrics([]),
          canPrepareAgain: async (id) => canPrepareAgain(db, candidateId, id),
          requeue: async (id) => {
            const r = await requeueTurnedDown(db, candidateId, id);
            if (r.ok) return "queued";
            return r.error.kind === "NotFound" ? "not_found" : "not_turned_down";
          },
        }),
        ...systemEndpoints({
          health: async () => readSystemHealth(db, candidateId),
          feedBefore: async (before, limit) => readFeed(db, candidateId, { before, limit }),
          feedAfter: async (after, limit) => readFeedAfter(db, candidateId, { after, limit }),
          feedNames: async (aggregates) => readFeedNames(db, candidateId, aggregates),
          setSwitch: async (input) => setKillSwitch(db, { ...input, candidateId }),
        }),
      ],
    });
  return listening.then((port) => {
    server.on("request", handlerFor(port));
    return { server, port };
  });
}

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
const ats = stubAts();
let atsOrigin = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => ats.server.listen(0, "127.0.0.1", resolve));
  atsOrigin = `http://127.0.0.1:${(ats.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => ats.server.close(() => resolve()));
});

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Candidate" })
    .returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  // A synthetic profile: a resume with TypeScript and PostgreSQL work, contact details, the
  // factual answer the form asks for, and preferences naming the title.
  await writeProfileImport(db, {
    candidateId,
    fileName: "resume.txt",
    textSha256: "e".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: {
      roles: [
        {
          key: "r1",
          employer: "Example Corp",
          title: "Backend Engineer",
          startMonth: "2020-01",
          endMonth: null,
          current: true,
        },
      ],
      education: [],
      atoms: [
        {
          roleKey: "r1",
          what: "Built order services",
          how: ["TypeScript"],
          impact: null,
          scope: null,
          startMonth: null,
          endMonth: null,
          sourceQuote: "Built order services in TypeScript.",
          evidenceLink: null,
        },
        {
          roleKey: "r1",
          what: "Ran the billing database",
          how: ["PostgreSQL"],
          impact: null,
          scope: null,
          startMonth: null,
          endMonth: null,
          sourceQuote: "Ran the billing database on PostgreSQL.",
          evidenceLink: null,
        },
      ],
      skills: ["TypeScript", "PostgreSQL"],
      certifications: [],
      links: [],
    },
  });
  await setContact(db, {
    candidateId,
    contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
  });
  await setProfileSetting(db, { candidateId, field: "needs_sponsorship", value: "no" });
  // Paul approves it himself: the built-in rule (ADR-0050) would send it unseen (NS-416).
  await pauseProfileRule(db, candidateId);
  await savePreferences(db, {
    candidateId,
    values: { ...PREFERENCE_DEFAULTS, titles: ["Backend Engineer"] },
    now: new Date(),
  });
  // Watched an hour ago, so the board is due now.
  await addWatch(db, {
    candidateId,
    now: new Date(Date.now() - 60 * 60_000),
    watch: {
      ats: "greenhouse",
      board: "globex",
      url: "https://boards.greenhouse.io/globex",
      tier: 1,
    },
  });
});

// Servers and the browser pool a test started, stopped even when a step fails.
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  await close();
});

describe("the beta loop end to end (NS-332)", () => {
  it.runIf(CHROMIUM !== null || IN_CI)(
    "takes a job found on a board to a submitted application that My applications and Today show",
    async () => {
      if (CHROMIUM === null) throw new Error("no Chromium for the form driver: install it first");
      const web = fakeWeb();
      const temporal = fakeTemporal();
      const browserRequests: string[] = [];

      // 1–2. Found and scored: the worker's board poll, turned on in the app with nothing in the
      // environment (NS-351), reads the due board and scores the job.
      await setFeatureSetting(db, { candidateId, key: "board_poll", value: true });
      const poll = createBoardPollActivities(
        boardPollPorts(
          db,
          {
            alerts: { quiet: null, timeZone: "UTC", tier1InQuietHours: true },
            alertProblem: null,
          },
          {},
          web.deps,
        ),
      );
      await poll.pollBoards({ candidateId });
      const jobs = await db.select().from(schema.job);
      const scores = await db.select().from(fitSchema.fitScore);

      // 3. Queued: the starter, turned on in the app with nothing in the environment.
      await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: true });
      const starter = createStarterActivities(starterPorts(db, {}, () => temporal.port));
      const pass = await starter.startPipelines({ candidateId });
      const applicationId = temporal.started[0]?.split(":")[1] ?? "";

      // 4. Tailored and filed: the pipeline's activities in runPipeline's order.
      const steps = createPipelineActivities(pipelinePorts(db, () => temporal.port, web.deps));
      const args = { candidateId, applicationId };
      const piped = await runPipeline({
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
      const filed = await readPipelineState(db, candidateId, applicationId);
      const tailored = await db.select().from(tailorSchema.tailoredResume);

      // 5. To approve: Paul signs in, and the Queue lists the package with its resume.
      const api = await startApi(db, candidateId);
      cleanups.push(() => new Promise<void>((resolve) => api.server.close(() => resolve())));
      const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
        const res = await fetch(`http://127.0.0.1:${api.port}${path}`, {
          method,
          headers: {
            ...(cookie === "" ? {} : { cookie }),
            ...(method === "POST" ? { origin: WEB, "content-type": "application/json" } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: res.status, body: (await res.json()) as Record<string, unknown> };
      };
      let cookie = "";
      const signIn = await fetch(`http://127.0.0.1:${api.port}/auth/sign-in`, {
        method: "POST",
        headers: { origin: WEB, "content-type": "application/json" },
        body: JSON.stringify({ key: SIGNIN_KEY }),
      });
      cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      const queue = await call("GET", "/approvals");
      const items = queue.body.items as {
        requestId: string;
        kind: string;
        jobTitle: string;
        company: string;
      }[];
      const requestId = items[0]?.requestId ?? "";
      const resume = await call("GET", `/approvals/resume?requestId=${requestId}`);
      const pdf = Buffer.from(String(resume.body.pdfBase64 ?? ""), "base64");
      // Whose resume it is (NS-333): the first lines an ATS reads back.
      const resumeTop = (await pdfToText(new Uint8Array(pdf)))
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l !== "")
        .slice(0, 2);

      // 6. Approved by Paul, then past the 2-minute undo window on the Gate's clock.
      const decided = await call("POST", "/approvals/decide", {
        requestIds: [requestId],
        decision: "approve",
      });
      await setGateClock(db, new Date(Date.now() + 3 * 60_000));

      // 7. Submitted: the relay signals the waiting run, whose activity submits through the real
      // gateway and browser driver.
      // The worker's activities as main.ts binds them, with the installed Chromium named.
      const activities = workerActivities(
        db,
        { chromiumPath: CHROMIUM, applyLimits: loadApplyLimits({}), push: null },
        (options) =>
          launchFormDriver(
            options,
            routedChromium(() => atsOrigin, browserRequests),
          ),
        () => {},
        () => temporal.port,
      );
      const relayed = await activities.pipeline.relayPackageDecisions({ candidateId });
      const approval = temporal.signals.find((s) => s.name === "approval");
      const decisionId = (approval?.args[0] as { decisionId: string } | undefined)?.decisionId;

      // Sending turned on in the app (NS-319 slice 2): the browser pool main.ts runs follows the
      // stored `apply_browser`. It is on by default since NS-398, so here the settings file starts
      // it off (WORKER_APPLY_BROWSER=off), to show the pool starts only once Paul turns it on in
      // the app. Its Worker is a stand-in that only records it ran.
      const poolStates: string[] = [];
      let checkAgain: () => void = () => {};
      const pool = browserPool({
        setting: async () =>
          applyBrowserOn(await readFeatureSettings(db, candidateId), { apply_browser: "off" }),
        create: async () => {
          let stop: () => void = () => {};
          const done = new Promise<void>((resolve) => {
            stop = resolve;
          });
          return { run: () => done, shutdown: () => stop() };
        },
        repeat: (fn) => {
          checkAgain = fn;
          return 1;
        },
        cancel: () => {},
        onState: (state) => poolStates.push(state),
        onError: (errorClass) => poolStates.push(`error:${errorClass}`),
      });
      const poolDone = pool.run();
      cleanups.push(async () => {
        pool.shutdown();
        await poolDone;
      });
      await vi.waitFor(() => expect(poolStates).toEqual(["off"]));
      await setFeatureSetting(db, { candidateId, key: "apply_browser", value: true });
      checkAgain();
      await vi.waitFor(() => expect(poolStates).toEqual(["off", "running"]));
      const browser = pool.running() ? activities.applyBrowser : null;
      if (browser === null) throw new Error("the browser pool is off");
      const submitted = await browser.submitApplication({
        candidateId,
        applicationId,
        decisionId: decisionId ?? "",
        packageSha256: filed?.packageSha256 ?? "",
      });
      const proofs = await db.select().from(applySchema.submissionProof);
      const sent = ats.received[0]?.body.toString("latin1") ?? "";

      // 8. Shown: My applications and Today's feed, through the API.
      const applications = await call("GET", "/applications");
      const feed = await call("GET", "/feed?limit=50");
      const lines = (feed.body.items as { line: string; jobTitle: string | null }[]).map(
        (i) => i.line,
      );

      expect({
        found: jobs.map((j) => [j.title, j.status]),
        scored: scores.map((s) => s.band),
        queued: pass.on && [pass.queue.queued, pass.pipelines.started],
        piped: piped.kind,
        filed: filed?.status,
        tailoredPdf: tailored.filter((t) => t.pdfSha256 !== null).length,
        queue: [queue.status, items.map((i) => [i.kind, i.jobTitle, i.company])],
        resume: [resume.status, pdf.subarray(0, 5).toString("latin1"), resumeTop],
        decided: decided.status,
        relayed: [relayed, approval?.workflowId],
        submitted,
        proofs: proofs.length,
        sent: [
          ats.received.length,
          sent.includes('name="first_name"\r\n\r\nTest'),
          /name="email"\r\n\r\ntest\+ns-[a-z2-7]{6}@example\.com\r\n/.test(sent),
          sent.includes('name="question_1"\r\n\r\n0'),
          sent.includes('filename="Test-Person-resume.pdf"'),
        ],
        offHost: browserRequests.filter(
          (r) => !GREENHOUSE_HOSTS.includes(r.split(" ")[1]?.split("/")[0] ?? ""),
        ),
        apiRequests: web.requests,
        applications: [
          applications.status,
          (applications.body.items as { applicationId: string; status: string }[]).map((a) => [
            a.applicationId,
            a.status,
          ]),
        ],
      }).toEqual({
        found: [["Backend Engineer", "ready"]],
        scored: ["queue"],
        queued: [1, 1],
        piped: "submission_started",
        filed: "awaiting_approval",
        tailoredPdf: 1,
        queue: [200, [["application_package", "Backend Engineer", "Globex"]]],
        resume: [200, "%PDF-", ["Test Person", "test@example.com"]],
        decided: 200,
        relayed: [
          { signalled: 1, skipped: 0, failed: 0 },
          `submission:${applicationId}:${filed?.packageSha256}`,
        ],
        submitted: expect.objectContaining({ kind: "done", outcome: "submitted" }),
        proofs: 1,
        sent: [1, true, true, true, true],
        offHost: [],
        apiRequests: [BOARD_URL, FORM_URL],
        applications: [200, [[applicationId, "submitted"]]],
      });
      // Today's feed tells the story, newest first.
      expect(lines.slice(0, 14)).toEqual([
        "Sent the application",
        "Submitted an application through the company's job site",
        "Sending the application",
        "Sending an application through the company's job site",
        "You turned on a Northstar feature",
        "You approved a request",
        "The application is waiting for your OK",
        "Waiting for your approval: application package",
        "Prepared the application",
        "Read a job's application form: 5 fields",
        "Resume tailored (version 1): 2 lines, 0 of 0 keywords, every line cited",
        "Getting ready: Northstar will prepare the application",
        "You turned on a Northstar feature",
        "Posted 10 min ago · Fit 100 · ready to approve",
      ]);
    },
    120_000,
  );
});
