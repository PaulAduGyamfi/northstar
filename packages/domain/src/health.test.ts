import { describe, expect, it } from "vitest";
import { CLOSED } from "./breaker.js";
import {
  EMPTY_AFTER,
  GOOGLE_GRANT_PART,
  type HealthInput,
  SCORING_PREFERENCES_PART,
  SCORING_RESUME_PART,
  systemHealth,
  WORKER_READINESS,
  type WorkerReadiness,
} from "./health.js";

const RETRY = new Date("2026-11-25T14:05:00Z");
const NONE: HealthInput = { breakers: [], switches: [], watches: [] };

const breaker = (dependency: string, over: Partial<HealthInput["breakers"][number]> = {}) => ({
  ...CLOSED,
  dependency,
  ...over,
});

describe("systemHealth: breakers", () => {
  it("reports a dependency with an open breaker as down, with the error name and retry time", () => {
    const h = systemHealth({
      ...NONE,
      breakers: [
        breaker("anthropic", {
          status: "open",
          consecutiveFailures: 5,
          retryAt: RETRY,
          lastError: "RateLimited",
        }),
      ],
    });
    expect(h.subsystems).toEqual([
      {
        subsystem: "anthropic",
        kind: "dependency",
        health: "down",
        reason: "Paused after repeated failures (RateLimited)",
        retryAt: RETRY,
      },
    ]);
  });

  it("reports a half-open breaker as degraded", () => {
    const h = systemHealth({
      ...NONE,
      breakers: [breaker("gmail", { status: "half_open", retryAt: RETRY })],
    });
    expect(h.subsystems.map((s) => [s.health, s.reason, s.retryAt])).toEqual([
      ["degraded", "Trying again with one test call", null],
    ]);
  });

  it("reports a closed breaker as healthy", () => {
    const h = systemHealth({ ...NONE, breakers: [breaker("gmail")] });
    expect(h.subsystems.map((s) => [s.subsystem, s.health, s.reason])).toEqual([
      ["gmail", "healthy", "Working"],
    ]);
  });

  it("leaves out an error name that isn't a plain identifier", () => {
    const h = systemHealth({
      ...NONE,
      breakers: [breaker("gmail", { status: "open", retryAt: RETRY, lastError: "boom: see url" })],
    });
    expect(h.subsystems[0]?.reason).toBe("Paused after repeated failures");
  });
});

describe("systemHealth: kill switches", () => {
  it("keeps a switch that starts off healthy either way and says whether it is on (NS-522)", () => {
    const h = (enabled: boolean) =>
      systemHealth({
        ...NONE,
        switches: [{ subsystem: "agent:one-click-fill", enabled, actor: "user", reason: "" }],
      }).subsystems;
    expect([h(false), h(true)]).toEqual([
      [
        {
          subsystem: "agent:one-click-fill",
          kind: "switch",
          health: "healthy",
          reason: "Off until you turn it on",
          retryAt: null,
          on: false,
        },
      ],
      [
        {
          subsystem: "agent:one-click-fill",
          kind: "switch",
          health: "healthy",
          reason: "Switched on",
          retryAt: null,
          on: true,
        },
      ],
    ]);
  });

  it("reports a subsystem Paul switched off as down, with his reason", () => {
    const h = systemHealth({
      ...NONE,
      switches: [{ subsystem: "auto_apply", enabled: false, actor: "user", reason: "On holiday" }],
    });
    expect(h.subsystems).toEqual([
      {
        subsystem: "auto_apply",
        kind: "switch",
        health: "down",
        reason: "Switched off by you: On holiday",
        retryAt: null,
      },
    ]);
  });

  it("names the system as the one who switched it off when it wasn't Paul", () => {
    const h = systemHealth({
      ...NONE,
      switches: [{ subsystem: "source:lever", enabled: false, actor: "system", reason: "" }],
    });
    expect(h.subsystems[0]?.reason).toBe("Switched off by Northstar");
  });

  it("reports a switch that is on as healthy", () => {
    const h = systemHealth({
      ...NONE,
      switches: [{ subsystem: "auto_apply", enabled: true, actor: "user", reason: "back" }],
    });
    expect(h.subsystems.map((s) => [s.health, s.reason])).toEqual([["healthy", "Switched on"]]);
  });
});

