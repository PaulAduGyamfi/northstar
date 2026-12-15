import { describe, expect, it } from "vitest";
import { asksQuestions, fitWords, nextAfterSent, opensPeek, peekActions } from "./peek";
import type { ApplicationView } from "./pipeline";

// The peek drawer's plain rules (NS-366). Synthetic data only.

function app(
  status: ApplicationView["status"],
  progress: ApplicationView["progress"] = null,
): ApplicationView {
  return {
    applicationId: "app-1",
    status,
    jobTitle: "Backend Engineer",
    company: "Globex Example",
    ats: null,
    fitScore: 91.6,
    fitBand: "queue",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-09T00:00:00Z",
    progress,
  };
}

const labels = (a: ApplicationView, url: string | null = null) =>
  peekActions(a, url).map((x) => x.label);

describe("the peek drawer's actions", () => {
  it("offers what was sent and the posting for a sent application, then its full page", () => {
    expect(peekActions(app("submitted"), "https://example.com/jobs/1")).toEqual([
      { kind: "page", href: "/pipeline/app-1#what-was-sent", label: "See what was sent" },
      { kind: "outside", href: "https://example.com/jobs/1", label: "Open the job posting" },
      { kind: "page", href: "/pipeline/app-1", label: "Open the full page" },
    ]);
  });

  it("never links a posting that isn't https", () => {
    expect(labels(app("submitted"), "javascript:alert(1)")).not.toContain("Open the job posting");
  });

  it("sends an application waiting for Paul's OK to Review, approving nothing itself", () => {
    expect(labels(app("awaiting_approval", { step: "waiting", needs: null }))).toEqual([
      "Approve it in Review",
      "Open the full page",
    ]);
  });

  it("replaces Review with the unblock link when already approved and held", () => {
    expect(
      labels({
        ...app("awaiting_approval", { step: "waiting", needs: null }),
        blocker: { stage: "approved_waiting", reasons: ["sending_paused"] },
      }),
    ).toEqual(["Resume sending on Status", "Open the full page"]);
  });

  it("links to feature settings when preparing applications is turned off", () => {
    expect(labels(app("queued", { step: "not_started", needs: null }))).toEqual([
      "Turn on preparing applications",
      "Open the full page",
    ]);
  });

  it("answers questions in the drawer, so it doesn't also link their page", () => {
    const a = app("queued", { step: "needs_you", needs: { no_bank_answer: 2 } });
    expect([asksQuestions(a), labels(a).some((l) => /answer/i.test(l))]).toEqual([true, false]);
  });

  it("also loads question details in the drawer for missing settings and unmapped fields", () => {
    expect([
      asksQuestions(app("queued", { step: "needs_you", needs: { no_setting: 1 } })),
      asksQuestions(app("queued", { step: "needs_you", needs: { unmapped_required: 1 } })),
      asksQuestions(app("queued", { step: "needs_you", needs: { not_a_choice: 1 } })),
      asksQuestions(app("queued", { step: "needs_you", needs: { no_phone: 1 } })),
    ]).toEqual([true, true, true, false]);
  });

  it("points a job-site check to Finish it yourself and what the browser saw", () => {
    const actions = labels(app("needs_human", { step: "your_hands", needs: null }));
    expect(actions.slice(0, 2)).toEqual(["Finish it yourself", "See what the browser saw"]);
  });
});

describe("the match pill", () => {
  it("says the API's own match band in words, and nothing without one", () => {
    expect([fitWords("queue"), fitWords("suggest"), fitWords("skip"), fitWords(null)]).toEqual([
      "Strong match",
      "Worth a look",
      "Weak match",
      null,
    ]);
  });
});

describe("opening the drawer from a row", () => {
  const click = (over: Partial<Parameters<typeof opensPeek>[0]> = {}) => {
    let prevented = false;
    const opened = opensPeek({
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: () => {
        prevented = true;
      },
      ...over,
    });
    return [opened, prevented];
  };

  it("opens it on a plain click instead of following the link", () => {
    expect(click()).toEqual([true, true]);
  });

  it("leaves a click with a modifier key or the middle button to the link", () => {
    expect([click({ metaKey: true }), click({ ctrlKey: true }), click({ button: 1 })]).toEqual([
      [false, false],
      [false, false],
      [false, false],
    ]);
  });
});

describe("what comes after sending", () => {
  it("says a sent application's next step is the company writing back", () => {
    expect(nextAfterSent(app("submitted"))).toBe(
      "Next: when the company writes back, you'll see it in your Inbox.",
    );
  });

  it("points an application in its interviews to getting ready", () => {
    expect(peekActions(app("in_process"), null)).toContainEqual({
      kind: "page",
      href: "/interviews",
      label: "View interviews",
    });
    expect(nextAfterSent(app("in_process"))).toBe(
      "Next: get ready for the interview. Open Interviews in Inbox.",
    );
  });

  it("says nothing for one still on its way or closed", () => {
    expect([nextAfterSent(app("queued")), nextAfterSent(app("rejected"))]).toEqual([null, null]);
  });

  it("says nothing about getting ready once there is an offer", () => {
    expect(nextAfterSent(app("offer"))).toBe(null);
  });

  it("offers See what the browser saw for an application skipped because of a CAPTCHA", () => {
    const actions = peekActions({ ...app("withdrawn"), skipReason: "captcha" }, null);
    expect(actions.map((a) => a.label)).toContain("See what the browser saw");
  });
});
