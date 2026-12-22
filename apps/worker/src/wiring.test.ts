import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type Db,
  decideInterview,
  listOpenDeadLetters,
  listPendingApprovals,
  readFeatureSettings,
  readLoopPasses,
  recordInterviewDetection,
  registerTenant,
  savePreferences,
  schema,
  setFeatureSetting,
  setKillSwitch,
  setProfileSetting,
  takePollLease,
} from "@northstar/db";
import { createTestDb, pauseBuiltInKindRules, seedApplication } from "@northstar/db/testing";
import { CandidateId, WORKER_LOOPS } from "@northstar/domain";
import {
  type AddressChecks,
  type FormDriver,
  type GenericFormDriver,
  GoogleReadToken,
} from "@northstar/gateways";
import type { draftableForApplication } from "@northstar/pipeline";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerDraftStepPorts } from "./activities/answers.js";
import type { CoverLetterStepPorts } from "./activities/cover-letter.js";
import { LOOP_ACTIVITIES } from "./activities/loop-pass.js";
import { loadWorkerConfig } from "./config.js";
import {
  accountStepsPorts,
  boundOracleSteps,
  browserPorts,
  embedForPass,
  genericAddressChecks,
  googleReadsPorts,
  leftRunningLetter,
  oracleStepsPorts,
  pausableReads,
  pipelinePorts,
  prepPlanPorts,
  providerPollPorts,
  starterMayOpen,
  verificationPortFor,
  workerActivities,
} from "./wiring.js";

// Temporal's activity context, faked: the default heartbeat binding must call it with the step.
const heartbeats = vi.hoisted(() => [] as unknown[]);
vi.mock("@temporalio/activity", () => ({
  Context: { current: () => ({ heartbeat: (details: unknown) => heartbeats.push(details) }) },
}));

// Each pool gets only its own activities (NS-225, RES-001). Binding touches neither the database
// nor a browser, so a stand-in database is enough here.
const db = {} as Db;
const launch = async () => {
  throw new Error("no browser in tests");
};

describe("workerActivities", () => {
  it("gives the pipeline pool the ending, sweep, relay, notifier, job pipeline, starter, board poll, daily discovery, posting check, provider poll, Google reads and Google writes activities, and no browser pool while it is off", () => {
    const pools = workerActivities(db, loadWorkerConfig({}), launch);
    expect([Object.keys(pools.pipeline).sort(), pools.applyBrowser]).toEqual([
      [
        // NS-374 (#794 item 31): the hourly posting liveness loop, registered always.
        "checkPostings",
        // NS-281 slice 3c-2: the answer-draft step, registered always (it does nothing while off).
        "draftAnswers",
        "notifyHandoffs",
        // NS-355 slice 2: interview prep planning, registered always (it plans nothing while its
        // settings are bad).
        "planPrep",
        // NS-294: the board poll, registered always (it does nothing while off).
        "pollBoards",
        // NS-527: the job-data provider's poll, registered always (started only with a key).
        "pollProvider",
        "preparePackage",
        // NS-320 slice 3: Gmail and Calendar reads, registered always (they do nothing until set up).
        "readGoogle",
        "readJobForm",
        "recordBoardPollFailure",
        // NS-382: the daily discovery's letter, registered always.
        "recordDiscoverySeedFailure",
        "recordGoogleReadsFailure",
        // NS-415 slice 3: the writes' letter, registered always.
        "recordGoogleWritesFailure",
        "recordNotifyFailure",
        "recordPipelineEnding",
        "recordPostingCheckFailure",
        "recordPrepPlanFailure",
        "recordProviderPollFailure",
        "recordRelayFailure",
        "recordStarterFailure",
        "recordSubmissionEnding",
        "recordSweepFailure",
        "relayPackageDecisions",
        // NS-382: the daily discovery, registered always (it does nothing while off).
        "seedFromIndex",
        "startPipelines",
        "startSubmission",
        "sweepStaleClaims",
        "tailorResume",
        // NS-415 slice 3: drafts and prep time with the stored write grant, registered always
        // (they do nothing until set up).
        "writeGoogle",
      ],
      null,
    ]);
  });

  it("gives the browser pool only its own activities once Paul turns it on: submitting, and the general filler's read (NS-316 slice 8b)", () => {
    const pools = workerActivities(
      db,
      loadWorkerConfig({
        WORKER_APPLY_BROWSER: "on",
        WORKER_CHROMIUM_PATH: "/opt/chromium/chrome",
      }),
      launch,
    );
    expect(Object.keys(pools.applyBrowser ?? {})).toEqual([
      "submitApplication",
      "prepareGenericPackage",
    ]);
  });
});

describe("the worker's Greenhouse form target", () => {
  let testDb: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db: testDb, close } = await createTestDb());
  });
  afterAll(() => close());

  const setup = async () => {
    const { candidateId, jobId } = await seedApplication(testDb, "queued");
    const ports = pipelinePorts(testDb, () => {
      throw new Error("no Temporal in this test");
    });
    return {
      target: () => ports.formTarget(CandidateId.parse(candidateId), jobId),
      save: (url: string, postingId: string | null = null) =>
        testDb.insert(schema.jobSource).values({
          candidateId,
          jobId,
          url,
          method: "jsonld",
          ats: postingId === null ? null : "greenhouse",
          atsPostingId: postingId,
        }),
    };
  };
  // The first PGlite write initializes the database. Keep fixture creation
  // on the suite's setup budget and time the actual form lookups separately.
  let fixture: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    fixture = await setup();
  });

  const branded = "https://www.databricks.com/company/careers/open-positions/job?gh_jid=101";
  const other = "https://boards.greenhouse.io/other/jobs/222";

  it("accepts ordinary untyped links but follows the package's posting when one is stored", async () => {
    const { save, target } = fixture;
    await save(other);
    expect(await target()).toEqual({ board: "other", postingId: "222" });
    await save("https://boards.greenhouse.io/globex/jobs/101", "101");
    expect(await target()).toEqual({ board: "globex", postingId: "101" });
  });

  it("reads the job's canonical posting and stops when a merged board disagrees", async () => {
    const { save, target } = fixture;
    await save(branded);
    expect(await target()).toEqual({ board: "databricks", postingId: "101" });
    await save(other);
    expect(await target()).toBeNull();
  });

  it("never reads questions for a corporate URL contradicting its stored posting ID", async () => {
    const { save, target } = fixture;
    await save(branded, "222");
    expect(await target()).toBeNull();
  });
});

