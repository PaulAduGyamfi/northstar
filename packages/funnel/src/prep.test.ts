import type { ApprovedPrepPlan, StoredInterview } from "@northstar/db";
import type { PrepRefusal, PrepWritten } from "@northstar/gateways";
import { describe, expect, it } from "vitest";
import {
  busyFor,
  calendarBusyIntervals,
  calendarLine,
  MAX_BUSY,
  type PrepLetterReason,
  type PrepRunDeps,
  type PrepRunReport,
  planLine,
  planPrep,
  prepCommand,
  runPrep,
  writePrep,
} from "./prep.js";

// `funnel prep` (NS-241 slice 5) with every port faked: no Google, database or browser.
// Invented ids only.

const NOW = new Date("2026-11-27T12:00:00Z");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const interview = (
  n: number,
  decision: StoredInterview["decision"],
  start = new Date("2026-12-01T15:00:00Z"),
): StoredInterview => ({
  detectionId: uuid(n),
  applicationId: uuid(900),
  calendarEventId: `evt${n}`,
  format: "technical",
  start,
  end: new Date(start.getTime() + 60 * 60 * 1000),
  interviewerCount: 1,
  decision,
});

const plan = (n: number): ApprovedPrepPlan => ({
  requestId: uuid(100 + n),
  decisionId: uuid(200 + n),
});

type Answer = { ok: true; value: PrepWritten } | { ok: false; error: PrepRefusal };
const WRITTEN: Answer = { ok: true, value: { kind: "written", created: 3, existing: 0 } };

function fake(over: Partial<PrepRunDeps> = {}) {
  const proposed: string[] = [];
  const filed: string[] = [];
  const written: string[] = [];
  const letters: { decisionId: string; reason: PrepLetterReason; key: string }[] = [];
  let consents = 0;
  const deps: PrepRunDeps = {
    config: { timeZone: "UTC", workingHours: { start: 540, end: 1020 } },
    now: () => NOW,
    interviews: async () => [],
    proposalOf: async () => null,
    propose: async (detectionId) => {
      proposed.push(detectionId);
      return { ok: true, value: { proposalId: `p-${detectionId}`, blocks: [] } };
    },
    file: async (proposalId) => {
      filed.push(proposalId);
      return { ok: true, value: { requestId: uuid(1), replayed: false, stored: true } };
    },
    approved: async () => [],
    letters: async () => [],
    recordLetter: async (p, reason, key) => {
      letters.push({ decisionId: p.decisionId, reason, key });
    },
    switchOn: async () => true,
    consent: async () => {
      consents++;
      return async (p) => {
        written.push(p.decisionId);
        return WRITTEN;
      };
    },
    ...over,
  };
  return { deps, proposed, filed, written, letters, consents: () => consents };
}

