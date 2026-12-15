import { describe, expect, it } from "vitest";
import { inQueue, keepWords, mayStar, putBackWords, removeWords } from "./queue-actions";

// Paul's queue actions (NS-405 slice 2): when they show and what they answer.
describe("inQueue", () => {
  it("is true only before an application goes out", () => {
    expect(
      ["queued", "package_ready", "awaiting_approval", "submitting", "submitted", "withdrawn"].map(
        inQueue,
      ),
    ).toEqual([true, true, true, false, false, false]);
  });
});

describe("mayStar", () => {
  it("offers the star only while an application is still being prepared", () => {
    expect(["queued", "package_ready", "awaiting_approval"].map(mayStar)).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe("removeWords", () => {
  it("says a removal stops Northstar preparing or sending it", () => {
    expect(removeWords("removed")).toBe(
      "Removed. Northstar won't prepare or send this application.",
    );
  });

  it("says an application that moved on can't be removed, and never shows a code", () => {
    expect([removeWords("not_in_queue"), removeWords("made_up")]).toEqual([
      "It already moved on, so it can't be removed here.",
      "Couldn't remove it right now. Try again in a minute.",
    ]);
  });
});

describe("keepWords", () => {
  it("says what a star and its removal did", () => {
    expect([keepWords(true), keepWords(false)]).toEqual([
      "Starred. Northstar will work on it first.",
      "Star taken off.",
    ]);
  });
});

describe("putBackWords (NS-417)", () => {
  it("points a stale restore to the linked application", () => {
    expect(putBackWords("linked_application")).toContain("Check Applications");
  });
  it("says what putting a job back did, and why it couldn't", () => {
    expect(
      ["put_back", "not_removed", "posting_closed", "not_found", "made_up"].map(putBackWords),
    ).toEqual([
      "Back in your queue. Northstar will prepare it again.",
      "It can't be put back. Something else happened to it since.",
      "Its job posting has closed, so it can't go back in your queue.",
      "This application doesn't exist any more.",
      "Couldn't put it back right now. Try again in a minute.",
    ]);
  });
});