describe("the answer-draft step's setting (NS-319 slice 3)", () => {
  const temporal = () => {
    throw new Error("no Temporal in this test");
  };
  const drafting = {
    llm: { apiKey: "test-key" },
    budget: { dailyUsd: null, monthlyUsd: null },
  };
  // Never called: the step's own model calls are the answer-draft loop's tests (answers-e2e).
  const step = {} as AnswerDraftStepPorts;
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  let application: string;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    const seeded = await seedApplication(testDb, "queued");
    candidate = CandidateId.parse(seeded.candidateId);
    application = seeded.applicationId;
  });
  afterEach(() => close());

  const store = async (value: boolean) => {
    const saved = await setFeatureSetting(testDb, {
      candidateId: candidate,
      key: "answer_drafts",
      value,
    });
    if (!saved.ok) throw new Error(saved.error.kind);
  };
  // The question read, counted; it finds nothing, so no model call follows.
  const spy = () => {
    const asked: string[] = [];
    const draftable = (async (_db: Db, input: { applicationId: string }) => {
      asked.push(input.applicationId);
      return [];
    }) as unknown as typeof draftableForApplication;
    return { asked, draftable };
  };

  it("reads no question while Paul turned drafting off in the app, though the file says on", async () => {
    await store(false);
    const { asked, draftable } = spy();
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      drafting,
      { answer_drafts: "on" },
      {
        step,
        draftable,
      },
    );
    await ports.draftAnswers(candidate, application);
    expect(asked).toEqual([]);
  });

  it("reads the questions when Paul turned drafting on in the app, though the file says off", async () => {
    await store(true);
    const { asked, draftable } = spy();
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      drafting,
      { answer_drafts: "off" },
      {
        step,
        draftable,
      },
    );
    await ports.draftAnswers(candidate, application);
    expect(asked).toEqual([application]);
  });

  it("warns once, with no value, and reads no question while drafting is on with no Claude key", async () => {
    await store(true);
    const { asked, draftable } = spy();
    const lines: string[] = [];
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      null,
      {},
      {
        draftable,
        warn: (line) => lines.push(line),
      },
    );
    await ports.draftAnswers(candidate, application);
    await ports.draftAnswers(candidate, application);
    expect([asked, lines]).toEqual([
      [],
      [
        JSON.stringify({
          level: "warn",
          msg: "answer drafts are on but ANTHROPIC_API_KEY is not set",
        }),
      ],
    ]);
  });

  it("fails the step before reading any question when the setting can't be read", async () => {
    // The stand-in database has no query methods, so the setting's read throws.
    const { asked, draftable } = spy();
    const ports = pipelinePorts(
      db,
      temporal,
      undefined,
      drafting,
      { answer_drafts: "on" },
      {
        step,
        draftable,
      },
    );
    await expect(ports.draftAnswers(candidate, "a1")).rejects.toBeInstanceOf(TypeError);
    expect(asked).toEqual([]);
  });
});

