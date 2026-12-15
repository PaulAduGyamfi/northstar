import { describe, expect, it } from "vitest";
import {
  afterPutBack,
  chipCounts,
  chipOf,
  listRows,
  liveLegend,
  liveMarks,
  liveRows,
  liveTone,
  MAX_MARKS,
  queueRows,
  queueSections,
  waitingLine,
  withLocalChanges,
  workingCount,
} from "./applications";
import type { ApplicationView } from "./pipeline";

// Applications' plain rules (NS-366). Synthetic companies and roles only.

function app(
  id: string,
  status: ApplicationView["status"],
  step: string | null,
  updatedAt = "2026-12-09T10:00:00Z",
  company = "Globex Example",
): ApplicationView {
  return {
    applicationId: id,
    status,
    jobTitle: "Backend Engineer",
    company,
    ats: null,
    fitScore: null,
    fitBand: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt,
    progress: step === null ? null : { step, needs: null },
  };
}

describe("the status chips", () => {
  const apps = [
    app("a", "submitted", "sent"),
    app("b", "in_process", "interviewing"),
    app("c", "queued", "tailoring"),
    app("d", "needs_human", "your_hands"),
    app("e", "rejected", "closed"),
    app("f", "offer", "offer"),
    app("g", "confirmed", "sent"),
  ];

  it("files interviews and offers under Interviewing, a confirmation under Sent and endings under Closed", () => {
    expect(apps.map(chipOf)).toEqual([
      "sent",
      "interview",
      "queue",
      "needs",
      "closed",
      "interview",
      "sent",
    ]);
  });

  it("counts every chip, Sent with its confirmed ones, and All counting everything", () => {
    expect(chipCounts(apps)).toEqual({
      all: 7,
      sent: 4,
      confirmed: 1,
      queue: 1,
      needs: 1,
      interview: 2,
      closed: 1,
    });
  });

  it("lists only confirmed applications under Confirmed, and them under Sent too (#794)", () => {
    expect([
      listRows(apps, "confirmed", "").map((a) => a.applicationId),
      listRows(apps, "sent", "")
        .map((a) => a.applicationId)
        .sort(),
    ]).toEqual([["g"], ["a", "b", "f", "g"]]);
  });

  it("searches company and role, ignoring case and spaces at the ends", () => {
    const list = [
      app("a", "submitted", "sent", undefined, "Initech Example"),
      app("b", "submitted", "sent", undefined, "Globex Example"),
    ];
    expect(listRows(list, "all", "  GLOBEX ").map((a) => a.applicationId)).toEqual(["b"]);
  });

  it("lists the most recently changed first", () => {
    const list = [
      app("old", "submitted", "sent", "2026-12-01T00:00:00Z"),
      app("new", "submitted", "sent", "2026-12-09T00:00:00Z"),
    ];
    expect(listRows(list, "sent", "").map((a) => a.applicationId)).toEqual(["new", "old"]);
  });
});

it("puts the newest change first across states, including after a refresh and search", () => {
  const active = app("working", "queued", "tailoring", "2026-12-09T09:00:00Z");
  const needs = app("needs", "needs_human", "your_hands", "2026-12-09T11:00:00Z");
  const waiting = app("approval", "awaiting_approval", "waiting", "2026-12-09T05:00:00-05:00");
  const apps = [active, needs, waiting];
  const expected = ["needs", "approval", "working"];
  expect(liveRows(apps).map((row) => row.application.applicationId)).toEqual(expected);
  expect(listRows(apps, "all", "glo").map((row) => row.applicationId)).toEqual(expected);
  expect(queueSections(apps)[1]?.rows.map((row) => row.applicationId)).toEqual([
    "needs",
    "approval",
  ]);
  const refreshed = [needs, waiting, { ...active, updatedAt: "2026-12-09T12:00:00Z" }];
  expect(liveRows(refreshed)[0]?.application.applicationId).toBe("working");
  expect(listRows(refreshed, "all", "")[0]?.applicationId).toBe("working");
  expect(apps[0]).toBe(active);
});

describe("the Live view", () => {
  it("colors sending green, preparing cyan and anything needing Paul amber, and leaves the rest out", () => {
    expect(
      [
        app("a", "submitting", "sending"),
        app("b", "queued", "tailoring"),
        app("c", "queued", "filling"),
        app("d", "queued", "needs_you"),
        app("e", "awaiting_approval", "waiting"),
        app("f", "submitted", "sent"),
      ].map(liveTone),
    ).toEqual(["sending", "preparing", "preparing", "needs", "needs", null]);
  });

  it("puts what Northstar is working on before what waits for Paul", () => {
    const marks = liveMarks([
      app("needs", "queued", "needs_you", "2026-12-09T12:00:00Z"),
      app("work", "queued", "tailoring", "2026-12-09T08:00:00Z"),
    ]);
    expect(marks.map((m) => [m.application.applicationId, m.slot])).toEqual([
      ["work", 0],
      ["needs", 5],
    ]);
  });

  it("counts every active and waiting job, even beyond the visible marks", () => {
    const many = Array.from({ length: 14 }, (_, i) => app(`a${i}`, "queued", "tailoring"));
    const rows = liveRows([...many, app("needs", "needs_human", "your_hands")]);
    expect(liveLegend(rows).map(({ tone, count }) => [tone, count])).toEqual([
      ["sending", 0],
      ["preparing", 14],
      ["needs", 1],
    ]);
    expect(liveLegend([...rows, { tone: "waiting" }]).at(-1)).toMatchObject({
      tone: "waiting",
      count: 1,
    });
  });

  it("draws at most ten marks, each in its own place", () => {
    const many = Array.from({ length: 14 }, (_, i) => app(`a${i}`, "queued", "tailoring"));
    const slots = liveMarks(many).map((m) => m.slot);
    expect([slots.length, new Set(slots).size]).toEqual([MAX_MARKS, MAX_MARKS]);
  });

  it("counts only what Northstar is moving now, never what waits for Paul", () => {
    expect(
      workingCount([
        app("a", "submitting", "sending"),
        app("b", "queued", "tailoring"),
        app("c", "queued", "needs_you"),
      ]),
    ).toBe(2);
  });
});

