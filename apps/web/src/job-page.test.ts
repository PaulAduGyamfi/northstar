import { describe, expect, it } from "vitest";
import {
  type JobDetailView,
  jobPage,
  jobPageView,
  NO_PAY,
  payWords,
  STATE_WORDS,
} from "./job-page";
import { APPLIED_AT_COMPANY, jobRow, OPEN_UNVERIFIED_LINE, TOO_OLD } from "./jobs";
import { peekActions } from "./peek";

// One job's own page (the job queue, slice 1). Invented companies and ids only.
const ID = "0b6d2f4e-9c1a-4f7e-8a3b-5d2c1e0f9a8b";
const APP = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const detail = (over: Partial<JobDetailView> = {}): JobDetailView => ({
  id: ID,
  state: "ready",
  title: "Backend Engineer",
  company: "Initech",
  location: "New York, NY",
  remote: "hybrid",
  pay: { min: 150_000, max: 180_000, currency: "USD", period: "year" },
  ageHours: 5,
  description: ["About us", "<script>alert(1)</script>"],
  fit: { score: 80, band: "queue", reason: "ok", stretch: false },
  why: null,
  url: "https://boards.greenhouse.io/initech/jobs/1",
  application: null,
  ...over,
});

describe("payWords", () => {
  it("says a stated range, a floor, a ceiling and a single amount in words", () => {
    expect([
      payWords({ min: 150_000, max: 180_000, currency: "USD", period: "year" }),
      payWords({ min: 90_000, max: null, currency: "EUR", period: null }),
      payWords({ min: null, max: 60, currency: "CHF", period: "hour" }),
      payWords({ min: 5_000, max: 5_000, currency: null, period: "month" }),
    ]).toEqual([
      "$150,000 to $180,000 a year",
      "From €90,000",
      "Up to 60 CHF an hour",
      "5,000 a month",
    ]);
  });

  it("gives nothing when the posting states no pay, and the page says so", () => {
    expect([payWords(null), jobPageView(detail({ pay: null })).pay]).toEqual([null, NO_PAY]);
  });
});

describe("jobPageView", () => {
  it("keeps the description's lines as text, exactly as the API sent them", () => {
    expect(jobPageView(detail()).description).toEqual(["About us", "<script>alert(1)</script>"]);
  });

  it("offers Prepare an application only on a ready job with no application", () => {
    expect([
      jobPageView(detail()).queueId,
      jobPageView(detail({ state: "closed" })).queueId,
      jobPageView(detail({ application: { id: APP, status: "queued" } })).queueId,
    ]).toEqual([ID, null, null]);
  });

  it("names its application's status in words and links to it, never a raw code", () => {
    expect([
      jobPageView(detail({ application: { id: APP, status: "queued" } })).application,
      jobPageView(detail({ application: { id: APP, status: "made_up" } })).application?.words,
    ]).toEqual([
      { words: "Getting ready", href: `/pipeline/${APP}` },
      "You have an application for this job.",
    ]);
  });

  it("says a closed posting and drops a link that isn't https", () => {
    const v = jobPageView(detail({ state: "closed", url: "javascript:alert(1)" }));
    expect([v.state, v.link]).toEqual([STATE_WORDS.closed, null]);
  });
});

describe("a posting Northstar can't check is still open, on its page (NS-592)", () => {
  it("says so only when the API says so", () => {
    expect([
      jobPageView(detail({ openUnverified: true })).openUnverified,
      jobPageView(detail()).openUnverified,
    ]).toEqual([OPEN_UNVERIFIED_LINE, null]);
  });
});

describe("Put it back on the job page (NS-417)", () => {
  it("offers it for an application Paul removed and may put back", () => {
    const removed = { id: APP, status: "withdrawn", canPutBack: true };
    const view = jobPageView(detail({ application: removed }));
    expect([view.putBack, view.queue]).toEqual([APP, null]);
  });

  it("offers it for nothing else, such as a job whose posting closed", () => {
    const closed = { id: APP, status: "withdrawn", canPutBack: false };
    expect(jobPageView(detail({ application: closed })).putBack).toBe(null);
  });
});

describe("queue actions on the job page (NS-405 slice 2)", () => {
  it("offers them while its application hasn't gone out, with its star", () => {
    expect(
      jobPageView(detail({ application: { id: APP, status: "awaiting_approval", kept: true } }))
        .queue,
    ).toEqual({ applicationId: APP, kept: true, canStar: false });
  });

  it("offers none once its application went out", () => {
    expect(
      jobPageView(detail({ application: { id: APP, status: "submitted", kept: false } })).queue,
    ).toBeNull();
  });
});

describe("why Northstar won't prepare it by itself", () => {
  it("says Paul already applied to the company, as Jobs does", () => {
    expect(jobPageView(detail({ appliedAtCompany: true })).sameCompany).toBe(APPLIED_AT_COMPANY);
  });

  it("names the job applied to when this one looks like the same role (NS-409)", () => {
    const view = jobPageView(
      detail({
        duplicateOf: {
          title: "Platform Engineer",
          company: "Globex",
          applicationId: "4f1c2b3a-0000-4000-8000-0000000000aa",
        },
      }),
    );
    expect(view.duplicate?.link).toBe("/pipeline/4f1c2b3a-0000-4000-8000-0000000000aa");
  });

  it("says a strong match is too old for the queue, as Jobs does", () => {
    expect(jobPageView(detail({ notQueued: "too_old" })).notQueued).toBe(TOO_OLD);
  });
});

describe("links to the job's page", () => {
  it("Jobs, the peek drawer and the page itself agree on the job's address", () => {
    const row = jobRow({
      rank: 1,
      id: ID,
      title: "Backend Engineer",
      company: "Initech",
      location: null,
      remote: null,
      ageHours: 1,
      fit: null,
      url: null,
      application: null,
    });
    const peek = peekActions(
      {
        applicationId: APP,
        jobId: ID,
        status: "queued",
        jobTitle: "Backend Engineer",
        company: "Initech",
        ats: null,
        fitScore: null,
        fitBand: null,
        createdAt: "2026-11-27T12:00:00.000Z",
        updatedAt: "2026-11-27T12:00:00.000Z",
      },
      null,
    ).find((a) => a.label === "See the job");
    expect([row.page, peek?.href]).toEqual([jobPage(ID), jobPage(ID)]);
  });
});
