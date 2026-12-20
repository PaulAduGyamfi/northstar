import { SITE_ANSWERS } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { ashbySiteAnswer, leverSiteAnswer } from "./site-answer.js";

// NS-562: the driver's readings after a press, as one fixed code each.
const lever = (over: Partial<Parameters<typeof leverSiteAnswer>[0]>) =>
  leverSiteAnswer({
    posted: false,
    checkAsked: 0,
    checkAnswered: "unread",
    sendRefused: 0,
    how: null,
    ...over,
  });
const how = (
  endedOn: "form" | "receipt" | "other",
  answer: "new_page" | "same_page" | "waiting" | "unread",
) => ({
  endedOn,
  answer,
  status: answer === "new_page" ? 422 : null,
});

describe("leverSiteAnswer", () => {
  it.each([
    [
      "the page ended on the receipt address",
      { posted: true, how: how("receipt", "unread") },
      "lever_receipt_address",
    ],
    [
      "the page ended on another address",
      { posted: true, how: how("other", "new_page") },
      "lever_other_address",
    ],
    [
      "Lever showed the form again",
      { posted: true, how: how("form", "new_page") },
      "lever_form_again",
    ],
    [
      "Lever hadn't answered",
      { posted: true, how: how("form", "same_page") },
      "lever_no_answer_yet",
    ],
    [
      "Lever was still loading its answer",
      { posted: true, how: how("form", "waiting") },
      "lever_no_answer_yet",
    ],
    [
      "the answer couldn't be read",
      { posted: true, how: how("form", "unread") },
      "lever_sent_unread",
    ],
    ["nothing was read after the send", { posted: true, how: null }, "lever_sent_unread"],
    ["the guard refused the send", { sendRefused: 1, checkAnswered: true }, "lever_guard_refused"],
    ["Lever's check answered", { checkAsked: 1, checkAnswered: true }, "lever_check_answered"],
    [
      "Lever's check didn't answer",
      { checkAsked: 2, checkAnswered: false },
      "lever_check_unanswered",
    ],
    ["Lever's check was never asked", { checkAnswered: false }, "lever_check_never_asked"],
    ["nothing could be read", {}, "lever_not_sent_unread"],
  ] as const)("names %s", (_name, over, code) => {
    expect(lever(over)).toBe(code);
  });
});

describe("ashbySiteAnswer", () => {
  it.each([
    [
      "no application went out",
      { submitRequests: 0, answered: false, results: [] },
      "ashby_no_application_seen",
    ],
    ["no answer came", { submitRequests: 1, answered: false, results: [] }, "ashby_no_answer_seen"],
    [
      "an answer came but wasn't read",
      { submitRequests: 1, answered: true, results: [] },
      "ashby_unread",
    ],
    [
      "Ashby refused it",
      { submitRequests: 1, answered: true, results: ["application_blocked"] },
      "ashby_refused",
    ],
    [
      "Ashby answered with an error",
      { submitRequests: 1, answered: true, results: ["api_error"] },
      "ashby_error",
    ],
    [
      "Ashby sent the form back",
      { submitRequests: 1, answered: true, results: ["form_returned"] },
      "ashby_form_returned",
    ],
    [
      "Ashby reported success",
      { submitRequests: 1, answered: true, results: ["success_reported"] },
      "ashby_success_reported",
    ],
    [
      "the body couldn't be read",
      { submitRequests: 1, answered: true, results: ["body_unavailable"] },
      "ashby_unread",
    ],
    [
      "a refusal beside a success",
      { submitRequests: 2, answered: true, results: ["success_reported", "application_blocked"] },
      "ashby_refused",
    ],
    [
      "an unknown answer beside a success",
      { submitRequests: 2, answered: true, results: ["success_reported", "something_new"] },
      "ashby_unread",
    ],
  ] as const)("names %s", (_name, seen, code) => {
    expect(ashbySiteAnswer(seen)).toBe(code);
  });
});

describe("every code", () => {
  it("is one the domain lists", () => {
    const made = [
      lever({}),
      lever({ posted: true }),
      ashbySiteAnswer({ submitRequests: 0, answered: false, results: [] }),
    ];
    expect(made.every((c) => (SITE_ANSWERS as readonly string[]).includes(c))).toBe(true);
  });
});
