import { describe, expect, it } from "vitest";
import { BROWSER_SAW_WORDS, pngBytes, stepLines } from "./browser-saw";

// "What the browser saw" (NS-358): codes put in words, unknown ones left out, and only a PNG shown.
describe("stepLines", () => {
  it("says each step and how it ended, in order", () => {
    expect(
      stepLines([
        { step: "open", outcome: "done" },
        { step: "fill", outcome: "done" },
        { step: "submit", outcome: "challenge" },
      ]),
    ).toEqual([
      "Opened the form.",
      "Filled in your answers.",
      "Pressed send, but the site asked for a check only you can pass.",
    ]);
  });

  it("leaves out a step or an ending it doesn't know, never showing the code", () => {
    expect(
      stepLines([
        { step: "teleport", outcome: "done" },
        { step: "open", outcome: "exploded" },
        { step: "close", outcome: "failed" },
      ]),
    ).toEqual(["Closed the browser, but the browser stopped."]);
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
  it("says the picture may show Paul's details and stays on his computer", () => {
    expect(BROWSER_SAW_WORDS.private).toBe(
      "The picture may show your details. It stays on this computer.",
    );
  });
});
