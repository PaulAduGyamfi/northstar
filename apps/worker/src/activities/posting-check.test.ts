import { CandidateId, ok } from "@northstar/domain";
import type { CheckPassSummary } from "@northstar/sources";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { POSTING_CHECK_ATTEMPTS } from "../workflows/types.js";
import {
  createPostingCheckActivities,
  type PostingCheckPorts,
  postingCheckLetter,
} from "./posting-check.js";

// The worker's hourly posting liveness pass (#794 item 31) on fakes: no database, network or
// Temporal.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const SUMMARY: CheckPassSummary = {
  checked: 5,
  open: 3,
  closed: 1,
  unavailable: 1,
  heldBack: 2,
  unchecked: 0,
  withdrawn: 1,
  withdrawFailed: 0,
};

function fakes(
  options: {
    fail?: boolean;
    hold?: Promise<void>;
    summary?: CheckPassSummary;
    letterFails?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const letters: string[] = [];
  const withdrawLetters: string[] = [];
  const letterErrors: string[] = [];
  const ports: PostingCheckPorts = {
    check: async () => {
      calls.push("check");
      if (options.hold) await options.hold;
      // A connection error's message could name the host: only the class may leave the activity.
      if (options.fail) throw new TypeError("connect refused db.example.com:5432");
      return options.summary ?? SUMMARY;
    },
    beat: () => {
      calls.push("beat");
    },
    recordLetter: async ({ key, withdraw }) => {
      if (withdraw === true && options.letterFails) throw new TypeError("db.example.com down");
      (withdraw === true ? withdrawLetters : letters).push(key);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    },
    now: () => new Date("2026-12-10T09:30:00Z"),
    onLetterError: (errorClass) => {
      letterErrors.push(errorClass);
    },
  };
  return {
    activities: createPostingCheckActivities(ports),
    calls,
    letters,
    withdrawLetters,
    letterErrors,
  };
}

describe("checkPostings", () => {
  it("runs one checkPass and answers its counts, after a first heartbeat", async () => {
    const { activities, calls } = fakes();
    expect([await activities.checkPostings({ candidateId: CANDIDATE }), calls]).toEqual([
      { busy: false, ...SUMMARY },
      ["beat", "check"],
    ]);
  });

  it("reads nothing while another pass for the candidate runs in this worker", async () => {
    let release = () => {};
    const hold = new Promise<void>((done) => {
      release = done;
    });
    const { activities, calls } = fakes({ hold });
    const first = activities.checkPostings({ candidateId: CANDIDATE });
    const second = await activities.checkPostings({ candidateId: CANDIDATE });
    release();
    await first;
    expect([second, calls.filter((c) => c === "check").length]).toEqual([{ busy: true }, 1]);
  });

  it("fails the attempt with the error's class only, so Temporal retries it", async () => {
    const { activities } = fakes({ fail: true });
    const error = await activities.checkPostings({ candidateId: CANDIDATE }).catch((e) => e);
    expect([error instanceof ApplicationFailure, error.type, error.message]).toEqual([
      true,
      "PostingCheckFailed",
      "TypeError",
    ]);
  });

  it("lets the next pass run after one failed", async () => {
    const { activities } = fakes({ fail: true });
    await activities.checkPostings({ candidateId: CANDIDATE }).catch(() => {});
    const again = await activities.checkPostings({ candidateId: CANDIDATE }).catch((e) => e);
    // Not `busy`: the failed pass let the candidate go.
    expect(again.type).toBe("PostingCheckFailed");
  });

  it("refuses an id that isn't a uuid, without retrying", async () => {
    const { activities, calls } = fakes();
    const error = await activities.checkPostings({ candidateId: "nope" }).catch((e) => e);
    expect([error.type, error.nonRetryable, calls]).toEqual(["InvalidInput", true, []]);
  });
});

describe("recordPostingCheckFailure", () => {
  it("records one letter under the pass's key", async () => {
    const { activities, letters } = fakes();
    await activities.recordPostingCheckFailure({
      candidateId: CANDIDATE,
      key: "posting_check:r:3",
    });
    expect(letters).toEqual(["posting_check:r:3"]);
  });

  it("names the pass by its kind, the candidate and a fixed reason, never a job", () => {
    const candidateId = CandidateId.parse(CANDIDATE);
    expect(postingCheckLetter(candidateId, "k")).toEqual({
      candidateId,
      kind: "jobs.check",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "check_pass_failed",
      attempts: POSTING_CHECK_ATTEMPTS,
      idempotencyKey: "k",
    });
  });

  it("names a withdraw letter by its own reason, as one try's answer", () => {
    const candidateId = CandidateId.parse(CANDIDATE);
    expect(postingCheckLetter(candidateId, "k", true)).toEqual({
      candidateId,
      kind: "jobs.check",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "withdraw_failed",
      attempts: 1,
      idempotencyKey: "k",
    });
  });
});

describe("a pass whose withdraw step failed (#794 audit M2)", () => {
  const KEY = `jobs.check:${CANDIDATE}:withdraw_failed:2026-12-10`;

  it("records one letter for the day when the withdraw step couldn't run", async () => {
    const { activities, withdrawLetters } = fakes({ summary: { ...SUMMARY, withdrawn: null } });
    const pass = await activities.checkPostings({ candidateId: CANDIDATE });
    expect([pass, withdrawLetters]).toEqual([{ busy: false, ...SUMMARY, withdrawn: null }, [KEY]]);
  });

  it("records the same day's letter when some applications couldn't be withdrawn", async () => {
    const { activities, withdrawLetters } = fakes({ summary: { ...SUMMARY, withdrawFailed: 2 } });
    await activities.checkPostings({ candidateId: CANDIDATE });
    await activities.checkPostings({ candidateId: CANDIDATE });
    expect(withdrawLetters).toEqual([KEY, KEY]);
  });

  it("records nothing when every withdrawal went through", async () => {
    const { activities, withdrawLetters, letters } = fakes();
    await activities.checkPostings({ candidateId: CANDIDATE });
    expect([withdrawLetters, letters]).toEqual([[], []]);
  });

  it("still answers the pass when the letter can't be stored, naming only the error's class", async () => {
    const { activities, letterErrors } = fakes({
      summary: { ...SUMMARY, withdrawn: null },
      letterFails: true,
    });
    const pass = await activities.checkPostings({ candidateId: CANDIDATE });
    expect([pass, letterErrors]).toEqual([
      { busy: false, ...SUMMARY, withdrawn: null },
      ["TypeError"],
    ]);
  });
});

describe("provider pruning after a pass (NS-515)", () => {
  it("prunes provider postings once after a pass that ran", async () => {
    const pruned: string[] = [];
    const withPrune = createPostingCheckActivities({
      check: async () => SUMMARY,
      beat: () => {},
      recordLetter: async () =>
        ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" }),
      prune: async (candidateId) => {
        pruned.push(candidateId);
        return { pruned: 2, failed: 0 };
      },
    });
    expect(await withPrune.checkPostings({ candidateId: CANDIDATE })).toEqual({
      busy: false,
      ...SUMMARY,
    });
    expect(pruned).toEqual([CANDIDATE]);
  });

  it("keeps the pass's answer when pruning throws and reports only the error's class", async () => {
    const errors: string[] = [];
    const activities = createPostingCheckActivities({
      check: async () => SUMMARY,
      beat: () => {},
      recordLetter: async () =>
        ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" }),
      prune: async () => {
        throw new TypeError("connect refused db.example.com:5432");
      },
      onPruneError: (errorClass) => {
        errors.push(errorClass);
      },
    });
    expect(await activities.checkPostings({ candidateId: CANDIDATE })).toEqual({
      busy: false,
      ...SUMMARY,
    });
    expect(errors).toEqual(["TypeError"]);
  });

  it("prunes nothing on a pass that found another pass running", async () => {
    let release = () => {};
    const hold = new Promise<void>((done) => {
      release = done;
    });
    let prunes = 0;
    const activities = createPostingCheckActivities({
      check: async () => {
        await hold;
        return SUMMARY;
      },
      beat: () => {},
      recordLetter: async () =>
        ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" }),
      prune: async () => {
        prunes += 1;
        return { pruned: 0, failed: 0 };
      },
    });
    const first = activities.checkPostings({ candidateId: CANDIDATE });
    const second = await activities.checkPostings({ candidateId: CANDIDATE });
    const prunesWhileBusy = prunes;
    release();
    await first;
    expect([second, prunesWhileBusy, prunes]).toEqual([{ busy: true }, 0, 1]);
  });
});
