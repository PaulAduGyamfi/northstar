import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLOCKER_CODES,
  blockerHeading,
  blockerLines,
  blockerLinks,
  blockerSummary,
  isTemporaryHold,
  remainingBlocker,
  retryInWords,
  undoDeadline,
} from "./auto-submit-blockers";
import { sentencesOf, tooHard } from "./readability";

// Read from packages/db's source directly (the web app doesn't import packages/db, so its
// typecheck can run in parallel with packages/domain's build in CI).
const DB_SOURCE = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "packages",
    "db",
    "src",
    "auto-submit-blocker-read.ts",
  ),
  "utf8",
);
const START = DB_SOURCE.indexOf("export const AUTO_SUBMIT_BLOCKER_CODES = [");
const AUTO_SUBMIT_BLOCKER_CODES = [
  ...DB_SOURCE.slice(START, DB_SOURCE.indexOf("]", START)).matchAll(/"([a-z_]+)"/g),
].map((m) => m[1] ?? "");

describe("auto-submit blockers parity and readability", () => {
  it("has plain words for every blocker code the database can return", () => {
    expect(BLOCKER_CODES).toEqual([...AUTO_SUBMIT_BLOCKER_CODES]);
  });

  it("keeps every blocker sentence short and in everyday words", () => {
    const hits = BLOCKER_CODES.flatMap((code) => {
      const [line] = blockerLines({ stage: "approved_waiting", reasons: [code] });
      return sentencesOf(line?.text ?? "").flatMap((s) =>
        tooHard(s) === null ? [] : [`${code}: ${s} (${tooHard(s)})`],
      );
    });
    expect(hits).toEqual([]);
  });

  it("distinguishes temporary holds from actionable holds", () => {
    expect(isTemporaryHold({ stage: "approved_waiting", reasons: ["undo_window_open"] })).toBe(
      true,
    );
    expect(isTemporaryHold({ stage: "approved_waiting", reasons: ["approved_queued"] })).toBe(true);
    expect(
      isTemporaryHold({
        stage: "approved_waiting",
        reasons: ["undo_window_open", "sending_paused"],
      }),
    ).toBe(false);
    expect(isTemporaryHold({ stage: "needs_approval", reasons: ["auto_send_off"] })).toBe(false);
  });

  it("picks the right heading, deduplicates links and falls back cleanly on unknown codes", () => {
    expect(blockerHeading({ stage: "approved_waiting", reasons: ["sending_paused"] })).toBe(
      "Approved, waiting to send",
    );
    expect(blockerHeading({ stage: "needs_approval", reasons: ["low_fit"] })).toBe(
      "Why this didn't send on its own",
    );
    expect(
      blockerLinks({ stage: "needs_approval", reasons: ["low_fit", "answer_too_long"] }),
    ).toEqual([{ href: "/settings/send-for-me", label: "Check Send applications for me" }]);
    expect(blockerSummary({ stage: "approved_waiting", reasons: ["unknown_future_code"] })).toBe(
      "Approved and waiting to send.",
    );
    expect(blockerSummary({ stage: "needs_approval", reasons: ["unknown_future_code"] })).toBe(
      "Waiting for your OK in Review.",
    );
  });

  it("uses a retry timestamp for undo only when the approval is explicitly held for undo", () => {
    const until = "2026-12-01T12:01:13Z";
    const hold = {
      stage: "approved_waiting" as const,
      reasons: ["undo_window_open"],
      retryAt: until,
    };
    expect(undoDeadline(hold)).toBe(until);
    expect(remainingBlocker(hold)).toBeUndefined();
    for (const retryAt of [undefined, null, "bad", "2026-01-01"]) {
      const invalid = { ...hold, retryAt };
      expect(undoDeadline(invalid)).toBeNull();
      expect(remainingBlocker(invalid)).toEqual({ ...hold, retryAt: null });
    }
    const other = { ...hold, reasons: ["pacing_wait"] };
    expect(undoDeadline(other)).toBeNull();
    expect(remainingBlocker(other)).toBe(other);
    expect(undoDeadline({ ...hold, stage: "needs_approval" })).toBeNull();
    expect(remainingBlocker({ ...hold, reasons: ["sending_paused", "undo_window_open"] })).toEqual({
      stage: "approved_waiting",
      reasons: ["sending_paused"],
      retryAt: null,
    });
  });

  it("formats retry times in relative words without raw dates", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    expect([
      retryInWords(null, now),
      retryInWords("2026-12-01T11:59:00Z", now),
      retryInWords("2026-12-01T12:00:30Z", now),
      retryInWords("2026-12-01T12:05:00Z", now),
      retryInWords("2026-12-01T13:00:00Z", now),
      retryInWords("2026-12-01T15:00:00Z", now),
    ]).toEqual([
      null,
      "Ready to try again now.",
      "Tries again in about a minute.",
      "Tries again in about 5 minutes.",
      "Tries again in about an hour.",
      "Tries again in about 3 hours.",
    ]);
  });
});
