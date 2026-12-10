import { describe, expect, it } from "vitest";
import { createReadMarks } from "./read-marks.js";

// Requests whose content the server served to Paul (NS-390 slice 3).

const ID = "6f1a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("createReadMarks", () => {
  it("counts a request read once it was served, whatever the id's case", () => {
    const marks = createReadMarks(() => 0);
    const before = marks.wasRead(ID);
    marks.mark(ID.toUpperCase());
    expect([before, marks.wasRead(ID)]).toEqual([false, true]);
  });

  it("forgets a mark after its time", () => {
    let t = 0;
    const marks = createReadMarks(() => t, 1000);
    marks.mark(ID);
    t = 1001;
    expect(marks.wasRead(ID)).toBe(false);
  });

  it("drops the oldest mark once there are too many", () => {
    const marks = createReadMarks(() => 0, 1000, 1);
    marks.mark(ID);
    marks.mark("7f1a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b");
    expect(marks.wasRead(ID)).toBe(false);
  });
});
