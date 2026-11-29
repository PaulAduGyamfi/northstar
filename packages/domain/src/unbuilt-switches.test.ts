import { describe, expect, it } from "vitest";
import { showsSwitch } from "./unbuilt-switches.js";

// Which switches a list of what can be paused shows (NS-313).
describe("showsSwitch", () => {
  it("shows a built switch whether it is on or paused", () => {
    expect([showsSwitch("auto_apply", true), showsSwitch("auto_apply", false)]).toEqual([
      true,
      true,
    ]);
  });

  it("shows a switch for a feature Northstar doesn't have only while it is paused", () => {
    expect([showsSwitch("outreach_send", true), showsSwitch("outreach_send", false)]).toEqual([
      false,
      true,
    ]);
  });
});
