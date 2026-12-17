import { existsSync } from "node:fs";
import {
  applySchema,
  type Db,
  decideApprovals,
  genericPackageSchema,
  listOpenHandoffs,
  loadApplyLimits,
  profileSchema,
  readDecisionPackage,
  readPackageInputs,
  readStoredFile,
  saveTailoredResume,
  schema,
  setAddress,
  setCompanyDomain,
  setContact,
  setProfileSetting,
  tickGenericLaterValues,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId, liftHeadlessFreezeForTests } from "@northstar/domain";
import {
  dbOracleSteps,
  dbPorts,
  launchFormDriver,
  launchGenericDriver,
  submitApplication,
  type VerificationPort,
} from "@northstar/gateways";
import { oracleQuestionRule, prepareOraclePackage } from "@northstar/pipeline";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { chromium } from "playwright-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApplyActivities } from "./activities/apply.js";
import {
  OFF_HOST_ASSET,
  ORACLE_CODE,
  ORACLE_HOST,
  ORACLE_POSTING,
  type OracleTraffic,
  type OracleWalk,
  oraclePage,
  QUESTION_ID,
  routedOracleChromium,
} from "./test/oracle-site.js";
import { browserPorts, genericAddressChecks } from "./wiring.js";

// An Oracle Recruiting Cloud application end to end in real Chromium (NS-391, #817): an approved
// package through the worker's submission activity and the Apply Gateway, with the real general
// driver, its guard and checking proxy, the emailed-code sign-in and the sections on a synthetic
// flow built from the 2026-12-10 recording, served through a browser route that aborts every other
// host. Only the site and the emailed code are fakes: the verification port hands back a
// placeholder code, since the worker's own port reads Paul's Gmail. Ports are bound as
// `workerActivities` binds them otherwise. Synthetic data only: "Example Corp" and example.com.

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
// Never skipped in CI: a missing browser fails the test there, as the beta test does.
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const TIMEOUT_MS = 180_000;
const CONTACT = {
  firstName: "Test",
  lastName: "Person",
  email: "test@example.com",
  phone: "+1 555 0100",
};
// A synthetic postal address with no second line or county (the stub has no county box).
const ADDRESS = {
  country: "United States",
  addressLine1: "1 Example Street",
  addressLine2: null,
  city: "Springfield",
  region: "NY",
  postalCode: "10001",
  county: null,
};
// Paul's answer to the walk's employer question, offered to him to tick in To approve.
const AGE = { source: "setting", field: "age_18_or_older", qualifier: null } as const;

// The gateway's spans, to tell apart stops that share a handoff reason.
const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

// These tests cover Oracle's kept code while headless sending is frozen to Greenhouse, Ashby and
// Lever (NS-477): the freeze is lifted for each test and put back after it.
let restoreFreeze: () => void = () => {};
beforeEach(async () => {
  restoreFreeze = liftHeadlessFreezeForTests();
  exporter.reset();
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "queued");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, new Date());
  // The job's own posting on the Oracle site, with no ATS: the producer builds from it.
  await db.insert(schema.jobSource).values({
    candidateId,
    jobId: seeded.jobId,
    url: ORACLE_POSTING,
    method: "jsonld",
    ats: null,
    atsPostingId: null,
  });
  // The company's own mail domain Paul entered: the code's sender.
  await setCompanyDomain(db, {
    candidateId,
    companyId: seeded.companyId,
    domain: "examplecorp.example.com",
    action: "add",
  });
  await setContact(db, { candidateId, contact: CONTACT });
  await setAddress(db, { candidateId, address: ADDRESS });
  await setProfileSetting(db, { candidateId, field: "age_18_or_older", value: "yes" });
  await writeProfileImport(db, {
    candidateId,
    fileName: "resume.txt",
    textSha256: "e".repeat(64),
    promptVersion: 1,
    model: "claude-opus-5-5",
    traceId: null,
    call: {},
    extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
  });
  const [source] = await db
    .select({ id: profileSchema.profileSource.id })
    .from(profileSchema.profileSource);
  await saveTailoredResume(db, {
    candidateId,
    jobId: seeded.jobId,
    profileSourceId: source?.id ?? "",
    resume: {},
    validation: { ok: true },
    score: {},
    droppedSkills: [],
    summary: {
      lines: 0,
      atoms: 0,
      addedSkills: 0,
      droppedSkills: 0,
      notClaimed: 0,
      keywordsCovered: 0,
      keywordsTotal: 0,
      titleMatch: "none",
      atsPass: true,
      valid: true,
      failures: 0,
    },
    pdf: new TextEncoder().encode("%PDF-1.7 synthetic"),
  });
});
afterEach(async () => {
  restoreFreeze();
  await close();
});

