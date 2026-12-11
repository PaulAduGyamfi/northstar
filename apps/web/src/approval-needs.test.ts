import { describe, expect, it } from "vitest";
import {
  groupBatch,
  groupOf,
  groupRows,
  needLine,
  riskOf,
  urgencyChip,
  urgencyOrder,
  urgentFirst,
} from "./approval-needs";
import type { QueueItem } from "./approvals";

// To approve's reasons, risk and groups (NS-419). Synthetic.
const item = (id: string, over: Partial<QueueItem> = {}): QueueItem => ({
  requestId: id,
  kind: "application_package",
  subject: `application_package:${id}`,
  requestedAt: "2026-12-10T12:00:00.000Z",
  edited: false,
  ...over,
});

describe("needLine", () => {
  it("words every known reason, riskiest first, and counts new answers", () => {
    expect(needLine(item("a", { needs: ["drafted_letter", "new_answers"], newAnswers: 2 }))).toBe(
      "Why this needs you: A cover letter Northstar wrote. 2 written answers to check.",
    );
  });

  it("leaves out a code it doesn't know, and says nothing when none is known", () => {
    expect([
      needLine(item("a", { needs: ["made_up", "new_form"] })),
      needLine(item("b", { needs: ["made_up"] })),
      needLine(item("c")),
    ]).toEqual(["Why this needs you: A form Northstar hasn't sent before.", null, null]);
  });
});

describe("a reworded resume (NS-422)", () => {
  it("says Claude reworded the resume, as a medium-risk card among words to read", () => {
    const card = item("a", { needs: ["reworded_resume"] });
    expect([needLine(card), riskOf(card), groupOf(card)]).toEqual([
      "Why this needs you: Claude reworded your resume.",
      "medium",
      "words",
    ]);
  });
});

describe("riskOf", () => {
  it("takes the riskiest reason", () => {
    expect([
      riskOf(item("a", { needs: ["account", "new_site"] })),
      riskOf(item("b", { needs: ["drafted_letter", "new_form"] })),
      riskOf(item("c", { needs: ["drafted_answer"] })),
      riskOf(item("d")),
    ]).toEqual(["high", "medium", "low", "low"]);
  });
});

describe("a form Northstar hasn't sent before (NS-432)", () => {
  it("is medium risk and checked first, never low", () => {
    const fresh = item("a", { needs: ["new_form"] });
    expect([riskOf(fresh), groupOf(fresh)]).toEqual(["medium", "check"]);
  });

  it("never goes in a group approve", () => {
    const { approvable, alone } = groupBatch([
      item("ok", { needs: ["new_answers"] }),
      item("form", { needs: ["new_form"] }),
    ]);
    expect([approvable.map((i) => i.requestId), alone.map((i) => i.requestId)]).toEqual([
      ["ok"],
      ["form"],
    ]);
  });
});

describe("groupRows", () => {
  it("groups by the main reason, riskiest group first, newest first in each", () => {
    const old = item("old", { needs: ["new_answers"], requestedAt: "2026-12-09T12:00:00.000Z" });
    const fresh = item("new", { needs: ["drafted_answer"], kind: "answer" });
    const acct = item("acct", { needs: ["account", "new_site"] });
    const plain = item("plain", { needs: ["check_it"] });
    expect(
      groupRows([old, fresh, acct, plain]).map((g) => [g.key, g.items.map((i) => i.requestId)]),
    ).toEqual([
      ["account", ["acct"]],
      ["words", ["new", "old"]],
      ["everyday", ["plain"]],
    ]);
  });

  it("puts a card with no known reason under everyday items", () => {
    expect(groupOf(item("a", { needs: ["made_up"] }))).toBe("everyday");
  });
});

describe("groupBatch", () => {
  it("approves together only what may be approved in a batch, never a site or a must-read", () => {
    const { approvable, alone } = groupBatch([
      item("ok", { needs: ["new_answers"] }),
      item("medium", { needs: ["new_site"] }),
      item("site", { site: { host: "careers.example.com", account: null } }),
      item("answer", { kind: "answer" }),
      item("read", { readAnswersFirst: true }),
      item("letter", { coverLetter: "current", coverLetterDrafted: true }),
      item("changed", { coverLetter: "changed" }),
      item("files", { extraFiles: ["Transcript"] }),
      item("hand", { byHandOffered: true }),
    ]);
    expect([approvable.map((i) => i.requestId), alone.map((i) => i.requestId)]).toEqual([
      ["ok"],
      ["medium", "site", "answer", "read", "letter", "changed", "files", "hand"],
    ]);
  });
});