describe("the cover-letter step's switch (NS-390)", () => {
  const temporal = () => {
    throw new Error("no Temporal in this test");
  };
  const drafting = {
    llm: { apiKey: "test-key" },
    budget: { dailyUsd: null, monthlyUsd: null },
  };
  const APP = "22222222-2222-4222-8222-222222222222";
  const CANDIDATE = CandidateId.parse("11111111-1111-4111-8111-111111111111");
  // A real database, since the step reads Paul's stored `cover_letters` each time (NS-390). One
  // for the group: a fresh PGlite per test left its first queries' start-up inside the test body,
  // past the 5 s limit on a busy CI runner. Each test that stores a setting seeds its own candidate,
  // so the tests stay apart.
  let letterDb: Db;
  let closeLetterDb: () => Promise<void>;
  beforeAll(async () => {
    ({ db: letterDb, close: closeLetterDb } = await createTestDb());
    // Warm it here, under the hook's own limit, so no test body pays for the first query.
    await readFeatureSettings(letterDb, CANDIDATE);
  });
  afterAll(() => closeLetterDb());
  // A step that counts its runs: what a real one would spend a model call on.
  const counting = (outcome: "drafted" | "throws") => {
    let runs = 0;
    const letterStep: CoverLetterStepPorts = {
      callsToday: async () => 0,
      letters: async () => [],
      recordLetter: async () => {},
      drafter: () => ({}) as never,
      isRefusal: () => false,
      run: async () => {
        runs++;
        if (outcome === "throws") throw new Error("storage down");
        return { kind: "drafted", saved: true };
      },
    };
    return { letterStep, runs: () => runs };
  };
  // The starting setting (WORKER_COVER_LETTERS's text); unset means the catalog's default, on.
  const ports = (
    starting: "on" | "off" | undefined,
    key: boolean,
    letterStep: CoverLetterStepPorts,
  ) =>
    pipelinePorts(
      letterDb,
      temporal,
      undefined,
      key ? drafting : null,
      starting === undefined ? {} : { cover_letters: starting },
      { letterStep },
      null,
    );

  it("drafts nothing while the setting is off or with no Claude key", async () => {
    const off = counting("drafted");
    const noKey = counting("drafted");
    expect([
      await ports("off", true, off.letterStep).draftLetter(CANDIDATE, APP),
      await ports("on", false, noKey.letterStep).draftLetter(CANDIDATE, APP),
      off.runs() + noKey.runs(),
    ]).toEqual(["none", "none", 0]);
  });

  it("drafts with a key when nothing names the setting, since it is on by default", async () => {
    const unset = counting("drafted");
    expect([
      await ports(undefined, true, unset.letterStep).draftLetter(CANDIDATE, APP),
      unset.runs(),
    ]).toEqual(["drafted", 1]);
  });

  it("drafts while on with a key, and says so", async () => {
    const on = counting("drafted");
    expect([await ports("on", true, on.letterStep).draftLetter(CANDIDATE, APP), on.runs()]).toEqual(
      ["drafted", 1],
    );
  });

  it("drafts nothing once Paul turned it off in the app, whatever the settings file says", async () => {
    const seeded = await seedApplication(letterDb, "queued");
    const candidateId = CandidateId.parse(seeded.candidateId);
    const saved = await setFeatureSetting(letterDb, {
      candidateId,
      key: "cover_letters",
      value: false,
    });
    const stopped = counting("drafted");
    expect([
      saved.ok,
      await ports("on", true, stopped.letterStep).draftLetter(candidateId, seeded.applicationId),
      stopped.runs(),
    ]).toEqual([true, "none", 0]);
  });

  it("answers none, never throwing, when the step fails", async () => {
    const failing = counting("throws");
    expect(await ports("on", true, failing.letterStep).draftLetter(CANDIDATE, APP)).toBe("none");
  });

  it("drafts nothing, never throwing, when the setting can't be read", async () => {
    // The stand-in database has no query methods, so the setting's read throws; it never counts
    // as on.
    const unread = counting("drafted");
    const port = pipelinePorts(
      db,
      temporal,
      undefined,
      drafting,
      {},
      {
        letterStep: unread.letterStep,
      },
    );
    expect([await port.draftLetter(CANDIDATE, APP), unread.runs()]).toEqual(["none", 0]);
  });
});

describe("browserPorts", () => {
  const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-0000000000c1");
  const CHECKS: AddressChecks = {
    isPublicAddress: () => true,
    resolvesPublic: async () => true,
    prohibited: () => false,
  };
  const launchGeneric = async (): Promise<GenericFormDriver> => {
    throw new Error("no generic browser in this test");
  };

  it("reads a file as the submission's own candidate", async () => {
    const asked: unknown[] = [];
    const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
      readFile: async (c, sha256) => {
        asked.push([c, sha256]);
        return null;
      },
      launch,
      launchGeneric,
      checks: CHECKS,
    });
    await ports.readFile("a".repeat(64));
    expect(asked).toEqual([[CANDIDATE, "a".repeat(64)]]);
  });

  it("starts the installed Chromium bound to the adapter's hosts, only on the form's first open", async () => {
    const launches: unknown[] = [];
    const page = { kind: "challenge", challenge: "captcha" } as const;
    const fake: FormDriver = {
      open: async () => page,
      fillAndSubmit: async () => page,
      close: async () => {},
    };
    const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
      readFile: async () => null,
      launch: async (options) => {
        launches.push(options);
        return fake;
      },
      launchGeneric,
      checks: CHECKS,
    });
    const driver = ports.openDriver(["boards.greenhouse.io"]);
    expect(launches).toEqual([]);
    await driver.open("https://boards.greenhouse.io/example/jobs/1");
    expect(launches).toEqual([
      { hosts: ["boards.greenhouse.io"], executablePath: "/opt/chromium/chrome" },
    ]);
  });

  it("tells a Greenhouse browser left running to the letter as one that still has its network", async () => {
    const told: unknown[] = [];
    const fake: FormDriver = {
      open: async () => ({ kind: "challenge", challenge: "captcha" }) as const,
      fillAndSubmit: async () => ({ kind: "challenge", challenge: "captcha" }) as const,
      close: async () => {},
    };
    const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
      readFile: async () => null,
      launch: async (options) => {
        await options.onLeftRunning?.("BrowserCloseTimeout");
        return fake;
      },
      launchGeneric,
      checks: CHECKS,
      onLeftRunning: async (...args) => {
        told.push(args);
      },
    });
    await ports.openDriver(["boards.greenhouse.io"]).open("https://boards.greenhouse.io/x/jobs/1");
    expect(told).toEqual([[CANDIDATE, "BrowserCloseTimeout", "left_running_open"]]);
  });

  it("starts the general filler's browser bound to the apply host and the address checks, only on the first open", async () => {
    const launches: unknown[] = [];
    const state = { kind: "page", url: "https://jobs.example.com/" } as const;
    const fake: GenericFormDriver = {
      open: async () => state,
      fillAndSubmit: async () => state,
      close: async () => {},
    };
    const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
      readFile: async () => null,
      launch,
      launchGeneric: async (options) => {
        launches.push(options);
        return fake;
      },
      checks: CHECKS,
    });
    const driver = ports.openGenericDriver("jobs.example.com");
    expect(launches).toEqual([]);
    await driver.open("https://jobs.example.com/apply");
    expect(launches).toEqual([
      { host: "jobs.example.com", executablePath: "/opt/chromium/chrome", checks: CHECKS },
    ]);
  });

  it.each([
    { visibleCheck: true, asked: [true] },
    { visibleCheck: false, asked: [undefined] },
  ])(
    "asks for a visible window only when the send path's setting is on ($visibleCheck, NS-597)",
    async ({ visibleCheck, asked }) => {
      const seen: unknown[] = [];
      const state = { kind: "page", url: "https://jobs.lever.co/" } as const;
      const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
        readFile: async () => null,
        launch,
        launchGeneric: async (options) => {
          seen.push(options.visibleCheck);
          return {
            open: async () => state,
            fillAndSubmit: async () => state,
            close: async () => {},
          };
        },
        checks: CHECKS,
        visibleCheck,
      });
      await ports.openGenericDriver("jobs.lever.co").open("https://jobs.lever.co/x/1/apply");
      expect(seen).toEqual(asked);
    },
  );

  // NS-602 item 1: the send path's hook reaches the gateway's binding with the submission's own
  // candidate and application; a launch with no application (a page read) gets no binding at all.
  it("passes the live check hook with the submission's candidate and application, only with an application", async () => {
    const bindings: unknown[] = [];
    const told: unknown[] = [];
    const state = { kind: "page", url: "https://jobs.lever.co/" } as const;
    const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
      readFile: async () => null,
      launch,
      launchGeneric: async (options) => {
        bindings.push(options.verification);
        options.verification?.onLive?.("captcha");
        return { open: async () => state, fillAndSubmit: async () => state, close: async () => {} };
      },
      checks: CHECKS,
      onLive: (...args) => {
        told.push(args);
      },
    });
    const APP = "00000000-0000-4000-8000-0000000000a1";
    await ports.openGenericDriver("jobs.lever.co", APP).open("https://jobs.lever.co/x/1/apply");
    await ports.openGenericDriver("jobs.lever.co").open("https://jobs.lever.co/x/1/apply");
    expect([bindings.length, bindings[1], told]).toEqual([
      2,
      undefined,
      [[CANDIDATE, APP, "captcha"]],
    ]);
  });
});

