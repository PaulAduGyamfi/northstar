import { CandidateId } from "@northstar/domain";
import { FunnelConfigError } from "@northstar/funnel";
import { GoogleReadToken, type ReadAccess } from "@northstar/gateways";
import { LlmTransportError } from "@northstar/llm";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { googleRefusal } from "../test/google-refusal.js";
import {
  createGoogleReadsActivities,
  type GoogleReadsPorts,
  googleReadsLetter,
  inboxStops,
  interviewStops,
} from "./google-reads.js";

// The worker's Gmail and Calendar reads with the stored grant (NS-320 slice 3), on fakes: no
// Google, no database. Every token here is invented.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const ACCESS = "test-access-token";

function ports(over: Partial<GoogleReadsPorts> = {}) {
  const runs: { what: string; token: string }[] = [];
  const letters: unknown[] = [];
  const p: GoogleReadsPorts = {
    ready: () => true,
    access: async () => ({ kind: "ok", token: new GoogleReadToken(ACCESS) }),
    run: async (what, _c, token) => {
      runs.push({ what, token: token.value() });
      return undefined;
    },
    beat: () => {},
    recordLetter: async (letter) => {
      letters.push(letter);
      return { ok: true, value: { recorded: true } } as never;
    },
    ...over,
  };
  return { p, runs, letters };
}

