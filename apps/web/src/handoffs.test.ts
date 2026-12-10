import { describe, expect, it } from "vitest";
import {
  ANSWERS_HREF,
  accountDoneMessage,
  browserSawHref,
  countdown,
  grantMessage,
  type HandoffItem,
  handoffCards,
  moreLine,
  prefillCode,
  safeHref,
  secondsLeft,
} from "./handoffs";

// The "Needs your hands" card's plain logic (NS-121). Synthetic ids and example links only.
const item = (over: Partial<HandoffItem> = {}): HandoffItem => ({
  handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
  applicationId: "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e",
  ats: "greenhouse",
  reason: "captcha",
  applyUrl: "https://boards.greenhouse.io/example/jobs/123",
  createdAt: "2026-11-25T12:00:00.000Z",
  ...over,
});

describe("safeHref", () => {
  it("keeps an https link", () => {
    expect(safeHref("https://jobs.example.com/apply/1")).toBe("https://jobs.example.com/apply/1");
  });

  it("drops anything that isn't https", () => {
    expect(
      ["javascript:alert(1)", "http://jobs.example.com/1", "data:text/html,x", "not a url"].map(
        safeHref,
      ),
    ).toEqual([null, null, null, null]);
  });
});

describe("browserSawHref", () => {
  it("opens the application's page at what the browser saw, its id encoded", () => {
    expect([browserSawHref("5c1e2a7d"), browserSawHref("../x?y")]).toEqual([
      "/pipeline/5c1e2a7d#browser-saw",
      "/pipeline/..%2Fx%3Fy#browser-saw",
    ]);
  });
});