describe("a general-filler browser left running (NS-346)", () => {
  const CANDIDATE = CandidateId.parse("00000000-0000-4000-8000-0000000000c1");
  const CHECKS: AddressChecks = {
    isPublicAddress: () => true,
    resolvesPublic: async () => true,
    prohibited: () => false,
  };

  it("hands the generic launch a hook that tells the binding which candidate's browser was left", async () => {
    const told: unknown[] = [];
    let hook: ((errorClass: string) => unknown) | undefined;
    const fake: GenericFormDriver = {
      open: async () => ({ kind: "page", url: "https://jobs.example.com/" }),
      fillAndSubmit: async () => ({ kind: "page", url: "https://jobs.example.com/" }),
      close: async () => {},
    };
    const ports = browserPorts(CANDIDATE, "/opt/chromium/chrome", {
      readFile: async () => null,
      launch,
      launchGeneric: async (options) => {
        hook = options.onLeftRunning;
        return fake;
      },
      checks: CHECKS,
      onLeftRunning: async (candidateId, errorClass) => {
        told.push([candidateId, errorClass]);
      },
    });
    await ports.openGenericDriver("jobs.example.com").open("https://jobs.example.com/apply");
    await hook?.("BrowserCloseTimeout");
    expect(told).toEqual([[CANDIDATE, "BrowserCloseTimeout"]]);
  });

  describe("on the database", () => {
    let real: Db;
    let close: () => Promise<void>;
    let candidateId: CandidateId;

    beforeEach(async () => {
      ({ db: real, close } = await createTestDb());
      const seeded = await seedApplication(real, "submitted");
      candidateId = CandidateId.parse(seeded.candidateId);
    });
    afterEach(() => close());

    it("files one letter a worker process, however many browsers it leaves, with restarting as the fix", async () => {
      const letter = leftRunningLetter(real, "0f1e2d3c-4b5a-4968-8776-655443322110");
      await letter(candidateId, "BrowserCloseTimeout");
      await letter(candidateId, "TypeError");
      const open = await listOpenDeadLetters(real, candidateId);
      expect(open.map((l) => [l.kind, l.reasonCode, l.attempts])).toEqual([
        ["apply.browser_close", "left_running", 1],
      ]);
    });

    it("files a new letter after the worker restarts", async () => {
      await leftRunningLetter(real, "0f1e2d3c-4b5a-4968-8776-655443322110")(
        candidateId,
        "TypeError",
      );
      await leftRunningLetter(real, "1f1e2d3c-4b5a-4968-8776-655443322110")(
        candidateId,
        "TypeError",
      );
      expect((await listOpenDeadLetters(real, candidateId)).length).toBe(2);
    });
  });

  it("never throws when the letter can't be recorded, so the submission's own ending stands", async () => {
    const broken = {
      transaction: async () => {
        throw new TypeError("connect refused db.example.com:5432");
      },
      insert: () => {
        throw new TypeError("connect refused db.example.com:5432");
      },
      select: () => {
        throw new TypeError("connect refused db.example.com:5432");
      },
    } as unknown as Db;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(leftRunningLetter(broken, "run")(CANDIDATE, "TypeError")).resolves.toBe(undefined);
    const lines = logged.mock.calls.map((c) => String(c[0]));
    logged.mockRestore();
    expect(lines.every((l) => !l.includes("db.example.com"))).toBe(true);
  });
});

