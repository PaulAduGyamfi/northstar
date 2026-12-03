import { describe, expect, it } from "vitest";
import {
  answeredFollowUps,
  type InterviewView,
  keepStory,
  type Post,
  rejectedLines,
  requestDraft,
  saveAnswers,
  savedLines,
  scriptDone,
  scriptRows,
  sendFollowUps,
  skipLine,
  stepProblem,
  tagWords,
  unsaved,
} from "./stories";

// "Your stories" (NS-324 slice 4b). Invented lines and answers only.

const view = (
  answers: (string | null)[],
  extra: InterviewView["questions"] = [],
): InterviewView => ({
  atom: {
    id: "a1",
    line: "Rerouted the night shift",
    employer: "Example Logistics",
    title: "Engineer",
  },
  interviewId: "i1",
  questions: [
    ...answers.map((answer, position) => ({
      position,
      question: `Terminal question ${position}`,
      required: position < 4,
      answer,
    })),
    ...extra,
  ],
  followUps: null,
  draft: null,
  stories: [],
});

describe("scriptRows", () => {
  it("asks the script in the page's own words, keeping what was answered", () => {
    expect(
      scriptRows(view(["late", null, null, null, null])).map((r) => [r.label, r.answer]),
    ).toEqual([
      ["What was going on, and why did it matter?", "late"],
      ["What were you in charge of?", null],
      ["What did you do, step by step?", null],
      ["What changed? Add any numbers you can stand behind.", null],
      ["Anything else worth telling? You can leave this empty.", null],
    ]);
  });
});

describe("unsaved", () => {
  it("sends only the answers not yet saved, trimmed, in order", () => {
    expect(
      unsaved(view(["late", null, null, null, null]), { 1: " owned it ", 2: "x", 3: "y" }),
    ).toEqual({
      send: [
        { position: 1, answer: "owned it" },
        { position: 2, answer: "x" },
        { position: 3, answer: "y" },
        { position: 4, answer: "" },
      ],
      problem: null,
    });
  });

  it("names the first required question left empty", () => {
    expect(unsaved(view([null, null, null, null, null]), { 0: "a", 2: "c", 3: "d" })).toEqual({
      send: [],
      problem: 'Answer this first: "What were you in charge of?"',
    });
  });
});

describe("scriptDone and answeredFollowUps", () => {
  it("is done once every script question is stored, and lists answered follow-ups", () => {
    const followUp = {
      position: 5,
      question: "How many trucks?",
      required: false,
      answer: "twelve",
    };
    const v = view(["a", "b", "c", "d", ""], [followUp]);
    expect([
      scriptDone(v),
      scriptDone(view(["a", null, "c", "d", ""])),
      answeredFollowUps(v),
    ]).toEqual([true, false, [followUp]]);
  });
});

describe("tagWords", () => {
  it("words each tag and leaves an unknown one out", () => {
    expect(tagWords(["ownership", "technical-depth", "made-up"])).toEqual([
      "Taking ownership",
      "Deep technical skill",
    ]);
  });
});

describe("rejectedLines", () => {
  it("names the parts a thrown-away draft got wrong, in words", () => {
    expect(rejectedLines("provenance", ["result", "title", "unknown"])).toEqual([
      "Northstar threw this draft away. It said things your answers don't.",
      "It got these parts wrong: what changed, the title.",
      "Draft again, or skip this line.",
    ]);
  });

  it("words a refused, cut off and broken draft", () => {
    expect([
      rejectedLines("refused", []),
      rejectedLines("cut_off", []),
      rejectedLines("x", []),
    ]).toEqual([
      ["The AI helper didn't write this story. Draft again, or skip."],
      ["The draft was cut off before it ended. Draft again."],
      ["The draft came back broken. Draft again."],
    ]);
  });
});

describe("stepProblem and savedLines", () => {
  it("words each refusal the API gives", () => {
    expect([
      stepProblem(503, { error: "paused" }),
      stepProblem(409, { error: "busy" }),
      stepProblem(409, { error: "too_many_rounds" }),
      stepProblem(409, { error: "expired" }),
      stepProblem(409, { error: "closed" }),
      stepProblem(401, {}),
      stepProblem(409, { error: "not_finished" }),
      stepProblem(400, { error: "empty" }),
      stepProblem(404, { error: "not_found" }),
      stepProblem(503, { error: "unavailable" }),
    ]).toEqual([
      "Writing stories is paused right now. You can turn it back on from the Status page.",
      "A draft is already being written. Wait a moment.",
      "That's a lot of drafts for one story. Try again in an hour, or skip this line.",
      "That draft is no longer waiting. Your answers are saved. Draft again.",
      "This story is already saved or skipped. Here is the next line.",
      "You've been signed out. Sign in again, then try again.",
      "Answer every question first.",
      "Answer every question that needs one.",
      "This line isn't on your resume any more. Reload the page.",
      "Northstar couldn't do this right now. Try again in a minute.",
    ]);
  });

  it("says Career DNA will update later only when it has to", () => {
    expect([savedLines(false), savedLines(true)]).toEqual([
      ["Saved to your stories. Here is the next line."],
      ["Saved to your stories. Here is the next line.", "Your Career DNA will update next time."],
    ]);
  });
});

