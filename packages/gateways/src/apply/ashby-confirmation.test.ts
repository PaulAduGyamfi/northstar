import { describe, expect, it } from "vitest";
import { isAshbyConfirmation } from "./ashby-confirmation.js";
import type { GenericPageState } from "./generic-driver.js";

// Ashby's confirmation (NS-401 slice 3), on the shape of the page Paul sent on 2026-12-10 with an
// invented company: the Application tab's green "Success" box, in place, on the posting's page.

const APPLY =
  "https://jobs.ashbyhq.com/examplecorp/00000000-0000-4000-8000-000000000001/application";
const WORDS =
  "Forward Deployed Engineer\nOverview\nApplication\nSuccess\nYour application was successfully submitted. We'll contact you if there are next steps.\nPowered by Ashby";
const page = (
  over: Partial<{ url: string; visibleText: string; wordsBefore: string; formGone: boolean }> = {},
) =>
  ({
    kind: "page",
    url: over.url ?? APPLY,
    shown: {
      html: "<html></html>",
      visibleText: over.visibleText ?? WORDS,
      wordsBefore: over.wordsBefore ?? "Application\nFirst name\nSubmit Application",
      formGone: over.formGone ?? true,
    },
  }) satisfies GenericPageState;

describe("isAshbyConfirmation", () => {
  it("takes the approved page with its form gone and the success words shown", () => {
    expect(isAshbyConfirmation(APPLY, page())).toBe(true);
  });

  it("reads the words whatever their spacing and case", () => {
    const text = "SUCCESS\n\nYour   application was\nsuccessfully SUBMITTED.";
    expect(isAshbyConfirmation(APPLY, page({ visibleText: text }))).toBe(true);
  });

  it("refuses the words while the application's submit button is still there", () => {
    expect(isAshbyConfirmation(APPLY, page({ formGone: false }))).toBe(false);
  });

  it("refuses words the page already showed before the click, as an employer's question might", () => {
    const quoted =
      "Application\nType: Your application was successfully submitted.\nSubmit Application";
    expect(isAshbyConfirmation(APPLY, page({ wordsBefore: quoted }))).toBe(false);
  });

  it("refuses a page that doesn't show the words, even when its HTML holds them", () => {
    const hidden: GenericPageState = {
      kind: "page",
      url: APPLY,
      shown: {
        html: "<div hidden>Your application was successfully submitted.</div>",
        visibleText: "Application",
        wordsBefore: "",
        formGone: true,
      },
    };
    expect(isAshbyConfirmation(APPLY, hidden)).toBe(false);
  });

  it("refuses another posting's page, another company's page and the posting's overview", () => {
    expect([
      isAshbyConfirmation(APPLY, page({ url: APPLY.replace("000000000001", "000000000002") })),
      isAshbyConfirmation(APPLY, page({ url: APPLY.replace("examplecorp", "othercorp") })),
      isAshbyConfirmation(APPLY, page({ url: APPLY.replace("/application", "") })),
    ]).toEqual([false, false, false]);
  });

  it("refuses a page off Ashby's host, on plain http, or on another port", () => {
    expect([
      isAshbyConfirmation(
        APPLY,
        page({ url: APPLY.replace("jobs.ashbyhq.com", "jobs.example.com") }),
      ),
      isAshbyConfirmation(APPLY, page({ url: APPLY.replace("https:", "http:") })),
      isAshbyConfirmation(APPLY, page({ url: APPLY.replace("ashbyhq.com", "ashbyhq.com:8443") })),
    ]).toEqual([false, false, false]);
  });

  it("refuses for an apply URL that isn't Ashby's, even on a page that says the words", () => {
    const other = "https://careers.example.com/jobs/42/apply";
    expect(isAshbyConfirmation(other, page({ url: other }))).toBe(false);
  });

  it("refuses a page with nothing read, a form and a challenge", () => {
    expect([
      isAshbyConfirmation(APPLY, { kind: "page", url: APPLY }),
      isAshbyConfirmation(APPLY, {
        kind: "form",
        url: APPLY,
        page: { actionHost: "jobs.ashbyhq.com", method: "post", fields: [] },
      }),
      isAshbyConfirmation(APPLY, { kind: "challenge", challenge: "captcha" }),
    ]).toEqual([false, false, false]);
  });
});
