import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProgressBar } from "../app/progress-bar";
import { WORKING_WORD } from "./progress";

// The bar you can see (NS-337), rendered without a browser. Its motion is CSS only, so what this
// checks is what every reader gets, motion or not: the value, the words and the spinner's presence.
const at = (step: string) => ({ step, needs: null });
const html = (step: string | null) =>
  renderToStaticMarkup(<ProgressBar progress={step === null ? null : at(step)} />);

describe("ProgressBar", () => {
  it("gives a screen reader its value and says the same in words", () => {
    const out = html("filling");
    expect([
      out.includes('role="progressbar"'),
      out.includes('aria-valuenow="50"'),
      out.includes('aria-valuetext="About 50% of the way"'),
      out.includes(">About 50% of the way<"),
      out.includes('data-at="50"'),
    ]).toEqual([true, true, true, true, true]);
  });

  it("shows the spinner and the working word only while Northstar is moving it", () => {
    const working = html("tailoring");
    const stopped = html("needs_you");
    expect([
      working.includes("progress-spinner"),
      working.includes(WORKING_WORD),
      working.includes("progress-working"),
      stopped.includes("progress-spinner"),
      stopped.includes(WORKING_WORD),
      stopped.includes("progress-working"),
    ]).toEqual([true, true, true, false, false, false]);
  });

  it("hides the spinner from screen readers, which read the words instead", () => {
    expect(html("sending")).toContain('<span class="progress-spinner" aria-hidden="true">');
  });

  it("draws nothing for a closed application or a step it can't read", () => {
    expect([html("closed"), html(null)]).toEqual(["", ""]);
  });
});