describe("genericAddressChecks (NS-316 slice 7c)", () => {
  // The real rules from packages/sources; names resolve through a fake table, no network.
  const names: Record<string, string[]> = {
    "jobs.example.com": ["8.8.8.8", "2606:4700:4700::1111"],
    "mixed.example.com": ["8.8.8.8", "10.1.2.3"],
    "empty.example.com": [],
  };
  const checks = genericAddressChecks(async (host) => {
    const found = names[host];
    if (found === undefined) throw new Error("ENOTFOUND");
    return found;
  });

  it("refuses loopback, unspecified, metadata and IPv4-mapped literals, and allows a public one", () => {
    const literals = [
      "::ffff:127.0.0.1",
      "::1",
      "0.0.0.0",
      "169.254.169.254",
      "127.0.0.1",
      "10.0.0.1",
      "8.8.8.8",
    ];
    expect(literals.map((a) => [a, checks.isPublicAddress(a)])).toEqual([
      ["::ffff:127.0.0.1", false],
      ["::1", false],
      ["0.0.0.0", false],
      ["169.254.169.254", false],
      ["127.0.0.1", false],
      ["10.0.0.1", false],
      ["8.8.8.8", true],
    ]);
  });

  it("calls a name public only when every answer is public and there is at least one", async () => {
    const hosts = [
      "jobs.example.com",
      "mixed.example.com",
      "empty.example.com",
      "gone.example.com",
    ];
    const answers = await Promise.all(hosts.map((h) => checks.resolvesPublic(h)));
    expect(answers).toEqual([true, false, false, false]);
  });

  it("names a site whose terms forbid automated reads as prohibited", () => {
    expect(["www.linkedin.com", "jobs.example.com"].map((h) => checks.prohibited(h))).toEqual([
      true,
      false,
    ]);
  });
});

describe("the browser pool's default heartbeat (NS-225 slice 4)", () => {
  it("sends Temporal's activity heartbeat with the step name", async () => {
    heartbeats.length = 0;
    const pools = workerActivities(
      db,
      loadWorkerConfig({
        WORKER_APPLY_BROWSER: "on",
        WORKER_CHROMIUM_PATH: "/opt/chromium/chrome",
      }),
      launch,
    );
    // The stand-in database fails the package read; the first beat has gone out by then.
    await pools.applyBrowser
      ?.submitApplication({
        candidateId: "00000000-0000-4000-8000-000000000001",
        applicationId: "00000000-0000-4000-8000-0000000000a1",
        decisionId: "00000000-0000-4000-8000-0000000000d1",
        packageSha256: "b".repeat(64),
      })
      .catch(() => {});
    expect(heartbeats).toEqual(["load"]);
  });
});

describe("pausableReads (NS-320 slice 3)", () => {
  function guard(on: boolean) {
    const acquired: string[] = [];
    return {
      acquired,
      g: pausableReads({
        isOn: async () => on,
        acquire: async (dependency: string) => {
          acquired.push(dependency);
          return { allowed: true as const, probe: false as const };
        },
        report: async () => {},
      }),
    };
  }

  it("holds back every Gmail and Calendar read once Gmail and Calendar are paused", async () => {
    const { g, acquired } = guard(false);
    const decisions = [await g.acquire("gmail"), await g.acquire("calendar")];
    expect([decisions.map((d) => d.allowed), acquired]).toEqual([[false, false], []]);
  });

  it("leaves other dependencies and reads while on to the breaker", async () => {
    const off = guard(false);
    const on = guard(true);
    const decisions = [await off.g.acquire("anthropic"), await on.g.acquire("gmail")];
    expect([decisions.map((d) => d.allowed), off.acquired, on.acquired]).toEqual([
      [true, true],
      ["anthropic"],
      ["gmail"],
    ]);
  });
});

describe("whether the general filler's browser can run (NS-316 slice 8b)", () => {
  const temporal = () => {
    throw new Error("no Temporal in this test");
  };
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    candidate = CandidateId.parse((await seedApplication(testDb, "queued")).candidateId);
  });
  afterEach(() => close());

  const ready = (env: { apply_browser?: string }, chromium: string | null) =>
    pipelinePorts(testDb, temporal, undefined, null, env, {}, chromium).genericReady(candidate);

  it("needs both sending on and a named browser", async () => {
    expect([
      await ready({ apply_browser: "on" }, "/opt/chromium/chrome"),
      await ready({ apply_browser: "on" }, null),
      await ready({ apply_browser: "off" }, "/opt/chromium/chrome"),
      // NS-398: sending is on by default, so a named browser is enough.
      await ready({}, "/opt/chromium/chrome"),
    ]).toEqual([true, false, false, true]);
  });

  it("follows Paul's setting in the app over the settings file", async () => {
    const saved = await setFeatureSetting(testDb, {
      candidateId: candidate,
      key: "apply_browser",
      value: false,
    });
    if (!saved.ok) throw new Error(saved.error.kind);
    expect(await ready({ apply_browser: "on" }, "/opt/chromium/chrome")).toBe(false);
  });
});

describe("embedForPass (NS-355)", () => {
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    candidate = CandidateId.parse((await seedApplication(testDb, "queued")).candidateId);
  });
  afterEach(() => close());

  const KEY = { apiKey: "test-key", budget: { dailyUsd: null, monthlyUsd: null } };
  // A client that counts what it was asked to embed; no network.
  const sent: string[][] = [];
  const clientFor = () => ({
    embed: async (texts: readonly string[]) => {
      sent.push([...texts]);
      return texts.map(() => Array.from({ length: 512 }, () => 0.1));
    },
  });
  const set = async (key: string, value: boolean | number) => {
    const saved = await setFeatureSetting(testDb, { candidateId: candidate, key, value });
    if (!saved.ok) throw new Error(saved.error.kind);
  };
  const run = (env: { job_embeddings?: string; duplicate_threshold?: string } = {}) =>
    embedForPass(testDb, candidate, env, KEY, clientFor as never);

  // NS-398: on by default, but with no threshold chosen it can't run, and sends nothing.
  it("is blocked, and sends nothing, with nothing set", async () => {
    sent.length = 0;
    expect([await run(), sent]).toEqual([{ kind: "blocked" }, []]);
  });

  it("is off, and sends nothing, when the settings file turns embeddings off", async () => {
    sent.length = 0;
    expect([await run({ job_embeddings: "off" }), sent]).toEqual([{ kind: "off" }, []]);
  });

  it("is blocked, and sends nothing, while on with no threshold chosen", async () => {
    sent.length = 0;
    await set("job_embeddings", true);
    expect([await run(), sent]).toEqual([{ kind: "blocked" }, []]);
  });

  it("never stops the worker when the settings file turns them on with no threshold", async () => {
    expect(await run({ job_embeddings: "on" })).toEqual({ kind: "blocked" });
  });

  it("names the setting that blocks it, never its value", async () => {
    const named: string[] = [];
    const note = (setting: string) => named.push(setting);
    await embedForPass(testDb, candidate, { job_embeddings: "yes" }, KEY, clientFor as never, note);
    await set("job_embeddings", true);
    await embedForPass(testDb, candidate, {}, KEY, clientFor as never, note);
    expect(named).toEqual(["JOB_EMBEDDINGS", "JOB_DUPLICATE_THRESHOLD"]);
  });

  it("embeds the saved job once Paul turns them on and picks a threshold, and only once", async () => {
    sent.length = 0;
    await set("job_embeddings", true);
    await set("duplicate_threshold", 0.9);
    const first = await run();
    const second = await run();
    expect([first, second, sent.length]).toEqual([
      { kind: "ran", embedded: 1, suggested: 0 },
      { kind: "ran", embedded: 0, suggested: 0 },
      1,
    ]);
  });
});

