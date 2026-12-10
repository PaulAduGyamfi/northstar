import { type Db, fitSchema, saveIngestedJob, setKillSwitch } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import type { CandidateId } from "@northstar/domain";
import type { MessagesClient } from "@northstar/llm";
import type { FetchDeps } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBoardPollActivities } from "./activities/board-poll.js";
import { seedCandidate } from "./test/loop-harness.js";
import { boardPollPorts } from "./wiring.js";

// The job-match model's help in the worker's scoring pass (NS-191, #158), on the real write paths
// with a fake Anthropic client: no test calls the Claude API. Synthetic data only.

// No board to read: the pass only scores the job each test saves.
const deps: FetchDeps = {
  resolve: async () => ["93.184.216.34"],
  fetch: (async () => new Response("not found", { status: 404 })) as typeof fetch,
};

// A ready job with one requirement the synthetic resume's rules match (TypeScript) and one they
// can't (Kubernetes), so the pass has something to ask the model about. Board postings carry no
// requirements (only a link's JSON-LD or job-extract does), so it is saved as `jobs add` would.
async function saveJob(candidateId: CandidateId) {
  await saveIngestedJob(db, {
    candidateId,
    mergeInto: null,
    fields: {
      title: "Backend Engineer",
      company: "Globex",
      location: "Remote",
      remote: "remote",
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      salaryPeriod: null,
      seniority: null,
      requirements: ["Experience with TypeScript", "Experience running Kubernetes clusters"],
      niceToHaves: [],
      applyUrl: "https://job-boards.greenhouse.io/globex/jobs/4012345",
      ats: "greenhouse",
      description: "Build order services.",
      postedAt: new Date(Date.now() - 10 * 60_000),
    },
    source: {
      url: "https://job-boards.greenhouse.io/globex/jobs/4012345",
      method: "ats_api",
      ats: "greenhouse",
      atsPostingId: "4012345",
    },
  });
}

const ALERTS = { alerts: null, alertProblem: null };
const llm = { llm: { apiKey: "test-key" }, budget: { dailyUsd: null, monthlyUsd: null } };

// A client that counts its calls and fails each one, as a dropped connection would.
function failingClient() {
  let calls = 0;
  const client: MessagesClient = {
    create: async () => {
      calls++;
      throw new TypeError("fetch failed");
    },
  };
  return { client, calls: () => calls };
}

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

// The jobs a pass scored; a pass that is off or busy scored none.
const scored = (
  pass: Awaited<ReturnType<ReturnType<typeof createBoardPollActivities>["pollBoards"]>>,
) => ("scored" in pass ? pass.scored : 0);

const methods = async () =>
  (await db.select({ method: fitSchema.fitScore.method }).from(fitSchema.fitScore)).map(
    (r) => r.method,
  );

describe("the job-match model's help in the worker's board poll (NS-191)", () => {
  it("asks the model about what the rules left unmatched, and keeps the rules score when it fails", async () => {
    const candidateId = await seedCandidate(db, []);
    await saveJob(candidateId);
    const { client, calls } = failingClient();
    const poll = createBoardPollActivities(
      boardPollPorts(db, ALERTS, {}, deps, null, { llm, client }),
    );
    const pass = await poll.pollBoards({ candidateId });
    expect([scored(pass), calls() > 0, await methods()]).toEqual([1, true, ["rules"]]);
  });

  it("asks nothing while agent:job-match is paused, and still scores the job", async () => {
    const candidateId = await seedCandidate(db, []);
    await saveJob(candidateId);
    await setKillSwitch(db, {
      candidateId,
      subsystem: "agent:job-match",
      enabled: false,
      actor: "user",
      reason: "Paused for a test",
    });
    const { client, calls } = failingClient();
    const poll = createBoardPollActivities(
      boardPollPorts(db, ALERTS, {}, deps, null, { llm, client }),
    );
    const pass = await poll.pollBoards({ candidateId });
    expect([scored(pass), calls(), await methods()]).toEqual([1, 0, ["rules"]]);
  });

  it("asks nothing without a Claude key", async () => {
    const candidateId = await seedCandidate(db, []);
    await saveJob(candidateId);
    const pass = await createBoardPollActivities(
      boardPollPorts(db, ALERTS, {}, deps, null, null),
    ).pollBoards({ candidateId });
    expect([scored(pass), await methods()]).toEqual([1, ["rules"]]);
  });
});
