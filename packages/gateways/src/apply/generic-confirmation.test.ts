import { describe, expect, it } from "vitest";
import { isGenericConfirmation } from "./generic-confirmation.js";
import type { GenericPageState } from "./generic-driver.js";

const APPLY = "https://careers.example.com/jobs/42/apply";
const page = (
  url: string,
  visibleText = "Thank you for applying. We received your application.",
  wordsBefore = "First name\nSubmit application",
  formGone = true,
): GenericPageState => ({
  kind: "page",
  url,
  shown: { html: "<html>receipt</html>", visibleText, wordsBefore, formGone },
});

describe("isGenericConfirmation", () => {
  it("recognizes a newly visible receipt on a changed path of the approved site", () => {
    expect(isGenericConfirmation(APPLY, page("https://careers.example.com/jobs/42/thanks"))).toBe(
      true,
    );
    expect(
      isGenericConfirmation(
        APPLY,
        page("https://careers.example.com/jobs/42/thanks", "Thanks for applying to Globex."),
      ),
    ).toBe(true);
  });

  it("does not treat a same-page message or a form still present as a receipt", () => {
    expect(isGenericConfirmation(APPLY, page(APPLY))).toBe(false);
    expect(
      isGenericConfirmation(
        APPLY,
        page("https://careers.example.com/thanks", undefined, undefined, false),
      ),
    ).toBe(false);
  });

  it("rejects words visible before submission and a page without receipt wording", () => {
    const thanks = "Thank you for applying. We received your application.";
    expect(
      isGenericConfirmation(APPLY, page("https://careers.example.com/thanks", thanks, thanks)),
    ).toBe(false);
    expect(
      isGenericConfirmation(
        APPLY,
        page("https://careers.example.com/thanks", "Please correct your application"),
      ),
    ).toBe(false);
  });

  it("rejects a changed host, a challenge, and a page with no visible evidence", () => {
    expect(isGenericConfirmation(APPLY, page("https://other.example.com/thanks"))).toBe(false);
    expect(isGenericConfirmation(APPLY, { kind: "challenge", challenge: "captcha" })).toBe(false);
    expect(
      isGenericConfirmation(APPLY, { kind: "page", url: "https://careers.example.com/thanks" }),
    ).toBe(false);
  });
});

it.each([
  "https://jobs.lever.co/example/00000000-0000-4000-8000-000000000011/apply",
  "https://apply.workable.com/example/j/A210/apply/",
])("only trusts new receipt text on this posting's receipt route at %s", (apply) => {
  const target = apply.replace(/apply\/?$/, "thanks");
  expect(isGenericConfirmation(apply, page(target))).toBe(true);
  for (const state of [
    page(target.replace("example", "other")),
    page(`${target}?role=other`),
    page(target.replace("thanks", "support")),
    page(target, "Thank you for applying! Your submission failed."),
    page(target, "Thanks for applying.", "Thanks for applying."),
    page(target, undefined, undefined, false),
  ])
    expect(isGenericConfirmation(apply, state)).toBe(false);
});

it("knows Lever's own receipt words, on this posting's receipt page at Lever only", () => {
  const apply = "https://jobs.lever.co/example/00000000-0000-4000-8000-000000000011/apply";
  const thanks = apply.replace("apply", "thanks");
  const words =
    "Backend Engineer\nSpringfield\nEngineering /Full-Time /Remote\nApplication submitted!\nRETURN TO THE MAIN PAGE";
  const before = "Backend Engineer\nFull name\nSUBMIT APPLICATION";
  expect(isGenericConfirmation(apply, page(thanks, words, before))).toBe(true);
  for (const state of [
    page(apply, words, before),
    page(thanks.replace("example", "other"), words, before),
    page(thanks, words, words),
    page(thanks, words, before, false),
    page(thanks, "Backend Engineer\nSubmit application", before),
    page(thanks, "Application submitted! An error stopped it. Please try again.", before),
    // What the driver reports when the form's POST never went out: a page with no evidence.
    { kind: "page", url: thanks } as const,
  ])
    expect(isGenericConfirmation(apply, state)).toBe(false);
  // The short words are Lever's alone: another site must say more.
  expect(
    isGenericConfirmation(APPLY, page("https://careers.example.com/jobs/42/thanks", words, before)),
  ).toBe(false);
  const workable = "https://apply.workable.com/example/j/A210/apply/";
  expect(
    isGenericConfirmation(workable, page(workable.replace(/apply\/$/, "thanks"), words, before)),
  ).toBe(false);
});
