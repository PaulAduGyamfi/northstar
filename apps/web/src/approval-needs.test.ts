import { describe, expect, it } from "vitest";
import { groupBatch, groupOf, groupRows, needLine, riskOf } from "./approval-needs";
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