describe("runPrep: proposing and filing", () => {
  it("proposes only for confirmed interviews still ahead with no proposal, then files each", async () => {
    const f = fake({
      interviews: async () => [
        interview(1, "confirmed"),
        interview(2, null),
        interview(3, "dismissed"),
        interview(4, "confirmed", new Date("2026-11-27T11:00:00Z")),
        interview(5, "confirmed"),
      ],
      proposalOf: async (id) => (id === uuid(5) ? { proposalId: "p-existing", blocks: [] } : null),
    });
    const r = await runPrep(f.deps);
    expect([f.proposed, f.filed, r.proposed, r.filed]).toEqual([
      [uuid(1)],
      [`p-${uuid(1)}`, "p-existing"],
      1,
      2,
    ]);
  });

  it("passes the zone, the working hours, no busy time and the run's clock to the planner", async () => {
    const seen: unknown[] = [];
    const f = fake({
      interviews: async () => [interview(1, "confirmed")],
      propose: async (_id, request) => {
        seen.push(request);
        return { ok: true, value: { proposalId: "p1", blocks: [] } };
      },
    });
    await runPrep(f.deps);
    expect(seen).toEqual([
      { busy: [], workingHours: { start: 540, end: 1020 }, timeZone: "UTC", now: NOW },
    ]);
  });

  it("passes the configured buffer to the planner (NS-359)", async () => {
    const seen: unknown[] = [];
    const f = fake({
      interviews: async () => [interview(1, "confirmed")],
      propose: async (_id, request) => {
        seen.push(request);
        return { ok: true, value: { proposalId: "p1", blocks: [] } };
      },
    });
    await runPrep({
      ...f.deps,
      config: { timeZone: "UTC", workingHours: { start: 540, end: 1020 }, bufferMinutes: 15 },
    });
    expect(seen).toEqual([
      {
        busy: [],
        workingHours: { start: 540, end: 1020 },
        timeZone: "UTC",
        now: NOW,
        bufferMinutes: 15,
      },
    ]);
  });

  it("counts a refused proposal, an earlier filing and a refused filing apart", async () => {
    const f = fake({
      interviews: async () => [
        interview(1, "confirmed"),
        interview(2, "confirmed"),
        interview(3, "confirmed"),
      ],
      proposalOf: async (id) => (id === uuid(1) ? null : { proposalId: `p-${id}`, blocks: [] }),
      propose: async () => ({ ok: false, error: { kind: "InterviewStarted" } }),
      file: async (proposalId) =>
        proposalId === `p-${uuid(2)}`
          ? { ok: true, value: { requestId: uuid(1), replayed: true, stored: false } }
          : { ok: false, error: { kind: "EmptyPlan" } },
    });
    const r = await runPrep(f.deps);
    expect([r.notProposed, r.waiting, r.notFiled, r.filed]).toEqual([1, 1, 1, 0]);
  });

  it("keeps each newly filed plan's interview time and blocks for Paul's terminal, not earlier ones", async () => {
    const blocks = [
      {
        kind: "prep" as const,
        start: new Date("2026-11-30T09:00:00Z"),
        end: new Date("2026-11-30T09:45:00Z"),
      },
    ];
    const f = fake({
      interviews: async () => [interview(1, "confirmed"), interview(2, "confirmed")],
      propose: async (id) => ({ ok: true, value: { proposalId: `p-${id}`, blocks } }),
      file: async (proposalId) =>
        proposalId === `p-${uuid(1)}`
          ? { ok: true, value: { requestId: uuid(1), replayed: false, stored: true } }
          : { ok: true, value: { requestId: uuid(2), replayed: true, stored: false } },
    });
    const r = await runPrep(f.deps);
    expect([r.timeZone, r.newPlans]).toEqual([
      "UTC",
      [{ interviewStart: new Date("2026-12-01T15:00:00Z"), blocks }],
    ]);
  });
});

describe("planPrep: planning and filing only (NS-355 slice 2)", () => {
  it("proposes and files the same plans as a run, and never asks consent or reads approved plans", async () => {
    let approvedReads = 0;
    const f = fake({
      interviews: async () => [interview(1, "confirmed"), interview(2, null)],
      approved: async () => {
        approvedReads++;
        return [plan(1)];
      },
    });
    const r = await planPrep(f.deps);
    expect([f.proposed, f.filed, r.filed, f.consents(), approvedReads, f.written]).toEqual([
      [uuid(1)],
      [`p-${uuid(1)}`],
      1,
      0,
      0,
      [],
    ]);
  });
});

describe("writePrep: writing approved plans only (NS-415 slice 3)", () => {
  it("writes each approved plan and never plans or files one", async () => {
    const f = fake({
      interviews: async () => [interview(1, "confirmed")],
      approved: async () => [plan(1)],
    });
    const r = await writePrep(f.deps);
    expect([f.proposed, f.filed, f.written, r]).toEqual([
      [],
      [],
      [uuid(201)],
      {
        approved: 1,
        written: 1,
        skipped: 0,
        passedOver: 0,
        stuck: 0,
        scopeMissing: false,
        writesSwitchedOff: false,
        writeStoppedBy: null,
      },
    ]);
  });

  it("asks no consent and writes nothing while calendar writes are switched off, so no claim builds up", async () => {
    const f = fake({ approved: async () => [plan(1)], switchOn: async () => false });
    const r = await writePrep(f.deps);
    expect([f.consents(), f.written, f.letters, r.writesSwitchedOff, r.approved]).toEqual([
      0,
      [],
      [],
      true,
      0,
    ]);
  });
});

