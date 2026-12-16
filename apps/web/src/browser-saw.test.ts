import { describe, expect, it } from "vitest";
import { BROWSER_SAW_WORDS, leadLine, pngBytes, stepLines } from "./browser-saw";

// "What the browser saw" (NS-358): codes put in words, unknown ones left out, and only a PNG shown.
describe("stepLines", () => {
  it("says each step and how it ended, in order", () => {
    expect(
      stepLines("captcha", [
        { step: "open", outcome: "done" },
        { step: "fill", outcome: "done" },
        { step: "submit", outcome: "challenge" },
      ]),
    ).toEqual([
      "Opened the form.",
      "Matched your answers to the form.",
      "Was typing or sending, but the site asked for a check only you can pass.",
    ]);
  });

  it("never says send was pressed when the sending step stopped", () => {
    expect(stepLines("driver_error", [{ step: "submit", outcome: "failed" }])).toEqual([
      "Was typing or sending, but the browser stopped.",
    ]);
  });

  it("says a stop for unanswered questions as that, never as a changed form", () => {
    expect(stepLines("unmapped_required", [{ step: "fill", outcome: "changed" }])).toEqual([
      "Tried to match your answers, but the form asked questions you haven't answered yet.",
    ]);
  });

  it("leaves out a step or an ending it doesn't know, never showing the code", () => {
    expect(
      stepLines("driver_error", [
        { step: "teleport", outcome: "done" },
        { step: "open", outcome: "exploded" },
        { step: "close", outcome: "failed" },
      ]),
    ).toEqual(["Tried to close the browser, but the browser stopped."]);
  });
});

describe("leadLine", () => {
  it("says it may have gone out, and to check first, for every ending that may have sent it", () => {
    expect(["no_confirmation", "driver_error", "outcome_unknown"].map((r) => leadLine(r))).toEqual([
      "It may have gone out. Check the site or your email before you send it again.",
      "It may have gone out. Check the site or your email before you send it again.",
      "It may have gone out. Check the site or your email before you send it again.",
    ]);
  });

  it("says send was never pressed when no press was recorded for such an ending", () => {
    expect(
      ["no_confirmation", "driver_error", "outcome_unknown"].map((r) => leadLine(r, false)),
    ).toEqual([
      "Northstar never pressed send, so this did not go out. Here is how far it got.",
      "Northstar never pressed send, so this did not go out. Here is how far it got.",
      "Northstar never pressed send, so this did not go out. Here is how far it got.",
    ]);
  });

  it("still says it may have gone out when a press was recorded", () => {
    expect(leadLine("driver_error", true)).toBe(
      "It may have gone out. Check the site or your email before you send it again.",
    );
  });

  it("does not rule out submission for a check after send", () => {
    for (const reason of ["captcha", "mfa"])
      expect(leadLine(reason, true)).toContain("check after send");
  });

  it("says it stopped before going out for a check or a form problem", () => {
    expect(["captcha", "form_changed", "unmapped_required"].map((r) => leadLine(r))).toEqual([
      "Northstar stopped before this went out. Here is how far it got.",
      "Northstar stopped before this went out. Here is how far it got.",
      "Northstar stopped before this went out. Here is how far it got.",
    ]);
  });
});

describe("pngBytes", () => {
  it("gives the bytes of a picture that starts like a PNG", () => {
    const png = btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10, 7));
    expect(pngBytes(png)?.length).toBe(9);
  });

  it("gives nothing for bytes that aren't a PNG or text that isn't base64", () => {
    expect([pngBytes(btoa("<svg onload=x>")), pngBytes("%%%")]).toEqual([null, null]);
  });
});

describe("BROWSER_SAW_WORDS", () => {
  it("distinguishes a visible invalid field from an uncertain post-click page without promising a safe resend", () => {
    expect(
      stepLines("no_confirmation", [
        { step: "submit", outcome: "validation_failed" },
        { step: "submit", outcome: "unconfirmed" },
      ]),
    ).toEqual([
      "The site marked an answer invalid after send. If you see a picture, look for the marked field. Check the site or your email before sending again.",
      "Northstar pressed send, but the site showed no clear receipt. Check the site or your email before sending again.",
    ]);
  });
  it("says the picture may show Paul's details and stays on his computer", () => {
    expect(BROWSER_SAW_WORDS.private).toBe(
      "The picture may show your details. It stays on this computer.",
    );
  });
});