describe("systemHealth: board watches", () => {
  const watch = (
    status: "ok" | "backing_off" | "quarantined",
    consecutiveFailures: number,
    consecutiveEmpty = 0,
  ) => ({
    id: "8f14e45f-ceea-4e7a-9d3b-1c2a3b4c5d6e",
    ats: "greenhouse",
    status,
    consecutiveFailures,
    consecutiveEmpty,
  });

  it("reports a quarantined board as degraded, named by ATS and watch id only", () => {
    const h = systemHealth({ ...NONE, watches: [watch("quarantined", 5)] });
    expect(h.subsystems).toEqual([
      {
        subsystem: "board:greenhouse:8f14e45f-ceea-4e7a-9d3b-1c2a3b4c5d6e",
        kind: "board",
        health: "degraded",
        reason:
          "Checking this company's job board only once a day or less after 5 tries that didn't work. Open Companies to watch to check it now",
        retryAt: null,
      },
    ]);
  });

  it("reports a board that is backing off as degraded", () => {
    const h = systemHealth({ ...NONE, watches: [watch("backing_off", 2)] });
    expect(h.subsystems.map((s) => [s.health, s.reason])).toEqual([
      ["degraded", "Checking this company's job board less often after 2 tries that didn't work"],
    ]);
  });

  it("reports a board that reads fine as healthy", () => {
    const h = systemHealth({ ...NONE, watches: [watch("ok", 0)] });
    expect(h.subsystems.map((s) => s.health)).toEqual(["healthy"]);
  });

  it("flags a board that has shown no jobs EMPTY_AFTER times in a row, in plain words", () => {
    const h = systemHealth({ ...NONE, watches: [watch("ok", 0, EMPTY_AFTER)] });
    expect(h.subsystems.map((s) => [s.health, s.reason])).toEqual([
      [
        "degraded",
        "This company's job board has shown no jobs 5 times in a row. It may have moved. Open Companies to watch to check it",
      ],
    ]);
  });

  it("keeps a board with fewer empty polls healthy", () => {
    const h = systemHealth({ ...NONE, watches: [watch("ok", 0, EMPTY_AFTER - 1)] });
    expect(h.subsystems.map((s) => s.health)).toEqual(["healthy"]);
  });
});

describe("systemHealth: overall", () => {
  it("is healthy when nothing has state yet", () => {
    expect(systemHealth(NONE)).toEqual({ overall: "healthy", subsystems: [] });
  });

  it("is healthy only when every subsystem is, and degraded otherwise, even if one is down", () => {
    expect(systemHealth({ ...NONE, breakers: [breaker("gmail")] }).overall).toBe("healthy");
    const h = systemHealth({
      ...NONE,
      breakers: [breaker("gmail"), breaker("anthropic", { status: "open", retryAt: RETRY })],
    });
    expect(h.overall).toBe("degraded");
  });

  it("lists the worst first, then by name", () => {
    const h = systemHealth({
      breakers: [
        breaker("gmail"),
        breaker("anthropic", { status: "half_open", retryAt: RETRY }),
        breaker("ats:lever", { status: "open", retryAt: RETRY }),
      ],
      switches: [{ subsystem: "auto_apply", enabled: false, actor: "user", reason: "" }],
      watches: [],
    });
    expect(h.subsystems.map((s) => `${s.health} ${s.subsystem}`)).toEqual([
      "down ats:lever",
      "down auto_apply",
      "degraded anthropic",
      "healthy gmail",
    ]);
  });
});

describe("worker pools (NS-225 slice 3)", () => {
  const pool = (queue: string, secondsSinceSeen: number, enabled = true) => ({
    queue,
    enabled,
    secondsSinceSeen,
  });

  it("shows a pool that beat recently as running", () => {
    expect(systemHealth({ ...NONE, workers: [pool("pipeline", 25)] }).subsystems).toEqual([
      {
        subsystem: "worker:pipeline",
        kind: "worker",
        health: "healthy",
        reason: "Running",
        retryAt: null,
      },
    ]);
  });

  it("shows a pool silent past three minutes as down, saying when it was last seen", () => {
    const h = systemHealth({ ...NONE, workers: [pool("pipeline", 600)] });
    expect([h.overall, h.subsystems[0]?.health, h.subsystems[0]?.reason]).toEqual([
      "degraded",
      "down",
      "Not running: last seen 10 minutes ago",
    ]);
  });

  it("keeps a pool at exactly three minutes running", () => {
    expect(systemHealth({ ...NONE, workers: [pool("pipeline", 180)] }).subsystems[0]?.health).toBe(
      "healthy",
    );
  });

  it("shows a pool Paul turned off as off, not as a fault, however long ago it beat", () => {
    expect(systemHealth({ ...NONE, workers: [pool("apply-browser", 99_999, false)] })).toEqual({
      overall: "healthy",
      subsystems: [
        {
          subsystem: "worker:apply-browser",
          kind: "worker",
          health: "healthy",
          reason: "Turned off in Northstar's settings",
          retryAt: null,
        },
      ],
    });
  });

  it("says hours for a pool silent a long time", () => {
    expect(
      systemHealth({ ...NONE, workers: [pool("pipeline", 3 * 3600)] }).subsystems[0]?.reason,
    ).toBe("Not running: last seen 3 hours ago");
  });
});