describe("urgencyOrder (NS-421)", () => {
  const NOW = Date.parse("2026-12-10T12:00:00.000Z");
  const at = (h: number) => new Date(NOW + h * 60 * 60 * 1000).toISOString();
  const u = (reason: string, h: number, fit: number | null = null) => ({
    urgency: { reason, at: at(h), fit },
  });

  it("puts interviews soon, then company emails today, then fresh postings, then the rest", () => {
    const rows = [
      item("rest-new", { requestedAt: at(0) }),
      item("rest-old", { requestedAt: at(-5) }),
      item("posting-fresh", u("fresh_posting", -1, 60)),
      item("posting-older-better", u("fresh_posting", -10, 95)),
      item("posting-same-time-better", u("fresh_posting", -1, 90)),
      item("wrote-earlier", { kind: "email_reply", ...u("company_wrote", -8) }),
      item("wrote-later", { kind: "email_reply", ...u("company_wrote", -2) }),
      item("interview-later", { kind: "prep_plan", ...u("interview_soon", 40) }),
      item("interview-sooner", { kind: "prep_plan", ...u("interview_soon", 6) }),
    ];
    expect([...rows].sort(urgencyOrder).map((r) => r.requestId)).toEqual([
      "interview-sooner",
      "interview-later",
      "wrote-later",
      "wrote-earlier",
      "posting-same-time-better",
      "posting-fresh",
      "posting-older-better",
      "rest-new",
      "rest-old",
    ]);
  });

  it("treats an unknown reason or a bad time as not urgent", () => {
    const rows = [
      item("unknown", { requestedAt: at(0), urgency: { reason: "made_up", at: at(-1), fit: 99 } }),
      item("bad-time", {
        requestedAt: at(-1),
        urgency: { reason: "fresh_posting", at: "x", fit: 1 },
      }),
      item("fresh", { requestedAt: at(-9), ...u("fresh_posting", -3, 50) }),
    ];
    expect([...rows].sort(urgencyOrder).map((r) => r.requestId)).toEqual([
      "fresh",
      "unknown",
      "bad-time",
    ]);
  });

  it("orders each group by urgency without moving a card to another group", () => {
    const plain = item("plain", { needs: ["new_answers"], requestedAt: at(0) });
    const urgent = item("urgent", {
      needs: ["new_answers"],
      requestedAt: at(-6),
      ...u("fresh_posting", -2, 80),
    });
    const acct = item("acct", { needs: ["account"], ...u("fresh_posting", -1, 99) });
    expect(
      groupRows([plain, urgent, acct]).map((g) => [g.key, g.items.map((i) => i.requestId)]),
    ).toEqual([
      ["account", ["acct"]],
      ["words", ["urgent", "plain"]],
    ]);
  });
});

describe("urgencyChip (NS-421)", () => {
  const NOW = Date.parse("2026-12-10T12:00:00.000Z");
  const at = (h: number) => new Date(NOW + h * 60 * 60 * 1000).toISOString();
  const chip = (reason: string, h: number) =>
    urgencyChip(item("a", { urgency: { reason, at: at(h), fit: null } }), NOW);

  it("words each reason from the browser's clock", () => {
    expect([
      chip("interview_soon", 0.5),
      chip("interview_soon", 5),
      chip("interview_soon", 30),
      chip("company_wrote", -0.2),
      chip("company_wrote", -1),
      chip("fresh_posting", -3),
    ]).toEqual([
      "Interview within the hour",
      "Interview in 5 hours",
      "Interview within 2 days",
      "Company wrote within the hour",
      "Company wrote 1 hour ago",
      "Posted 3 hours ago",
    ]);
  });

  it("shows no chip for a card that isn't urgent or a reason it doesn't know", () => {
    expect([urgencyChip(item("a"), NOW), chip("made_up", -1)]).toEqual([null, null]);
  });
});

describe("urgentFirst (NS-421)", () => {
  const NOW = Date.parse("2026-12-10T12:00:00.000Z");
  const at = (h: number) => new Date(NOW + h * 60 * 60 * 1000).toISOString();

  it("puts the most urgent card first for the card, and keeps the rest in their order", () => {
    const rows = [
      item("old"),
      item("posting", { urgency: { reason: "fresh_posting", at: at(-2), fit: 70 } }),
      item("newer"),
      item("interview", {
        kind: "prep_plan",
        urgency: { reason: "interview_soon", at: at(4), fit: null },
      }),
    ];
    expect(urgentFirst(rows).map((r) => r.requestId)).toEqual([
      "interview",
      "posting",
      "old",
      "newer",
    ]);
  });

  it("changes nothing when no card is urgent", () => {
    const rows = [item("b"), item("a")];
    expect(urgentFirst(rows).map((r) => r.requestId)).toEqual(["b", "a"]);
  });
});
