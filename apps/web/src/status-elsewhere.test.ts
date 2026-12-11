import { describe, expect, it } from "vitest";
import type { ApplicationView } from "./pipeline";
import { elsewhereLines, stoppedForYou } from "./status-elsewhere";

// Status's pointers to what waits on other pages (#794). Synthetic companies and roles only.

function app(
  id: string,
  status: ApplicationView["status"],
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
    updatedAt: "2026-12-02T00:00:00Z",
    progress,
  };
}

describe("applications stopped for Paul", () => {
  it("counts a package stopped for him and a job-site check for his hands, never only new inputs", () => {
    const apps = [
      app("a", "queued", { step: "needs_you", needs: { no_phone: 1 } }),
      app("b", "queued", { step: "needs_you", needs: { inputs_changed: 1 } }),
      app("c", "queued", { step: "your_hands", needs: null }),
    ];
    expect(stoppedForYou(apps)).toBe(2);
  });

  it("counts a stop for his hands, never ones waiting in To approve, in the queue or sent", () => {
    const apps = [
      app("a", "needs_human"),
      app("b", "awaiting_approval"),
      app("c", "queued"),
      app("d", "submitted"),
      app("e", "needs_human"),
    ];
    expect(stoppedForYou(apps)).toBe(2);
  });
});

describe("Status's pointers to other pages", () => {
  it("points to Applications and the Inbox with their counts", () => {
    expect(elsewhereLines([app("a", "needs_human")], 3)).toEqual([
      {
        key: "applications",
        line: "One application stopped and needs you to finish it.",
        href: "/pipeline",
        text: "See your applications",
      },
      {
        key: "inbox",
        line: "3 emails may change an application.",
        href: "/inbox",
        text: "Check them in the Inbox",
      },
    ]);
  });

  it("says nothing when nothing waits", () => {
    expect(elsewhereLines([app("a", "submitted")], 0)).toEqual([]);
  });

  it("adds no line for a list that couldn't be read, never a guess", () => {
    expect(elsewhereLines(null, null)).toEqual([]);
    expect(elsewhereLines(null, 1).map((l) => l.key)).toEqual(["inbox"]);
  });
});
