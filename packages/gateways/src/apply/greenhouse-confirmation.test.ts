import { verdictFor } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { PageState } from "./driver.js";
import {
  GREENHOUSE_CONFIRMATION_WORDS,
  isGreenhouseConfirmation,
} from "./greenhouse-confirmation.js";

// The strict Greenhouse confirmation (NS-596) on synthetic pages only: an example board, words
// written by hand. The real page is unrecorded (#794 item 8), so these hold the rules, not
// Greenhouse's wording: going live waits for Paul's recording.

const APPLY = "https://boards.greenhouse.io/examplecorp/jobs/4001";
const DONE = "https://boards.greenhouse.io/examplecorp/jobs/4001/confirmation";
const WORDS = "Thank you for applying. Your application has been received.";

type Over = {
  url?: string;
  visibleText?: string;
  html?: string;
  wordsBefore?: string;
  formGone?: boolean;
  shown?: false;
};

function after(over: Over = {}): PageState {
  return {
    kind: "page",
    url: over.url ?? DONE,
    html: over.html ?? "<html></html>",
    visibleText: over.visibleText ?? WORDS,
    screenshotPng: new Uint8Array(),
    ...(over.shown === false
      ? {}
      : {
          shown: {
            wordsBefore: over.wordsBefore ?? "Apply for this job. Submit application.",
            formGone: over.formGone ?? true,
          },
        }),
  };
}

describe("isGreenhouseConfirmation", () => {
  it("counts the posting's own confirmation, its form gone, the words shown only after the click", () => {
    expect([
      GREENHOUSE_CONFIRMATION_WORDS,
      isGreenhouseConfirmation(APPLY, after()),
      verdictFor({
        dom: isGreenhouseConfirmation(APPLY, after()) ? "confirmed" : "none",
        mail: false,
        network: "unknown",
      }),
    ]).toEqual(["thank you for applying", true, { verdict: "submitted", by: "dom" }]);
  });

  it("counts the confirmation on Greenhouse's newer board host too", () => {
    expect(
      isGreenhouseConfirmation(
        APPLY,
        after({ url: "https://job-boards.greenhouse.io/examplecorp/jobs/4001/confirmation" }),
      ),
    ).toBe(true);
  });

  // The confirmation address with a user name and password set, built here so the file holds
  // no address shaped like an email (the personal-data check).
  function withCredentials(): string {
    const url = new URL("https://boards.greenhouse.io/examplecorp/jobs/4001/confirmation");
    url.username = "a";
    url.password = "b";
    return url.href;
  }

  it.each([
    ["an http page", { url: "http://boards.greenhouse.io/examplecorp/jobs/4001/confirmation" }],
    ["another host", { url: "https://boards.example.com/examplecorp/jobs/4001/confirmation" }],
    ["a port", { url: "https://boards.greenhouse.io:8443/examplecorp/jobs/4001/confirmation" }],
    ["credentials", { url: withCredentials() }],
    ["another posting", { url: "https://boards.greenhouse.io/examplecorp/jobs/4002/confirmation" }],
    ["another board", { url: "https://boards.greenhouse.io/othercorp/jobs/4001/confirmation" }],
    ["the form page itself", { url: APPLY }],
    [
      "a page that only ends in /confirmation",
      { url: "https://boards.greenhouse.io/confirmation" },
    ],
    ["the form still there", { formGone: false }],
    ["the words before the click", { wordsBefore: "Thank you for applying to Example Corp!" }],
    ["the words only in the HTML", { html: `<div hidden>${WORDS}</div>`, visibleText: "Done" }],
    ["no reading around the click", { shown: false as const }],
  ] as const)("refuses %s", (_name, over) => {
    expect(isGreenhouseConfirmation(APPLY, after(over))).toBe(false);
  });

  it("counts an embedded board's confirmation only at the embed's own address for that posting", () => {
    // A board Greenhouse embeds on the employer's site (`usesGreenhouseEmbed`): the form and its
    // confirmation are the embed's own pages, never the hosted shape.
    const embedded = "https://boards.greenhouse.io/databricks/jobs/123";
    const embedDone =
      "https://job-boards.greenhouse.io/embed/job_app/confirmation?for=databricks&token=123";
    expect([
      isGreenhouseConfirmation(embedded, after({ url: embedDone })),
      isGreenhouseConfirmation(embedded, after({ url: `${embedDone.replace("123", "124")}` })),
      isGreenhouseConfirmation(
        embedded,
        after({ url: "https://boards.greenhouse.io/databricks/jobs/123/confirmation" }),
      ),
    ]).toEqual([true, false, false]);
  });

  it("refuses a challenge or a form, which are no confirmation page", () => {
    expect([
      isGreenhouseConfirmation(APPLY, { kind: "challenge", challenge: "captcha" }),
      isGreenhouseConfirmation(APPLY, { kind: "form", url: DONE, fields: [] }),
    ]).toEqual([false, false]);
  });

  it("refuses an approved page that isn't a Greenhouse posting", () => {
    expect(isGreenhouseConfirmation("https://careers.example.com/jobs/1", after())).toBe(false);
  });

  it("never counts a network success without the page's own confirmation", () => {
    const dom = isGreenhouseConfirmation(APPLY, after({ formGone: false })) ? "confirmed" : "none";
    expect(verdictFor({ dom, mail: false, network: "ok" }).verdict).not.toBe("submitted");
  });
});
