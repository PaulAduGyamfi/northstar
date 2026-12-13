import { describe, expect, it } from "vitest";
import { AUTO_SUBMIT_BLOCKER_CODES } from "../../../packages/db/src/auto-submit-blocker-read";
import {
  BLOCKER_CODES,
  blockerHeading,
  blockerLines,
  blockerLinks,
  blockerSummary,
  isTemporaryHold,
  retryInWords,
} from "./auto-submit-blockers";
import { sentencesOf, tooHard } from "./readability";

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
      "Waiting for your OK in To approve.",
    );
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
