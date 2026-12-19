import {
  addWatch,
  type Db,
  decideApprovals,
  listPendingApprovals,
  loadApplyLimits,
  PREFERENCE_DEFAULTS,
  readPipelineState,
  savePreferences,
  schema,
  setContact,
  setFeatureSetting,
  setKillSwitch,
  setProfileSetting,
  writeProfileImport,
} from "@northstar/db";
import { setGateClock } from "@northstar/db/testing";
import {
  CandidateId,
  PROFILE_RULE_SITES,
  PROFILE_SEND_SWITCH,
  profileSiteSwitch,
} from "@northstar/domain";
import type { launchFormDriver, launchGenericDriver } from "@northstar/gateways";
import type { FetchDeps } from "@northstar/sources";
import type { AnswerDraftStepPorts } from "../activities/answers.js";
import { createBoardPollActivities } from "../activities/board-poll.js";
import { createPipelineActivities } from "../activities/pipeline.js";
import { createStarterActivities } from "../activities/starter.js";
import type { TemporalPort } from "../client.js";
import { boardPollPorts, pipelinePorts, starterPorts, workerActivities } from "../wiring.js";
import { decide } from "../workflows/decide.js";
import { endingLetter } from "../workflows/ending.js";
import { PIPELINE_ATTEMPTS, runPipeline } from "../workflows/pipeline-run.js";
import { APPLY_URL as CAREER_APPLY_URL } from "./career-pages.js";

// The fault-injection test's harness (NS-372): the beta acceptance test's synthetic profile, board
// and fakes (`beta-e2e.test.ts`), with a fault switch on each ATS call. Only the ATS and Temporal
// are fakes: every other step is the worker's own activity on PGlite. Synthetic data only. Test
// code only (excluded from the build).

