import { describe, expect, it } from "vitest";
import {
  ANSWERS_HREF,
  accountDoneMessage,
  browserSawHref,
  cardSteps,
  countdown,
  grantMessage,
  type HandoffItem,
  handoffCards,
  handoffPending,
  moreLine,
  OTHER_OPTIONS,
  prefillCode,
  safeHref,
  secondsLeft,
  splitActions,
  stopReasonDetail,
  stopReasonSummary,
} from "./handoffs";
import { NOT_PROOF, SITE_ANSWER_WORDS, UNREADABLE_ANSWER } from "./site-answer";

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

it("puts receipt review first when a check followed a form press", () => {
  for (const reason of ["captcha", "mfa"]) {
    const [card] = handoffCards([item({ stage: "form", reason, pressed: true })], false);
    expect(card?.lead).toContain("check after send");
    expect(card?.actions[0]?.kind).toBe("link");
    expect(card?.actions.find((a) => a.kind === "retry")).toMatchObject({ notSent: true });
  }
});

describe("browserSawHref", () => {
  it("opens the application's page at what the browser saw, its id encoded", () => {
    expect([browserSawHref("5c1e2a7d"), browserSawHref("../x?y")]).toEqual([
      "/pipeline/5c1e2a7d#browser-saw",
      "/pipeline/..%2Fx%3Fy#browser-saw",
    ]);
  });
});

it("keeps each retry busy until its own request finishes, even out of order", () => {
  const first = handoffPending(new Map(), { id: "one", action: "retry" });
  const both = handoffPending(first, { id: "two", action: "retry" });
  expect([...both.keys()]).toEqual(["one", "two"]);
  const waiting = handoffPending(both, { id: "two", action: null });
  expect([...waiting]).toEqual([["one", "retry"]]);
  expect(handoffPending(waiting, { id: "one", action: null }).size).toBe(0);
  expect(both.size).toBe(2);
});