describe("the browser pool's readiness (NS-360 slice 2)", () => {
  const browser = (readiness: WorkerReadiness | null, enabled: boolean, secondsSinceSeen = 10) => {
    const [part] = systemHealth({
      ...NONE,
      workers: [{ queue: "apply-browser", enabled, secondsSinceSeen, readiness }],
    }).subsystems;
    return [part?.kind, part?.health, part?.reason];
  };

  it("shows sending on with no browser as down and needing setup, never as turned off", () => {
    expect(browser("no_browser", false)).toEqual([
      "setup",
      "down",
      "Send applications you approved is on, but no browser is set up for it",
    ]);
  });

  it("says a worker gone quiet has stopped first, whatever its last readiness", () => {
    expect(browser("no_browser", false, 600)).toEqual([
      "worker",
      "down",
      "Not running: last seen 10 minutes ago",
    ]);
  });

  it("shows a running pool on a headless shell as degraded, needing setup", () => {
    expect(browser("headless_shell", true)).toEqual([
      "setup",
      "degraded",
      "Running, but its browser can't fill forms on other career sites",
    ]);
  });

  it("shows a pool turned off as off even when its browser is a headless shell", () => {
    expect(browser("headless_shell", false)).toEqual([
      "worker",
      "healthy",
      "Turned off in Northstar's settings",
    ]);
  });

  it("lists the codes the database allows", () => {
    expect(WORKER_READINESS).toEqual([
      "no_browser",
      "headless_shell",
      "start_failed",
      "setting_unreadable",
    ]);
  });

  it("shows a pool that won't start as down with its cause, never as turned off (NS-367)", () => {
    const [part] = systemHealth({
      ...NONE,
      workers: [
        { queue: "apply-browser", enabled: false, secondsSinceSeen: 10, readiness: "start_failed" },
      ],
    }).subsystems;
    expect(part).toEqual({
      subsystem: "worker:apply-browser",
      kind: "worker",
      health: "down",
      reason: "Send applications you approved is on, but its browser won't start",
      retryAt: null,
      cause: "start_failed",
    });
  });

  it("shows a setting it can't read as down with its cause (NS-367)", () => {
    const [part] = systemHealth({
      ...NONE,
      workers: [
        {
          queue: "apply-browser",
          enabled: false,
          secondsSinceSeen: 10,
          readiness: "setting_unreadable",
        },
      ],
    }).subsystems;
    expect([part?.health, part?.reason, part?.cause]).toEqual([
      "down",
      "Northstar can't read whether sending is on, so it stopped sending",
      "setting_unreadable",
    ]);
  });

  it("says a worker gone quiet has stopped, whatever stop it last reported (NS-367)", () => {
    expect(browser("start_failed", false, 600)).toEqual([
      "worker",
      "down",
      "Not running: last seen 10 minutes ago",
    ]);
    expect(browser("setting_unreadable", false, 600)[2]).toBe(
      "Not running: last seen 10 minutes ago",
    );
  });
});

describe("the Gmail and Calendar sign-in (NS-360)", () => {
  const google = (state: "connected" | "broken" | "not_connected") =>
    systemHealth({ breakers: [], switches: [], watches: [], google: state }).subsystems;

  it("shows a broken sign-in as down, saying where to connect again", () => {
    expect(google("broken")).toEqual([
      {
        subsystem: GOOGLE_GRANT_PART,
        kind: "connection",
        health: "down",
        reason:
          "Google stopped letting Northstar read your Gmail and Calendar. Connect them again in Settings",
        retryAt: null,
      },
    ]);
  });

  it("shows a connected sign-in as healthy", () => {
    expect(google("connected").map((s) => [s.health, s.reason])).toEqual([
      ["healthy", "Connected"],
    ]);
  });

  it("adds no part for a sign-in never connected, so it never reads as working", () => {
    expect(google("not_connected")).toEqual([]);
  });

  it("adds no part when the caller didn't read the sign-in", () => {
    expect(systemHealth({ breakers: [], switches: [], watches: [] }).subsystems).toEqual([]);
  });
});

describe("systemHealth: scoring's inputs (NS-379)", () => {
  const scoring = (resume: boolean, preferences: boolean) =>
    systemHealth({ ...NONE, scoring: { resume, preferences } });

  it("adds no part once both the resume and the job preferences are there", () => {
    expect(scoring(true, true)).toEqual({ overall: "healthy", subsystems: [] });
  });

  it("says scoring waits for a resume while none is imported", () => {
    expect(scoring(false, true).subsystems).toEqual([
      {
        subsystem: SCORING_RESUME_PART,
        kind: "setup",
        health: "degraded",
        reason: "Northstar can't score new jobs until you add your resume",
        retryAt: null,
      },
    ]);
  });

  it("says scoring waits for job preferences while none are saved", () => {
    expect(scoring(true, false).subsystems).toEqual([
      {
        subsystem: SCORING_PREFERENCES_PART,
        kind: "setup",
        health: "degraded",
        reason: "Northstar can't score new jobs until you say what jobs you want",
        retryAt: null,
      },
    ]);
  });

  it("names both missing inputs as two parts, and the system as degraded", () => {
    const h = scoring(false, false);
    expect([h.overall, h.subsystems.map((s) => s.subsystem)]).toEqual([
      "degraded",
      [SCORING_PREFERENCES_PART, SCORING_RESUME_PART],
    ]);
  });

  it("adds no part when the caller didn't read scoring's inputs", () => {
    expect(systemHealth(NONE).subsystems).toEqual([]);
  });
});