describe("prepPlanPorts (NS-355 slice 2)", () => {
  let real: Db;
  let close: () => Promise<void>;
  let candidateId: CandidateId;
  let applicationId: string;
  const config = { timeZone: "UTC", workingHours: { start: 540, end: 1020 }, bufferMinutes: 15 };

  beforeEach(async () => {
    ({ db: real, close } = await createTestDb());
    const seeded = await seedApplication(real, "submitted");
    candidateId = CandidateId.parse(seeded.candidateId);
    applicationId = seeded.applicationId;
    // The plan should wait for Paul here, as with no rule of his (ADR-0053's built-in rule paused).
    await pauseBuiltInKindRules(real, candidateId);
  });
  afterEach(() => close());

  // A confirmed interview a week from now, so the planner has days before it.
  async function confirmedInterview(): Promise<void> {
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const stored = await recordInterviewDetection(real, {
      candidateId,
      detection: {
        applicationId,
        calendarEventId: "a1b2c3d4e5f6g7h8",
        format: "technical",
        start,
        end: new Date(start.getTime() + 60 * 60 * 1000),
        interviewerCount: 1,
      },
    });
    if (!stored.ok) throw new Error("not detected");
    const decided = await decideInterview(real, {
      candidateId,
      detectionId: stored.value.detectionId,
      decision: "confirmed",
    });
    if (!decided.ok) throw new Error("not decided");
  }

  it("plans a confirmed interview and files its plan with the Gate once, however often it runs", async () => {
    await confirmedInterview();
    const plan = prepPlanPorts(real, config).plan;
    if (plan === null) throw new Error("no plan port");
    const first = await plan(candidateId);
    const second = await plan(candidateId);
    const waiting = await listPendingApprovals(real, candidateId);
    expect([
      first.proposed,
      first.filed,
      second.proposed,
      second.filed,
      second.waiting,
      waiting.map((r) => r.kind),
    ]).toEqual([1, 1, 0, 0, 1, ["prep_plan"]]);
  });

  it("has no plan port while the prep settings are bad", () => {
    expect(prepPlanPorts(real, null).plan).toBe(null);
  });
});

describe("each loop's pass is recorded for Status (NS-351 slice 3)", () => {
  it("names only activities the pipeline pool has, covering every loop in the catalog", () => {
    const pools = workerActivities(db, loadWorkerConfig({}), launch);
    const names = Object.keys(LOOP_ACTIVITIES);
    const loops = new Set(
      Object.values(LOOP_ACTIVITIES).flatMap((r) =>
        ["inbox", "interviews", "gmail_drafts", "prep_writes"].map((what) =>
          r.loop({ candidateId: "x", what }),
        ),
      ),
    );
    expect([
      names.filter((n) => typeof (pools.pipeline as Record<string, unknown>)[n] !== "function"),
      WORKER_LOOPS.filter((l) => !loops.has(l)),
    ]).toEqual([[], []]);
  });

  describe("on the database", () => {
    let real: Db;
    let close: () => Promise<void>;
    let candidateId: string;

    // Opened and seeded in the hook, under the 30 s hookTimeout: a start inside the test body
    // counted against the 5 s test limit and timed out on busy runners (NS-400), and so did the
    // seed, the first writes on a freshly migrated database (about 0.8 s alone, 6 s on a loaded
    // runner; #907).
    beforeEach(async () => {
      ({ db: real, close } = await createTestDb());
      ({ candidateId } = await seedApplication(real, "queued"));
    });
    // `close` is unset when the open itself failed; that failure is the one to read.
    afterEach(() => close?.());

    it("records a stale-claim sweep pass as ran, on the real write path", async () => {
      const pools = workerActivities(real, loadWorkerConfig({}), launch);
      await pools.pipeline.sweepStaleClaims({ candidateId });
      expect(await readLoopPasses(real, CandidateId.parse(candidateId))).toEqual([
        { loop: "stale_sweep", outcome: "ran", minutesAgo: 0 },
      ]);
    });
  });
});

