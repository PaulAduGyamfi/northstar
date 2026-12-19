import { describe, expect, it } from "vitest";
import {
  DEAD_LETTER_ACTIONS,
  failureReasonWords,
  letterLine,
  letterTarget,
  nextStep,
  resolveMessage,
} from "./dead-letters";

// Stuck work's words (NS-215). Synthetic letters only.

const ITEM = {
  deadLetterId: "4d1e2a10-6b2c-4f0e-8a51-7c2b9d0e1f01",
  kind: "apply.stale_sweep",
  reasonCode: "sweep_failed",
  attempts: 3,
  deadAt: "2026-11-26T12:00:00.000Z",
};

describe("letterLine", () => {
  it("says what stopped and why, in words", () => {
    expect(letterLine(ITEM)).toEqual({
      what: "Closing stale application claims",
      why: "It stopped after 3 tries: none of the tries worked.",
    });
  });

  it("never finds an object's built-in names as words", () => {
    expect(letterLine({ ...ITEM, kind: "constructor", reasonCode: "constructor" })).toEqual({
      what: "Something Northstar was doing",
      why: "It stopped after 3 tries: something went wrong that Northstar can't name yet.",
    });
  });

  it("shows an unknown kind and reason in fallback words, never as their codes", () => {
    expect(
      letterLine({ ...ITEM, kind: "llm.route:story-draft", reasonCode: "held_back", attempts: 1 }),
    ).toEqual({
      what: "Something Northstar was doing",
      why: "It stopped after 1 try: something went wrong that Northstar can't name yet.",
    });
  });
});

// NS-374 item 25: the board poll's own letters, and a step after scoring that threw.
describe("letterLine for a board poll", () => {
  it("words reading saved jobs' descriptions failing (#794 item 30)", () => {
    expect(
      letterLine({ ...ITEM, kind: "jobs.poll", reasonCode: "backfill_pass_failed", attempts: 1 })
        .why,
    ).toBe("It stopped after 1 try: reading saved jobs' descriptions from their postings failed.");
  });

  it("words postings that keep failing to save and jobs that keep failing to score (#794 R8)", () => {
    const poll = { ...ITEM, kind: "jobs.poll", attempts: 1 };
    expect([
      letterLine({ ...poll, reasonCode: "save_pass_failed" }).why,
      letterLine({ ...poll, reasonCode: "score_pass_failed" }).why,
    ]).toEqual([
      "It stopped after 1 try: some new job postings couldn't be saved on several checks in one day.",
      "It stopped after 1 try: some saved jobs couldn't be scored on several checks in one day.",
    ]);
  });

  it("words a failed pass, alert step and embedding step, never as codes", () => {
    const poll = { ...ITEM, kind: "jobs.poll" };
    expect([
      letterLine({ ...poll, reasonCode: "poll_pass_failed" }).why,
      letterLine({ ...poll, reasonCode: "alert_pass_failed", attempts: 1 }).why,
      letterLine({ ...poll, reasonCode: "embed_pass_failed", attempts: 1 }).why,
      letterLine({ ...ITEM, kind: "jobs.discover", reasonCode: "discover_pass_failed" }).why,
      letterLine({ ...ITEM, kind: "jobs.check", reasonCode: "check_pass_failed" }).why,
    ]).toEqual([
      "It stopped after 3 tries: none of the tries at checking your job boards worked.",
      "It stopped after 1 try: sending alerts about fresh jobs failed.",
      "It stopped after 1 try: spotting the same job posted twice failed.",
      "It stopped after 3 tries: none of the tries at finding new companies worked.",
      "It stopped after 3 tries: none of the tries at checking saved job postings worked.",
    ]);
  });
});

describe("letterLine for a submission", () => {
  it("names a submission that gave up, and an activity that failed every attempt", () => {
    expect(
      letterLine({ ...ITEM, kind: "apply.submission", reasonCode: "activity_failed", attempts: 5 }),
    ).toEqual({
      what: "Sending an application",
      why: "It stopped after 5 tries: every attempt to run it failed.",
    });
  });
});

