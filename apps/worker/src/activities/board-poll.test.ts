import { CandidateId, err, ok } from "@northstar/domain";
import type { AlertConfig, PassSummary } from "@northstar/sources";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import {
  type BoardPollPorts,
  boardPollLetter,
  createBoardPollActivities,
  FAILING_PASSES,
} from "./board-poll.js";

// The worker's board poll pass (NS-294) on fakes: no database, network or Temporal.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const ALERTS: AlertConfig = { quiet: null, timeZone: "UTC", tier1InQuietHours: true };
const SUMMARY: PassSummary = { boards: 3, added: 2, failed: 1, quarantined: 0, paused: 1 };

// A scoring pass that scored 2 jobs, as scorePending answers it.
const SCORED = {
  status: "done" as const,
  preferences: {} as never,
  counts: { jobs: 2, queue: 1, suggest: 1, skip: 0, failed: 0 },
};

function fakes(options: {
  on?: boolean;
  failPoll?: boolean;
  failScore?: boolean;
  failAlerts?: boolean;
  failSetting?: boolean;
}) {
  const calls: string[] = [];
  const alertErrors: string[] = [];
  const ports: BoardPollPorts = {
    isOn: async () => {
      if (options.failSetting) throw new TypeError("connect refused db.example.com:5432");
      return options.on !== false;
    },
    alerts: ALERTS,
    poll: async () => {
      calls.push("poll");
      // A connection error's message could name the host: only the class may leave the activity.
      if (options.failPoll) throw new TypeError("connect refused db.example.com:5432");
      return SUMMARY;
    },
    score: async () => {
      calls.push("score");
      if (options.failScore) throw new RangeError("score failed");
      return SCORED;
    },
    alertPass: async (_c, defaults) => {
      calls.push(`alerts:${defaults.timeZone}`);
      if (options.failAlerts) throw new SyntaxError("alerts failed");
      return {};
    },
    onAlertError: (errorClass) => alertErrors.push(errorClass),
    beat: () => {
      calls.push("beat");
    },
    recordLetter: async () =>
      ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" }),
  };
  return { activities: createBoardPollActivities(ports), calls, alertErrors, ports };
}