describe("accountStepsPorts (NS-322 slice 3d-2b)", () => {
  const READS = {
    client: { clientId: "test-client", clientSecret: "test-secret" },
    vaultKeyFile: "/nonexistent/vault-key",
  };
  const ACCOUNT = {
    tenantKey: "workday:acme",
    mode: "create" as const,
    email: "applicant@example.com",
    noticeSha256: null,
  };
  const noAccess = async (): Promise<never> => {
    throw new Error("no Google reads in this test");
  };
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    candidate = CandidateId.parse((await seedApplication(testDb, "queued")).candidateId);
  });
  afterEach(() => close());

  it("binds nothing while the stored Google reads aren't set up, so the gateway refuses account steps", () => {
    expect(accountStepsPorts(testDb, null, noAccess)).toBe(undefined);
  });

  it("prechecks each call's own tenant: a registered one waits while creation is paused, another goes on", async () => {
    await registerTenant(testDb, {
      candidateId: candidate,
      tenantKey: ACCOUNT.tenantKey,
      tenantUrl: "https://acme.wd1.myworkdayjobs.com/",
      accountEmail: ACCOUNT.email,
    });
    await setKillSwitch(testDb, {
      candidateId: candidate,
      subsystem: "account_create",
      enabled: false,
      actor: "system",
      reason: "test",
    });
    const steps = accountStepsPorts(testDb, READS, noAccess);
    expect([
      await steps?.precheck(candidate, ACCOUNT),
      await steps?.precheck(candidate, { ...ACCOUNT, tenantKey: "workday:globex" }),
    ]).toEqual([{ heldBack: "paused" }, "go"]);
  });

  it("hands a browser with no account view to Paul before reading the vault key's file", async () => {
    const steps = accountStepsPorts(testDb, READS, noAccess);
    const nothing = async (): Promise<never> => {
      throw new Error("never reached");
    };
    const driver: GenericFormDriver = { open: nothing, fillAndSubmit: nothing, close: nothing };
    const outcome = await steps?.run({
      candidateId: candidate,
      claimId: "00000000-0000-4000-8000-000000000000",
      account: ACCOUNT,
      applyUrl: "https://acme.wd1.myworkdayjobs.com/External/job/Remote/Engineer_R1",
      driver,
    });
    expect(outcome).toEqual({ kind: "needs_human", reason: "page_changed" });
  });
});

describe("oracleStepsPorts (NS-391 slice 3d-2)", () => {
  const READS = {
    client: { clientId: "test-client", clientSecret: "test-secret" },
    vaultKeyFile: "/nonexistent/vault-key",
  };
  const noAccess = async (): Promise<never> => {
    throw new Error("no Google reads in this test");
  };
  let testDb: Db;
  let close: () => Promise<void>;
  let seeded: { candidateId: string; applicationId: string };
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    seeded = await seedApplication(testDb, "submitting");
  });
  afterEach(() => close());

  it("shares one verification port between the account steps and the Oracle sign-in, so the held-token cap is the worker's", () => {
    const first = verificationPortFor(testDb, noAccess);
    expect(verificationPortFor(testDb, noAccess)).toBe(first);
    const ownClock = { now: () => new Date(), sleep: async () => {} };
    expect(verificationPortFor(testDb, noAccess, undefined, ownClock)).not.toBe(first);
    const pick = () => async () => null;
    const picked = verificationPortFor(testDb, noAccess, pick);
    expect([verificationPortFor(testDb, noAccess, pick) === picked, picked === first]).toEqual([
      true,
      false,
    ]);
  });

  it("binds nothing while the stored Google reads aren't set up, so the gateway refuses an Oracle package", () => {
    expect(oracleStepsPorts(testDb, null, noAccess)).toBe(undefined);
  });

  it("answers no employer question until the pipeline's rule is bound, so a required one stops", async () => {
    const steps = oracleStepsPorts(testDb, READS, noAccess);
    const keyFor = await steps?.keyForQuestion({
      candidateId: CandidateId.parse(seeded.candidateId),
      applicationId: seeded.applicationId,
    });
    expect(keyFor?.("Are you legally authorized to work in the country of this job?")).toBe(null);
  });

  it("binds the pipeline's question rule in the worker, answering from Paul's stored settings (slice 4b)", async () => {
    const candidateId = CandidateId.parse(seeded.candidateId);
    await setProfileSetting(testDb, { candidateId, field: "needs_sponsorship", value: "no" });
    const keyFor = await boundOracleSteps(testDb, READS, noAccess)?.keyForQuestion({
      candidateId,
      applicationId: seeded.applicationId,
    });
    expect(keyFor?.("Will you now or in the future require visa sponsorship?")).toEqual({
      source: "setting",
      field: "needs_sponsorship",
      qualifier: null,
    });
  });

  it("registers the site under the package's email when the sign-in's reads are asked for", async () => {
    const candidateId = CandidateId.parse(seeded.candidateId);
    const ports = await oracleStepsPorts(testDb, READS, noAccess)?.signIn({
      candidateId,
      applicationId: seeded.applicationId,
      tenantKey: "oracle:acme",
      siteUrl: "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/",
      email: "ada@example.com",
    });
    expect(await ports?.readTenant()).toEqual({
      status: "none",
      email: "ada@example.com",
      paulOwned: false,
    });
  });
});