describe("handoffCards", () => {
  it("calls a form the general filler opened a job site's form, never by a code", () => {
    expect(
      handoffCards([item({ ats: "generic", applyUrl: "https://careers.example.com/a" })]),
    ).toEqual([
      {
        handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
        title: "Job site form: a check that you're a person",
        href: "https://careers.example.com/a",
        sawHref: "/pipeline/5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e#browser-saw",
        prefill: false,
      },
    ]);
  });

  it("offers no pre-fill code on a form the general filler opened, and one on a known site's", () => {
    expect(
      handoffCards([item({ ats: "generic" }), item({ ats: "lever" })]).map((c) => c.prefill),
    ).toEqual([false, true]);
  });

  it("says which form stopped and why, in plain words, with its link", () => {
    const second = item({
      handoffId: "7a2c9e41-1d3b-4f6a-8e5c-2b9d0f1a3c55",
      ats: "ashby",
      reason: "mfa",
      applyUrl: "https://jobs.ashbyhq.com/example/456",
    });
    expect(handoffCards([item(), second])).toEqual([
      {
        handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
        title: "Greenhouse form: a check that you're a person",
        href: "https://boards.greenhouse.io/example/jobs/123",
        sawHref: "/pipeline/5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e#browser-saw",
        prefill: true,
      },
      {
        handoffId: "7a2c9e41-1d3b-4f6a-8e5c-2b9d0f1a3c55",
        title: "Ashby form: a verification code",
        href: "https://jobs.ashbyhq.com/example/456",
        sawHref: "/pipeline/5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e#browser-saw",
        prefill: true,
      },
    ]);
  });

  // NS-383: every stop that needs Paul opens a card. A changed form can't have gone out, so a
  // known site's card offers the pre-fill code; a stop where it may already have gone asks him to
  // check first and offers none, so filling it again can't send a second application.
  it("offers pre-fill on a changed form, and asks to check first with no pre-fill where it may have gone", () => {
    const reasons = ["form_changed", "no_confirmation", "driver_error", "outcome_unknown"];
    expect(
      handoffCards(reasons.map((reason) => item({ ats: "lever", reason }))).map((c) => [
        c.title,
        c.prefill,
        c.checkSubmission ?? false,
      ]),
    ).toEqual([
      ["Lever form: the form changed", true, false],
      ["Lever form: the site gave no clear receipt", false, true],
      ["Lever form: the browser stopped", false, true],
      ["Lever form: Northstar could not tell if it was sent", false, true],
    ]);
  });

  // The wording sweep (2026-12-10): a claim closed before submit was pressed can't have sent it.
  it("never says it may have gone out when submit was never pressed, and offers pre-fill", () => {
    const cards = handoffCards([
      item({ ats: "lever", reason: "outcome_unknown", pressed: false }),
      item({ ats: "lever", reason: "outcome_unknown", pressed: true }),
    ]);
    expect(cards.map((c) => [c.prefill, c.checkSubmission ?? false])).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  it("shows no link for a handoff whose link isn't https", () => {
    expect(handoffCards([item({ applyUrl: "javascript:alert(1)" })])[0]?.href).toBeNull();
  });

  it("falls back to plain words for an ATS or reason it doesn't know", () => {
    expect(handoffCards([item({ ats: "", reason: "odd" })])[0]?.title).toBe(
      "Application form: a check only you can pass",
    );
  });
});

describe("prefillCode", () => {
  const HANDOFF = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
  const GRANT = "g".repeat(43);

  it("joins the handoff id and grant with a dot, the shape the extension reads", () => {
    expect(prefillCode(HANDOFF, GRANT)).toBe(`${HANDOFF}.${GRANT}`);
  });

  it("refuses an id or grant of any other shape", () => {
    expect([
      prefillCode("not-a-uuid", GRANT),
      prefillCode(HANDOFF, "g".repeat(42)),
      prefillCode(HANDOFF, `${"g".repeat(42)}.`),
    ]).toEqual([null, null, null]);
  });
});

describe("the pre-fill countdown", () => {
  const now = Date.parse("2026-11-27T04:00:00.000Z");

  it("counts whole seconds down to the grant's expiry and stops at zero", () => {
    expect([
      secondsLeft("2026-11-27T04:02:00.000Z", now),
      secondsLeft("2026-11-27T04:00:00.400Z", now),
      secondsLeft("2026-11-27T03:59:00.000Z", now),
      secondsLeft("not a time", now),
    ]).toEqual([120, 1, 0, 0]);
  });

  it("shows minutes and seconds", () => {
    expect([countdown(120), countdown(65), countdown(9)]).toEqual(["2:00", "1:05", "0:09"]);
  });
});

describe("grantMessage", () => {
  it("says why no code was given, in plain words", () => {
    expect([
      grantMessage(401, null),
      grantMessage(409, "closed"),
      grantMessage(409, "changed"),
      grantMessage(409, "not_by_hand"),
      grantMessage(500, null),
    ]).toEqual([
      "You've been signed out. Sign in again.",
      "That item is already done.",
      "The application changed after you approved it, so it can't be filled in.",
      "This application isn't waiting for you to apply on the job site.",
      "Couldn't get a pre-fill code. Try again.",
    ]);
  });
});

describe("the fields a handoff still needs (NS-361)", () => {
  it("lists the form's questions on a stop for required fields", () => {
    const [card] = handoffCards([
      item({ reason: "unmapped_required", missing: { labels: ["Start date"], others: 0 } }),
    ]);
    expect(card?.missing).toEqual({ labels: ["Start date"], more: null });
  });

  it("counts the questions it couldn't name", () => {
    const [card] = handoffCards([
      item({ reason: "unmapped_required", missing: { labels: ["Start date"], others: 2 } }),
    ]);
    expect(card?.missing?.more).toBe("And 2 more.");
  });

  it("says how many answers the form needs when it named none", () => {
    expect([moreLine(0, 1), moreLine(0, 3)]).toEqual([
      "The form still needs one answer.",
      "The form still needs 3 answers.",
    ]);
  });

  it("shows no question list on a challenge, whatever the API sends", () => {
    const [card] = handoffCards([
      item({ reason: "captcha", missing: { labels: ["Start date"], others: 0 } }),
    ]);
    expect(card).not.toHaveProperty("missing");
  });

  it("links to the saved answers page", () => {
    expect(ANSWERS_HREF).toBe("/settings/answers");
  });
});

describe("an account step's handoff (NS-322 slice 3d-2d)", () => {
  it("marks only an account step's card for My account is ready", () => {
    const [account, form, old] = handoffCards([
      item({ reason: "account", stage: "account", ats: "generic" }),
      item({ stage: "form" }),
      item(),
    ]);
    expect([account?.account, form?.account, old?.account]).toEqual([true, undefined, undefined]);
  });

  it("gives every code the API answers its own sentence, never the plain retry", () => {
    // The API's ACCOUNT_DONE_CODES plus not_found (apps/api/src/handoffs.ts): keep them equal.
    const codes = [
      "not_found",
      "not_account_stage",
      "already_resolved",
      "not_needs_human",
      "no_account",
      "own_account",
      "no_password",
      "account_changed",
    ];
    const words = codes.map((code) => accountDoneMessage(409, code));
    expect([words.includes("That didn't save. Try again."), new Set(words).size]).toEqual([
      false,
      codes.length,
    ]);
  });

  it("words each refusal, and an unknown one as a plain retry", () => {
    expect([
      accountDoneMessage(409, "no_password"),
      accountDoneMessage(409, "own_account"),
      accountDoneMessage(401, null),
      accountDoneMessage(409, "constructor"),
      accountDoneMessage(500, null),
    ]).toEqual([
      "Northstar has no password saved for this account, so it can't sign in.",
      "You said this account is your own, so Northstar won't sign in there.",
      "You've been signed out. Sign in again.",
      "That didn't save. Try again.",
      "That didn't save. Try again.",
    ]);
  });
});
