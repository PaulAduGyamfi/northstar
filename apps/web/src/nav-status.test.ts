import { expect, it } from "vitest";
import { headerStatus, reviewProblem, reviewWork } from "./nav-status";
import type { ApplicationView } from "./pipeline";

function ok<T>(items: T[]) {
  return { kind: "ok" as const, body: { items } };
}
const approval = {
  requestId: "a",
  kind: "application_package" as const,
  subject: "package",
  requestedAt: "2026-05-12",
  edited: false,
};
const step = {
  applicationId: "b",
  handoffId: "h",
  reason: "missing",
  ats: "site",
  createdAt: "2026-05-12",
  applyUrl: "https://example.com",
};
function app(applicationId: string, status: ApplicationView["status"]): ApplicationView {
  return {
    applicationId,
    status,
    jobTitle: "Nurse",
    company: "Example",
    ats: null,
    fitBand: null,
    fitScore: null,
    createdAt: "2026-05-12",
    updatedAt: "2026-05-12",
  };
}
it("counts decisions, job site steps and missing input once and ignores automatic retries", () => {
  const input = {
    ...app("c", "queued"),
    progress: { step: "needs_you", needs: { no_bank_answer: 1 } },
  };
  const work = reviewWork(
    ok([approval]),
    ok([step]),
    ok([
      app("a", "awaiting_approval"),
      app("b", "needs_human"),
      input,
      { ...app("d", "queued"), progress: { step: "needs_you", needs: { inputs_changed: 1 } } },
      app("e", "submitted"),
    ]),
  );
  expect(work.count).toBe(3);
  expect(work.blocked).toEqual([input]);
  expect(reviewWork(ok([]), ok([step]), ok([])).count).toBe(1);
  expect(reviewWork(ok([]), ok([]), ok([])).count).toBe(0);
});
it("does not lose an application stopped after approval or count automatic holds", () => {
  const held = (reason: string) => ({
    ...app(reason, "awaiting_approval"),
    blocker: { stage: "approved_waiting" as const, reasons: [reason] },
  });
  expect(
    reviewWork(ok([]), ok([]), ok([held("undo_window_open"), held("browser_not_ready")])).blocked,
  ).toEqual([held("browser_not_ready")]);
});
it("keeps actionable results while failing closed on an incomplete count", () => {
  const missing = { kind: "unreachable" as const };
  expect(reviewWork(missing, ok([step]), ok([]))).toMatchObject({ count: null, handoffs: [step] });
  expect(reviewWork(ok([approval]), missing, ok([]))).toMatchObject({
    count: null,
    requests: [approval],
  });
  expect(reviewWork(ok([]), ok([]), missing).count).toBeNull();
});
it("never claims scanning from a completed check or hides a sending pause", () => {
  const health = { kind: "ok" as const, body: { overall: "healthy" as const, subsystems: [] } };
  expect(headerStatus(health, false)).toBe("healthy");
  expect(headerStatus(health, true)).toBe("scanning");
  expect(headerStatus({ kind: "unreachable" }, true)).toBe("unavailable");
  expect(
    headerStatus(
      {
        kind: "ok",
        body: {
          overall: "degraded",
          subsystems: [
            {
              kind: "switch",
              subsystem: "auto_apply",
              health: "down",
              reason: "paused",
              retryAt: null,
            },
          ],
        },
      },
      true,
    ),
  ).toBe("paused");
});

it("reports the missing source and safe reason without exposing a response body", () => {
  expect(reviewProblem(ok([]), ok([]), ok([]))).toBeNull();
  expect(reviewProblem(ok([]), { kind: "unreachable", reason: "timeout" }, ok([]))).toContain(
    "Job site steps took too long",
  );
  expect(reviewProblem({ kind: "unreachable" }, ok([]), ok([]))).toContain("local service");
  expect(reviewProblem(ok([]), ok([]), { kind: "error", status: 503 })).toContain("Applications");
  expect(reviewProblem({ kind: "unreachable" }, ok([]), { kind: "signed_out" })).toContain(
    "Sign in",
  );
});
