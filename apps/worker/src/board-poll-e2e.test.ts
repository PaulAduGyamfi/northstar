import {
  addWatch,
  type Db,
  listJobs,
  listWatches,
  readDirectOnly,
  schema,
  setFeatureSetting,
  setKillSwitch,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import type { FetchDeps } from "@northstar/sources";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBoardPollActivities } from "./activities/board-poll.js";
import { boardPollPorts } from "./wiring.js";

// The worker's board poll on the real write paths (NS-294): a watched Greenhouse board that is due
// is read through the fake web, its posting saved as a job, and the board's next poll scheduled; a
// second pass right after reads nothing, since the board is no longer due. PGlite, synthetic data
// only, no network.

const BOARD_URL =
  "https://boards-api.greenhouse.io/v1/boards/globex/jobs?content=true&pay_transparency=true";
const BOARD = {
  jobs: [
    {
      id: 4012345,
      title: "Backend Engineer",
      location: { name: "Remote" },
      content: "Build services in TypeScript.",
      updated_at: "2026-11-28T10:00:00Z",
    },
  ],
};
const ALERTS = { quiet: null, timeZone: "UTC", tier1InQuietHours: true };

// Only the board answers; every host is public; requests are counted.
function fakeWeb() {
  const requests: string[] = [];
  const deps: FetchDeps = {
    resolve: async () => ["93.184.216.34"],
    fetch: (async (input: string | URL | Request) => {
      requests.push(String(input));
      return String(input) === BOARD_URL
        ? new Response(JSON.stringify(BOARD), { headers: { "content-type": "application/json" } })
        : new Response("not found", { status: 404 });
    }) as typeof fetch,
  };
  return { deps, requests };
}

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Candidate" })
    .returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  // Watched an hour ago, so it is due now.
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

afterEach(async () => {
  await close();
});

describe("the worker's board poll on the real write paths (NS-294)", () => {
  it("reads a due board once, saves its posting as a job, and reads nothing on the next pass", async () => {
    const web = fakeWeb();
    const poll = createBoardPollActivities(
      boardPollPorts(db, { alerts: ALERTS, alertProblem: null }, { board_poll: "on" }, web.deps),
    );
    const first = await poll.pollBoards({ candidateId });
    const second = await poll.pollBoards({ candidateId });
    // No resume is imported here, so each pass says scoring couldn't run (NS-379).
    const rest = { failed: 0, quarantined: 0, paused: 0, alerted: true };
    const unscored = { scoring: "no_profile", scored: 0 };
    expect([first, second]).toEqual([
      { on: true, boards: 1, added: 1, ...rest, ...unscored },
      { on: true, boards: 0, added: 0, ...rest, ...unscored },
    ]);
    expect(web.requests).toEqual([BOARD_URL]);
    const jobs = await listJobs(db, candidateId);
    expect(jobs.map((j) => [j.title, j.status])).toEqual([["Backend Engineer", "ready"]]);
  });

  it("reads nothing while its source:greenhouse switch is off, and keeps the board due", async () => {
    await setKillSwitch(db, {
      candidateId,
      subsystem: "source:greenhouse",
      enabled: false,
      actor: "user",
      reason: "Paused for a test",
    });
    const web = fakeWeb();
    const poll = createBoardPollActivities(
      boardPollPorts(db, { alerts: ALERTS, alertProblem: null }, { board_poll: "on" }, web.deps),
    );
    expect(await poll.pollBoards({ candidateId })).toEqual({
      on: true,
      boards: 1,
      added: 0,
      failed: 0,
      quarantined: 0,
      paused: 1,
      alerted: true,
      scoring: "no_profile",
      scored: 0,
    });
    expect(web.requests).toEqual([]);
    const [watch] = await listWatches(db, candidateId);
    expect(watch?.lastPolledAt ?? null).toBeNull();
  });

  it("follows Paul's setting in the app over WORKER_BOARD_POLL on every pass (NS-351)", async () => {
    const web = fakeWeb();
    const poll = createBoardPollActivities(
      boardPollPorts(db, { alerts: ALERTS, alertProblem: null }, { board_poll: "on" }, web.deps),
    );
    await setFeatureSetting(db, { candidateId, key: "board_poll", value: false });
    const off = await poll.pollBoards({ candidateId });
    await setFeatureSetting(db, { candidateId, key: "board_poll", value: true });
    const on = await poll.pollBoards({ candidateId });
    expect([off, on.on, web.requests]).toEqual([{ on: false }, true, [BOARD_URL]]);
  });
});

it("removes a direct-only match when the next poll sees the same link in a feed", async () => {
  const web = fakeWeb();
  const url = "https://jobs.example.com/roles";
  const original = web.deps.fetch;
  web.deps.fetch = async (input, init) =>
    String(input) === url
      ? Response.json({
          "@graph": [
            {
              "@type": "JobPosting",
              title: "Backend Engineer",
              hiringOrganization: { name: "Globex" },
              url: "https://boards.greenhouse.io/globex/jobs/4012345",
            },
          ],
        })
      : original(input, init);
  const poll = createBoardPollActivities(
    boardPollPorts(db, { alerts: ALERTS, alertProblem: null }, { board_poll: "on" }, web.deps),
  );
  await poll.pollBoards({ candidateId });
  const [job] = await listJobs(db, candidateId);
  expect(await readDirectOnly(db, candidateId)).toEqual(new Set([job?.id]));
  await addWatch(db, {
    candidateId,
    now: new Date(Date.now() - 3600000),
    watch: { ats: "feed", board: url, url, tier: 1 },
  });
  await poll.pollBoards({ candidateId });
  expect(await readDirectOnly(db, candidateId)).toEqual(new Set());
  expect(await listJobs(db, candidateId)).toHaveLength(1);
});