describe("pollBoards (NS-294)", () => {
  it("does nothing at all while the board poll is off", async () => {
    const { activities, calls } = fakes({ on: false });
    expect(await activities.pollBoards({ candidateId: CANDIDATE })).toEqual({ on: false });
    expect(calls).toEqual([]);
  });

  it("polls the due boards, then scores, then runs the alert pass with the ALERT_* defaults", async () => {
    const { activities, calls } = fakes({});
    expect(await activities.pollBoards({ candidateId: CANDIDATE })).toEqual({
      on: true,
      boards: 3,
      added: 2,
      failed: 1,
      quarantined: 0,
      paused: 1,
      alerted: true,
      scoring: "done",
      scored: 2,
    });
    expect(calls).toEqual(["beat", "poll", "score", "alerts:UTC"]);
  });

  it("counts no boards held back when the poll reports none", async () => {
    const { ports } = fakes({});
    ports.poll = async () => ({ boards: 0, added: 0, failed: 0, quarantined: 0 });
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect(pass).toEqual({
      on: true,
      boards: 0,
      added: 0,
      failed: 0,
      quarantined: 0,
      paused: 0,
      alerted: true,
      scoring: "done",
      scored: 2,
    });
  });

  it.each(["no_profile", "no_preferences"] as const)(
    "keeps scoring's %s answer and counts no jobs scored (NS-379)",
    async (status) => {
      const { ports } = fakes({});
      ports.score = async () => ({ status });
      const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
      expect(pass).toMatchObject({ on: true, added: 2, alerted: true, scoring: status, scored: 0 });
    },
  );

  it("fails the attempt by error class only when the poll itself fails, and scores nothing", async () => {
    const { activities, calls } = fakes({ failPoll: true });
    const failure = await activities.pollBoards({ candidateId: CANDIDATE }).catch((e) => e);
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect([failure.message, failure.type, failure.nonRetryable]).toEqual([
      "TypeError",
      "BoardPollFailed",
      false,
    ]);
    expect(calls).toEqual(["beat", "poll"]);
  });

  it("fails the attempt when scoring fails, before any alert", async () => {
    const { activities, calls } = fakes({ failScore: true });
    const failure = await activities.pollBoards({ candidateId: CANDIDATE }).catch((e) => e);
    expect([failure.message, failure.type]).toEqual(["RangeError", "BoardPollFailed"]);
    expect(calls).toEqual(["beat", "poll", "score"]);
  });

  it("keeps the pass when the alert pass fails, logging its error class for the next pass", async () => {
    const { activities, alertErrors } = fakes({ failAlerts: true });
    expect(await activities.pollBoards({ candidateId: CANDIDATE })).toMatchObject({
      on: true,
      added: 2,
      alerted: false,
    });
    expect(alertErrors).toEqual(["SyntaxError"]);
  });

  it("reads nothing while another pass for the same candidate is still running", async () => {
    const { ports, calls } = fakes({});
    let release: () => void = () => {};
    const slowPoll = ports.poll;
    ports.poll = async (c) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return slowPoll(c);
    };
    const activities = createBoardPollActivities(ports);
    const first = activities.pollBoards({ candidateId: CANDIDATE });
    const second = await activities.pollBoards({ candidateId: CANDIDATE });
    release();
    expect([second, (await first).on]).toEqual([{ on: true, busy: true }, true]);
    expect(calls).toEqual(["beat", "poll", "score", "alerts:UTC"]);
  });

  it("says busy and scores nothing when another process holds the board-poll lease (NS-356)", async () => {
    const { ports, calls } = fakes({});
    ports.poll = async () => {
      calls.push("poll");
      return { boards: 0, added: 0, failed: 0, quarantined: 0, busy: true };
    };
    const activities = createBoardPollActivities(ports);
    expect(await activities.pollBoards({ candidateId: CANDIDATE })).toEqual({
      on: true,
      busy: true,
    });
    expect(calls).toEqual(["beat", "poll"]);
  });

  it("runs the next pass once the earlier one has finished, even after it failed", async () => {
    const { ports, calls } = fakes({ failScore: true });
    const activities = createBoardPollActivities(ports);
    await activities.pollBoards({ candidateId: CANDIDATE }).catch(() => undefined);
    await activities.pollBoards({ candidateId: CANDIDATE }).catch(() => undefined);
    expect(calls).toEqual(["beat", "poll", "score", "beat", "poll", "score"]);
  });

  it("keeps the pass when a heartbeat can't be sent", async () => {
    const { ports } = fakes({});
    ports.beat = () => {
      throw new Error("not in an activity");
    };
    expect(
      await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE }),
    ).toMatchObject({
      on: true,
      added: 2,
    });
  });

  it("follows the setting on every pass, so turning it on needs no restart", async () => {
    const { ports, calls } = fakes({});
    let on = false;
    ports.isOn = async () => on;
    const activities = createBoardPollActivities(ports);
    const first = await activities.pollBoards({ candidateId: CANDIDATE });
    on = true;
    const second = await activities.pollBoards({ candidateId: CANDIDATE });
    expect([first, second.on, calls]).toEqual([
      { on: false },
      true,
      ["beat", "poll", "score", "alerts:UTC"],
    ]);
  });

  it("fails the attempt by error class when the setting can't be read, reading no board", async () => {
    const { activities, calls } = fakes({ failSetting: true });
    const failure = await activities.pollBoards({ candidateId: CANDIDATE }).catch((e) => e);
    expect([failure.message, failure.type, failure.nonRetryable, calls]).toEqual([
      "TypeError",
      "BoardPollFailed",
      false,
      [],
    ]);
  });

  it("still polls and scores but sends no alerts while an ALERT_* default is bad", async () => {
    const { ports, calls } = fakes({});
    ports.alerts = null;
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass, calls]).toEqual([
      {
        on: true,
        boards: 3,
        added: 2,
        failed: 1,
        quarantined: 0,
        paused: 1,
        alerted: false,
        scoring: "done",
        scored: 2,
      },
      ["beat", "poll", "score"],
    ]);
  });

  it("refuses a candidate id that isn't a uuid without retrying", async () => {
    const { activities, calls } = fakes({});
    const failure = await activities.pollBoards({ candidateId: "nope" }).catch((e) => e);
    expect([failure.type, failure.nonRetryable]).toEqual(["InvalidInput", true]);
    expect(calls).toEqual([]);
  });
});