describe("handoffCards", () => {
  it("keeps Try again now visible beside missing answers", () => {
    const card = handoffCards([item({ reason: "unmapped_required", pressed: false })], false)[0];
    expect(card && cardSteps(card).main.map((action) => action.label)).toEqual([
      "Answer it",
      "Try again now",
    ]);
  });
  it("calls a form the general filler opened a job site's form, and offers its pre-fill (NS-411)", () => {
    expect(
      handoffCards(
        [item({ ats: "generic", applyUrl: "https://careers.example.com/a", pressed: false })],
        true,
      ),
    ).toEqual([
      {
        handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
        title: "Job site form: a check that you're a person",
        href: "https://careers.example.com/a",
        sawHref: "/pipeline/5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e#browser-saw",
        prefill: true,
        kind: "person_check",
        lead: "Northstar never answers these. Pass it on the site yourself, then finish the form.",
        actions: [
          { kind: "link", label: "Open the site", href: "https://careers.example.com/a" },
          { kind: "retry", label: "Try again now", notSent: false },
          { kind: "submitted", label: "I submitted it" },
        ],
      },
    ]);
  });

  // NS-602: "Fill it and open the site" only where filling was already allowed, and one-click is on.
  it.each<[string, object, boolean, boolean]>([
    ["the extension isn't ready", { ats: "lever" }, false, true],
    ["a general filler form after a press", { ats: "generic", pressed: true }, true, true],
    [
      "an account step",
      { ats: "generic", reason: "account", stage: "account", pressed: false },
      true,
      true,
    ],
    [
      "a stop that may have gone out",
      { ats: "lever", reason: "no_confirmation", pressed: true },
      true,
      true,
    ],
    ["one-click filling being off", { ats: "lever", pressed: false }, true, false],
  ])("never leads with fill and open for %s", (_name, over, ready, oneClick) => {
    const [card] = handoffCards([item(over as never)], ready, [], oneClick);
    expect(card?.actions.some((a) => a.kind === "fill_open")).toBe(false);
  });

  it("leads a fillable person check with fill and open, keeping Open the site as an option (NS-602)", () => {
    const [card] = handoffCards([item({ ats: "lever", pressed: false })], true, [], true);
    expect([card?.prefill, card?.actions.map((a) => a.kind)]).toEqual([
      true,
      ["fill_open", "link", "retry", "submitted"],
    ]);
  });

  it("offers pre-fill on a general filler form and a known site's, but never at an account step", () => {
    expect(
      handoffCards(
        [
          item({ ats: "generic", pressed: false }),
          item({ ats: "lever" }),
          item({ ats: "generic", reason: "account", stage: "account", pressed: false }),
        ],
        true,
      ).map((c) => c.prefill),
    ).toEqual([true, true, false]);
  });

  // The security review: a general filler run may have sent page 1 before any stop, so once a
  // press is recorded (or the server doesn't say) its card offers no pre-fill.
  it("offers no pre-fill on a general filler card once submit was pressed, whatever the reason", () => {
    expect(
      handoffCards(
        [
          item({ ats: "generic", reason: "captcha", pressed: true }),
          item({ ats: "generic", reason: "unmapped_required", pressed: true }),
          item({ ats: "generic", reason: "captcha" }),
        ],
        true,
      ).map((c) => c.prefill),
    ).toEqual([false, false, false]);
  });

  // NS-411: each stop reason names its kind, in plain words, with what Paul does next.
  it("names each kind of stop and what to do next", () => {
    const reasons = [
      "unmapped_required",
      "mfa",
      "login",
      "account",
      "captcha",
      "form_changed",
      "driver_error",
      "no_confirmation",
      "outcome_unknown",
    ];
    expect(
      handoffCards(
        reasons.map((reason) => item({ ats: "lever", reason, pressed: false })),
        false,
      ).map((c) => [c.title, c.kind, c.lead]),
    ).toEqual([
      ["Lever form: questions Northstar has no answer for", "answers", null],
      [
        "Lever form: a code or link sent to your email",
        "code",
        "Find the email from the site, then enter its code or open its link there.",
      ],
      ["Lever form: a sign-in", "account", "Sign in on the site yourself, then finish the form."],
      [
        "Lever form: a sign-in or a new account",
        "account",
        "Sign in on the site yourself, then finish the form.",
      ],
      [
        "Lever form: a check that you're a person",
        "person_check",
        "Northstar never answers these. Pass it on the site yourself, then finish the form.",
      ],
      [
        "Lever form: the page changed",
        "page",
        "See what the browser saw, then finish the form on the site.",
      ],
      [
        "Lever form: Northstar couldn't read the page",
        "page",
        "See what the browser saw, then finish the form on the site.",
      ],
      ["Lever form: the site gave no clear receipt", "maybe_sent", null],
      ["Lever form: Northstar could not tell if it was sent", "maybe_sent", null],
    ]);
  });

  it("leaves the lead to an account step's own lines and to the check-first line", () => {
    expect(
      handoffCards(
        [
          item({ ats: "generic", reason: "mfa", stage: "account" }),
          item({ ats: "lever", reason: "driver_error", pressed: true }),
        ],
        false,
      ).map((c) => [c.kind, c.lead]),
    ).toEqual([
      ["code", null],
      ["page", null],
    ]);
  });

  // NS-383: every stop that needs Paul opens a card. A changed form can't have gone out, so its
  // card offers the pre-fill code; a stop where it may already have gone asks him to check first
  // and offers none, so filling it again can't send a second application.
  it("offers pre-fill on a changed form, and asks to check first with no pre-fill where it may have gone", () => {
    const reasons = ["form_changed", "no_confirmation", "driver_error", "outcome_unknown"];
    expect(
      handoffCards(
        reasons.map((reason) => item({ ats: "lever", reason })),
        true,
      ).map((c) => [c.prefill, c.checkSubmission ?? false]),
    ).toEqual([
      [true, false],
      [false, true],
      [false, true],
      [false, true],
    ]);
  });

  // The wording sweep (2026-12-10): a claim closed before submit was pressed can't have sent it.
  it("never says it may have gone out when submit was never pressed, and offers pre-fill", () => {
    const cards = handoffCards(
      [
        item({ ats: "lever", reason: "outcome_unknown", pressed: false }),
        item({ ats: "lever", reason: "outcome_unknown", pressed: true }),
      ],
      true,
    );
    expect(cards.map((c) => [c.prefill, c.checkSubmission ?? false])).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  // NS-432: Pre-fill needs the extension, which needs its key; without it the card never offers it.
  it("offers no pre-fill anywhere while the extension can't work", () => {
    expect(
      handoffCards(
        [item({ ats: "generic", pressed: false }), item({ ats: "lever", reason: "form_changed" })],
        false,
      ).map((c) => c.prefill),
    ).toEqual([false, false]);
  });

  it("puts one main step first and folds the rest under Other options (NS-432)", () => {
    const [card] = handoffCards([item({ ats: "lever", reason: "mfa", pressed: false })], true);
    const { main, others, checkFirst } = splitActions(card?.actions ?? []);
    expect([
      main.map((a) => a.label),
      others.map((a) => a.label),
      checkFirst,
      OTHER_OPTIONS,
    ]).toEqual([
      [card?.actions[0]?.label],
      (card?.actions ?? []).slice(1).map((a) => a.label),
      false,
      "Other options",
    ]);
  });

  it("keeps the pages to check in view on a card whose page changed before any press", () => {
    const [card] = handoffCards(
      [item({ ats: "lever", reason: "form_changed", pressed: false })],
      true,
    );
    expect(card ? [card.kind, cardSteps(card).checkFirst] : null).toEqual(["page", true]);
  });

  it("has no main step for a card with no steps", () => {
    expect(splitActions([])).toEqual({ main: [], others: [], checkFirst: false });
  });

  it("keeps every step and the checks in view on a card that may have gone out", () => {
    const [card] = handoffCards(
      [item({ ats: "lever", reason: "form_changed", pressed: true })],
      true,
    );
    const { main, others, checkFirst } = splitActions(card?.actions ?? []);
    expect([main.map((a) => a.label), others, checkFirst]).toEqual([
      (card?.actions ?? []).map((a) => a.label),
      [],
      true,
    ]);
  });

  it("shows no link for a handoff whose link isn't https", () => {
    expect(handoffCards([item({ applyUrl: "javascript:alert(1)" })], false)[0]?.href).toBeNull();
  });

  it("falls back to plain words for an ATS or reason it doesn't know", () => {
    const [card] = handoffCards([item({ ats: "", reason: "odd" })], false);
    expect([card?.title, card?.kind, card?.lead]).toEqual([
      "Application form: a step only you can finish",
      "other",
      null,
    ]);
  });

  it("names timeouts and failing steps from diagnosticSteps, and shows the job label", () => {
    const [openTimeout, submitTimeout, fillFailed] = handoffCards(
      [
        item({
          ats: "generic",
          reason: "driver_error",
          pressed: false,
          jobTitle: "Backend Engineer",
          company: "Globex",
          diagnosticSteps: [{ step: "open", outcome: "timed_out" }],
        }),
        item({
          ats: "greenhouse",
          reason: "driver_error",
          pressed: true,
          diagnosticSteps: [
            { step: "open", outcome: "done" },
            { step: "fill", outcome: "done" },
            { step: "submit", outcome: "timed_out" },
          ],
        }),
        item({
          ats: "lever",
          reason: "driver_error",
          pressed: false,
          diagnosticSteps: [
            { step: "open", outcome: "done" },
            { step: "fill", outcome: "failed" },
          ],
        }),
      ],
      false,
    );
    expect([
      openTimeout?.jobLabel,
      openTimeout?.title,
      openTimeout?.lead,
      submitTimeout?.title,
      submitTimeout?.checkSubmission,
      fillFailed?.title,
      stopReasonDetail("driver_error", [{ step: "open", outcome: "timed_out" }]).timedOut,
      stopReasonSummary("driver_error", [{ step: "submit", outcome: "timed_out" }]),
    ]).toEqual([
      "Backend Engineer at Globex",
      "Job site form: the job site timed out while opening the form",
      "The site took too long to open. Try again or finish on the site.",
      "Greenhouse form: the job site timed out while sending",
      true,
      "Lever form: the browser stopped while matching answers",
      true,
      "The job site timed out while sending",
    ]);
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
      grantMessage(409, "account_step"),
      grantMessage(500, null),
    ]).toEqual([
      "You've been signed out. Sign in again.",
      "That item is already done.",
      "The application changed after you approved it, so it can't be filled in.",
      "This application isn't waiting for you to apply on the job site.",
      "Finish the account on the site first. There is nothing to fill yet.",
      "Couldn't get a pre-fill code. Try again.",
    ]);
  });
});

