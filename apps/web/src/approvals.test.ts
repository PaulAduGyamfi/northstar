import { describe, expect, it } from "vitest";
import {
  APPROVE_MEANS,
  alsoWaiting,
  batchItems,
  batchUndoLabel,
  cardState,
  changedAnswers,
  currentRequest,
  digestActions,
  digestLine,
  editableAnswers,
  editedRequestId,
  editProblem,
  editResultWords,
  firstSeen,
  focusLine,
  focusRequestId,
  KIND_WORDS,
  MAX_ANSWER,
  MAX_REPLY_BODY,
  MAY_HAVE_APPLIED,
  mayApprove,
  nextRowIndex,
  PackageBody,
  packageEditBody,
  packageEditProblem,
  packageEditResultWords,
  packageLines,
  QUEUE_EMPTY,
  QueueBody,
  type QueueKeyEvent,
  type QueueKeyState,
  queueKey,
  READ_ANSWER_FIRST,
  READ_ANSWERS_FIRST,
  replyLines,
  secondsLeft,
  splitRoutine,
  summarizeOutcomes,
  undoErrorWords,
  undoLabel,
  waitedFor,
  whoFor,
} from "./approvals";

describe("batchUndoLabel", () => {
  it("says what the button undoes and how long is left", () => {
    expect([batchUndoLabel("approved", 3, 112), batchUndoLabel("rejected", 1, 9)]).toEqual([
      "Undo approving 3 (1:52)",
      "Undo rejecting 1 (0:09)",
    ]);
  });
});

describe("undoErrorWords", () => {
  it("tells signed out, closed, already undone, reopened and server errors apart", () => {
    expect([
      undoErrorWords(401, "unauthenticated"),
      undoErrorWords(409, "undo_window_closed"),
      undoErrorWords(409, "already_undone"),
      undoErrorWords(409, "subject_reopened"),
      undoErrorWords(500, "internal"),
      undoErrorWords(404, "not_found"),
    ]).toEqual([
      "You've been signed out. Sign in again to undo.",
      "Too late to undo: the window has closed.",
      "That was already undone.",
      "It can't be undone: it's been asked for again.",
      "That didn't go through. Try undo again.",
      "That decision can't be undone any more.",
    ]);
  });
});

// The approval queue page's plain logic (NS-139), without a browser. Synthetic ids only.
const T = Date.parse("2026-11-25T12:00:00.000Z");

describe("QueueBody", () => {
  it("accepts the API's queue and refuses a kind the Gate doesn't know", () => {
    const item = {
      requestId: "r1",
      kind: "answer",
      subject: "answer:r1",
      requestedAt: "2026-11-25T12:00:00.000Z",
      edited: false,
    };
    expect(QueueBody.safeParse({ items: [item] }).success).toBe(true);
    expect(QueueBody.safeParse({ items: [{ ...item, kind: "anything" }] }).success).toBe(false);
  });
});

describe("KIND_WORDS", () => {
  it("names every kind in plain words", () => {
    expect(KIND_WORDS.application_package).toBe("Application");
    expect(Object.values(KIND_WORDS).every((w) => w.length > 0)).toBe(true);
  });
});

describe("secondsLeft", () => {
  it("counts down to effectiveAt and reaches zero exactly at it", () => {
    const at = "2026-11-25T12:02:00.000Z";
    expect([
      secondsLeft(at, T),
      secondsLeft(at, T + 119_500),
      secondsLeft(at, T + 120_000),
      secondsLeft(at, T + 125_000),
    ]).toEqual([120, 1, 0, 0]);
  });

  it("is zero for a time it can't read", () => {
    expect(secondsLeft("not a time", T)).toBe(0);
  });
});

describe("undoLabel", () => {
  it("shows minutes and seconds left", () => {
    expect([undoLabel(120), undoLabel(65), undoLabel(9)]).toEqual([
      "Undo (2:00)",
      "Undo (1:05)",
      "Undo (0:09)",
    ]);
  });
});

describe("waitedFor", () => {
  it("says how long an item has waited, in words", () => {
    expect([
      waitedFor("2026-11-25T11:59:30.000Z", T),
      waitedFor("2026-11-25T11:45:00.000Z", T),
      waitedFor("2026-11-25T09:00:00.000Z", T),
      waitedFor("2026-11-23T12:00:00.000Z", T),
    ]).toEqual(["just now", "15 minutes", "3 hours", "2 days"]);
  });
});