describe("nextStep", () => {
  it("says what happens next for every action on the sweep", () => {
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("apply.stale_sweep", a))).toEqual([
      "Nothing runs now: Northstar tries again every few minutes on its own. If it keeps failing, a new item shows here.",
      "Nothing more is done about this pass. Later passes still run.",
      "Noted. Northstar still tries this on its own every few minutes, so there is nothing for you to do here. If it keeps happening, tell whoever set Northstar up.",
    ]);
  });

  it("says what happens next for every action on a submission, Try again starting it once more (NS-385)", () => {
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("apply.submission", a))).toEqual([
      "Northstar tries to send it again within about 10 minutes, if it still has your OK. If Northstar stopped it on purpose, it stays stopped.",
      "Nothing more is done about this run. The application stays where it is in Applications.",
      "Nothing runs now. Check the application in Applications and your email first: the run may already have sent it, or the job may have closed. Only if it wasn't sent, apply on the job's own page yourself.",
    ]);
  });

  it("names a refused interview detection and each of its reasons", () => {
    const detection = { ...ITEM, kind: "calendar.interview_detection", attempts: 1 };
    const reasons = ["too_many_changes", "daily_limit", "invalid_detection", "unknown_application"];
    expect(reasons.map((reasonCode) => letterLine({ ...detection, reasonCode }))).toEqual(
      [
        "one calendar event changed too many times",
        "too many possible interviews in one day",
        "the calendar event couldn't be stored as it is",
        "its application wasn't found",
      ].map((why) => ({
        what: "Finding interviews on your calendar",
        why: `It stopped after 1 try: ${why}.`,
      })),
    );
  });

  it("says what happens next for every action on an interview detection, without claiming a rerun now", () => {
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("calendar.interview_detection", a))).toEqual([
      "Nothing runs now: the next calendar check looks again. An event that changed too many times stays out, and the daily limit clears after a day.",
      "Nothing more is done about this item. Later calendar checks still run.",
      "Nothing runs now. Check your calendar for the interview yourself: an invite that keeps changing, or many at once, may not be from the company.",
    ]);
  });

  it("names a stuck email for reading and sorting, with each of their reasons", () => {
    const poll = { ...ITEM, kind: "mail.poll", reasonCode: "step_failed", attempts: 3 };
    const sort = { ...ITEM, kind: "mail.classify", attempts: 1 };
    expect([
      letterLine(poll),
      ...["read_failed", "classify_failed", "record_refused"].map((reasonCode) =>
        letterLine({ ...sort, reasonCode }),
      ),
    ]).toEqual([
      {
        what: "Reading new job mail",
        why: "It stopped after 3 tries: linking it to your applications failed.",
      },
      {
        what: "Sorting a job email",
        why: "It stopped after 1 try: Gmail wouldn't give the email.",
      },
      { what: "Sorting a job email", why: "It stopped after 1 try: sorting it failed." },
      {
        what: "Sorting a job email",
        why: "It stopped after 1 try: its result couldn't be stored.",
      },
    ]);
  });

  it("names a recruiter email it couldn't grade, with each reason", () => {
    const grade = { ...ITEM, kind: "mail.grade", attempts: 1 };
    const reasons = [
      "refused",
      "truncated",
      "invalid_output",
      "read_failed",
      "grade_failed",
      "record_refused",
    ];
    expect(reasons.map((reasonCode) => letterLine({ ...grade, reasonCode }).why)).toEqual([
      "It stopped after 1 try: Claude declined to read it.",
      "It stopped after 1 try: Claude's answer was cut off.",
      "It stopped after 1 try: Claude's answer couldn't be used.",
      "It stopped after 1 try: Gmail wouldn't give the email.",
      "It stopped after 1 try: grading it failed.",
      "It stopped after 1 try: its result couldn't be stored.",
    ]);
    expect(letterLine(grade).what).toBe("Grading a recruiter email");
  });

  it("names a recruiter email it couldn't prepare a reply for, with each reason", () => {
    const reply = { ...ITEM, kind: "mail.reply", attempts: 1 };
    const reasons = [
      "read_failed",
      "invalid_headers",
      "no_reply_address",
      "file_refused",
      "unknown_grade",
    ];
    expect(reasons.map((reasonCode) => letterLine({ ...reply, reasonCode }).why)).toEqual([
      "It stopped after 1 try: Gmail wouldn't give the email.",
      "It stopped after 1 try: its sender, subject or thread headers can't be replied to safely.",
      "It stopped after 1 try: it came from a no-reply address.",
      "It stopped after 1 try: Northstar's approval check refused the reply.",
      "It stopped after 1 try: its stored grade isn't one this version knows.",
    ]);
    expect(letterLine(reply).what).toBe("Preparing a reply to a recruiter email");
  });

  it("names an approved reply it couldn't put in Gmail drafts, with each reason", () => {
    const draft = { ...ITEM, kind: "mail.draft_write", attempts: 1 };
    const reasons = [
      "draft_failed",
      "claims_exhausted",
      "draft_not_found",
      "draft_changed",
      "approval_not_valid",
      "draft_conflict",
    ];
    expect([
      letterLine(draft).what,
      ...reasons.map((reasonCode) => letterLine({ ...draft, reasonCode }).why),
    ]).toEqual([
      "Putting an approved reply in your Gmail drafts",
      "It stopped after 1 try: every attempt to write the Gmail draft failed.",
      "It stopped after 1 try: another run kept starting it and stopping part-way.",
      "It stopped after 1 try: its stored reply wasn't found.",
      "It stopped after 1 try: its stored reply changed after you approved it.",
      "It stopped after 1 try: its approval no longer stands.",
      "It stopped after 1 try: Northstar already made a different draft of this reply.",
    ]);
  });

  it("says a retried draft is tried on the next drafts run and a skipped one is left out", () => {
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("mail.draft_write", a)).slice(0, 2)).toEqual([
      "Next time you put approved replies into Gmail, Northstar tries this reply again. A draft already in Gmail isn't added twice.",
      "Northstar won't put this reply in your Gmail drafts. Nothing was sent.",
    ]);
  });

  it("tells Paul to retry a note only when it isn't already in his Gmail drafts (NS-538)", () => {
    const note = { ...ITEM, kind: "mail.outreach_draft", attempts: 1 };
    expect([
      letterLine(note).what,
      letterLine({ ...note, reasonCode: "draft_outcome_unknown" }).why,
      nextStep("mail.outreach_draft", "retry"),
    ]).toEqual([
      "Putting an approved note in your Gmail drafts",
      "It stopped after 1 try: Northstar can't tell if the draft was made, so look in your Gmail drafts.",
      "Northstar writes this note into your Gmail drafts again. Press this only if it isn't there already, or you'll get two.",
    ]);
  });

  it("names an application it couldn't prepare a follow-up for, with its reasons", () => {
    const nudge = { ...ITEM, kind: "mail.nudge", attempts: 1 };
    expect([
      letterLine(nudge).what,
      letterLine({ ...nudge, reasonCode: "no_reply_address" }).why,
      nextStep("mail.nudge", "skip"),
    ]).toEqual([
      "Preparing a follow-up on an application",
      "It stopped after 1 try: it came from a no-reply address.",
      "Later inbox checks prepare no follow-up on this email.",
    ]);
  });

  it("names a form question it couldn't draft an answer to, with each reason", () => {
    const draft = { ...ITEM, kind: "pipeline.answer_draft", attempts: 1 };
    const why = (reasonCode: string) => letterLine({ ...draft, reasonCode }).why;
    expect([
      letterLine(draft).what,
      why("no_evidence"),
      why("provenance"),
      why("voice"),
      why("follow_ups"),
      why("answer_refused"),
      why("file_failed"),
      nextStep("pipeline.answer_draft", "skip"),
    ]).toEqual([
      "Drafting an answer to an application question",
      "It stopped after 1 try: none of your stories or resume lines answer the question.",
      "It stopped after 1 try: the draft said something your stories and resume don't.",
      "It stopped after 1 try: the draft used a phrase you keep deleting.",
      "It stopped after 1 try: the draft needed more from you first.",
      "It stopped after 1 try: Northstar's approval check refused the answer.",
      "It stopped after 1 try: the drafted answer couldn't be stored.",
      "Later runs leave this question for you to answer.",
    ]);
  });

  it("names an application whose cover letter couldn't be written, with each reason (NS-390)", () => {
    const letter = { ...ITEM, kind: "pipeline.cover_letter", attempts: 1 };
    const why = (reasonCode: string) => letterLine({ ...letter, reasonCode }).why;
    expect([
      letterLine(letter).what,
      why("letter_provenance"),
      why("letter_model_refused"),
      nextStep("pipeline.cover_letter", "retry"),
    ]).toEqual([
      "Writing a cover letter for an application",
      "It stopped after 1 try: the letter said something your stories and resume don't.",
      "It stopped after 1 try: the AI said no to writing this letter, so trying again won't help.",
      "The next time Northstar prepares this application, the next day, it writes the letter again.",
    ]);
  });

  it("says a retried reply is tried on the next inbox run and a skipped one gets none", () => {
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("mail.reply", a)).slice(0, 2)).toEqual([
      "The next inbox check tries to prepare this reply again.",
      "Later inbox checks prepare no reply to this email.",
    ]);
  });

  it("says a retried email is tried on the next inbox run and a skipped one is passed over", () => {
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("mail.poll", a))).toEqual([
      "The next inbox check reads this email again.",
      "Later inbox checks pass over this email.",
      "Later inbox checks pass over this email. Look through your recent job mail in Gmail yourself: one email in it can't be read here.",
    ]);
  });

  it("names a failed relay pass and says every action only records the choice", () => {
    const relay = { ...ITEM, kind: "apply.signal_relay", reasonCode: "relay_failed", attempts: 3 };
    expect(letterLine(relay)).toEqual({
      what: "Passing your approval decisions to waiting submissions",
      why: "It stopped after 3 tries: none of the tries worked.",
    });
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("apply.signal_relay", a))).toEqual([
      "Nothing runs now: Northstar tries again every minute. If it keeps failing, a new item shows here.",
      "Nothing more is done about this pass. Later passes still run.",
      "Noted. Northstar still tries this on its own. If it keeps showing up, an approved application may be waiting; check Background work on this page.",
    ]);
  });

  it("names a browser left running and says restarting Northstar is the fix (NS-346)", () => {
    const left = { ...ITEM, kind: "apply.browser_close", reasonCode: "left_running", attempts: 1 };
    expect(letterLine(left)).toEqual({
      what: "Closing the browser after an application",
      why: "It stopped after 1 try: a browser didn't close, so it is still open but cut off from the internet.",
    });
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("apply.browser_close", a))).toEqual([
      "Nothing to try again. Stop Northstar and start it again to clear the stuck browser.",
      "The stuck browser stays until Northstar next restarts.",
      "Noted. Stop Northstar and start it again when you can.",
    ]);
  });

  it("never says a Greenhouse browser left running is cut off, since it has no proxy", () => {
    const left = {
      ...ITEM,
      kind: "apply.browser_close",
      reasonCode: "left_running_open",
      attempts: 1,
    };
    expect(letterLine(left).why).toBe(
      "It stopped after 1 try: a browser didn't close, so it is still open until Northstar restarts.",
    );
  });

  it("words each new submission ending from the wording sweep on its own", () => {
    const why = (reasonCode: string) =>
      letterLine({ ...ITEM, kind: "apply.submission", reasonCode, attempts: 1 }).why;
    expect([why("not_started_no_browser"), why("needs_human_status_conflict")]).toEqual([
      "It stopped after 1 try: sending was on, but no browser was ready to open the job site. Status says what to set up.",
      "It stopped after 1 try: it wasn't waiting for your OK any more when its turn came, so nothing was sent.",
    ]);
  });

  it("names a failed prep write and says blocks already added aren't added twice", () => {
    const prep = { ...ITEM, kind: "calendar.prep_write", reasonCode: "write_failed", attempts: 5 };
    expect(letterLine(prep)).toEqual({
      what: "Adding approved prep blocks to your Northstar calendar",
      why: "It stopped after 5 tries: every try to add them to Google Calendar failed.",
    });
    expect(DEAD_LETTER_ACTIONS.map((a) => nextStep("calendar.prep_write", a))).toEqual([
      "Nothing runs now: the next time you add prep blocks, this plan is tried again. Blocks already added aren't added twice.",
      "Nothing more is done about this plan. Blocks already added stay on your Northstar calendar.",
      "Nothing runs now. Add the prep blocks to your calendar yourself. Any that were already added stay on your Northstar calendar.",
    ]);
  });

  it("words each prep plan refusal no later run can clear", () => {
    const why = (reasonCode: string) =>
      letterLine({ ...ITEM, kind: "calendar.prep_write", reasonCode, attempts: 1 }).why;
    expect(
      ["plan_not_found", "plan_changed", "approval_not_valid", "rescheduled"].map(why),
    ).toEqual([
      "It stopped after 1 try: its stored plan wasn't found.",
      "It stopped after 1 try: its stored plan changed after you approved it.",
      "It stopped after 1 try: its approval no longer stands.",
      "It stopped after 1 try: the interview moved and the old approval couldn't be closed.",
    ]);
  });

  it("falls back to plain words for a kind it doesn't know", () => {
    expect(nextStep("other.kind", "retry")).toBe("Sent back to be tried again.");
  });
});