describe("recordBoardPollFailure (NS-294)", () => {
  it("records one jobs.poll letter keyed by the workflow run", async () => {
    const letters: unknown[] = [];
    const { ports } = fakes({});
    ports.recordLetter = async (letter) => {
      letters.push(letter);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    };
    await createBoardPollActivities(ports).recordBoardPollFailure({
      candidateId: CANDIDATE,
      key: "board_poll:run-1",
    });
    expect(letters).toEqual([{ candidateId: CANDIDATE, key: "board_poll:run-1" }]);
  });

  it("names the letter's kind, subject, code and attempts", () => {
    expect(boardPollLetter(CandidateId.parse(CANDIDATE), "board_poll:run-1")).toEqual({
      candidateId: CANDIDATE,
      kind: "jobs.poll",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "poll_pass_failed",
      attempts: 3,
      idempotencyKey: "board_poll:run-1",
    });
  });

  it("refuses a malformed letter without retrying", async () => {
    const { ports } = fakes({});
    ports.recordLetter = async () => err({ kind: "InvalidDeadLetter", field: "subject" });
    const failure = await createBoardPollActivities(ports)
      .recordBoardPollFailure({ candidateId: CANDIDATE, key: "k" })
      .catch((e) => e);
    expect([failure.message, failure.nonRetryable]).toEqual(["invalid dead letter: subject", true]);
  });
});

describe("job embeddings after scoring (NS-355)", () => {
  it("runs embeddings last, after the alert pass, and reports what they did", async () => {
    const { ports, calls } = fakes({});
    ports.embed = async () => {
      calls.push("embed");
      return { kind: "ran", embedded: 4, suggested: 1 };
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([calls, pass.on && "embed" in pass ? pass.embed : null]).toEqual([
      ["beat", "poll", "score", "alerts:UTC", "embed"],
      { kind: "ran", embedded: 4, suggested: 1 },
    ]);
  });

  it("keeps the pass when embeddings throw, logging only the error's class", async () => {
    const { ports } = fakes({});
    const errors: string[] = [];
    ports.embed = async () => {
      throw new TypeError("connect refused api.example.com");
    };
    ports.onEmbedError = (errorClass) => errors.push(errorClass);
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on && "embed" in pass ? pass.embed : null, errors]).toEqual([
      { kind: "failed" },
      ["TypeError"],
    ]);
  });

  it("runs no embedding step when the poll itself fails", async () => {
    const { ports } = fakes({ failPoll: true });
    let embedded = false;
    ports.embed = async () => {
      embedded = true;
      return { kind: "off" };
    };
    await expect(
      createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE }),
    ).rejects.toThrow();
    expect(embedded).toBe(false);
  });

  it("says nothing about embeddings when the worker has no key to embed with", async () => {
    const { activities } = fakes({});
    const pass = await activities.pollBoards({ candidateId: CANDIDATE });
    expect(pass).not.toHaveProperty("embed");
  });
});

// NS-374 item 25: a step after scoring that throws is a letter too, never only a log line.
describe("step letters for the alert and embedding passes (NS-374 item 25)", () => {
  const NOW = new Date("2026-12-10T05:00:00.000Z");
  const TODAY = "2026-12-10";

  function withLetters(options: { failAlerts?: boolean }) {
    const { ports } = fakes(options);
    const letters: unknown[] = [];
    const letterErrors: string[] = [];
    ports.now = () => NOW;
    ports.recordLetter = async (letter) => {
      letters.push(letter);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    };
    ports.onLetterError = (errorClass) => letterErrors.push(errorClass);
    return { ports, letters, letterErrors };
  }

  it("records one alert letter keyed by the UTC day when the alert pass throws", async () => {
    const { ports, letters } = withLetters({ failAlerts: true });
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on && "alerted" in pass ? pass.alerted : null, letters]).toEqual([
      false,
      [
        {
          candidateId: CANDIDATE,
          key: `jobs.poll:${CANDIDATE}:alert_pass_failed:${TODAY}`,
          step: "alert",
        },
      ],
    ]);
  });

  it("records one embedding letter when the embedding pass throws", async () => {
    const { ports, letters } = withLetters({});
    ports.embed = async () => {
      throw new TypeError("connect refused api.example.com");
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on && "embed" in pass ? pass.embed : null, letters]).toEqual([
      { kind: "failed" },
      [
        {
          candidateId: CANDIDATE,
          key: `jobs.poll:${CANDIDATE}:embed_pass_failed:${TODAY}`,
          step: "embed",
        },
      ],
    ]);
  });

  it("records no letter when every step works or embeddings were only held back", async () => {
    const { ports, letters } = withLetters({});
    ports.embed = async () => ({ kind: "stopped" });
    await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect(letters).toEqual([]);
  });

  it("keeps the pass when the letter write throws, logging only its class", async () => {
    const { ports, letterErrors } = withLetters({ failAlerts: true });
    ports.recordLetter = async () => {
      throw new TypeError("connect refused db.example.com:5432");
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on && "alerted" in pass ? pass.alerted : null, letterErrors]).toEqual([
      false,
      ["TypeError"],
    ]);
  });

  it("keeps the pass when the letter is refused, logging that it was invalid", async () => {
    const { ports, letterErrors } = withLetters({ failAlerts: true });
    ports.recordLetter = async () => err({ kind: "InvalidDeadLetter", field: "kind" });
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on, letterErrors]).toEqual([true, ["InvalidDeadLetter"]]);
  });

  it("names a step letter's code and counts it as one try", () => {
    expect(boardPollLetter(CandidateId.parse(CANDIDATE), "k", "embed")).toEqual({
      candidateId: CANDIDATE,
      kind: "jobs.poll",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "embed_pass_failed",
      attempts: 1,
      idempotencyKey: "k",
    });
  });
});

