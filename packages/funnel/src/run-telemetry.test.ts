import type { TelemetryAttempt, TelemetrySubmitted } from "@northstar/db";
import { describe, expect, it } from "vitest";
import { runTelemetry, telemetryWindow } from "./run-telemetry.js";

// The run-telemetry rates (NS-546, ADR-0087) on synthetic ledger rows: no database, no network.

const AT = new Date("2026-12-10T12:00:00Z");
// The 95 % Wilson interval of 18 out of 20, as the domain's `rate()` gives it: shows each rate
// comes from that one rule.
const LOW_18_OF_20 = 0.6989617935882066;
const HIGH_18_OF_20 = 0.9721341060158468;

// `n` copies of one attempt.
const attempts = (n: number, a: Partial<TelemetryAttempt>): TelemetryAttempt[] =>
  Array.from({ length: n }, () => ({
    ats: "greenhouse",
    status: "submitted",
    reason: null,
    pressed: true,
    handoffOutcome: null,
    startedAt: AT,
    ...a,
  }));

const sent = (n: number, s: Partial<TelemetrySubmitted>): TelemetrySubmitted[] =>
  Array.from({ length: n }, () => ({ submittedVia: "auto", ats: "greenhouse", at: AT, ...s }));

const rows = (a: TelemetryAttempt[], s: TelemetrySubmitted[] = []) => ({
  attempts: a,
  submitted: s,
  capped: false,
});

describe("runTelemetry", () => {
  it("counts a DOM confirmation and a mail receipt as verified, and nothing else", () => {
    const t = runTelemetry(
      rows([
        ...attempts(14, {}),
        ...attempts(4, {
          status: "needs_human",
          reason: "no_confirmation",
          handoffOutcome: "mail_confirmed",
        }),
        ...attempts(2, { status: "needs_human", reason: "captcha", pressed: false }),
      ]),
      90,
    );
    const v = t.attempts.verifiedSubmit;
    expect([v.k, v.n, v.dom, v.mail, v.enough, v.rate, v.low, v.high]).toEqual([
      18,
      20,
      14,
      4,
      true,
      0.9,
      LOW_18_OF_20,
      HIGH_18_OF_20,
    ]);
  });

  it("says not enough below 20 attempts, with no number", () => {
    const v = runTelemetry(rows(attempts(19, {})), 90).attempts.verifiedSubmit;
    expect([v.k, v.n, v.enough, v.rate, v.low, v.high]).toEqual([19, 19, false, null, null, null]);
  });

  it("counts a pressed attempt with neither proof as silent, by where it stands now", () => {
    const unproven = (outcome: string | null, n: number) =>
      attempts(n, { status: "needs_human", reason: "driver_error", handoffOutcome: outcome });
    const t = runTelemetry(
      rows([
        ...attempts(10, {}),
        ...unproven(null, 3),
        ...unproven("submitted", 2),
        ...unproven("retry_not_sent", 2),
        ...unproven("gave_up", 1),
        ...unproven("mail_confirmed", 2),
      ]),
      90,
    );
    const s = t.attempts.silentFailure;
    expect([s.k, s.n, s.rate, s.states]).toEqual([
      8,
      20,
      0.4,
      { open: 3, paul_said_sent: 2, not_sent: 2, gave_up: 1, other: 0 },
    ]);
  });

  it("leaves attempts that were never pressed out of the silent-failure rate", () => {
    const s = runTelemetry(
      rows(attempts(5, { status: "needs_human", reason: "login", pressed: false })),
      90,
    ).attempts.silentFailure;
    expect([s.k, s.n]).toEqual([0, 0]);
  });

  it("counts form coverage as the attempts not stopped for an unmapped or changed form", () => {
    const c = runTelemetry(
      rows([
        ...attempts(15, {}),
        ...attempts(3, { status: "needs_human", reason: "unmapped_required", pressed: false }),
        ...attempts(2, { status: "needs_human", reason: "form_changed", pressed: false }),
      ]),
      90,
    ).attempts.formCoverage;
    expect([c.k, c.n, c.rate]).toEqual([15, 20, 0.75]);
  });

  it("calls only rule-sent applications autonomous, and shows Northstar's sends beside them", () => {
    const t = runTelemetry(
      rows(
        [],
        [
          ...sent(5, { submittedVia: "auto" }),
          ...sent(10, { submittedVia: "approved" }),
          ...sent(3, { submittedVia: "handoff" }),
          ...sent(2, { submittedVia: "by_hand", ats: null }),
        ],
      ),
      90,
    );
    expect([
      t.submitted.autonomous.k,
      t.submitted.autonomous.n,
      t.submitted.autonomous.rate,
      t.submitted.sentByNorthstar.k,
      t.submitted.sentByNorthstar.rate,
    ]).toEqual([5, 20, 0.25, 15, 0.75]);
  });

  it("splits by ATS in a fixed order, with none for unclaimed and other for anything unknown", () => {
    const t = runTelemetry(
      rows(
        [...attempts(2, { ats: "lever" }), ...attempts(1, { ats: "made-up-host.example" })],
        [...sent(1, { ats: null }), ...sent(1, { ats: "ashby" })],
      ),
      90,
    );
    expect([
      t.attempts.byAts.map((g) => [g.ats, g.metrics.verifiedSubmit.n]),
      t.submitted.byAts.map((g) => [g.ats, g.metrics.autonomous.n]),
    ]).toEqual([
      [
        ["lever", 2],
        ["other", 1],
      ],
      [
        ["ashby", 1],
        ["none", 1],
      ],
    ]);
  });

  it("holds no string but its fixed codes, whatever the rows say", () => {
    const t = runTelemetry(
      rows(
        attempts(3, { ats: "https://careers.example.com/apply", reason: "Jo Example's answer" }),
        sent(2, { submittedVia: "a free text value", ats: "jo@example.com" }),
      ),
      90,
    );
    const strings: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === "string") strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v !== null && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(t);
    expect([...new Set(strings)]).toEqual(["other"]);
  });
});

describe("telemetryWindow", () => {
  const NOW = new Date("2026-12-19T00:00:00Z");

  it("is 90 days by default and holds a request to 7 to 365 days", () => {
    expect([
      telemetryWindow(NOW).days,
      telemetryWindow(NOW, 3).days,
      telemetryWindow(NOW, 1000).days,
      telemetryWindow(NOW, 30.5).days,
      telemetryWindow(NOW, 30).since.toISOString(),
    ]).toEqual([90, 7, 365, 90, "2026-11-19T00:00:00.000Z"]);
  });
});
