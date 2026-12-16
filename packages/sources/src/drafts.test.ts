import type { DraftExtractOutcome, ExtractableDraft } from "@northstar/db";
import { HeldBack, type LlmOutcome } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import {
  completeDrafts,
  DRAFTS_PER_PASS,
  type DraftPorts,
  MAX_DRAFT_EXTRACTS_PER_DAY,
  NAME_MAX,
  outcomeOf,
} from "./drafts.js";
import type { JobExtract } from "./job-extract-schema.js";

// Drafts read again with the job-extract route (NS-374 item 32), on fakes: no model is called.

const TEXT = "Initech | Backend Engineer | Remote. We use Go and Postgres.";
const draft = (n: number): ExtractableDraft => ({
  jobId: `job-${n}`,
  url: `https://news.ycombinator.com/item?id=${4000 + n}`,
  title: null,
  hasCompany: false,
  description: TEXT,
});
const RECORD = {
  route: "job-extract",
  promptVersion: 1,
  model: "test-model",
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 0,
  costUsd: null,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
} as unknown as Extract<LlmOutcome<JobExtract>, { kind: "Ok" }>["record"];
const extract = (over: Partial<JobExtract>): LlmOutcome<JobExtract> => ({
  kind: "Ok",
  record: RECORD,
  output: {
    isJobPosting: true,
    title: "Backend Engineer",
    company: "Initech",
    location: null,
    remote: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryPeriod: null,
    seniority: null,
    requirements: [],
    niceToHaves: [],
    postedText: null,
    ...over,
  },
});

function ports(over: Partial<DraftPorts> = {}) {
  const recorded: [string, DraftExtractOutcome][] = [];
  const asked: string[] = [];
  const p: DraftPorts = {
    read: async (limit) => [1, 2, 3, 4, 5, 6, 7].map(draft).slice(0, limit),
    extract: async (input) => {
      asked.push(input.url);
      return extract({});
    },
    record: async (jobId, outcome) => {
      recorded.push([jobId, outcome]);
      return outcome.kind === "found"
        ? { kind: "filled", status: "ready", fields: ["title", "company"] }
        : { kind: "tried", outcome: outcome.kind };
    },
    callsToday: async () => 0,
    candidates: async () => [],
    ...over,
  };
  return { p, recorded, asked };
}

describe("outcomeOf", () => {
  it("keeps only a title and company the posting's text holds", () => {
    expect(outcomeOf(extract({ title: "Staff Engineer", company: "Initech" }), TEXT)).toEqual({
      kind: "found",
      title: null,
      company: "Initech",
    });
  });

  it("keeps no title or company that is too long or holds a hidden character", () => {
    const long = "A".repeat(NAME_MAX + 1);
    const text = `${long} | Back\u200Bend Engineer | Remote`;
    expect(outcomeOf(extract({ title: "Back\u200Bend Engineer", company: long }), text)).toEqual({
      kind: "found",
      title: null,
      company: null,
    });
  });

  it("reads a refused, cut-off or invalid answer as unreadable, and a non-posting as not a job", () => {
    expect([
      outcomeOf({ kind: "Refused", category: null, record: RECORD }, TEXT),
      outcomeOf({ kind: "Truncated", record: RECORD }, TEXT),
      outcomeOf(extract({ isJobPosting: false }), TEXT),
    ]).toEqual([{ kind: "unreadable" }, { kind: "unreadable" }, { kind: "not_a_job" }]);
  });
});

describe("completeDrafts", () => {
  it("reads at most DRAFTS_PER_PASS drafts a pass and records each with its checked fields", async () => {
    const { p, recorded } = ports();
    expect(await completeDrafts(p)).toEqual({
      kind: "ran",
      tried: DRAFTS_PER_PASS,
      filled: DRAFTS_PER_PASS,
      stoppedBy: null,
    });
    expect(recorded[0]).toEqual([
      "job-1",
      { kind: "found", title: "Backend Engineer", company: "Initech" },
    ]);
  });

  it("reads only what the day's limit has room for, and nothing once it is reached", async () => {
    const near = ports({ callsToday: async () => MAX_DRAFT_EXTRACTS_PER_DAY - 2 });
    const full = ports({ callsToday: async () => MAX_DRAFT_EXTRACTS_PER_DAY });
    expect([await completeDrafts(near.p), near.asked.length, await completeDrafts(full.p)]).toEqual(
      [{ kind: "ran", tried: 2, filled: 2, stoppedBy: null }, 2, { kind: "capped" }],
    );
  });

  it("stops at a held-back call and records nothing for that draft, so the next pass tries it", async () => {
    let n = 0;
    const { p, recorded } = ports({
      extract: async () => {
        n++;
        if (n === 2) throw new HeldBack("kill_switch", "agent:job-extract");
        return extract({});
      },
    });
    expect([await completeDrafts(p), recorded.map(([id]) => id)]).toEqual([
      { kind: "ran", tried: 1, filled: 1, stoppedBy: "HeldBack" },
      ["job-1"],
    ]);
  });

  it("records a draft Claude refuses to read as unreadable and goes on, never retrying it", async () => {
    const refusal = new Error("request refused");
    let n = 0;
    const { p, recorded } = ports({
      read: async () => [draft(1), draft(2)],
      extract: async () => {
        n++;
        if (n === 1) throw refusal;
        return extract({});
      },
      isRefusal: (error) => error === refusal,
    });
    expect([await completeDrafts(p), recorded.map(([id, o]) => [id, o.kind])]).toEqual([
      { kind: "ran", tried: 2, filled: 1, stoppedBy: null },
      [
        ["job-1", "unreadable"],
        ["job-2", "found"],
      ],
    ]);
  });

  it("leaves a draft that would copy a saved job as a draft, recorded as a duplicate (SRC-006)", async () => {
    const { p, recorded } = ports({
      read: async () => [draft(1)],
      candidates: async () => [
        {
          jobId: "job-1",
          company: null,
          title: null,
          location: null,
          description: TEXT,
          sources: [],
        },
        {
          jobId: "saved",
          company: "Initech",
          title: "Backend Engineer",
          location: null,
          description: TEXT,
          sources: [
            {
              url: "https://boards.greenhouse.io/initech/jobs/1",
              ats: "greenhouse",
              atsPostingId: "1",
            },
          ],
        },
      ],
    });
    expect([await completeDrafts(p), recorded]).toEqual([
      { kind: "ran", tried: 1, filled: 0, stoppedBy: null },
      [["job-1", { kind: "duplicate" }]],
    ]);
  });

  it("records an unreadable answer so the draft is never read again", async () => {
    const { p, recorded } = ports({
      read: async () => [draft(1)],
      extract: async () => ({ kind: "Truncated", record: RECORD }),
    });
    expect([await completeDrafts(p), recorded]).toEqual([
      { kind: "ran", tried: 1, filled: 0, stoppedBy: null },
      [["job-1", { kind: "unreadable" }]],
    ]);
  });
});

it("allows a bigger pass for a new hiring thread within the daily budget", async () => {
  const opened = ports({ newHiringThread: async () => true });
  const near = ports({
    newHiringThread: async () => true,
    callsToday: async () => MAX_DRAFT_EXTRACTS_PER_DAY - 1,
  });
  expect(await completeDrafts(opened.p)).toMatchObject({ kind: "ran", tried: 7 });
  expect(await completeDrafts(near.p)).toMatchObject({ kind: "ran", tried: 1 });
});