describe("summarizeOutcomes", () => {
  it("counts what was decided and what had already been decided elsewhere", () => {
    expect(
      summarizeOutcomes([
        { requestId: "a", outcome: "approved", decisionId: "d1", effectiveAt: "x" },
        { requestId: "b", outcome: "approved", decisionId: "d2", effectiveAt: "x" },
        { requestId: "c", outcome: "already_decided" },
        { requestId: "d", outcome: "not_found" },
      ]),
    ).toBe("Approved 2. 1 was already decided. 1 is no longer waiting for you.");
    expect(
      summarizeOutcomes([
        { requestId: "a", outcome: "rejected", decisionId: "d1", effectiveAt: "x" },
      ]),
    ).toBe("Turned down 1.");
  });

  it("sends a Career DNA card back to its own card (NS-525)", () => {
    expect(summarizeOutcomes([{ requestId: "a", outcome: "approve_alone_card" }])).toBe(
      "Your Career DNA card is approved only on its own card: open it and approve it there.",
    );
  });
});

describe("reply drafts (NS-237)", () => {
  const REPLY = {
    to: "jo@acme.example",
    replyToOtherDomain: false,
    subject: "Re: Your application",
    body: "Hi Jo, thank you.",
    cites: ["atom-1", "story-2"],
    followUps: ["Which week suits you?"],
  };

  it("shows who it goes to first, then the subject, body, questions and how much it cites", () => {
    expect(replyLines(REPLY)).toEqual([
      "To: jo@acme.example",
      "Subject: Re: Your application",
      "Hi Jo, thank you.",
      "Question for you: Which week suits you?",
      "It uses 2 of your stories or resume lines.",
    ]);
  });

  it("warns right under the address when the reply goes to another domain than the sender's", () => {
    expect(replyLines({ ...REPLY, replyToOtherDomain: true, cites: [], followUps: [] })).toEqual([
      "To: jo@acme.example",
      "Check the address: the sender asked for replies on another domain than theirs.",
      "Subject: Re: Your application",
      "Hi Jo, thank you.",
      "It uses none of your stories or resume lines.",
    ]);
  });

  it("says the reply is Paul's edit in place of the cites line (NS-203 slice 3)", () => {
    expect(replyLines(REPLY, true)).toEqual([
      "To: jo@acme.example",
      "Subject: Re: Your application",
      "Hi Jo, thank you.",
      "Question for you: Which week suits you?",
      "Edited by you: you changed this reply's text after it was drafted.",
    ]);
  });

  it("says when an approve was refused because a reply had no draft", () => {
    expect(
      summarizeOutcomes([
        { requestId: "a", outcome: "missing_draft" },
        { requestId: "b", outcome: "missing_draft" },
      ]),
    ).toBe("2 replies have no draft to show, so they weren't approved.");
  });

  it("says when an approve was refused because an answer had no draft", () => {
    expect(summarizeOutcomes([{ requestId: "a", outcome: "missing_answer" }])).toBe(
      "1 answer has no draft to show, so it wasn't approved.",
    );
  });

  it("says when an approve was refused because the application can't be shown here", () => {
    expect(
      summarizeOutcomes([
        { requestId: "a", outcome: "missing_package" },
        { requestId: "b", outcome: "missing_package" },
      ]),
    ).toBe("2 applications can't be shown here yet, so they weren't approved.");
  });

  it("says when an application to a site's own form must be approved on its own", () => {
    expect(summarizeOutcomes([{ requestId: "a", outcome: "approve_alone_site" }])).toBe(
      "1 application goes to a site's own form: open it and approve it on its own.",
    );
  });

  it("says when a reply to another domain must be approved on its own", () => {
    expect(summarizeOutcomes([{ requestId: "a", outcome: "approve_alone" }])).toBe(
      "1 reply goes to another domain than the sender's: show it and approve it on its own.",
    );
  });
});

