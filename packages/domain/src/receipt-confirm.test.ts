import { describe, expect, it } from "vitest";
import { DEFAULT_RECEIPT_CONFIRM_MINUTES, receiptGraceElapsed } from "./receipt-confirm.js";

// The post-submit mail-receipt confirmation window (NS-604, ADR-0101). Plain code, no I/O.

const PRESS = new Date("2026-12-23T12:00:00Z");

describe("receiptGraceElapsed", () => {
  it("holds a pressed may-have-gone stop until exactly its grace window has passed", () => {
    const window = DEFAULT_RECEIPT_CONFIRM_MINUTES;
    const justBefore = new Date(PRESS.getTime() + window * 60_000 - 1);
    const atDeadline = new Date(PRESS.getTime() + window * 60_000);
    expect([
      receiptGraceElapsed(PRESS, window, justBefore),
      receiptGraceElapsed(PRESS, window, atDeadline),
    ]).toEqual([false, true]);
  });

  it("treats a zero window as always elapsed, so grace can be turned off", () => {
    expect(receiptGraceElapsed(PRESS, 0, PRESS)).toBe(true);
  });
});