export const POSTING_ID = "4012345";
export const APPLY_URL = `https://job-boards.greenhouse.io/globex/jobs/${POSTING_ID}`;
export const boardUrl = (board: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true&pay_transparency=true`;
export const FORM_URL = `https://boards-api.greenhouse.io/v1/boards/globex/jobs/${POSTING_ID}?questions=true`;

// One fresh posting asking for what the synthetic resume shows (the beta test's).
const board = () => ({
  jobs: [
    {
      id: Number(POSTING_ID),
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

// The posting's questions: contact and the resume, then (`questions`) one factual question, none
// (NS-418: nothing but Paul's stored details), or one narrative question the answer bank answers.
export type FormQuestions = "sponsorship" | "none" | "project";
// The narrative question in its canonical wording (`challenging-project`), so a banked answer
// counts as reuse (NS-418).
export const PROJECT_QUESTION = "Describe a challenging project you worked on.";
const form = (questions: FormQuestions, confirmEmail: boolean) => ({
  id: Number(POSTING_ID),
  questions: [
    { required: true, label: "First Name", fields: [{ name: "first_name", type: "input_text" }] },
    { required: true, label: "Last Name", fields: [{ name: "last_name", type: "input_text" }] },
    { required: true, label: "Email", fields: [{ name: "email", type: "input_text" }] },
    { required: true, label: "Resume/CV", fields: [{ name: "resume", type: "input_file" }] },
    ...(confirmEmail
      ? [
          {
            required: true,
            label: "Confirm e-mail address",
            fields: [{ name: "question_3", type: "input_text" }],
          },
        ]
      : []),
    ...(questions === "sponsorship"
      ? [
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
        ]
      : questions === "project"
        ? [
            {
              required: true,
              label: PROJECT_QUESTION,
              fields: [{ name: "question_2", type: "textarea" }],
            },
          ]
        : []),
  ],
});

// An RSS feed Paul watches (#794 item 39), listing one posting on a company's own career site, so
// the job has no job-site source and goes to the general form filler.
export const FEED_URL = "https://jobs.example.com/feed.xml";
const feed = () => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
<title>Example jobs</title><item>
<title>Backend Engineer at Globex</title>
<link>${CAREER_APPLY_URL}</link>
<pubDate>${new Date(Date.now() - 10 * 60_000).toUTCString()}</pubDate>
<description>&lt;p&gt;Requirements:&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Experience with TypeScript&lt;/li&gt;&lt;li&gt;Experience with PostgreSQL&lt;/li&gt;&lt;/ul&gt;</description>
</item></channel></rss>`;

// A fault on one ATS call: an HTTP status, or no answer at all (the fetch rejects, as a timeout or
// a dropped connection does).
export type Fault = number | "no_answer";

// The ATS's JSON APIs, with a fault per URL that a test sets and clears. Every board name answers
// the same one posting, so several watched boards can fail in one pass. `questions` picks the
// posting's form (the stub pages must show the same one).
export function fakeAts(questions: FormQuestions = "sponsorship", confirmEmail = false) {
  const requests: string[] = [];
  const faults = new Map<string, Fault>();
  const deps: FetchDeps = {
    resolve: async () => ["93.184.216.34"],
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      requests.push(url);
      const fault = faults.get(url);
      if (fault === "no_answer") throw new TypeError("fetch failed");
      if (typeof fault === "number") return new Response("unavailable", { status: fault });
      if (url === FEED_URL) {
        return new Response(feed(), { headers: { "content-type": "application/rss+xml" } });
      }
      const json =
        url.startsWith("https://boards-api.greenhouse.io/v1/boards/") &&
        url.endsWith("/jobs?content=true&pay_transparency=true")
          ? board()
          : url === FORM_URL
            ? form(questions, confirmEmail)
            : null;
      return json === null
        ? new Response("not found", { status: 404 })
        : new Response(JSON.stringify(json), { headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  };
  return { deps, requests, faults };
}

// A Temporal that remembers every start and signal, as the beta test's does. A start already made
// is refused, as Temporal refuses a workflow id it still knows.
export function fakeTemporal() {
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

// A synthetic candidate: a resume with TypeScript and PostgreSQL work, contact details, the
// factual answer the form asks for, preferences naming the title, and the given boards watched an
// hour ago (so they are due now). The board poll and the job pipeline are on in the app.
// Paul approves each application himself: ADR-0050's built-in rule is paused, since the factual
// answer now counts as his own (NS-416), unless `profileRule` leaves it on to test a send with no tap.
export async function seedCandidate(
  db: Db,
  boards: string[] = ["globex"],
  opts: { profileRule?: boolean; word?: Uint8Array } = {},
): Promise<CandidateId> {
  const [c] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Candidate" })
    .returning();
  if (!c) throw new Error("no candidate");
  const candidateId = CandidateId.parse(c.id);
  await writeProfileImport(db, {
    candidateId,
    fileName: opts.word ? "resume.docx" : "resume.txt",
    ...(opts.word ? { original: opts.word } : {}),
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
  // The rule on: Paul also turns it on for each job site (NS-552, ADR-0093), off until he does.
  if (opts.profileRule === true) await admitProfileSites(db, candidateId);
  else await pauseProfileRule(db, candidateId);
  await savePreferences(db, {
    candidateId,
    values: { ...PREFERENCE_DEFAULTS, titles: ["Backend Engineer"] },
    now: new Date(),
  });
  for (const name of boards) {
    await addWatch(db, {
      candidateId,
      now: new Date(Date.now() - 60 * 60_000),
      watch: {
        ats: "greenhouse",
        board: name,
        url: `https://boards.greenhouse.io/${name}`,
        tier: 1,
      },
    });
  }
  await setFeatureSetting(db, { candidateId, key: "board_poll", value: true });
  await setFeatureSetting(db, { candidateId, key: "job_pipeline", value: true });
  return candidateId;
}