describe("runPrep: busy time from what is stored", () => {
  const block = (day: number) => ({
    kind: "prep" as const,
    start: new Date(`2026-11-${day}T09:00:00Z`),
    end: new Date(`2026-11-${day}T09:45:00Z`),
  });

  it("gives the planner the other live interviews and every stored and earlier-planned block", async () => {
    const seen: { id: string; busy: unknown }[] = [];
    const f = fake({
      interviews: async () => [
        interview(1, "confirmed", new Date("2026-12-01T15:00:00Z")),
        interview(2, "confirmed", new Date("2026-12-02T15:00:00Z")),
        // Waiting for Paul: still busy time, never planned.
        interview(3, null, new Date("2026-12-03T15:00:00Z")),
        // Dismissed or over: never busy time.
        interview(4, "dismissed", new Date("2026-12-04T15:00:00Z")),
        interview(5, "confirmed", new Date("2026-11-27T09:00:00Z")),
        interview(6, "confirmed", new Date("2026-12-05T15:00:00Z")),
      ],
      // Interview 6 already has a plan stored.
      proposalOf: async (id) => (id === uuid(6) ? { proposalId: "p6", blocks: [block(28)] } : null),
      propose: async (id, request) => {
        seen.push({ id, busy: request.busy });
        return {
          ok: true,
          value: { proposalId: `p-${id}`, blocks: [block(id === uuid(1) ? 29 : 30)] },
        };
      },
    });
    await runPrep(f.deps);
    const at = (iso: string, minutes: number) => ({
      start: new Date(iso),
      end: new Date(new Date(iso).getTime() + minutes * 60 * 1000),
    });
    expect(seen).toEqual([
      {
        id: uuid(1),
        busy: [
          at("2026-11-28T09:00:00Z", 45),
          at("2026-12-02T15:00:00Z", 60),
          at("2026-12-03T15:00:00Z", 60),
          at("2026-12-05T15:00:00Z", 60),
        ],
      },
      {
        id: uuid(2),
        busy: [
          at("2026-11-28T09:00:00Z", 45),
          at("2026-11-29T09:00:00Z", 45),
          at("2026-12-01T15:00:00Z", 60),
          at("2026-12-03T15:00:00Z", 60),
          at("2026-12-05T15:00:00Z", 60),
        ],
      },
    ]);
  });

  it("keeps at most the planner's bound, the intervals that start soonest", () => {
    const blocks = Array.from({ length: MAX_BUSY + 20 }, (_, i) => ({
      start: new Date(Date.UTC(2026, 11, 1, 0, MAX_BUSY + 20 - i)),
      end: new Date(Date.UTC(2026, 11, 1, 0, MAX_BUSY + 21 - i)),
    }));
    const busy = busyFor(uuid(1), [], blocks);
    expect([busy.length, busy[0]?.start, busy.at(-1)?.start]).toEqual([
      MAX_BUSY,
      new Date(Date.UTC(2026, 11, 1, 0, 1)),
      new Date(Date.UTC(2026, 11, 1, 0, MAX_BUSY)),
    ]);
  });
});

