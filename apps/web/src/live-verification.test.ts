import { expect, it } from "vitest";
import { remainingTime } from "./live-verification";

it("counts down to expiry without displaying zero early or negative time", () => {
  expect([120000, 60001, 60000, 29999, 1, 0, -1000].map(remainingTime)).toEqual([
    "2:00",
    "1:01",
    "1:00",
    "0:30",
    "0:01",
    "0:00",
    "0:00",
  ]);
});
