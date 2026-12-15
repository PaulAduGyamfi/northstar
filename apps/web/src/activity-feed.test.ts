import { describe, expect, it } from "vitest";
import {
  companyPlace,
  handsIntro,
  MATCHES_NEED_SETUP,
  MIXED_INTRO,
  NO_MATCHES_YET,
  newestMatches,
  noMatchesLine,
  postedAgo,
  rowDetail,
  rowPill,
  SOME_MAY_HAVE_GONE,
  segmentCounts,
  segmentRows,
  showMoreLabel,
} from "./activity-feed";
import type { JobView } from "./jobs";
import type { ApplicationView } from "./pipeline";

// Activity's plain rules (NS-366). Synthetic companies and roles only.

function job(rank: number, ageHours: number, band: "queue" | "suggest" | "skip" | null): JobView {
  return {
    rank,
    title: `Role ${rank}`,
    company: "Globex Example",
    location: "Remote",
    remote: "remote",
    ageHours,
    fit: band === null ? null : { score: 80, band, reason: null, stretch: false },
    url: null,
  };
}

function app(
  id: string,
  status: ApplicationView["status"],
  updatedAt: string,
  progress: ApplicationView["progress"] = null,
): ApplicationView {
  return {
    applicationId: id,
    status,
    jobTitle: "Backend Engineer",
    company: "Initech Example",
    ats: null,
    fitScore: null,
    fitBand: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt,
    progress,
  };
}

