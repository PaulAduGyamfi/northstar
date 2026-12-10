import { existsSync } from "node:fs";
import {
  applySchema,
  type Db,
  decideApprovals,
  listOpenHandoffs,
  loadApplyLimits,
  profileSchema,
  readDecisionPackage,
  readPackageInputs,
  readStoredFile,
  saveTailoredResume,
  schema,
  setCompanyDomain,
  setContact,
  writeProfileImport,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import {
  dbOracleSteps,
  dbPorts,
  launchFormDriver,
  launchGenericDriver,
  submitApplication,
  type VerificationPort,
} from "@northstar/gateways";
import { prepareOraclePackage } from "@northstar/pipeline";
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
// No phone by default: the recorded phone box reformats what is typed, and the site's read-back
// needs it character for character, so a typed phone stops the run (the `phone` case below).
const CONTACT = {
  firstName: "Test",
  lastName: "Person",
  email: "test@example.com",
  phone: null,
};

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

beforeEach(async () => {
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
    validation: {},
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
afterEach(() => close());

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

// Files the Oracle package, approves it as Paul and moves past the undo window; then binds the
// submission activity over the given walk.
async function approvedRun(walk: OracleWalk, phone: string | null = null) {
  if (phone !== null) await setContact(db, { candidateId, contact: { ...CONTACT, phone } });
  const filed = await prepareOraclePackage(db, { candidateId, applicationId });
  if (filed.kind !== "filed") throw new Error(`not filed: ${filed.kind}`);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [filed.requestId],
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
              // The pipeline's question rule isn't bound yet (slice 4b): no question is answered.
              keyForQuestion: async () => () => null,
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
    packageSha256: filed.packageSha256,
  };
  return { traffic, run: () => activities.submitApplication(args) };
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
    "signs in with the emailed code, fills the sections, presses Submit once and hands off for Paul",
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
    "sends the package's email, Paul's name, his signature and an empty honeypot",
    async () => {
      const { traffic, run } = await approvedRun("plain");
      await run();
      const [sent] = traffic.sent;
      expect({
        email: sent?.["primary-email"]?.endsWith("@example.com"),
        honeypot: sent?.["honey-pot"],
        firstName: sent?.firstName,
        lastName: sent?.lastName,
        phone: sent?.phone,
        signature: sent?.fullName,
      }).toEqual({
        email: true,
        honeypot: "",
        firstName: "Test",
        lastName: "Person",
        phone: "",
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
    "stops before Submit on a required employer question the package can't answer",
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
        missing: [["300000999-1"]],
        offHost: [OFF_HOST],
      });
    },
    TIMEOUT_MS,
  );

  it(
    "stops before Submit on the recorded required Preferred Full Name, which no package fills",
    async () => {
      const { traffic, run } = await approvedRun("preferred");
      const result = await run();
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        missing: await missingFields(),
      }).toEqual({ result: "unmapped_required", submits: 0, missing: [["namInformation15"]] });
    },
    TIMEOUT_MS,
  );

  it(
    "stops before Submit on an item the site saved from an earlier application",
    async () => {
      const { traffic, run } = await approvedRun("saved");
      const result = await run();
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        sections: sectionsEnded(),
        handoffs: await handoffReasons(),
        offHost: [...new Set(offHost(traffic))],
      }).toEqual({
        result: "form_changed",
        submits: 0,
        sections: ["unapproved_on_site"],
        handoffs: ["form_changed"],
        offHost: [OFF_HOST],
      });
    },
    TIMEOUT_MS,
  );

  // A known gap, pinned so it can't pass unnoticed: the recorded phone box reformats what is
  // typed, and the site's read-back is exact, so a package with Paul's phone stops in the first
  // section. A fix needs the reformatted value recorded (#817, Remaining).
  it(
    "stops before Submit when the phone box reformats the typed phone",
    async () => {
      const { traffic, run } = await approvedRun("plain", "+1 555 0100");
      const result = await run();
      expect({
        result: result.kind === "done" && result.reason,
        submits: traffic.submits,
        sections: sectionsEnded(),
      }).toEqual({ result: "form_changed", submits: 0, sections: ["unknown"] });
    },
    TIMEOUT_MS,
  );
});