describe("editProblem", () => {
  it("allows a changed, non-empty body within the limit", () => {
    expect(editProblem("Thanks.", "Thanks, Jo.")).toBe(null);
  });

  it("refuses an empty, too long or unchanged body before anything is sent", () => {
    expect([
      editProblem("Thanks.", "   \n"),
      editProblem("Thanks.", "x".repeat(MAX_REPLY_BODY + 1)),
      editProblem("Thanks.", "Thanks."),
    ]).toEqual([
      "The reply can't be empty.",
      "The reply is too long: at most 5,000 characters.",
      "Nothing changed, so there's nothing to save.",
    ]);
  });
});

describe("editResultWords", () => {
  it("says a saved edit is waiting for approval", () => {
    expect(editResultWords(200, undefined)).toBe(
      "Saved. Your edited version is waiting for your approval.",
    );
  });

  it("reads a second click's not_pending as already done, and other refusals plainly", () => {
    expect([
      editResultWords(409, "not_pending"),
      editResultWords(401, "unauthorized"),
      editResultWords(409, "unchanged"),
      editResultWords(404, "not_found"),
      editResultWords(409, "not_editable"),
      editResultWords(400, "invalid_body"),
      editResultWords(503, "unavailable"),
      editResultWords(418, "teapot"),
    ]).toEqual([
      "That reply isn't waiting any more, so nothing changed.",
      "You've been signed out. Sign in again to edit.",
      "Nothing changed, so there's nothing to save.",
      "That reply is gone. Reload the page.",
      "Only email replies can be edited.",
      "Northstar couldn't accept that text. Check it and try again.",
      "That didn't save. Try again.",
      "That edit couldn't be saved.",
    ]);
  });
});

describe("application package answers (NS-203 slice 5)", () => {
  const ANSWERS = [
    { fieldName: "question_1", label: "Why us?", value: "I like what you build.", editable: true },
    { fieldName: "question_2", label: "Relocate?", value: "Yes", editable: false },
  ];

  it("parses the API's answers", () => {
    expect(PackageBody.safeParse({ answers: ANSWERS }).success).toBe(true);
  });

  it("shows one line per answer and says a choice can't be edited here", () => {
    expect(packageLines(ANSWERS)).toEqual([
      "Why us? I like what you build.",
      "Relocate? Yes (picked from a list, so it can't be changed here)",
    ]);
  });

  it("puts a colon only after a label with no mark of its own", () => {
    expect(
      packageLines([
        { fieldName: "q", label: "Current city", value: "Springfield", editable: true },
      ]),
    ).toEqual(["Current city: Springfield"]);
  });

  it("says when Paul edited the answers, and when a package fills none", () => {
    expect([packageLines(ANSWERS, true).at(-1), packageLines([])]).toEqual([
      "Edited by you: you changed these answers after they were filled.",
      ["This application fills no questions."],
    ]);
  });

  it("lists only the text answers for editing", () => {
    expect(editableAnswers(ANSWERS).map((a) => a.fieldName)).toEqual(["question_1"]);
  });

  it("keeps only editable answers whose text changed", () => {
    const drafts = new Map([
      ["question_1", "I like what your team builds."],
      ["question_2", "No"],
    ]);
    expect([...changedAnswers(ANSWERS, drafts)]).toEqual([
      ["question_1", "I like what your team builds."],
    ]);
  });

  it("sends an answer to a field named __proto__ like any other", () => {
    const answers = [{ fieldName: "__proto__", label: "Why?", value: "Old.", editable: true }];
    const changed = changedAnswers(answers, new Map([["__proto__", "New."]]));
    expect(JSON.parse(packageEditBody("r1", changed))).toEqual(
      JSON.parse('{"requestId":"r1","fields":{"__proto__":"New."}}'),
    );
  });

  it("sends nothing unchanged, empty or too long", () => {
    expect([
      packageEditProblem(new Map()),
      packageEditProblem(new Map([["question_1", "  "]])),
      packageEditProblem(new Map([["question_1", "x".repeat(MAX_ANSWER + 1)]])),
      packageEditProblem(new Map([["question_1", "Fine."]])),
    ]).toEqual([
      "Nothing changed, so there's nothing to save.",
      "An answer can't be empty.",
      "An answer is too long: at most 10,000 characters.",
      null,
    ]);
  });

  it("words a package edit's answer, a second click's not_pending as already done", () => {
    expect([
      packageEditResultWords(200, undefined),
      packageEditResultWords(409, "not_pending"),
      packageEditResultWords(400, "invalid_input"),
      packageEditResultWords(413, "too_large"),
    ]).toEqual([
      "Saved. Your edited application is waiting for your OK. Every answer counts as new.",
      "That application isn't waiting any more, so nothing changed.",
      "Northstar couldn't accept those answers. Check them and try again.",
      "Those answers are too long to send at once. Save fewer at a time.",
    ]);
  });
});