describe("new jobs found for you", () => {
  it("shows only strong matches, preserving the API order", () => {
    const jobs = [
      {
        ...job(1, 9, "queue"),
        fit: { score: 95, band: "queue" as const, reason: null, stretch: false },
      },
      job(2, 1, "skip"),
      job(3, 2, "suggest"),
      job(4, 0, null),
      job(5, 1, "queue"),
    ];
    expect(newestMatches(jobs).map((j) => j.rank)).toEqual([1, 5]);
  });

  it("keeps fresh matches ahead of higher scores ranked lower by the API", () => {
    const high = { score: 99, band: "queue" as const, stretch: false, reason: null };
    const jobs = [
      job(1, 1, "queue"),
      { ...job(2, 120, "queue"), fit: high },
      { ...job(3, 80 * 24, "queue"), fit: high },
    ];
    expect(newestMatches(jobs).map((j) => j.rank)).toEqual([1, 2]);
  });

  it("leaves out a job that already has an application (NS-425)", () => {
    const jobs = [
      { ...job(1, 1, "queue"), application: { id: "a1", open: true } },
      { ...job(2, 2, "queue"), application: { id: "a2", open: false } },
      { ...job(3, 3, "queue"), application: null },
    ];
    expect(newestMatches(jobs).map((j) => j.rank)).toEqual([3]);
  });

  it("says Northstar needs a resume, the jobs wanted and somewhere to look before it finds any", () => {
    const all = { resume: true, preferences: true, companySource: true };
    expect([
      noMatchesLine({ ...all, resume: false }),
      noMatchesLine({ ...all, preferences: false }),
      noMatchesLine({ ...all, companySource: false }),
      noMatchesLine(all),
      noMatchesLine(null),
    ]).toEqual([
      MATCHES_NEED_SETUP,
      MATCHES_NEED_SETUP,
      MATCHES_NEED_SETUP,
      NO_MATCHES_YET,
      NO_MATCHES_YET,
    ]);
  });

  it("shows at most five", () => {
    const jobs = [1, 2, 3, 4, 5, 6, 7].map((n) => job(n, n, "queue"));
    expect(newestMatches(jobs).map((j) => j.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it("says when a job was posted in short words", () => {
    expect([postedAgo(0.4), postedAgo(1), postedAgo(5.7), postedAgo(30), postedAgo(80)]).toEqual([
      "This hour",
      "1 hour ago",
      "5 hours ago",
      "Yesterday",
      "3 days ago",
    ]);
  });

  it("writes the company and place that are known, with a comma", () => {
    expect([companyPlace("Globex Example", "Lisbon"), companyPlace(null, "Lisbon")]).toEqual([
      "Globex Example, Lisbon",
      "Lisbon",
    ]);
  });
});

describe("the Sent, In queue and Needs you switch", () => {
  const apps = [
    app("a", "submitted", "2026-12-08T10:00:00Z"),
    app("b", "in_process", "2026-12-09T10:00:00Z"),
    app("c", "queued", "2026-12-09T09:00:00Z", { step: "tailoring", needs: null }),
    app("d", "awaiting_approval", "2026-12-09T08:00:00Z"),
    app("e", "queued", "2026-12-09T07:00:00Z", { step: "needs_you", needs: { no_bank_answer: 1 } }),
    app("f", "rejected", "2026-12-09T11:00:00Z"),
    app("g", "submitting", "2026-12-09T06:00:00Z", { step: "sending", needs: null }),
  ];

  it("counts each group from the same lanes Applications uses, leaving closed ones out", () => {
    expect(segmentCounts(apps)).toEqual({ sent: 2, queue: 2, needs: 2 });
  });

  it("lists a group's applications, the most recently changed first", () => {
    expect(segmentRows(apps, "sent").map((a) => a.applicationId)).toEqual(["b", "a"]);
  });

  it("gives each row Paul's color and the words for where it stands", () => {
    expect(apps.map(rowPill)).toEqual([
      { tone: "sent", words: "Submitted" },
      { tone: "sent", words: "Interviewing" },
      { tone: "queue", words: "Tailoring your resume" },
      { tone: "needs", words: "Waiting for your OK" },
      { tone: "needs", words: "Needs you" },
      { tone: "closed", words: "Closed" },
      { tone: "sending", words: "Sending" },
    ]);
  });

  it("distinguishes approved-but-held applications from ones waiting for manual OK", () => {
    expect([
      rowPill({
        ...app("w1", "awaiting_approval", "2026-12-09T00:00:00Z"),
        blocker: { stage: "approved_waiting", reasons: ["undo_window_open"] },
      }),
      rowPill({
        ...app("w2", "awaiting_approval", "2026-12-09T00:00:00Z"),
        blocker: { stage: "approved_waiting", reasons: ["sending_paused"] },
      }),
      rowPill({
        ...app("w3", "awaiting_approval", "2026-12-09T00:00:00Z"),
        blocker: { stage: "needs_approval", reasons: ["new_form"] },
      }),
    ]).toEqual([
      { tone: "queue", words: "Approved, waiting" },
      { tone: "needs", words: "Approved, waiting" },
      { tone: "needs", words: "Waiting for your OK" },
    ]);
  });

  it("explains specifically why a row stopped, is missing info, or is blocked from auto-sending", () => {
    expect([
      rowDetail(app("s", "submitted", "2026-12-09T00:00:00Z")),
      rowDetail(
        app("m", "queued", "2026-12-09T00:00:00Z", {
          step: "needs_you",
          needs: { no_phone: 1, no_bank_answer: 2 },
        }),
      ),
      rowDetail(app("ns", "queued", "2026-12-09T00:00:00Z", { step: "not_started", needs: null })),
      rowDetail({
        ...app("b1", "awaiting_approval", "2026-12-09T00:00:00Z"),
        blocker: { stage: "approved_waiting", reasons: ["sending_paused"] },
      }),
      rowDetail({
        ...app("b2", "awaiting_approval", "2026-12-09T00:00:00Z"),
        blocker: { stage: "needs_approval", reasons: ["new_form", "new_answers"] },
      }),
      rowDetail({
        ...app("t", "needs_human", "2026-12-09T00:00:00Z", { step: "your_hands", needs: null }),
        stop: {
          reason: "driver_error",
          pressed: false,
          steps: [{ step: "open", outcome: "timed_out" }],
        },
      }),
      rowDetail({
        ...app("f", "awaiting_approval", "2026-12-09T00:00:00Z", { step: "waiting", needs: null }),
        openFailure: {
          deadLetterId: "dl-1",
          kind: "apply.submission",
          reasonCode: "gave_up_daily_cap_reached",
          attempts: 3,
          deadAt: "2026-12-09T00:00:00Z",
        },
      }),
      rowDetail({
        ...app("c", "withdrawn", "2026-12-09T00:00:00Z"),
        skipReason: "captcha",
      }),
    ]).toEqual([
      null,
      "Northstar needs you to add your phone number and answer 2 questions.",
      "Preparing applications is turned off, so nothing is working on this one yet.",
      "Sending applications is paused.",
      "Northstar hasn't sent to this form before.",
      "The job site timed out while opening the form.",
      "Stopped: today's daily sending limit stayed full.",
      "Skipped because the job site asked for a CAPTCHA.",
    ]);
    expect(
      rowPill({ ...app("c", "withdrawn", "2026-12-09T00:00:00Z"), skipReason: "captcha" }),
    ).toEqual({ tone: "closed", words: "Skipped (CAPTCHA)" });
  });

  it("offers Show more with how many are left, and nothing once all show", () => {
    expect([showMoreLabel(12, 5), showMoreLabel(5, 5)]).toEqual(["Show more (7)", null]);
  });
});

describe("the line over Finish it yourself (NS-431)", () => {
  it("asks for answers when every card is a form missing answers", () => {
    expect(handsIntro([{ kind: "answers" }])).toMatch(/^Northstar needs a few answers from you/);
  });

  it("speaks of a check only you can pass only for a person-check", () => {
    expect(handsIntro([{ kind: "person_check" }])).toMatch(/^A check only you can pass/);
  });

  it("says the page changed when a changed page stopped every card", () => {
    expect(handsIntro([{ kind: "page" }, { kind: "page" }])).toBe(
      "The job site's page changed, or Northstar couldn't read it. Each card says what to do next.",
    );
  });

  it("says to check first when every card may already have gone out", () => {
    expect(handsIntro([{ kind: "page", checkSubmission: true }])).toBe(
      "These may have gone out already. Check your email or the job site before you send one again.",
    );
  });

  it("says some may have gone when the cards are mixed and one may have", () => {
    expect(handsIntro([{ kind: "answers" }, { kind: "maybe_sent", checkSubmission: true }])).toBe(
      SOME_MAY_HAVE_GONE,
    );
  });

  it("never says a stop before any press may have gone out", () => {
    expect(handsIntro([{ kind: "maybe_sent" }])).toBe(
      "Northstar couldn't finish these by itself. Each card says what to do next.",
    );
  });

  it("says each stopped for its own reason when the cards are mixed and none may have gone", () => {
    expect(handsIntro([{ kind: "answers" }, { kind: "person_check" }])).toBe(MIXED_INTRO);
  });
});
