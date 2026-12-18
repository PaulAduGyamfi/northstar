import type { DedupeCandidate, JobFields, JobSourceInput, SaveResult } from "@northstar/db";
import { describe, expect, it } from "vitest";
import type { JobDataPorts } from "./client.js";
import { type ProviderPassDeps, providerPass } from "./pass.js";
import { atsJob, jobBoardJob, remoteJob } from "./test/answers.js";

// One provider pass (NS-527), offline: the client's synthetic answers through a fake fetch, and a
// fake store that keeps what is saved in memory. Invented jobs and companies.

type Saved = { fields: JobFields; source: JobSourceInput; mergeInto: string | null };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(
  answer: () => Response,
  over: Partial<{ titles: string[]; existing: DedupeCandidate[]; on: boolean }> = {},
) {
  const sent: string[] = [];
  const saves: Saved[] = [];
  const client: JobDataPorts = {
    config: { on: over.on ?? true, apiKey: "test-key", dailyRequests: 4, monthlyRequests: 90 },
    guard: {
      isOn: async () => true,
      acquire: async () => ({ allowed: true, probe: false }),
      report: async () => {},
    },
    requests: { count: async () => ({ today: 0, month: 0 }), record: async () => {} },
    fetch: async (url) => {
      sent.push(String(url));
      return answer();
    },
  };
  let next = 0;
  const deps: ProviderPassDeps & { discover?: unknown } = {
    client,
    preferences: async () => ({
      titles: over.titles ?? ["Backend Engineer"],
      seniority: [],
      locations: [],
      remote: ["remote"],
      dealbreakers: [],
      compFloor: null,
      compTarget: null,
      currency: "USD",
      queueAt: 80,
      suggestAt: 60,
    }),
    existing: async () => over.existing ?? [],
    store: {
      save: async (input: Saved): Promise<SaveResult> => {
        saves.push(input);
        return input.mergeInto
          ? { status: "merged", jobId: input.mergeInto }
          : { status: "created", jobId: `job-${++next}` };
      },
    },
  };
  return { deps, sent, saves };
}

describe("providerPass", () => {
  it("saves each career-site posting with the provider's id, and drops the job-board one", async () => {
    const h = harness(() => json([atsJob, remoteJob, jobBoardJob]));
    const result = await providerPass(h.deps);
    expect([result, h.saves.map((s) => [s.source.method, s.source.providerPostingId])]).toEqual([
      {
        status: "jobs",
        asked: 2,
        dropped: 1,
        created: 2,
        merged: 0,
        unchanged: 0,
        refused: 0,
        failed: 0,
        unsaved: 0,
      },
      [
        ["provider", "1900000001"],
        ["provider", "1900000002"],
      ],
    ]);
  });

  it("adds a repost of a job already saved as a source, never a second job", async () => {
    const existing: DedupeCandidate[] = [
      {
        jobId: "job-old",
        company: "Globex",
        title: "Backend Engineer",
        location: null,
        description: null,
        sources: [{ url: atsJob.url, ats: "greenhouse", atsPostingId: "1234567" }],
      },
    ];
    const h = harness(() => json([atsJob]), { existing });
    const result = await providerPass(h.deps);
    expect([result, h.saves[0]?.mergeInto]).toEqual([
      {
        status: "jobs",
        asked: 1,
        dropped: 0,
        created: 0,
        merged: 1,
        unchanged: 0,
        refused: 0,
        failed: 0,
        unsaved: 0,
      },
      "job-old",
    ]);
  });

  it("compares a posting against the ones saved earlier in the same answer", async () => {
    const h = harness(() => json([atsJob, { ...atsJob, id: 1_900_000_099 }]));
    await providerPass(h.deps);
    expect(h.saves.map((s) => s.mergeInto)).toEqual([null, "job-1"]);
  });

  it("keeps only the posting's own facts: no requirements, pay or level, remote from TELECOMMUTE", async () => {
    const h = harness(() => json([remoteJob]));
    await providerPass(h.deps);
    const f = h.saves[0]?.fields;
    expect([f?.requirements, f?.salaryMin, f?.seniority, f?.remote, f?.applyUrl]).toEqual([
      [],
      null,
      null,
      "remote",
      remoteJob.url,
    ]);
  });

  it("sends nothing and saves nothing without a title to ask for", async () => {
    const h = harness(() => json([atsJob]), { titles: [] });
    expect([await providerPass(h.deps), h.sent.length]).toEqual([{ status: "no_titles" }, 0]);
  });

  it("passes the client's other answers through as codes and saves nothing", async () => {
    const off = harness(() => json([atsJob]), { on: false });
    const limited = harness(() => json({}, 429));
    expect([
      await providerPass(off.deps),
      await providerPass(limited.deps),
      off.saves.length,
    ]).toEqual([{ status: "off" }, { status: "failed", code: "rate_limited" }, 0]);
  });

  it("counts a posting the store can't save and keeps going", async () => {
    const h = harness(() => json([atsJob, remoteJob]));
    const save = h.deps.store.save;
    let first = true;
    h.deps.store.save = async (input) => {
      if (first) {
        first = false;
        throw new Error("database down");
      }
      return save(input);
    };
    expect(await providerPass(h.deps)).toMatchObject({ created: 1, failed: 1 });
  });

  it("never hands a discover port to the save, even one a caller passed along", async () => {
    const h = harness(() => json([atsJob]));
    let discovered = 0;
    (h.deps as { discover?: unknown }).discover = async () => {
      discovered++;
    };
    await providerPass(h.deps);
    expect(discovered).toBe(0);
  });

  it("reads the stored jobs before asking, so a failed read never costs a request", async () => {
    const h = harness(() => json([atsJob]));
    h.deps.existing = async () => {
      throw new Error("database down");
    };
    await expect(providerPass(h.deps)).rejects.toThrow("database down");
    expect(h.sent.length).toBe(0);
  });

  it("stops saving, and counts what is left, once the sourcing lease is lost", async () => {
    const h = harness(() => json([atsJob, remoteJob]));
    const renewals: boolean[] = [];
    h.deps.renew = async () => {
      renewals.push(false);
      return false;
    };
    expect([await providerPass(h.deps), h.saves.length, renewals.length]).toEqual([
      {
        status: "jobs",
        asked: 2,
        dropped: 0,
        created: 0,
        merged: 0,
        unchanged: 0,
        refused: 0,
        failed: 0,
        unsaved: 2,
      },
      0,
      1,
    ]);
  });

  it("renews the lease before the first save and every 20 saves after", async () => {
    const many = Array.from({ length: 41 }, (_, i) => ({
      ...atsJob,
      id: 1_900_100_000 + i,
      url: `${atsJob.url}${i}`,
    }));
    const h = harness(() => json(many));
    let renewals = 0;
    h.deps.renew = async () => {
      renewals++;
      return true;
    };
    const result = await providerPass(h.deps);
    expect([renewals, (result as { unsaved: number }).unsaved]).toEqual([3, 0]);
  });

  it("treats a renewal that throws as a lost lease, never a thrown pass after the request", async () => {
    const h = harness(() => json([atsJob]));
    h.deps.renew = async () => {
      throw new Error("database down");
    };
    expect([await providerPass(h.deps), h.sent.length]).toMatchObject([{ unsaved: 1 }, 1]);
  });
});