describe("resolveMessage", () => {
  it("treats already resolved as done and names the other refusals", () => {
    expect([resolveMessage("already_resolved"), resolveMessage("x")]).toEqual([
      "That was already resolved.",
      "That didn't work. Try again.",
    ]);
  });
});

describe("a submission run's ending, specific codes and family fallbacks (NS-302)", () => {
  it("gives specific plain words for known submission and preparation refusals", () => {
    const item = { deadLetterId: "x", kind: "apply.submission", attempts: 3, deadAt: "" };
    expect(
      [
        "generic_failed",
        "refused_invalid_package",
        "refused_posting_closed",
        "refused_file_changed",
        "gave_up_ats_busy",
        "gave_up_daily_cap_reached",
        "gave_up_held_back",
        "not_approved_withdrawn",
        "not_approved_policy_not_allowed",
      ].map((reasonCode) => letterLine({ ...item, reasonCode }).why),
    ).toEqual([
      "It stopped after 3 tries: every try at reading the job site's form failed.",
      "It stopped after 3 tries: some details for the form were missing or wrong.",
      "It stopped after 3 tries: the job posting closed before it could go out.",
      "It stopped after 3 tries: your resume or letter changed after you said yes.",
      "It stopped after 3 tries: the job site stayed busy with another send too long.",
      "It stopped after 3 tries: today's daily sending limit stayed full.",
      "It stopped after 3 tries: it stayed paused too long (a pause below, or the AI spending limit).",
      "It stopped after 3 tries: your OK was taken back before sending.",
      "It stopped after 3 tries: this site needs your own OK, not a rule.",
    ]);
  });

  it("falls back to family words for unknown prefixed codes, and never shows raw codes", () => {
    const item = { deadLetterId: "x", kind: "apply.submission", attempts: 20, deadAt: "" };
    expect(
      [
        "refused_future_check",
        "gave_up_future_wait",
        "not_approved_future_state",
        "file_refused_future",
        "move_refused_future",
        "refusedx",
      ].map((reasonCode) => letterLine({ ...item, reasonCode }).why),
    ).toEqual([
      "It stopped after 20 tries: Northstar stopped it before it went out.",
      "It stopped after 20 tries: it waited for its turn too many times.",
      "It stopped after 20 tries: its approval no longer stands.",
      "It stopped after 20 tries: saving the form for your OK was refused.",
      "It stopped after 20 tries: moving the application forward was refused.",
      "It stopped after 20 tries: something went wrong that Northstar can't name yet.",
    ]);
  });

  it("names the application target and direct link when a dead letter carries one", () => {
    expect([
      letterTarget(ITEM),
      letterTarget({
        ...ITEM,
        application: {
          applicationId: "app-1",
          jobTitle: "Backend Engineer",
          company: "Example Co",
        },
      }),
      failureReasonWords("gave_up_daily_cap_reached"),
    ]).toEqual([
      null,
      { title: "Backend Engineer at Example Co", href: "/pipeline/app-1" },
      "today's daily sending limit stayed full",
    ]);
  });
});