describe("runPrep: busy time from Paul's own calendar (slice 7)", () => {
  const meeting = {
    start: new Date("2026-11-30T09:00:00Z"),
    end: new Date("2026-11-30T10:00:00Z"),
  };

  it("asks nothing of the calendar when the flag wasn't given", async () => {
    const f = fake({ interviews: async () => [interview(1, "confirmed")] });
    const r = await runPrep(f.deps);
    expect(r.calendarBusy).toBe(null);
  });

  it("reads once up to the latest interview to plan and plans around its events", async () => {
    const windows: unknown[] = [];
    const busies: unknown[] = [];
    const f = fake({
      interviews: async () => [
        interview(1, "confirmed", new Date("2026-12-01T15:00:00Z")),
        interview(2, "confirmed", new Date("2026-12-04T15:00:00Z")),
      ],
      calendarBusy: async (window) => {
        windows.push(window);
        return [meeting];
      },
      propose: async (id, request) => {
        busies.push(request.busy);
        return { ok: true, value: { proposalId: `p-${id}`, blocks: [] } };
      },
    });
    const r = await runPrep(f.deps);
    expect([windows, r.calendarBusy, busies[0]]).toEqual([
      [{ timeMin: NOW, timeMax: new Date("2026-12-04T15:00:00Z") }],
      { read: 1 },
      [meeting, { start: new Date("2026-12-04T15:00:00Z"), end: new Date("2026-12-04T16:00:00Z") }],
    ]);
  });

  it("asks nothing when every upcoming interview already has a plan", async () => {
    let asked = 0;
    const f = fake({
      interviews: async () => [interview(1, "confirmed")],
      proposalOf: async () => ({ proposalId: "p1", blocks: [] }),
      calendarBusy: async () => {
        asked++;
        return [];
      },
    });
    const r = await runPrep(f.deps);
    expect([asked, r.calendarBusy]).toEqual([0, null]);
  });

  it("reads at most the calendar client's 60 days ahead", async () => {
    const windows: { timeMax: Date }[] = [];
    const f = fake({
      interviews: async () => [interview(1, "confirmed", new Date("2027-03-01T15:00:00Z"))],
      calendarBusy: async (window) => {
        windows.push(window);
        return [];
      },
    });
    await runPrep(f.deps);
    expect(windows[0]?.timeMax).toEqual(new Date("2027-01-26T12:00:00Z"));
  });

  it("gives each plan only the calendar events in its prep days, however long the calendar is", async () => {
    // 600 short meetings in the two weeks after now, then one in the far interview's prep days.
    const early = Array.from({ length: 600 }, (_, i) => ({
      start: new Date(Date.UTC(2026, 10, 28, 0, i * 30)),
      end: new Date(Date.UTC(2026, 10, 28, 0, i * 30 + 10)),
    }));
    const near = { start: new Date("2026-12-18T09:00:00Z"), end: new Date("2026-12-18T10:00:00Z") };
    const busies: unknown[] = [];
    const f = fake({
      interviews: async () => [interview(1, "confirmed", new Date("2026-12-20T15:00:00Z"))],
      calendarBusy: async () => [...early, near],
      propose: async (id, request) => {
        busies.push(request.busy);
        return { ok: true, value: { proposalId: `p-${id}`, blocks: [] } };
      },
    });
    await runPrep(f.deps);
    expect(busies).toEqual([[near]]);
  });

  it("plans with stored busy time when the calendar can't be read, and says why by class only", async () => {
    class CalendarReadError extends Error {
      override name = "CalendarReadError";
    }
    const busies: unknown[] = [];
    const f = fake({
      interviews: async () => [interview(1, "confirmed")],
      calendarBusy: async () => {
        throw new CalendarReadError("detail that must not print");
      },
      propose: async (id, request) => {
        busies.push(request.busy);
        return { ok: true, value: { proposalId: `p-${id}`, blocks: [] } };
      },
    });
    const r = await runPrep(f.deps);
    expect([r.calendarBusy, busies, r.proposed]).toEqual([
      { failedBy: "CalendarReadError" },
      [[]],
      1,
    ]);
  });
});