// A fake API: answers each call from a list, and records what was sent.
function fakePost(answers: { status: number; json: unknown }[]) {
  const sent: { path: string; body: unknown }[] = [];
  const post: Post = async (path, body) => {
    sent.push({ path, body });
    const next = answers.shift();
    if (next === undefined) throw new Error("no answer left");
    return next;
  };
  return { post, sent };
}

const ok = (json: unknown = {}) => ({ status: 200, json });

describe("saveAnswers", () => {
  it("opens the interview, then sends only the answers not saved yet, in order", async () => {
    const fresh = { ...view(["late", null, null, null, null]), interviewId: null };
    const { post, sent } = fakePost([ok({ interviewId: "i9" }), ok(), ok(), ok(), ok()]);
    const result = await saveAnswers(post, fresh, { 1: "b", 2: "c", 3: "d" }, {}, null);
    expect([result, sent.map((s) => s.path)]).toEqual([
      { interviewId: "i9", saved: { 1: "b", 2: "c", 3: "d", 4: "" }, problem: null },
      ["start", "answer", "answer", "answer", "answer"],
    ]);
  });

  it("keeps what it saved before a failure and doesn't claim the rest was saved", async () => {
    const { post } = fakePost([ok(), { status: 503, json: { error: "unavailable" } }]);
    const result = await saveAnswers(
      post,
      view(["a", null, null, "d", ""]),
      { 1: "b", 2: "c" },
      {},
      "i1",
    );
    expect(result).toEqual({
      interviewId: "i1",
      saved: { 1: "b" },
      problem: "Northstar couldn't do this right now. Try again in a minute.",
    });
  });

  it("never sends an answer saved earlier on the page", async () => {
    const { post, sent } = fakePost([ok()]);
    await saveAnswers(
      post,
      view(["a", null, "c", "d", ""]),
      { 1: "changed", 2: "x" },
      { 2: "c" },
      "i1",
    );
    expect(sent.map((s) => s.body)).toEqual([
      { interviewId: "i1", position: 1, answer: "changed" },
    ]);
  });
});

describe("sendFollowUps", () => {
  it("sends each follow-up, an empty one included", async () => {
    const { post, sent } = fakePost([ok(), ok()]);
    const followUps = [
      { position: 5, question: "How many?" },
      { position: 6, question: "How long?" },
    ];
    expect(await sendFollowUps(post, "i1", followUps, { 5: "twelve" })).toEqual({
      problem: null,
      expired: false,
    });
    expect(sent.map((s) => s.body)).toEqual([
      { interviewId: "i1", position: 5, answer: "twelve" },
      { interviewId: "i1", position: 6, answer: "" },
    ]);
  });

  it("says when the server forgot the questions, so the page goes back to drafting", async () => {
    const { post } = fakePost([{ status: 409, json: { error: "expired" } }]);
    expect(await sendFollowUps(post, "i1", [{ position: 5, question: "How many?" }], {})).toEqual({
      problem: "That draft is no longer waiting. Your answers are saved. Draft again.",
      expired: true,
    });
  });
});

describe("requestDraft", () => {
  it("words a thrown-away draft and a refusal", async () => {
    const { post } = fakePost([
      ok({ kind: "rejected", reason: "refused", parts: [] }),
      { status: 503, json: { error: "paused" } },
    ]);
    expect([await requestDraft(post, "i1"), await requestDraft(post, "i1")]).toEqual([
      { kind: "problem", lines: ["The AI helper didn't write this story. Draft again, or skip."] },
      {
        kind: "problem",
        lines: [
          "Writing stories is paused right now. You can turn it back on from the Status page.",
        ],
      },
    ]);
  });
});

describe("keepStory and skipLine", () => {
  it("sends only the ids to keep a story, and finishes the line", async () => {
    const { post, sent } = fakePost([ok({ status: "saved", careerDnaLater: true })]);
    expect(await keepStory(post, "i1", "d1")).toEqual({
      done: true,
      lines: [
        "Saved to your stories. Here is the next line.",
        "Your Career DNA will update next time.",
      ],
    });
    expect(sent).toEqual([{ path: "approve", body: { interviewId: "i1", draftId: "d1" } }]);
  });

  it("moves on when the line was already finished, and stays on an expired draft", async () => {
    const { post } = fakePost([
      { status: 409, json: { error: "closed" } },
      { status: 409, json: { error: "expired" } },
      ok({ status: "skipped" }),
    ]);
    expect([
      (await keepStory(post, "i1", "d1")).done,
      (await keepStory(post, "i1", "d1")).done,
      await skipLine(post, "i1"),
    ]).toEqual([
      true,
      false,
      { done: true, lines: ["Skipped. Your answers are kept. Here is the next line."] },
    ]);
  });
});

describe("a line finished in another tab", () => {
  it("is reported as closed by saving and drafting, so the page moves on", async () => {
    const closed = { status: 409, json: { error: "closed" } };
    const { post } = fakePost([closed, closed]);
    const saved = await saveAnswers(post, view(["a", null, "c", "d", ""]), { 1: "b" }, {}, "i1");
    expect([saved.closed, await requestDraft(post, "i1")]).toEqual([
      true,
      { kind: "closed", lines: ["This story is already saved or skipped. Here is the next line."] },
    ]);
  });
});