const NO_NETWORK = {
  lookup: async (): Promise<never> => {
    throw new Error("no lookups in this test");
  },
  connect: (): never => {
    throw new Error("no outgoing connections in this test");
  },
};

// The emailed code: the window opens, and the wait answers the placeholder code.
const verification: VerificationPort = {
  open: async () => ({ ok: true, windowId: "w1" }),
  wait: async () => ({
    status: "verified",
    windowId: "w1",
    kind: "code",
    secret: { reveal: () => ORACLE_CODE },
  }),
};

// Files the Oracle package, with Paul's tick of his age answer when asked (his edit of the waiting
// request, as To approve files it), approves it as Paul and moves past the undo window; then binds
// the submission activity over the given walk.
async function approvedRun(walk: OracleWalk, { tick = false } = {}) {
  const filed = await prepareOraclePackage(db, { candidateId, applicationId });
  if (filed.kind !== "filed") throw new Error(`not filed: ${filed.kind}`);
  let requestId = filed.requestId;
  if (tick) {
    const ticked = await tickGenericLaterValues(db, {
      candidateId,
      requestId,
      values: [{ key: AGE, value: "Yes", maxUses: 1 }],
    });
    if (!ticked.ok) throw new Error(`not ticked: ${ticked.error.kind}`);
    requestId = ticked.value.requestId;
  }
  const [stored] = (
    await db
      .select({
        requestId: genericPackageSchema.genericApplicationPackage.requestId,
        sha256: genericPackageSchema.genericApplicationPackage.contentSha256,
        pkg: genericPackageSchema.genericApplicationPackage.package,
      })
      .from(genericPackageSchema.genericApplicationPackage)
  ).filter((row) => row.requestId === requestId);
  if (stored === undefined) throw new Error("no stored package");
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision: "approve",
  });
  const decision = decided.ok ? decided.value[0]?.result : undefined;
  if (decision === undefined || !decision.ok) throw new Error("not approved");
  await setGateClock(db, new Date(Date.now() + 3 * 60_000));

  const traffic: OracleTraffic = { requests: [], submits: 0, sent: [] };
  const chromiumPath = CHROMIUM ?? "";
  const activities = createApplyActivities(
    (input, onStep) =>
      submitApplication(
        dbPorts(
          db,
          {
            ...browserPorts(input.candidateId, chromiumPath, {
              readFile: (c, sha256) => readStoredFile(db, c, sha256),
              launch: launchFormDriver,
              launchGeneric: (options) =>
                launchGenericDriver(
                  // The real proxy, refusing every lookup and dial: even a connection the route
                  // never sees (a guard's WebSocket, a browser preconnect) can't reach the network.
                  { ...options, proxyPorts: NO_NETWORK },
                  routedOracleChromium(() => oraclePage(walk), traffic),
                ),
              // The real rule, over a lookup that names one public address for the made-up host.
              checks: genericAddressChecks(async () => ["93.184.216.34"]),
            }),
            onStep,
            oracleSteps: dbOracleSteps(db, {
              verification,
              // The pipeline's own question rule, as the worker binds it.
              keyForQuestion: oracleQuestionRule(db),
            }),
          },
          loadApplyLimits({}),
        ),
        input,
      ),
    (c, named) => readDecisionPackage(db, c, named),
  );
  const args = {
    candidateId,
    applicationId,
    decisionId: decision.value.decisionId,
    packageSha256: stored.sha256,
  };
  return {
    traffic,
    email: stored.pkg.contact.email,
    run: () => activities.submitApplication(args),
  };
}

const status = async () =>
  (await readPackageInputs(db, candidateId, applicationId))?.application.status;
const handoffReasons = async () => (await listOpenHandoffs(db, candidateId)).map((h) => h.reason);
// The host of each request the browser made to anything but the made-up Oracle site (all
// aborted by the route): only the page's own stylesheet host is expected.
const offHost = (traffic: OracleTraffic) =>
  traffic.requests
    .map((r) => r.split(" ")[1]?.split("/")[0])
    .filter((host) => host !== ORACLE_HOST);
const OFF_HOST = OFF_HOST_ASSET.split("/")[0];
// How the sections' walk ended, from the gateway's span: `form_changed` alone can't tell saved
// items from a page the reader doesn't know.
const sectionsEnded = () =>
  exporter
    .getFinishedSpans()
    .filter((s) => s.name === "apply.submit")
    .map((s) => s.attributes["northstar.apply.oracle_sections"]);
// The fields the handoff names as missing, from its stored event (names only, never a value).
const missingFields = async () =>
  (
    await db
      .select({ type: schema.domainEvent.type, payload: schema.domainEvent.payload })
      .from(schema.domainEvent)
  )
    .filter((e) => e.type === "apply_submission.needs_human")
    .map((e) => e.payload.missingFields ?? null);