describe("calendarBusyIntervals (NS-359)", () => {
  it("makes an all-day event busy from midnight to midnight in Paul's zone, keeping timed ones", () => {
    const timed = {
      start: new Date("2026-12-03T15:00:00Z"),
      end: new Date("2026-12-03T16:00:00Z"),
    };
    expect(
      calendarBusyIntervals(
        [timed, { allDay: { startDate: "2026-12-04", endDate: "2026-12-05" } }],
        "America/Toronto",
      ),
    ).toEqual([
      timed,
      { start: new Date("2026-12-04T05:00:00Z"), end: new Date("2026-12-05T05:00:00Z") },
    ]);
  });

  it("leaves out an all-day event whose dates aren't real days", () => {
    expect(
      calendarBusyIntervals(
        [{ allDay: { startDate: "2026-02-30", endDate: "2026-03-01" } }],
        "UTC",
      ),
    ).toEqual([]);
  });
});

describe("runPrep: writing approved plans", () => {
  it("asks no consent when nothing is approved", async () => {
    const f = fake();
    const r = await runPrep(f.deps);
    expect([f.consents(), r.approved, r.written]).toEqual([0, 0, 0]);
  });

  it("asks consent once and writes each approved plan", async () => {
    const f = fake({ approved: async () => [plan(1), plan(2)] });
    const r = await runPrep(f.deps);
    expect([f.consents(), f.written, r.approved, r.written]).toEqual([
      1,
      [uuid(201), uuid(202)],
      2,
      2,
    ]);
  });

  it("counts already written as written and each passing refusal as held back, with no letter", async () => {
    const answers: Answer[] = [
      { ok: true, value: { kind: "already_written", blockCount: 3 } },
      { ok: false, error: { kind: "Rescheduled", withdrawn: true } },
      { ok: false, error: { kind: "InProgress", retryAt: NOW } },
      { ok: false, error: { kind: "NotApproved", reason: "UndoWindowOpen", retryAt: NOW } },
      {
        ok: false,
        error: { kind: "HeldBack", by: "kill_switch", what: "calendar_writes", retryAt: null },
      },
    ];
    const f = fake({
      approved: async () => answers.map((_, i) => plan(i)),
      consent: async () => async () => answers.shift() as Answer,
    });
    const r = await runPrep(f.deps);
    expect([r.written, r.skipped, f.letters]).toEqual([1, 4, []]);
  });

  it("letters each refusal no later run can clear, by its reason, and carries on", async () => {
    const answers: Answer[] = [
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "ContentMismatch" } },
      { ok: false, error: { kind: "NotApproved", reason: "Rejected" } },
      { ok: false, error: { kind: "Rescheduled", withdrawn: false } },
      WRITTEN,
    ];
    const f = fake({
      approved: async () => answers.map((_, i) => plan(i)),
      consent: async () => async () => answers.shift() as Answer,
    });
    const r = await runPrep(f.deps);
    expect([f.letters.map((l) => l.reason), r.stuck, r.skipped, r.written]).toEqual([
      ["plan_not_found", "plan_changed", "approval_not_valid", "rescheduled"],
      4,
      0,
      1,
    ]);
  });

  it("stops writing when the grant lacks the Northstar calendar scope", async () => {
    let calls = 0;
    const f = fake({
      approved: async () => [plan(1), plan(2)],
      consent: async () => async () => {
        calls++;
        return { ok: true, value: { kind: "needs_human", reason: "scope_missing" } };
      },
    });
    const r = await runPrep(f.deps);
    expect([r.scopeMissing, calls, r.written]).toEqual([true, 1, 0]);
  });

  it("letters a write that fails, by its reason, and carries on with the next plan", async () => {
    class PrepClaimsExhausted extends Error {
      override name = "PrepClaimsExhausted";
    }
    const failures = [new Error("Google answered 500"), new PrepClaimsExhausted()];
    const f = fake({
      approved: async () => [plan(1), plan(2), plan(3)],
      consent: async () => async () => {
        const e = failures.shift();
        if (e) throw e;
        return WRITTEN;
      },
    });
    const r = await runPrep(f.deps);
    expect([f.letters, r.stuck, r.written]).toEqual([
      [
        {
          decisionId: uuid(201),
          reason: "write_failed",
          key: `calendar.prep_write:${uuid(201)}:1`,
        },
        {
          decisionId: uuid(202),
          reason: "claims_exhausted",
          key: `calendar.prep_write:${uuid(202)}:1`,
        },
      ],
      2,
      1,
    ]);
  });

  it("stops writing, with no letter, when Google doesn't answer or is busy", async () => {
    class CalendarWriteError extends Error {
      override name = "CalendarWriteError";
      constructor(readonly status: number) {
        super(`Google answered ${status}`);
      }
    }
    for (const status of [0, 429, 503]) {
      let calls = 0;
      const f = fake({
        approved: async () => [plan(1), plan(2)],
        consent: async () => async () => {
          calls++;
          throw new CalendarWriteError(status);
        },
      });
      const r = await runPrep(f.deps);
      expect([r.writeStoppedBy, calls, f.letters]).toEqual(["CalendarWriteError", 1, []]);
    }
  });

  it("letters a plan Google refused with a 400, since that is about the plan", async () => {
    class CalendarWriteError extends Error {
      override name = "CalendarWriteError";
      constructor(readonly status: number) {
        super(`Google answered ${status}`);
      }
    }
    const f = fake({
      approved: async () => [plan(1)],
      consent: async () => async () => {
        throw new CalendarWriteError(400);
      },
    });
    const r = await runPrep(f.deps);
    expect([r.writeStoppedBy, f.letters.map((l) => l.reason)]).toEqual([null, ["write_failed"]]);
  });

  it("passes over a lettered plan until Paul retries it, then gives its next letter a new key", async () => {
    const f = fake({
      approved: async () => [plan(1), plan(2)],
      letters: async () => [
        { idempotencyKey: `calendar.prep_write:${uuid(201)}:1`, action: "skip" },
        { idempotencyKey: `calendar.prep_write:${uuid(202)}:1`, action: "retry" },
      ],
      consent: async () => async () => {
        throw new Error("Google answered 500");
      },
    });
    const r = await runPrep(f.deps);
    expect([r.passedOver, f.letters.map((l) => l.key)]).toEqual([
      1,
      [`calendar.prep_write:${uuid(202)}:2`],
    ]);
  });

  it("stops writing, with no letter, when consent fails", async () => {
    class CalendarConsentError extends Error {
      override name = "CalendarConsentError";
    }
    const f = fake({
      approved: async () => [plan(1)],
      consent: async () => {
        throw new CalendarConsentError("consent timed out");
      },
    });
    const r = await runPrep(f.deps);
    expect([r.writeStoppedBy, r.approved, f.letters]).toEqual(["CalendarConsentError", 0, []]);
  });
});