// NS-374 item 32: drafts read again with the job-extract route, before scoring.
describe("drafts read again before scoring (NS-374 item 32)", () => {
  it("reads drafts after the poll and before scoring, so a completed draft is scored now", async () => {
    const { ports, calls } = fakes({});
    ports.drafts = async () => {
      calls.push("drafts");
      return { kind: "ran", tried: 2, filled: 1, stoppedBy: null };
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([calls, pass.on && "drafts" in pass ? pass.drafts : null]).toEqual([
      ["beat", "poll", "drafts", "score", "alerts:UTC"],
      { kind: "ran", tried: 2, filled: 1, stoppedBy: null },
    ]);
  });

  it("keeps the pass when the drafts step throws: its class is logged and one letter a day kept", async () => {
    const { ports, calls } = fakes({});
    const errors: string[] = [];
    const letters: unknown[] = [];
    ports.now = () => new Date("2026-12-10T05:00:00.000Z");
    ports.drafts = async () => {
      throw new TypeError("connect refused api.example.com");
    };
    ports.onDraftsError = (errorClass) => errors.push(errorClass);
    ports.recordLetter = async (letter) => {
      letters.push(letter);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on && "drafts" in pass ? pass.drafts : null, errors, letters, calls]).toEqual([
      { kind: "failed" },
      ["TypeError"],
      [
        {
          candidateId: CANDIDATE,
          key: `jobs.poll:${CANDIDATE}:drafts_pass_failed:2026-12-10`,
          step: "drafts",
        },
      ],
      ["beat", "poll", "score", "alerts:UTC"],
    ]);
  });

  it("reads no drafts when the poll itself fails", async () => {
    const { ports } = fakes({ failPoll: true });
    let read = false;
    ports.drafts = async () => {
      read = true;
      return { kind: "capped" };
    };
    await expect(
      createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE }),
    ).rejects.toThrow();
    expect(read).toBe(false);
  });

  it("says nothing about drafts when the worker has no Claude key", async () => {
    const { activities } = fakes({});
    expect(await activities.pollBoards({ candidateId: CANDIDATE })).not.toHaveProperty("drafts");
  });
});