describe("the fields a handoff still needs (NS-361)", () => {
  it("lists the form's questions on a stop for required fields", () => {
    const [card] = handoffCards(
      [item({ reason: "unmapped_required", missing: { labels: ["Start date"], others: 0 } })],
      false,
    );
    expect(card?.missing).toEqual({ labels: ["Start date"], more: null });
  });

  it("counts the questions it couldn't name", () => {
    const [card] = handoffCards(
      [item({ reason: "unmapped_required", missing: { labels: ["Start date"], others: 2 } })],
      false,
    );
    expect(card?.missing?.more).toBe("And 2 more.");
  });

  it("says how many answers the form needs when it named none", () => {
    expect([moreLine(0, 1), moreLine(0, 3)]).toEqual([
      "The form still needs one answer.",
      "The form still needs 3 answers.",
    ]);
  });

  it("shows no question list on a challenge, whatever the API sends", () => {
    const [card] = handoffCards(
      [item({ reason: "captcha", missing: { labels: ["Start date"], others: 0 } })],
      false,
    );
    expect(card).not.toHaveProperty("missing");
  });

  it("links to the saved answers page", () => {
    expect(ANSWERS_HREF).toBe("/settings/answers");
  });
});

describe("an account step's handoff (NS-322 slice 3d-2d)", () => {
  it("marks only an account step's card for My account is ready", () => {
    const [account, form, old] = handoffCards(
      [
        item({ reason: "account", stage: "account", ats: "generic" }),
        item({ stage: "form" }),
        item(),
      ],
      false,
    );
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

// NS-602 slice 2: an unclear card says what the job site answered, never as proof.
describe("the site's answer on a card", () => {
  it("shows the answer's words, then that it isn't proof, where it may have gone out", () => {
    const [card] = handoffCards(
      [
        item({
          ats: "lever",
          reason: "no_confirmation",
          pressed: true,
          siteAnswer: "lever_guard_refused",
        }),
      ],
      true,
    );
    expect([card?.checkSubmission, card?.siteAnswer]).toEqual([
      true,
      [SITE_ANSWER_WORDS.lever_guard_refused, NOT_PROOF],
    ]);
  });

  it("reads an unknown code as unreadable, never shown raw", () => {
    const [card] = handoffCards(
      [
        item({
          ats: "lever",
          reason: "no_confirmation",
          pressed: true,
          siteAnswer: "<b>200 OK</b>",
        }),
      ],
      true,
    );
    expect(card?.siteAnswer).toEqual([UNREADABLE_ANSWER, NOT_PROOF]);
  });

  it("shows no answer on a clear stop, or where the site gave none", () => {
    const clear = handoffCards(
      [
        item({
          ats: "lever",
          reason: "driver_error",
          pressed: false,
          siteAnswer: "lever_guard_refused",
        }),
      ],
      true,
    )[0];
    const none = handoffCards(
      [item({ ats: "lever", reason: "no_confirmation", pressed: true })],
      true,
    )[0];
    expect(["siteAnswer" in (clear ?? {}), "siteAnswer" in (none ?? {})]).toEqual([false, false]);
  });
});