const REPORT: PrepRunReport = {
  timeZone: "UTC",
  newPlans: [],
  proposed: 2,
  notProposed: 0,
  filed: 2,
  waiting: 1,
  notFiled: 0,
  approved: 1,
  written: 1,
  skipped: 0,
  passedOver: 0,
  stuck: 0,
  scopeMissing: false,
  writesSwitchedOff: false,
  writeStoppedBy: null,
  calendarBusy: null,
};

describe("prepCommand", () => {
  it("prints counts and the next step in fixed words", async () => {
    const printed: string[] = [];
    const code = await prepCommand({ print: (l) => printed.push(l), runPrep: async () => REPORT });
    expect([code, printed]).toEqual([
      0,
      [
        "Prep proposed for 2 interview(s).",
        "Sent to your Queue for approval: 2. Sent on an earlier run: 1. Not sent: 0.",
        "Approved plans written to your Northstar calendar: 1 of 1. Held back for later: 0.",
        "Approve or reject the new plans in your Queue, then run this again.",
      ],
    ]);
  });

  it("says the scope is missing and exits 1", async () => {
    const printed: string[] = [];
    const code = await prepCommand({
      print: (l) => printed.push(l),
      runPrep: async () => ({ ...REPORT, filed: 0, scopeMissing: true }),
    });
    expect([code, printed.at(-1)]).toEqual([
      1,
      "Approved plans weren't written: Google didn't grant calendar access for the Northstar calendar. Allow it on the consent page and run it again.",
    ]);
  });

  it("prints each new plan's interview and block times in Paul's zone", async () => {
    const printed: string[] = [];
    await prepCommand({
      print: (l) => printed.push(l),
      runPrep: async () => ({
        ...REPORT,
        timeZone: "America/New_York",
        newPlans: [
          {
            interviewStart: new Date("2026-12-01T15:00:00Z"),
            blocks: [
              {
                kind: "prep",
                start: new Date("2026-11-30T14:00:00Z"),
                end: new Date("2026-11-30T14:45:00Z"),
              },
              {
                kind: "warm_up",
                start: new Date("2026-12-01T14:00:00Z"),
                end: new Date("2026-12-01T14:15:00Z"),
              },
            ],
          },
        ],
      }),
    });
    expect(printed[2]).toBe(
      "Interview Tue, Dec 1, 10:00: prep Mon, Nov 30, 09:00-09:45; warm-up Tue, Dec 1, 09:00-09:15.",
    );
  });

  it("says a plan with no blocks has none", () => {
    expect(planLine({ interviewStart: new Date("2026-12-01T15:00:00Z"), blocks: [] }, "UTC")).toBe(
      "Interview Tue, Dec 1, 15:00: no blocks fit.",
    );
  });

  it("words the calendar read: how many events, or why it couldn't be read", () => {
    expect([calendarLine({ read: 3 }), calendarLine({ failedBy: "OAuthError" })]).toEqual([
      "Planned around 3 event(s) from your calendar.",
      "Couldn't read your calendar (OAuthError): planned around your other interviews and their prep only.",
    ]);
  });

  it("prints the calendar line after the counts only when the calendar was asked", async () => {
    const printed: string[] = [];
    await prepCommand({
      print: (l) => printed.push(l),
      runPrep: async () => ({ ...REPORT, calendarBusy: { read: 2 } }),
    });
    expect(printed[2]).toBe("Planned around 2 event(s) from your calendar.");
  });

  it("says why writing stopped, and the Stuck work it left, and exits 1", async () => {
    const printed: string[] = [];
    const code = await prepCommand({
      print: (l) => printed.push(l),
      runPrep: async () => ({
        ...REPORT,
        filed: 0,
        written: 0,
        stuck: 1,
        writeStoppedBy: "CalendarWriteError",
      }),
    });
    expect([code, printed.slice(2)]).toEqual([
      1,
      [
        "Written to your Northstar calendar: 0. The rest wasn't: Google's consent didn't finish or Google didn't answer (CalendarWriteError). Run it again later; nothing is written twice.",
        "In Stuck work on /health: 1 new, 0 waiting for you. Retry one there and the next run writes it.",
      ],
    ]);
  });

  it("names the Stuck work even when the scope is missing", async () => {
    const printed: string[] = [];
    await prepCommand({
      print: (l) => printed.push(l),
      runPrep: async () => ({ ...REPORT, filed: 0, scopeMissing: true, passedOver: 2 }),
    });
    expect(printed.at(-1)).toBe(
      "In Stuck work on /health: 0 new, 2 waiting for you. Retry one there and the next run writes it.",
    );
  });

  it("prints only the error's name when the run throws, never its message", async () => {
    const printed: string[] = [];
    const code = await prepCommand({
      print: (l) => printed.push(l),
      runPrep: async () => {
        throw new TypeError("secret-looking detail");
      },
    });
    expect([code, printed]).toEqual([
      1,
      [
        "Interview prep stopped: TypeError (no details are printed)",
        "What was saved stays; run it again to retry.",
      ],
    ]);
  });
});