describe("letterLine for an approved application sending couldn't start (NS-384)", () => {
  it("says sending was off, never the code", () => {
    const item = { deadLetterId: "x", kind: "apply.submission", attempts: 1, deadAt: "" };
    expect(letterLine({ ...item, reasonCode: "not_started_sending_off" }).why).toBe(
      "It stopped after 1 try: sending applications was off, so it couldn't start.",
    );
  });
});

describe("letterLine for a Gmail read whose step stopped partway (NS-375)", () => {
  it("names every inbox step that can stop, in words, never as its code", () => {
    const steps = ["poll", "classify", "status", "grade", "reply", "nudge"];
    const lines = steps.map(
      (step) =>
        letterLine({
          ...ITEM,
          kind: "google.read_pass",
          reasonCode: `inbox_${step}_stopped`,
          attempts: 1,
        }).why,
    );
    expect(lines).toEqual([
      "It stopped after 1 try: reading your new job emails stopped partway.",
      "It stopped after 1 try: sorting your job emails stopped partway.",
      "It stopped after 1 try: updating applications from your email stopped partway.",
      "It stopped after 1 try: grading recruiter emails stopped partway.",
      "It stopped after 1 try: drafting replies to recruiters stopped partway.",
      "It stopped after 1 try: drafting follow-up emails stopped partway.",
    ]);
  });
});