describe("the Live view's other count", () => {
  it("says how many marks wait for Paul, so the centre's number matches the marks", () => {
    const working = app("a", "submitting", "sending");
    const waits = app("c", "queued", "needs_you");
    expect([
      waitingLine([working, waits]),
      waitingLine([working, waits, app("d", "needs_human", "your_hands")]),
      waitingLine([working]),
    ]).toEqual(["1 needs you", "2 need you", null]);
  });
});

describe("queueRows (NS-405 slice 3)", () => {
  const at = (status: ApplicationView["status"], id: string, over: Partial<ApplicationView> = {}) =>
    ({ ...app(id, status, null), ...over }) as ApplicationView;
  const ids = (rows: ApplicationView[]) => rows.map((r) => r.applicationId);

  it("puts a starred application being prepared before a fresher one", () => {
    const rows = queueRows([
      at("queued", "newer", { createdAt: "2026-12-02T00:00:00.000Z" }),
      at("package_ready", "starred", { createdAt: "2026-11-01T00:00:00.000Z", kept: true }),
    ]);
    expect(ids(rows)).toEqual(["starred", "newer"]);
  });

  it("puts the freshest unstarred application being prepared first", () => {
    const rows = queueRows([
      at("queued", "older", { createdAt: "2026-12-01T00:00:00.000Z" }),
      at("queued", "newer", { createdAt: "2026-12-02T00:00:00.000Z" }),
    ]);
    expect(ids(rows)).toEqual(["newer", "older"]);
  });

  it("puts those waiting for an OK after those being prepared, oldest first", () => {
    const rows = queueRows([
      at("awaiting_approval", "late", { updatedAt: "2026-12-03T00:00:00.000Z" }),
      at("awaiting_approval", "early", { updatedAt: "2026-12-01T00:00:00.000Z" }),
      at("queued", "preparing"),
    ]);
    expect(ids(rows)).toEqual(["preparing", "early", "late"]);
  });

  it("never moves a starred application waiting for an OK ahead", () => {
    const rows = queueRows([
      at("awaiting_approval", "waiting", { kept: true }),
      at("queued", "preparing"),
    ]);
    expect(ids(rows)).toEqual(["preparing", "waiting"]);
  });

  it("leaves out an application that went out", () => {
    expect(ids(queueRows([at("submitted", "sent"), at("queued", "queued")]))).toEqual(["queued"]);
  });
});

describe("one bucket on every view (NS-431)", () => {
  // The audit's list: one approved and stopped for Paul's hands, one waiting for his OK, one
  // being tailored, one queued that stopped on a question, one sent.
  const apps = [
    app("hands", "needs_human", "your_hands"),
    app("ok", "awaiting_approval", "waiting"),
    app("tailor", "queued", "tailoring"),
    {
      ...app("question", "queued", null),
      progress: { step: "needs_you", needs: { no_setting: 1 } },
    },
    app("sent", "submitted", "sent"),
  ] as ApplicationView[];

  it("gives the Live view's amber marks the Needs you chip's count", () => {
    expect(apps.filter((a) => liveTone(a) === "needs").length).toBe(chipCounts(apps).needs);
  });

  it("says under the Live count as many need Paul as the chip does", () => {
    expect(waitingLine(apps)).toBe(`${chipCounts(apps).needs} need you`);
  });

  it("splits the Queue view into the In queue bucket and the whole Needs you bucket", () => {
    expect(
      queueSections(apps).map((part) => [part.key, part.rows.map((a) => a.applicationId)]),
    ).toEqual([
      ["queue", ["tailor"]],
      ["needs", ["question", "ok", "hands"]],
    ]);
  });

  it("gives the Queue view's Needs you heading the Needs you chip's count", () => {
    expect(queueSections(apps)[1]?.rows.length).toBe(chipCounts(apps).needs);
  });

  it("gives the Queue view's In queue heading the In queue chip's count when nothing is sending", () => {
    expect(queueSections(apps)[0]?.rows.length).toBe(chipCounts(apps).queue);
  });
});

describe("the Queue view after Paul's actions (NS-431)", () => {
  const apps = [app("a", "queued", "tailoring"), app("b", "queued", "tailoring")];

  it("drops a row Paul removed at once, before the next read", () => {
    expect(withLocalChanges(apps, new Set(["a"]), {}).map((x) => x.applicationId)).toEqual(["b"]);
  });

  it("shows a star Paul set at once, before the next read", () => {
    expect(withLocalChanges(apps, new Set(), { b: true }).map((x) => x.kept === true)).toEqual([
      false,
      true,
    ]);
  });

  it("brings the row back and replaces the removal's words when Paul puts it back", () => {
    expect(
      afterPutBack(
        new Set(["a", "b"]),
        { kind: "removed", words: "Removed.", applicationId: "a" },
        "Back in your queue.",
      ),
    ).toEqual({ gone: new Set(["b"]), notice: { kind: "back", words: "Back in your queue." } });
  });
});
