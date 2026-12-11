import { describe, expect, it } from "vitest";
import { waitingView } from "./waiting-to-send";

// "Approved, waiting to send" in words (NS-384 slice 2).

describe("waitingView (NS-384 slice 2)", () => {
  it("says sending is off and links to What Northstar does for you", () => {
    expect(waitingView({ kind: "ok", body: { count: 3, why: "sending_off" } })).toEqual({
      line: "Approved, waiting to send: 3",
      meaning: "Send applications you approved is turned off. They go out once you turn it on.",
      link: { href: "/settings/features", text: "Go to What Northstar does for you" },
    });
  });

  it("names the paused switch and links to where it is resumed", () => {
    expect(waitingView({ kind: "ok", body: { count: 1, why: "paused" } })).toEqual({
      line: "Approved, waiting to send: 1",
      meaning: "You paused Sending applications. They go out once you resume it.",
      link: { href: "/health#pause-or-resume", text: "Go to Pause or resume" },
    });
  });

  it("says the browser isn't ready and links to Status, but not from Status itself", () => {
    const read = { kind: "ok", body: { count: 2, why: "browser" } };
    expect([waitingView(read), waitingView(read, "/health")?.link]).toEqual([
      {
        line: "Approved, waiting to send: 2",
        meaning: "Sending is on, but Northstar's browser isn't ready. They go out once it is.",
        link: { href: "/health", text: "Go to Status" },
      },
      null,
    ]);
  });

  it("shows the count with no reason or link for a reason it doesn't know", () => {
    expect(waitingView({ kind: "ok", body: { count: 2, why: "something_new" } })).toEqual({
      line: "Approved, waiting to send: 2",
      meaning: null,
      link: null,
    });
  });

  it("shows nothing when none waits or the read failed", () => {
    expect([
      waitingView({ kind: "ok", body: { count: 0, why: null } }),
      waitingView({ kind: "error" }),
      waitingView({ kind: "unreachable" }),
    ]).toEqual([null, null, null]);
  });
});