describe("readGoogle (NS-320 slice 3)", () => {
  it("swaps the grant and runs the inbox with that token", async () => {
    const { p, runs } = ports();
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "inbox",
    });
    expect([r, runs]).toEqual([{ ran: true }, [{ what: "inbox", token: ACCESS }]]);
  });

  it("asks nothing while reads aren't set up", async () => {
    let asked = false;
    const { p, runs } = ports({
      ready: () => false,
      access: async () => {
        asked = true;
        return { kind: "not_connected" };
      },
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "interviews",
    });
    expect([r, asked, runs]).toEqual([{ ran: false, why: "not_set_up" }, false, []]);
  });

  it("runs nothing while paused, not connected, broken or held back, and says why", async () => {
    const whys: unknown[] = [];
    for (const kind of ["paused", "not_connected", "broken", "unreadable", "held_back"] as const) {
      const { p, runs } = ports({ access: async () => ({ kind }) as ReadAccess });
      whys.push([
        await createGoogleReadsActivities(p).readGoogle({ candidateId: CANDIDATE, what: "inbox" }),
        runs.length,
      ]);
    }
    expect(whys).toEqual([
      [{ ran: false, why: "paused" }, 0],
      [{ ran: false, why: "not_connected" }, 0],
      [{ ran: false, why: "broken" }, 0],
      [{ ran: false, why: "unreadable" }, 0],
      [{ ran: false, why: "held_back" }, 0],
    ]);
  });

  it("fails a pass by the error's class only, so no token or text reaches Temporal", async () => {
    class GmailError extends Error {}
    const { p } = ports({
      run: async () => {
        throw new GmailError(`leaked ${ACCESS}`);
      },
    });
    const error = await createGoogleReadsActivities(p)
      .readGoogle({ candidateId: CANDIDATE, what: "inbox" })
      .catch((e: unknown) => e);
    expect([
      error instanceof ApplicationFailure,
      (error as ApplicationFailure).message,
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual([true, "GmailError", "GoogleReadFailed", false]);
  });

  it("names the wrong setting that stopped a pass, for the log (NS-534)", async () => {
    const { p } = ports({
      run: async () => {
        throw new FunnelConfigError("RECRUITER_EXTRACT must be on or off");
      },
    });
    const error = await createGoogleReadsActivities(p)
      .readGoogle({ candidateId: CANDIDATE, what: "inbox" })
      .catch((e: unknown) => e);
    expect([
      (error as ApplicationFailure).message,
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual(["RECRUITER_EXTRACT must be on or off", "GoogleReadFailed", false]);
  });

  it("fails a pass Google refused once, as a permanent error, by its class only (NS-357)", async () => {
    const refusal = await googleRefusal(403);
    const { p } = ports({
      run: async () => {
        throw refusal;
      },
    });
    const error = await createGoogleReadsActivities(p)
      .readGoogle({ candidateId: CANDIDATE, what: "inbox" })
      .catch((e: unknown) => e);
    expect([
      error instanceof ApplicationFailure,
      (error as ApplicationFailure).message,
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual([true, "GmailError", "PermanentFailure", true]);
  });

  it("still retries a Claude refusal, which a letter about Google would misname (NS-357)", async () => {
    const { p } = ports({
      run: async () => {
        throw new LlmTransportError({ status: 401, retryable: false });
      },
    });
    const error = await createGoogleReadsActivities(p)
      .readGoogle({ candidateId: CANDIDATE, what: "inbox" })
      .catch((e: unknown) => e);
    expect([
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual(["GoogleReadFailed", false]);
  });

  it("refuses a kind other than inbox or interviews", async () => {
    const error = await createGoogleReadsActivities(ports().p)
      .readGoogle({ candidateId: CANDIDATE, what: "drafts" })
      .catch((e: unknown) => e);
    expect((error as ApplicationFailure).type).toBe("InvalidInput");
  });

  it("runs one pass at a time for a candidate and kind", async () => {
    const releases: (() => void)[] = [];
    const { p } = ports({
      run: () =>
        new Promise<undefined>((resolve) => {
          releases.push(() => resolve(undefined));
        }),
    });
    const activities = createGoogleReadsActivities(p);
    const first = activities.readGoogle({ candidateId: CANDIDATE, what: "inbox" });
    await new Promise((r) => setTimeout(r, 0));
    const second = await activities.readGoogle({ candidateId: CANDIDATE, what: "inbox" });
    const other = activities.readGoogle({ candidateId: CANDIDATE, what: "interviews" });
    await new Promise((r) => setTimeout(r, 0));
    for (const release of releases) release();
    expect([second, await first, await other]).toEqual([
      { ran: false, why: "busy" },
      { ran: true },
      { ran: true },
    ]);
  });
});

describe("recordGoogleReadsFailure (NS-320 slice 3)", () => {
  it("records one google.read_pass letter for the kind that failed", async () => {
    const { p, letters } = ports();
    await createGoogleReadsActivities(p).recordGoogleReadsFailure({
      candidateId: CANDIDATE,
      what: "interviews",
      key: "google_reads:interviews:run-1",
    });
    expect([letters, googleReadsLetter(CandidateId.parse(CANDIDATE), "inbox", "k")]).toEqual([
      [
        {
          candidateId: CANDIDATE,
          what: "interviews",
          key: "google_reads:interviews:run-1",
          why: "failed",
        },
      ],
      {
        candidateId: CANDIDATE,
        kind: "google.read_pass",
        subject: `candidate:${CANDIDATE}`,
        reasonCode: "inbox_pass_failed",
        attempts: 3,
        idempotencyKey: "k",
      },
    ]);
  });

  it("records a stored grant this worker can't open as one letter, apart from failed passes", async () => {
    const { p, letters } = ports();
    await createGoogleReadsActivities(p).recordGoogleReadsFailure({
      candidateId: CANDIDATE,
      what: "inbox",
      key: "google_reads:inbox:run-1:unreadable",
      why: "unreadable",
    });
    const letter = googleReadsLetter(CandidateId.parse(CANDIDATE), "inbox", "k", "unreadable");
    expect([letters, letter.reasonCode, letter.attempts]).toEqual([
      [
        {
          candidateId: CANDIDATE,
          what: "inbox",
          key: "google_reads:inbox:run-1:unreadable",
          why: "unreadable",
        },
      ],
      "grant_unreadable",
      1,
    ]);
  });

  it("records a refused read as its own letter, tried once (NS-357)", async () => {
    const { p, letters } = ports();
    await createGoogleReadsActivities(p).recordGoogleReadsFailure({
      candidateId: CANDIDATE,
      what: "interviews",
      key: "google_reads:interviews:run-1:refused",
      why: "refused",
    });
    const letter = googleReadsLetter(CandidateId.parse(CANDIDATE), "interviews", "k", "refused");
    expect([letters.length, letter.reasonCode, letter.attempts]).toEqual([
      1,
      "interviews_refused",
      1,
    ]);
  });

  it("refuses a reason other than failed or unreadable", async () => {
    const error = await createGoogleReadsActivities(ports().p)
      .recordGoogleReadsFailure({ candidateId: CANDIDATE, what: "inbox", key: "k", why: "other" })
      .catch((e: unknown) => e);
    expect((error as ApplicationFailure).type).toBe("InvalidInput");
  });
});

describe("an inbox run whose steps stopped partway (NS-375)", () => {
  const NOW = new Date("2026-12-10T08:00:00Z");

  it("reads each step's stop from the run's report, in the run's order", () => {
    expect(
      inboxStops({
        pollStoppedBy: "FutureCursorError",
        classifyStoppedBy: null,
        statusStoppedBy: "DatabaseError",
        nudgeStoppedBy: "HeldBack",
      }),
    ).toEqual([
      { step: "poll", by: "FutureCursorError" },
      { step: "status", by: "DatabaseError" },
      { step: "nudge", by: "HeldBack" },
    ]);
  });

  it("records one letter a day when Google refuses the reads client, and runs nothing", async () => {
    const { p, runs, letters } = ports({
      now: () => NOW,
      access: async () => ({ kind: "client_refused" }),
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "interviews",
    });
    expect([r, runs, letters]).toEqual([
      { ran: false, why: "client_refused" },
      [],
      [
        {
          candidateId: CANDIDATE,
          what: "interviews",
          key: `google.read_pass:${CANDIDATE}:interviews:client_refused:2026-12-10`,
          why: "client_refused",
        },
      ],
    ]);
  });

  it("words a refused client's letter as its own reason, tried once", () => {
    const letter = googleReadsLetter(CandidateId.parse(CANDIDATE), "inbox", "k", "client_refused");
    expect([letter.reasonCode, letter.attempts]).toEqual(["client_refused", 1]);
  });

  it("letters a failed outreach follow-up stop as its own step (NS-538 slice 4c-3b)", () => {
    const stops = inboxStops({ outreachStoppedBy: "DatabaseError" });
    const letter = googleReadsLetter(
      CandidateId.parse(CANDIDATE),
      "inbox",
      "k",
      "stopped",
      "outreach",
    );
    expect([stops, letter.reasonCode]).toEqual([
      [{ step: "outreach", by: "DatabaseError" }],
      "inbox_outreach_stopped",
    ]);
  });

  it("reads mail waiting for a Claude key as the sorting step held back, never a fault (NS-374 item 38)", () => {
    expect(inboxStops({ classifyStoppedBy: null, needsModel: 3 })).toEqual([
      { step: "classify", by: "NeedsModel" },
    ]);
    expect(inboxStops({ classifyStoppedBy: "DatabaseError", needsModel: 3 })).toEqual([
      { step: "classify", by: "DatabaseError" },
    ]);
    expect(inboxStops({ classifyStoppedBy: null, needsModel: 0 })).toEqual([]);
  });

  it("records one letter per faulty step for the day, and never reads as a clean run", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => [
        { step: "poll", by: "FutureCursorError" },
        { step: "status", by: "DatabaseError" },
      ],
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "inbox",
    });
    expect(r).toEqual({ ran: true, stopped: ["poll", "status"] });
    expect(letters).toEqual([
      {
        candidateId: CANDIDATE,
        what: "inbox",
        key: `google.read_pass:${CANDIDATE}:inbox:poll:stopped:2026-12-10`,
        why: "stopped",
        step: "poll",
      },
      {
        candidateId: CANDIDATE,
        what: "inbox",
        key: `google.read_pass:${CANDIDATE}:inbox:status:stopped:2026-12-10`,
        why: "stopped",
        step: "status",
      },
    ]);
  });

  it("makes no letter for a step held back on purpose, and says which were held", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => [
        { step: "classify", by: "HeldBack" },
        { step: "grade", by: "RecruiterExtractOff" },
      ],
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "inbox",
    });
    expect([r, letters]).toEqual([{ ran: true, heldBack: ["classify", "grade"] }, []]);
  });

  it("makes no letter when Gmail or Claude didn't answer, which the breakers show, but still reads as trouble", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => [
        { step: "poll", by: "GmailError" },
        { step: "classify", by: "LlmTransportError" },
      ],
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "inbox",
    });
    expect([r, letters]).toEqual([{ ran: true, stopped: ["poll", "classify"] }, []]);
  });

  it("fails the pass when a stopped step's letter can't be recorded, so the retry records it", async () => {
    const { p } = ports({
      now: () => NOW,
      run: async () => [{ step: "poll", by: "FutureCursorError" }],
      recordLetter: async () => {
        throw new TypeError("database down");
      },
    });
    const failed = await createGoogleReadsActivities(p)
      .readGoogle({ candidateId: CANDIDATE, what: "inbox" })
      .catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(ApplicationFailure);
    expect((failed as ApplicationFailure).message).toBe("TypeError");
    expect((failed as ApplicationFailure).nonRetryable).toBe(false);
  });

  it("names a stopped step's letter by the kind and step, after one try", () => {
    const letter = googleReadsLetter(
      CandidateId.parse(CANDIDATE),
      "inbox",
      "k",
      "stopped",
      "classify",
    );
    expect([letter.kind, letter.reasonCode, letter.attempts]).toEqual([
      "google.read_pass",
      "inbox_classify_stopped",
      1,
    ]);
  });
});