describe("a request a notification opened (NS-204)", () => {
  const ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

  it("takes only a request id from the URL", () => {
    expect([
      focusRequestId(ID),
      focusRequestId(undefined),
      focusRequestId([ID, ID]),
      focusRequestId("../approvals/decide"),
      focusRequestId(`${ID}x`),
    ]).toEqual([ID, null, null, null, null]);
  });

  it("says the request is selected when it waits, and that nothing was decided when it doesn't", () => {
    expect([
      focusLine([{ requestId: ID }], ID),
      focusLine([], ID),
      focusLine([{ requestId: ID }], null),
    ]).toEqual([
      "From your notification: it's the one shown below. Choose “Show it” to read it, then approve it or choose “Not this one”.",
      "The request from your notification isn't waiting any more. Nothing was decided from the notification.",
      null,
    ]);
  });
});

describe("one decision at a time (NS-296 slice 2)", () => {
  const item = (requestId: string) => ({
    requestId,
    kind: "application_package" as const,
    subject: `application_package:${requestId}`,
    requestedAt: "2026-11-29T00:00:00Z",
    edited: false,
  });
  const items = [item("a"), item("b"), item("c")];

  it("shows the oldest waiting request first", () => {
    expect(currentRequest(items, null, null)?.requestId).toBe("a");
  });

  it("shows the request a notification opened, while it waits", () => {
    expect([
      currentRequest(items, null, "b")?.requestId,
      currentRequest(items, null, "gone")?.requestId,
    ]).toEqual(["b", "a"]);
  });

  it("shows the one Paul picked, and moves on to the oldest once that one is decided", () => {
    expect([
      currentRequest(items, "c", "b")?.requestId,
      currentRequest([item("a"), item("b")], "c", null)?.requestId,
    ]).toEqual(["c", "a"]);
  });

  it("shows nothing when nothing is waiting", () => {
    expect(currentRequest([], "a", "a")).toBeNull();
  });

  it("says what approving does for each kind in everyday words", () => {
    expect([
      APPROVE_MEANS.application_package,
      APPROVE_MEANS.answer,
      APPROVE_MEANS.email_reply,
      APPROVE_MEANS.prep_plan,
      APPROVE_MEANS.outreach,
    ]).toEqual([
      "If you approve, Northstar can send this application for you, or ask you to finish it yourself.",
      "If you approve, Northstar saves this answer and reuses it on later forms.",
      "If you approve, this reply is kept ready for your Gmail drafts. Nothing is sent, and you send it yourself.",
      "If you approve, these prep times are kept ready for your Northstar calendar. Nothing is added yet.",
      "If you approve, this note is kept ready for your Gmail drafts. Nothing is sent, and you send it yourself.",
    ]);
  });

  it("counts the others waiting, or says there are none", () => {
    expect([alsoWaiting(0), alsoWaiting(1), alsoWaiting(4)]).toEqual([
      null,
      "1 more is waiting",
      "4 more are waiting",
    ]);
  });
});

describe("the empty Queue (NS-296 slice 2)", () => {
  it("is calm and says where new requests show up", () => {
    expect(QUEUE_EMPTY).toBe(
      "Nothing is waiting for you. When Northstar prepares something that needs your OK, it shows up here and on Activity.",
    );
  });
});

describe("the card never swaps under Paul's click (NS-296 slice 2)", () => {
  it("shows the request's choices once Paul has it on screen", () => {
    expect(cardState("a", "a", false)).toEqual({ kind: "deciding" });
  });

  it("after a decision, the next request waits behind Show it", () => {
    expect(cardState("b", "a", true)).toEqual({ kind: "next", line: null });
  });

  it("when the request Paul was reading changed or closed, says so before showing another", () => {
    expect(cardState("b", "a", false)).toEqual({
      kind: "next",
      line: "The request you were looking at changed or was closed. If you edited it, the edited one is in the list.",
    });
  });

  it("puts the request a notification opened behind Show it until Paul opens it (NS-296 slice 3)", () => {
    expect([cardState("b", null, false, true), cardState("b", "b", false, true)]).toEqual([
      { kind: "next", line: "From your notification" },
      { kind: "deciding" },
    ]);
  });
});