// The loop's steps as the worker binds them, over the fake ATS and Temporal.
export function loop(
  db: Db,
  candidateId: CandidateId,
  ats: ReturnType<typeof fakeAts>,
  // Slice 2: a real browser for the submit (the stub ATS's pages, `ats-pages.ts`). Without it the
  // launchers refuse. `launchGeneric` (#794 item 39) is the general filler's (`career-pages.ts`).
  browser?: {
    chromiumPath: string;
    launch: typeof launchFormDriver;
    launchGeneric?: typeof launchGenericDriver;
  },
  // NS-418: the answer-draft step's ports (`answerDraftPorts` with a stand-in for the model's
  // call), so a run whose package stops drafts the questions it left, as the workflow's draft step
  // does. Without it no run drafts.
  drafting?: {
    step?: AnswerDraftStepPorts;
    reword?: NonNullable<Parameters<typeof pipelinePorts>[5]>["reword"];
  },
) {
  const temporal = fakeTemporal();
  const poll = createBoardPollActivities(
    boardPollPorts(
      db,
      { alerts: { quiet: null, timeZone: "UTC", tier1InQuietHours: true }, alertProblem: null },
      {},
      ats.deps,
    ),
  );
  const starter = createStarterActivities(starterPorts(db, {}, () => temporal.port));
  // With a browser named the general filler may read a page (`genericReady`), as the worker binds it.
  const steps = createPipelineActivities(
    pipelinePorts(
      db,
      () => temporal.port,
      ats.deps,
      null,
      {},
      {
        ...(drafting?.step ? { step: drafting.step } : {}),
        // NS-422: the tailor's rewording, as the worker binds it with a Claude key.
        ...(drafting?.reword ? { reword: drafting.reword } : {}),
      },
      browser?.chromiumPath ?? null,
    ),
  );
  // The browser pool's activities, with a Chromium named but a launcher that refuses: every fault
  // here ends before a browser would open, and one that didn't would fail the test loudly.
  const launches: string[] = [];
  const launch: typeof launchFormDriver = async (options) => {
    launches.push(options.hosts.join(","));
    if (browser) return browser.launch(options);
    throw new Error(
      "no browser in this test: the submission should have stopped before opening one",
    );
  };
  // The general form filler's launcher refuses the same way unless a test gives one, so no other
  // path here opens a browser.
  const launchGeneric: typeof launchGenericDriver = async (options) => {
    launches.push("generic");
    if (browser?.launchGeneric) return browser.launchGeneric(options);
    throw new Error("no browser in this test: the general filler should not have opened one");
  };
  // Only `relayPackageDecisions` and `recordSubmissionEnding` may be called on `pipeline`: its
  // other steps are bound to the real network (wiring's fetchDeps), which this test never reaches.
  // The pipeline and board poll steps above use the fake ATS instead.
  const activities = workerActivities(
    db,
    {
      chromiumPath: browser?.chromiumPath ?? "/nonexistent/chromium",
      applyLimits: loadApplyLimits({}),
      push: null,
    },
    launch,
    () => {},
    () => temporal.port,
    launchGeneric,
  );
  const applyBrowser =
    activities.applyBrowser ??
    (() => {
      throw new Error("no browser pool activities");
    })();

  // One pipeline run for an application, as the workflow runs it: each step retried up to its
  // attempts (the workflow's own PIPELINE_ATTEMPTS), a step out of attempts recorded as the run's
  // one dead letter. Retries come back to back: the workflow waits 1, 2, 4… minutes between them,
  // so how many reads a breaker lets through differs here; assert endings, not read counts. `beforeAttempt` lets a test clear a fault between attempts.
  async function runOnce(
    applicationId: string,
    runId: string,
    beforeAttempt: (step: string, attempt: number) => void = () => {},
  ) {
    const args = { candidateId, applicationId };
    const retried =
      <T>(name: string, attempts: number, call: () => Promise<T>) =>
      async (): Promise<T> => {
        for (let attempt = 1; ; attempt++) {
          beforeAttempt(name, attempt);
          try {
            return await call();
          } catch (error) {
            if (attempt >= attempts) throw Object.assign(error as object, { exhausted: true });
          }
        }
      };
    return runPipeline({
      tailor: retried("tailor", PIPELINE_ATTEMPTS.tailor, () => steps.tailorResume(args)),
      form: retried("form", PIPELINE_ATTEMPTS.form, () => steps.readJobForm(args)),
      prepare: retried("prepare", PIPELINE_ATTEMPTS.prepare, () => steps.preparePackage(args)),
      // The general filler's read and filing on the browser pool, and its round's start (#794
      // item 39), as the workflow binds them behind its `patched` markers.
      generic: retried("generic", PIPELINE_ATTEMPTS.generic, () =>
        applyBrowser.prepareGenericPackage(args),
      ),
      startsGeneric: true,
      // The workflow's draft step (behind `patched("ns-281-answer-drafts")`), one attempt.
      ...(drafting ? { draft: () => steps.draftAnswers(args) } : {}),
      start: (packageSha256) =>
        retried("start", PIPELINE_ATTEMPTS.start, () =>
          steps.startSubmission({ ...args, packageSha256 }),
        )(),
      letter: (reasonCode, attempts) =>
        steps.recordPipelineEnding({ ...args, runId, reasonCode, attempts }),
      // Every throw here is treated as retryable. The workflow reads a non-retryable failure
      // (InvalidInput, PermanentFailure) as failed after one attempt; no slice-1 fault throws one.
      failureOf: (error) =>
        (error as { exhausted?: boolean }).exhausted === true ? "exhausted" : "failed",
      stop: (code) => {
        throw new Error(`stopped: ${code}`);
      },
    });
  }

  // The newest queued application's id, from the starter's pipeline start.
  const applicationOf = () =>
    temporal.started.find((id) => id.startsWith("pipeline:"))?.split(":")[1] ?? "";

  // Paul approves the one waiting package, then the Gate's clock moves past the undo window.
  async function approve() {
    const pending = await listPendingApprovals(db, candidateId, "application_package");
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: pending.map((p) => p.requestId),
      decision: "approve",
    });
    await setGateClock(db, new Date(Date.now() + 3 * 60_000));
    return { pending, decided };
  }

  // The submit activity for the approved round, as the submission run calls it.
  async function submit(applicationId: string) {
    const state = await readPipelineState(db, candidateId, applicationId);
    const approval = temporal.signals.find((s) => s.name === "approval");
    const decisionId = (approval?.args[0] as { decisionId: string } | undefined)?.decisionId ?? "";
    return applyBrowser.submitApplication({
      candidateId,
      applicationId,
      decisionId,
      packageSha256: state?.packageSha256 ?? "",
    });
  }

  // What the submission run does with one call's answer (`decide`): wait and call again, or finish,
  // recording its one dead letter when the ending isn't already visible elsewhere. It decides one
  // call as the first (no earlier waits), so the backoff and MAX_WAITS' gave_up aren't exercised.
  async function settle(
    applicationId: string,
    runId: string,
    step: Awaited<ReturnType<typeof submit>>,
    calls: number,
  ) {
    const decision = decide(step, 0);
    if (decision.kind !== "finish") return decision;
    const letter = endingLetter(decision.result, calls);
    if (letter !== null) {
      await activities.pipeline.recordSubmissionEnding({
        candidateId,
        applicationId,
        runId,
        ...letter,
      });
    }
    return decision;
  }

  return {
    temporal,
    settle,
    poll: () => poll.pollBoards({ candidateId }),
    startPass: () => starter.startPipelines({ candidateId }),
    runOnce,
    applicationOf,
    approve,
    relay: () => activities.pipeline.relayPackageDecisions({ candidateId }),
    // The stale-claim sweep's pass, as its workflow runs it every 5 minutes.
    sweep: () => activities.pipeline.sweepStaleClaims({ candidateId }),
    submit,
    launches,
  };
}

// Turns ADR-0050's built-in rule on for every job site it may send on (NS-552, ADR-0093), as Paul
// does on Status: each site's switch is off until he turns it on.
export async function admitProfileSites(db: Db, candidateId: CandidateId): Promise<void> {
  for (const site of PROFILE_RULE_SITES) {
    const on = await setKillSwitch(db, {
      candidateId,
      subsystem: profileSiteSwitch(site),
      enabled: true,
      actor: "user",
      reason: "Paul turned the rule on for this site in this test",
    });
    if (!on.ok) throw new Error(on.error.kind);
  }
}

// Pauses ADR-0050's built-in "Your profile only" rule, so a test's application waits for Paul's own
// approval as before NS-416 counted factual settings as his details.
export async function pauseProfileRule(db: Db, candidateId: CandidateId): Promise<void> {
  const paused = await setKillSwitch(db, {
    candidateId,
    subsystem: PROFILE_SEND_SWITCH,
    enabled: false,
    actor: "user",
    reason: "Paul approves each one himself in this test",
  });
  if (!paused.ok) throw new Error(paused.error.kind);
}