// #794 R8: postings that keep failing to save, or jobs that keep failing to score, are a letter
// a day once FAILING_PASSES passes that day saw it, never only a span.
describe("letters for saves and scores that keep failing (#794 R8)", () => {
  const CID = CandidateId.parse(CANDIDATE);

  function failing(options: { saveFailed?: number; scoreFailed?: number }) {
    const { ports } = fakes({});
    let now = new Date("2026-12-10T05:00:00.000Z");
    const letters: unknown[] = [];
    ports.now = () => now;
    ports.poll = async () => ({
      ...SUMMARY,
      ...(options.saveFailed ? { saveFailed: options.saveFailed } : {}),
    });
    ports.score = async () => ({
      ...SCORED,
      counts: { ...SCORED.counts, failed: options.scoreFailed ?? 0 },
    });
    ports.recordLetter = async (letter) => {
      letters.push(letter);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    };
    const activities = createBoardPollActivities(ports);
    const runs = async (n: number) => {
      for (let i = 0; i < n; i++) await activities.pollBoards({ candidateId: CANDIDATE });
    };
    return { letters, runs, setNow: (d: string) => (now = new Date(d)), activities };
  }

  const letter = (step: "save" | "score", day = "2026-12-10") => ({
    candidateId: CANDIDATE,
    key: `jobs.poll:${CANDIDATE}:${step}_pass_failed:${day}`,
    step,
  });

  it("records no letter until the third pass of the day whose saves failed", async () => {
    const { letters, runs } = failing({ saveFailed: 2 });
    await runs(FAILING_PASSES - 1);
    const before = [...letters];
    await runs(1);
    expect([before, letters]).toEqual([[], [letter("save")]]);
  });

  it("records the score letter on the third failing pass, apart from saves", async () => {
    const { letters, runs } = failing({ scoreFailed: 1 });
    await runs(FAILING_PASSES);
    expect(letters).toEqual([letter("score")]);
  });

  it("asks again on later failing passes that day under the same key, so the store keeps one", async () => {
    const { letters, runs } = failing({ saveFailed: 1 });
    await runs(FAILING_PASSES + 1);
    expect(letters).toEqual([letter("save"), letter("save")]);
  });

  it("starts counting again on a new UTC day", async () => {
    const { letters, runs, setNow } = failing({ saveFailed: 1 });
    await runs(FAILING_PASSES - 1);
    setNow("2026-12-11T00:01:00.000Z");
    await runs(FAILING_PASSES - 1);
    expect(letters).toEqual([]);
  });

  it("says how many saves and scores failed in the pass's result", async () => {
    const { activities } = failing({ saveFailed: 2, scoreFailed: 3 });
    const pass = await activities.pollBoards({ candidateId: CANDIDATE });
    expect(pass.on && "alerted" in pass ? [pass.saveFailed, pass.scoreFailed] : null).toEqual([
      2, 3,
    ]);
  });

  it("keeps the pass and its counts when the save letter can't be written", async () => {
    const { ports } = fakes({});
    const errors: string[] = [];
    ports.poll = async () => ({ ...SUMMARY, saveFailed: 1 });
    ports.recordLetter = async () => {
      throw new TypeError("connect refused db.example.com:5432");
    };
    ports.onLetterError = (errorClass) => errors.push(errorClass);
    const activities = createBoardPollActivities(ports);
    let pass = await activities.pollBoards({ candidateId: CANDIDATE });
    for (let i = 1; i < FAILING_PASSES; i++) {
      pass = await activities.pollBoards({ candidateId: CANDIDATE });
    }
    expect([pass.on && "alerted" in pass ? pass.saveFailed : null, errors]).toEqual([
      1,
      ["TypeError"],
    ]);
  });

  it("names the save and score letters' codes, each one try", () => {
    expect(
      (["save", "score"] as const).map((s) => [
        boardPollLetter(CID, "k", s).reasonCode,
        boardPollLetter(CID, "k", s).attempts,
      ]),
    ).toEqual([
      ["save_pass_failed", 1],
      ["score_pass_failed", 1],
    ]);
  });
});

// #794 item 30's backfill: descriptions read again before scoring, never a failed poll.
describe("descriptions read again before scoring (#794 item 30)", () => {
  it("reads descriptions after drafts and before scoring, and keeps what it did", async () => {
    const { ports, calls } = fakes({});
    ports.backfill = async () => {
      calls.push("backfill");
      return { kind: "ran", tried: 2, filled: 1, paused: 0, stoppedBy: null };
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([calls, pass.on && "backfill" in pass ? pass.backfill : null]).toEqual([
      ["beat", "poll", "backfill", "score", "alerts:UTC"],
      { kind: "ran", tried: 2, filled: 1, paused: 0, stoppedBy: null },
    ]);
  });

  it("says nothing about the step when it had no job to read", async () => {
    const { ports } = fakes({});
    ports.backfill = async () => ({ kind: "ran", tried: 0, filled: 0, paused: 0, stoppedBy: null });
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect(pass.on && "backfill" in pass).toBe(false);
  });

  it("keeps the pass when the step throws: its class is logged and one letter a day kept", async () => {
    const { ports } = fakes({});
    const errors: string[] = [];
    const letters: unknown[] = [];
    ports.now = () => new Date("2026-12-10T05:00:00.000Z");
    ports.backfill = async () => {
      throw new TypeError("connect refused db.example.com:5432");
    };
    ports.onBackfillError = (errorClass) => errors.push(errorClass);
    ports.recordLetter = async (letter) => {
      letters.push(letter);
      return ok({ status: "recorded", deadLetterId: "00000000-0000-4000-8000-0000000000d1" });
    };
    const pass = await createBoardPollActivities(ports).pollBoards({ candidateId: CANDIDATE });
    expect([pass.on && "backfill" in pass ? pass.backfill : null, errors, letters]).toEqual([
      { kind: "failed" },
      ["TypeError"],
      [
        {
          candidateId: CANDIDATE,
          key: `jobs.poll:${CANDIDATE}:backfill_pass_failed:2026-12-10`,
          step: "backfill",
        },
      ],
    ]);
  });
});