// NS-375: the Gmail pass keeps the inbox run's report instead of dropping it, so a step that
// stopped partway reaches the activity, which letters it. The run is a stand-in: no Gmail.
describe("googleReadsPorts' inbox run (NS-375)", () => {
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    candidate = CandidateId.parse((await seedApplication(testDb, "queued")).candidateId);
  });
  afterEach(() => close());

  it("answers the steps the run's report says stopped, in the run's order", async () => {
    const report = {
      pollStoppedBy: "FutureCursorError",
      classifyStoppedBy: null,
      statusStoppedBy: null,
      gradeStoppedBy: "RecruiterExtractOff",
      replyStoppedBy: null,
      nudgeStoppedBy: null,
    };
    const ports = googleReadsPorts(
      testDb,
      { googleReads: null, draftingLlm: null, featureEnv: {} },
      () => {},
      (async () => report) as never,
    );
    const stops = await ports.run("inbox", candidate, new GoogleReadToken("test-access-token"));
    expect(stops).toEqual([
      { step: "poll", by: "FutureCursorError" },
      { step: "grade", by: "RecruiterExtractOff" },
    ]);
  });
  it("runs the inbox without a Claude key, with no model, once the reads are set up (NS-374 item 38)", async () => {
    const reads = {
      client: { clientId: "1-test.apps.googleusercontent.com", clientSecret: "test-secret" },
      vaultKeyFile: "/keys/test.key",
    };
    let gateway: unknown = "not run";
    const ports = googleReadsPorts(
      testDb,
      { googleReads: reads, draftingLlm: null, featureEnv: {} },
      () => {},
      (async (deps: { gateway: unknown }) => {
        gateway = deps.gateway;
        return {
          pollStoppedBy: null,
          classifyStoppedBy: null,
          statusStoppedBy: null,
          gradeStoppedBy: null,
          replyStoppedBy: null,
          nudgeStoppedBy: null,
        };
      }) as never,
    );
    await ports.run("inbox", candidate, new GoogleReadToken("test-access-token"));
    expect([ports.ready("inbox"), ports.ready("interviews"), gateway]).toEqual([true, true, null]);
  });
});

describe("this file's test databases (NS-400)", () => {
  // Opening PGlite takes 3.5–10 s on a busy runner: inside a test body it counts against Vitest's
  // 5 s test limit and times out, so every open belongs in a hook (the 30 s hookTimeout).
  it("opens every database in a beforeEach or beforeAll, never in a test's own body", () => {
    const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
    // Openers as whole names only, so `submit(` or `re.test(` is never one, and `it.each(…)(` or
    // `test.only(` is: a test's own body. The nearest opener before a call is the block it runs in.
    const opener = /(?<![\w.$])(?:(it|test)(?:\.\w+)*|before(?:Each|All))\(/g;
    const inBodies = [...source.matchAll(/(?<![\w.$])createTestDb\(/g)]
      .map((call) => {
        const before = [...source.slice(0, call.index).matchAll(opener)].at(-1);
        return {
          line: source.slice(0, call.index).split("\n").length,
          inTest: Boolean(before?.[1]),
        };
      })
      .filter((c) => c.inTest)
      .map((c) => c.line);
    expect(inBodies).toEqual([]);
  });
});

describe("the question-confirm step's binding (NS-374 item 10)", () => {
  const temporal = () => {
    throw new Error("no Temporal in this test");
  };
  let testDb: Db;
  let close: () => Promise<void>;
  let candidate: CandidateId;
  let application: string;
  beforeEach(async () => {
    ({ db: testDb, close } = await createTestDb());
    const seeded = await seedApplication(testDb, "queued");
    candidate = CandidateId.parse(seeded.candidateId);
    application = seeded.applicationId;
  });
  afterEach(() => close());

  it("hands the package step the run's own candidate's confirm port", async () => {
    const forCandidates: CandidateId[] = [];
    const ports = pipelinePorts(
      testDb,
      temporal,
      undefined,
      null,
      {},
      {
        confirm: (candidateId) => {
          forCandidates.push(candidateId);
          return async () => {
            throw new Error("never called: this application has no form");
          };
        },
      },
    );
    const result = await ports.prepare(candidate, application);
    expect([forCandidates, result.kind]).toEqual([[candidate], "needs_human"]);
  });
});

describe("the starter's queue (NS-423)", () => {
  const oracle =
    "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1001";
  const career = "https://careers.example.com/jobs/1001";

  it("takes no Oracle posting while the stored Google reads aren't set up, and takes it once they are", () => {
    expect([
      starterMayOpen(false)(oracle),
      starterMayOpen(false)(career),
      starterMayOpen(true)(oracle),
    ]).toEqual([false, true, true]);
  });

  it("never takes a site whose terms forbid automated use, reads or not", () => {
    const prohibited = "https://www.linkedin.com/jobs/view/1001";
    expect([starterMayOpen(true)(prohibited), starterMayOpen(false)(prohibited)]).toEqual([
      false,
      false,
    ]);
  });
});

// NS-527: the provider poll holds the board poll's lease, so one sourcing pass runs at a time.
describe("providerPollPorts' lease", () => {
  let leaseDb: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db: leaseDb, close } = await createTestDb());
  });
  afterAll(() => close());
  // Off, so the pass sends nothing: only the lease is under test.
  const off = { on: false, apiKey: null, dailyRequests: 4, monthlyRequests: 90 };
  const titled = async (candidateId: CandidateId) => {
    await savePreferences(leaseDb, {
      candidateId,
      values: {
        titles: ["Backend Engineer"],
        seniority: [],
        locations: [],
        remote: [],
        dealbreakers: [],
        compFloor: null,
        compTarget: null,
        currency: "USD",
        queueAt: 80,
        suggestAt: 60,
      },
      now: new Date(),
    });
  };

  it("answers busy and asks nothing while another sourcing pass holds the lease", async () => {
    const { candidateId } = await seedApplication(leaseDb, "queued");
    const id = CandidateId.parse(candidateId);
    await titled(id);
    expect(await takePollLease(leaseDb, id, randomUUID())).toBe(true);
    expect(await providerPollPorts(leaseDb, off).pass(id)).toEqual({ status: "busy" });
  });

  it("releases the lease after its pass, so the board poll can take it", async () => {
    const { candidateId } = await seedApplication(leaseDb, "queued");
    const id = CandidateId.parse(candidateId);
    await titled(id);
    const result = await providerPollPorts(leaseDb, off).pass(id);
    expect([result, await takePollLease(leaseDb, id, randomUUID())]).toEqual([
      { status: "off" },
      true,
    ]);
  });
});