describe.runIf(RUNS)("an Oracle application in real Chromium (NS-391)", () => {
  it(
    "keeps proof and never repeats a confirmed Oracle submission",
    async () => {
      const { traffic, run } = await approvedRun("confirmed");
      await run();
      expect(await status()).toBe("submitted");
      await run();
      expect(traffic.submits).toBe(1);
      expect(await handoffReasons()).toEqual([]);
      expect(await db.select().from(applySchema.submissionProof)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
  it(
    "signs in with the emailed code, fills every section, presses Submit once and hands off for Paul",
    async () => {
      const { traffic, run } = await approvedRun("plain");
      const result = await run();
      const proofs = await db.select().from(applySchema.submissionProof);
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        status: await status(),
        handoffs: await handoffReasons(),
        sections: sectionsEnded(),
        proofs: proofs.length,
        offHost: [...new Set(offHost(traffic))],
      }).toEqual({
        result: "no_confirmation",
        submits: 1,
        status: "needs_human",
        handoffs: ["no_confirmation"],
        sections: ["ready_to_submit"],
        proofs: 0,
        offHost: [OFF_HOST],
      });
    },
    TIMEOUT_MS,
  );

  it(
    "sends the package's email, Paul's name, phone, address and signature, and an empty honeypot",
    async () => {
      const { traffic, email, run } = await approvedRun("plain");
      await run();
      const [sent] = traffic.sent;
      expect({
        email: sent?.["primary-email"],
        honeypot: sent?.["honey-pot"],
        firstName: sent?.firstName,
        lastName: sent?.lastName,
        preferredName: sent?.namInformation15,
        middleName: sent?.middleNames,
        phoneCode: sent?.phoneNumber,
        // The site regrouped what was typed; the digits are Paul's.
        phoneDigits: sent?.phone?.replace(/\D/g, ""),
        country: sent?.country,
        postalCode: sent?.postalCode,
        city: sent?.city,
        state: sent?.region2,
        street: sent?.addressLine1,
        secondLine: sent?.addressLine2,
        link: sent?.["siteLink-1"],
        signature: sent?.fullName,
      }).toEqual({
        email,
        honeypot: "",
        firstName: "Test",
        lastName: "Person",
        preferredName: "Test Person",
        middleName: "",
        phoneCode: "+1 United States",
        phoneDigits: "15550100",
        country: "United States",
        postalCode: "10001",
        city: "Springfield",
        state: "NY",
        street: "1 Example Street",
        secondLine: "",
        link: "",
        signature: "Test Person",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "presses Submit only once when the same approval's run is called again",
    async () => {
      const { traffic, run } = await approvedRun("plain");
      await run();
      const again = await run();
      expect({
        again: again.kind === "done" && [again.reason, again.replayed],
        submits: traffic.submits,
        handoffs: await handoffReasons(),
        offHost: [...new Set(offHost(traffic))],
      }).toEqual({
        again: ["no_confirmation", true],
        submits: 1,
        handoffs: ["no_confirmation"],
        offHost: [OFF_HOST],
      });
    },
    TIMEOUT_MS,
  );

  it(
    "answers an employer question from the setting Paul ticked, then presses Submit once",
    async () => {
      const { traffic, run } = await approvedRun("question", { tick: true });
      const result = await run();
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        answer: traffic.sent[0]?.[QUESTION_ID],
        sections: sectionsEnded(),
      }).toEqual({
        result: "no_confirmation",
        submits: 1,
        answer: "Y",
        sections: ["ready_to_submit"],
      });
    },
    TIMEOUT_MS,
  );

  it(
    "stops before Submit on an employer question whose setting Paul didn't tick",
    async () => {
      const { traffic, run } = await approvedRun("question");
      const result = await run();
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        handoffs: await handoffReasons(),
        missing: await missingFields(),
        offHost: [...new Set(offHost(traffic))],
      }).toEqual({
        result: "unmapped_required",
        submits: 0,
        handoffs: ["unmapped_required"],
        missing: [[QUESTION_ID]],
        offHost: [OFF_HOST],
      });
    },
    TIMEOUT_MS,
  );

  it(
    "leaves items Paul saved on the site from an earlier application as they are, and presses Submit once",
    async () => {
      const { traffic, run } = await approvedRun("saved");
      const result = await run();
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        sections: sectionsEnded(),
        offHost: [...new Set(offHost(traffic))],
      }).toEqual({
        result: "no_confirmation",
        submits: 1,
        sections: ["ready_to_submit"],
        offHost: [OFF_HOST],
      });
    },
    TIMEOUT_MS,
  );
});