describe("the Queue's keys (NS-296 slice 3)", () => {
  const press = (key: string, over: Partial<QueueKeyEvent> = {}): QueueKeyEvent => ({
    key,
    typing: false,
    inBatch: false,
    onCard: true,
    onRow: true,
    repeat: false,
    isComposing: false,
    modified: false,
    ...over,
  });
  const ready: QueueKeyState = {
    busy: false,
    card: "deciding",
    declining: false,
    unopenedNotification: false,
    canUndo: true,
    rows: 2,
  };

  it("maps a, n and u to approve, not this one and undo on a card Paul has open", () => {
    expect([press("a"), press("n"), press("u")].map((e) => queueKey(e, ready))).toEqual([
      "approve",
      "decline",
      "undo",
    ]);
  });

  it("moves between the rows with j and k or the arrow keys", () => {
    expect(
      [press("j"), press("ArrowDown"), press("k"), press("ArrowUp")].map((e) => queueKey(e, ready)),
    ).toEqual(["next_row", "next_row", "previous_row", "previous_row"]);
  });

  it("ignores every other key, Enter included (the row's own button takes it)", () => {
    expect(
      [press("Enter"), press("A"), press("x"), press(" ")].map((e) => queueKey(e, ready)),
    ).toEqual([null, null, null, null]);
  });

  it("does nothing while Paul is typing in a field", () => {
    expect(queueKey(press("a", { typing: true }), ready)).toBeNull();
  });

  it("does nothing for a key held down", () => {
    expect(queueKey(press("a", { repeat: true }), ready)).toBeNull();
  });

  it("does nothing with Ctrl, Cmd or Alt held", () => {
    expect(queueKey(press("a", { modified: true }), ready)).toBeNull();
  });

  it("does nothing mid-composition (an input method still choosing a character)", () => {
    expect(queueKey(press("a", { isComposing: true }), ready)).toBeNull();
  });

  it("decides and undoes nothing while a choice is still going through", () => {
    const busy = { ...ready, busy: true };
    expect([press("a"), press("n"), press("u")].map((e) => queueKey(e, busy))).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("decides nothing on a Next up card: Show it comes first", () => {
    const next = { ...ready, card: "next" as const };
    expect([
      queueKey(press("a"), next),
      queueKey(press("n"), next),
      queueKey(press("u"), next),
    ]).toEqual([null, null, "undo"]);
  });

  it("decides nothing when nothing is waiting, but still undoes", () => {
    const empty = { ...ready, card: null, rows: 0 };
    expect([press("a"), press("j"), press("u")].map((e) => queueKey(e, empty))).toEqual([
      null,
      null,
      "undo",
    ]);
  });

  it("does nothing while the reason form is open", () => {
    const declining = { ...ready, declining: true };
    expect(
      [press("a"), press("n"), press("u"), press("j")].map((e) => queueKey(e, declining)),
    ).toEqual([null, null, null, null]);
  });

  it("decides nothing on a notification's request Paul hasn't opened", () => {
    const unopened = { ...ready, unopenedNotification: true };
    expect([queueKey(press("a"), unopened), queueKey(press("n"), unopened)]).toEqual([null, null]);
  });

  it("has no keys inside Decide several at once", () => {
    expect(
      [press("a"), press("u"), press("j")].map((e) =>
        queueKey(press(e.key, { inBatch: true }), ready),
      ),
    ).toEqual([null, null, null]);
  });

  it("decides nothing with focus on a row: the card's request isn't the one in front of Paul", () => {
    expect(
      [press("a", { onCard: false }), press("n", { onCard: false })].map((e) => queueKey(e, ready)),
    ).toEqual([null, null]);
  });

  it("still moves between rows and undoes with focus off the card", () => {
    expect(
      [press("j", { onCard: false }), press("u", { onCard: false })].map((e) => queueKey(e, ready)),
    ).toEqual(["next_row", "undo"]);
  });

  it("leaves the arrow keys to scroll the page unless focus is on a row; j and k work anywhere", () => {
    const off = { onRow: false, onCard: false };
    expect(
      [press("ArrowDown", off), press("ArrowUp", off), press("j", off), press("k", off)].map((e) =>
        queueKey(e, ready),
      ),
    ).toEqual([null, null, "next_row", "previous_row"]);
  });

  it("undoes nothing when no undo is open", () => {
    expect(queueKey(press("u"), { ...ready, canUndo: false })).toBeNull();
  });

  it("moves to the next or previous row and stays at the ends", () => {
    expect([
      nextRowIndex(-1, 3, "next_row"),
      nextRowIndex(-1, 3, "previous_row"),
      nextRowIndex(0, 3, "next_row"),
      nextRowIndex(2, 3, "next_row"),
      nextRowIndex(0, 3, "previous_row"),
    ]).toEqual([0, 2, 1, 2, 0]);
  });
});

describe("following an edited request (NS-296 slice 2)", () => {
  it("reads the edited request's id from the edit's answer", () => {
    expect(editedRequestId({ requestId: "new-id" })).toBe("new-id");
  });

  it("reads nothing from an answer that isn't one", () => {
    expect([editedRequestId(null), editedRequestId({ error: "not_pending" })]).toEqual([
      null,
      null,
    ]);
  });
});

describe("who a request is for (NS-296 slice 2b)", () => {
  it("says the job and company, either one alone, or nothing when neither is known", () => {
    expect([
      whoFor({ jobTitle: "Backend Engineer", company: "Example Corp" }),
      whoFor({ jobTitle: null, company: "Example Corp" }),
      whoFor({ jobTitle: null, company: null }),
      whoFor({}),
    ]).toEqual(["Backend Engineer at Example Corp", "Example Corp", null, null]);
  });
});

describe("the daily digest (NS-353)", () => {
  const item = (requestId: string, routine?: boolean) => ({
    requestId,
    kind: "answer" as const,
    subject: `answer:${requestId}`,
    requestedAt: "2026-11-29T00:00:00Z",
    edited: false,
    ...(routine === undefined ? {} : { routine }),
  });
  const ids = (xs: readonly { requestId: string }[]) => xs.map((x) => x.requestId);

  it("puts routine items in the digest and keeps the rest one by one, in order", () => {
    const split = splitRoutine(
      [item("a", true), item("b", false), item("c"), item("d", true)],
      null,
      null,
    );
    expect([ids(split.digest), ids(split.oneByOne)]).toEqual([
      ["a", "d"],
      ["b", "c"],
    ]);
  });

  it("opens the card on load on the first request it shows, not a quick item before it (#794 click-through)", () => {
    const items = [item("a", true), item("b", false), item("c")];
    expect(firstSeen(items, null)).toBe("b");
    // The card shows that same request, so it opens with its choices and no "changed" line.
    const { oneByOne } = splitRoutine(items, null, null);
    const shown = currentRequest(oneByOne, null, null)?.requestId ?? "";
    expect(cardState(shown, firstSeen(items, null), false)).toEqual({ kind: "deciding" });
  });

  it("opens nothing on load while a notification's request leads, and nothing with only quick items", () => {
    expect([
      firstSeen([item("a", true), item("b")], "a"),
      firstSeen([item("a", true), item("b", true)], null),
      firstSeen([], null),
      // A notification naming a quick item that isn't first: that one leads, and waits.
      firstSeen([item("a"), item("b", true)], "b"),
    ]).toEqual([null, null, null, null]);
  });

  it("opens the oldest one-by-one request when the notification's request is gone", () => {
    expect(firstSeen([item("a", true), item("b"), item("c")], "gone")).toBe("b");
  });

  it("takes a routine item Paul opened, or a notification named, out of the digest", () => {
    const split = splitRoutine([item("a", true), item("b", true), item("c", true)], "a", "c");
    expect([ids(split.digest), ids(split.oneByOne)]).toEqual([["b"], ["a", "c"]]);
  });

  it("decides exactly the card's ids, in words for one or several", () => {
    const one = digestActions([item("a")], new Set(["a"]));
    const two = digestActions(
      [
        { ...item("a"), kind: "prep_plan" as const },
        { ...item("b"), kind: "email_reply" as const },
      ],
      new Set(),
    );
    expect([
      [one.ids, one.approve, one.decline, one.confirmDecline],
      [two.ids, two.approve, two.decline, two.confirmDecline],
    ]).toEqual([
      [["a"], "Approve it", "Turn it down", "Turn it down"],
      [["a", "b"], "Approve all 2", "Turn down all 2", "Turn down all 2"],
    ]);
  });

  it("keeps Approve waiting until every drafted answer was shown, and says so on it", () => {
    const items = [item("a"), item("b"), { ...item("c"), kind: "prep_plan" as const }];
    const none = digestActions(items, new Set());
    const half = digestActions(items, new Set(["a"]));
    const all = digestActions(items, new Set(["a", "b"]));
    expect([
      [none.approveReady, none.approve],
      [half.approveReady, half.approve],
      [all.approveReady, all.approve],
    ]).toEqual([
      [false, "Show all 2 answers first"],
      [false, "Show the answer first"],
      [true, "Approve all 3"],
    ]);
  });

  it("counts what waits in words", () => {
    expect([digestLine(1), digestLine(3)]).toEqual([
      "1 quick item is waiting.",
      "3 quick items are waiting.",
    ]);
  });
});

describe("a package sending an answer a rule banked (NS-365)", () => {
  const item = (readAnswersFirst?: boolean) => ({
    requestId: "r1",
    kind: "application_package" as const,
    subject: "application_package:r1",
    requestedAt: "2026-12-09T12:00:00.000Z",
    edited: false,
    ...(readAnswersFirst === undefined ? {} : { readAnswersFirst }),
  });

  it("holds Approve until its answers were shown on the card", () => {
    expect([
      mayApprove(item(true), new Set()),
      mayApprove(item(true), new Set(["other"])),
      mayApprove(item(true), new Set(["r1"])),
    ]).toEqual([false, false, true]);
  });

  it("never holds any other request, nor one from an API without the flag", () => {
    expect([mayApprove(item(false), new Set()), mayApprove(item(), new Set())]).toEqual([
      true,
      true,
    ]);
  });

  it("says one in a batch must be read and approved on its own", () => {
    expect(summarizeOutcomes([{ requestId: "r1", outcome: "approve_alone_answers" }])).toBe(
      "1 application has an answer no one has read: open it, read the answers and approve it on its own.",
    );
  });

  it("never lists one under Decide several at once", () => {
    expect(
      batchItems([
        item(true),
        { ...item(false), requestId: "r2" },
        { ...item(), requestId: "r3" },
      ]).map((i) => i.requestId),
    ).toEqual(["r2", "r3"]);
  });

  it("says a lone one sent before its answers were read must be read first", () => {
    expect(summarizeOutcomes([{ requestId: "r1", outcome: "read_answers_first" }])).toBe(
      "1 application has an answer no one has read: open it, read the answers and approve it on its own.",
    );
  });

  it("says on the card why to read the answers first", () => {
    expect(READ_ANSWERS_FIRST).toContain("Show the answers");
  });
});

describe("an answer waits for its text to be shown (#794 audit M1)", () => {
  const answer = {
    requestId: "a1",
    kind: "answer" as const,
    subject: "answer:a1",
    requestedAt: "2026-12-10T12:00:00.000Z",
    edited: false,
  };

  it("holds an answer's Approve until Show the answer ran on its card", () => {
    expect([
      mayApprove(answer, new Set()),
      mayApprove(answer, new Set(["other"])),
      mayApprove(answer, new Set(["a1"])),
    ]).toEqual([false, false, true]);
  });

  it("never lists an answer under Decide several at once", () => {
    const reply = { ...answer, requestId: "r1", kind: "email_reply" as const, subject: "x" };
    expect(batchItems([answer, reply]).map((i) => i.requestId)).toEqual(["r1"]);
  });

  it("says an answer sent before it was shown wasn't approved", () => {
    expect(summarizeOutcomes([{ requestId: "a1", outcome: "read_answer_first" }])).toBe(
      "1 answer wasn't shown yet, so it wasn't approved. Show it first.",
    );
  });

  it("says on the card to show the answer first", () => {
    expect(READ_ANSWER_FIRST).toBe("Show the answer and read it before you approve it.");
  });
});

describe("a Career DNA card is approved alone, after its preview (NS-525)", () => {
  const card = {
    requestId: "c1",
    kind: "career_dna_publish" as const,
    subject: "career_dna:c1",
    requestedAt: "2026-12-18T12:00:00.000Z",
    edited: false,
  };

  it("holds the card's Approve until Show the card ran on its card", () => {
    expect([
      mayApprove(card, new Set()),
      mayApprove(card, new Set(["other"])),
      mayApprove(card, new Set(["c1"])),
    ]).toEqual([false, false, true]);
  });

  it("never lists the card under Decide several at once or a group's Approve all", () => {
    const reply = { ...card, requestId: "r1", kind: "email_reply" as const, subject: "x" };
    expect(batchItems([card, reply]).map((i) => i.requestId)).toEqual(["r1"]);
  });
});

describe("a package sending a cover letter Northstar drafted (NS-390 slice 3)", () => {
  const item = {
    requestId: "r1",
    kind: "application_package" as const,
    subject: "application_package:r1",
    requestedAt: "2026-12-10T12:00:00.000Z",
    edited: false,
    coverLetter: "current" as const,
    coverLetterDrafted: true,
  };

  it("holds Approve until its letter was shown on the card", () => {
    expect([
      mayApprove(item, new Set()),
      mayApprove(item, new Set(["r1"]), new Set(["other"])),
      mayApprove(item, new Set(), new Set(["r1"])),
    ]).toEqual([false, false, true]);
  });

  it("never holds a package sending Paul's own letter", () => {
    expect(mayApprove({ ...item, coverLetterDrafted: false }, new Set())).toBe(true);
  });

  it("says one turned down for an unread letter must be shown and approved on its own", () => {
    expect(summarizeOutcomes([{ requestId: "r1", outcome: "read_letter_first" }])).toBe(
      "1 application sends a cover letter Northstar wrote: show it, read it and approve it on its own.",
    );
  });
});

describe("a package Paul may have applied to himself (#794)", () => {
  const item = (byHandOffered?: true) => ({
    requestId: "r1",
    kind: "application_package" as const,
    subject: "application_package:r1",
    requestedAt: "2026-12-09T12:00:00.000Z",
    edited: false,
    ...(byHandOffered ? { byHandOffered } : {}),
  });

  it("reads the warning from the queue, and nothing for an API without it", () => {
    const parsed = QueueBody.parse({ items: [item(true), { ...item(), requestId: "r2" }] });
    expect(parsed.items.map((i) => i.byHandOffered ?? null)).toEqual([true, null]);
  });

  it("never lists one under Decide several at once", () => {
    expect(
      batchItems([item(true), { ...item(), requestId: "r2" }]).map((i) => i.requestId),
    ).toEqual(["r2"]);
  });

  it("says one in a batch must be checked and approved on its own", () => {
    expect(summarizeOutcomes([{ requestId: "r1", outcome: "approve_alone_by_hand" }])).toBe(
      "You may have applied to 1 job yourself: open it, check, and approve it on its own.",
    );
  });

  it("warns in a plain sentence that it could be sent twice", () => {
    expect(MAY_HAVE_APPLIED).toBe(
      "You may have applied to this job yourself. Check before you approve it, so it isn't sent twice.",
    );
  });
});

describe("an outreach note is approved alone, after Show the note (NS-538, ADR-0085)", () => {
  const note = {
    requestId: "o1",
    kind: "outreach" as const,
    subject: "outreach:o1",
    requestedAt: "2026-12-19T12:00:00.000Z",
    edited: false,
  };

  it("holds a note's Approve until Show the note ran on its card", () => {
    expect([
      mayApprove(note, new Set()),
      mayApprove(note, new Set(["other"])),
      mayApprove(note, new Set(["o1"])),
    ]).toEqual([false, false, true]);
  });

  it("never lists a note under Decide several at once", () => {
    const reply = { ...note, requestId: "r1", kind: "email_reply" as const, subject: "x" };
    expect(batchItems([note, reply]).map((i) => i.requestId)).toEqual(["r1"]);
  });
});

describe("an outreach note sent before it was shown (NS-538)", () => {
  it("says it wasn't approved and to show it first", () => {
    expect(summarizeOutcomes([{ requestId: "o1", outcome: "read_note_first" }])).toBe(
      "1 note wasn't shown yet, so it wasn't approved. Show it first.",
    );
  });
});
