import { expect, it } from "vitest";
import { needsAttention } from "./nav-status";

it("keeps the previous badge when either list is missing and the other is empty", () => {
  expect(needsAttention(false, null)).toBeNull();
  expect(needsAttention(null, false)).toBeNull();
  expect(needsAttention(null, null)).toBeNull();
});

it("shows confirmed work and only clears after both lists are empty", () => {
  expect(needsAttention(true, null)).toBe(true);
  expect(needsAttention(null, true)).toBe(true);
  expect(needsAttention(false, false)).toBe(false);
});