// Robustness pass 2026-12-10 (#794): refusals and interview detection's stops are lettered too.
describe("refusals and interview detection's stops", () => {
  const NOW = new Date("2026-12-10T08:00:00Z");

  it("letters an inbox step Gmail or Claude refused outright, which no breaker shows", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => [
        { step: "poll", by: "GmailRefused" },
        { step: "classify", by: "LlmRefused" },
      ],
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "inbox",
    });
    expect(r).toEqual({ ran: true, stopped: ["poll", "classify"] });
    expect((letters as { key: string }[]).map((l) => l.key)).toEqual([
      `google.read_pass:${CANDIDATE}:inbox:poll:stopped:2026-12-10`,
      `google.read_pass:${CANDIDATE}:inbox:classify:stopped:2026-12-10`,
    ]);
  });

  it("reads detection's stop as its one step, Calendar not answering as an outage", () => {
    expect([
      interviewStops({ stoppedBy: null }),
      interviewStops({ stoppedBy: "read" }),
      interviewStops({ stoppedBy: "read_refused" }),
      interviewStops({ stoppedBy: "record" }),
      interviewStops({ stoppedBy: "held_back" }),
    ]).toEqual([
      [],
      [{ step: "detect", by: "CalendarUnavailable" }],
      [{ step: "detect", by: "read_refused" }],
      [{ step: "detect", by: "record" }],
      [{ step: "detect", by: "HeldBack" }],
    ]);
  });

  it("letters an interview pass that stopped partway once a day, and never reads it as clean", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => interviewStops({ stoppedBy: "read_refused" }),
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "interviews",
    });
    expect([r, letters]).toEqual([
      { ran: true, stopped: ["detect"] },
      [
        {
          candidateId: CANDIDATE,
          what: "interviews",
          key: `google.read_pass:${CANDIDATE}:interviews:detect:stopped:2026-12-10`,
          why: "stopped",
          step: "detect",
        },
      ],
    ]);
  });

  it("makes no letter when Calendar didn't answer, which its breaker shows, but still reads as trouble", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => interviewStops({ stoppedBy: "read" }),
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "interviews",
    });
    expect([r, letters]).toEqual([{ ran: true, stopped: ["detect"] }, []]);
  });

  it("makes no letter for an interview read held back on purpose, and reads it as held back", async () => {
    const { p, letters } = ports({
      now: () => NOW,
      run: async () => interviewStops({ stoppedBy: "held_back" }),
    });
    const r = await createGoogleReadsActivities(p).readGoogle({
      candidateId: CANDIDATE,
      what: "interviews",
    });
    expect([r, letters]).toEqual([{ ran: true, heldBack: ["detect"] }, []]);
  });

  it("names an interview stop's letter by the kind and step", () => {
    const letter = googleReadsLetter(
      CandidateId.parse(CANDIDATE),
      "interviews",
      "k",
      "stopped",
      "detect",
    );
    expect(letter.reasonCode).toBe("interviews_detect_stopped");
  });
});
