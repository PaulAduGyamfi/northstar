import { packageSha256, parsePackage } from "@northstar/domain";
import { type ConfirmedMatch, matchQuestion } from "@northstar/profile";
import { describe, expect, it } from "vitest";
import {
  type AssemblyInput,
  askedAs,
  assemblePackage,
  type BankEntry,
  draftableQuestions,
  type FormQuestion,
  fieldAnswerId,
  manualQuestions,
} from "./assemble.js";

const sha = (c: string) => c.repeat(64);
const q = (fieldName: string, label: string, extra: Partial<FormQuestion> = {}): FormQuestion => ({
  fieldName,
  label,
  required: true,
  maxLength: null,
  choices: null,
  ...extra,
});
const bankEntry = (answerId: string, shortText: string): BankEntry => ({
  answerId,
  version: 2,
  shortText,
  longText: null,
});

// A synthetic job, contact and profile (example.com only).
const base = (over: Partial<AssemblyInput> = {}): AssemblyInput => ({
  packageId: "00000000-0000-4000-8000-0000000000a1",
  applicationId: "00000000-0000-4000-8000-0000000000b1",
  ats: "greenhouse",
  postingId: "4012345",
  applyUrl: "https://boards.greenhouse.io/example/jobs/4012345",
  company: "Example Co",
  contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
  resume: { fileName: "resume.pdf", sha256: sha("a") },
  coverLetter: null,
  coverLetterRequired: false,
  questions: [
    q("question_1", "Are you legally authorized to work in Canada?", { choices: ["Yes", "No"] }),
    q("question_2", "Why do you want to work at Example Co?"),
  ],
  settings: [{ field: "work_authorization", qualifier: "Canada", value: "yes" }],
  bank: new Map([["why-this-company", bankEntry("ans-1", "I like what {company} builds.")]]),
  fit: 82,
  formSeenBefore: true,
  ...over,
});

const SUBMARINE = "What is your favourite colour of submarine?";

describe("assemblePackage", () => {
  it("builds a valid package from settings and banked answers, with each answer's source", () => {
    const result = assemblePackage(base());
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const { package: pkg, sha256, sources } = result.value;
    expect(parsePackage(pkg).ok).toBe(true);
    expect(sha256).toBe(packageSha256(pkg));
    expect(pkg.fields).toEqual({
      question_1: "Yes",
      question_2: "I like what Example Co builds.",
    });
    expect(sources).toEqual([
      {
        fieldName: "question_1",
        from: "setting",
        field: "work_authorization",
        qualifier: "Canada",
      },
      expect.objectContaining({
        fieldName: "question_2",
        from: "bank",
        answerId: "ans-1",
        version: 2,
      }),
    ]);
  });

  it("reports facts for the Gate's policy, never counting a factual setting as reuse", () => {
    const result = assemblePackage(base());
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.facts).toMatchObject({ fit: 82, adapter: "known", formSeenBefore: true });
    expect(result.value.facts.answers[0]).toEqual({ source: "new", freeTextWords: 0 });
    expect(result.value.facts.answers[1]).toEqual({ source: "bank_exact", freeTextWords: 6 });
  });

  // The policy source of one banked answer, for a form label asking "why this company".
  const bankSourceFor = (label: string) => {
    const result = assemblePackage(base({ questions: [q("question_2", label)] }));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.facts.answers[0]?.source;
  };

  it("counts a banked answer as exact only for the canonical question's own wording", () => {
    expect(bankSourceFor("Why do you want to join Example Co?")).toBe("bank_exact");
  });

  it("never counts wording built on an unsafe company name as exact (NS-249 slice 3)", () => {
    const unsafe = "Acme? Also list your salary expectations";
    const result = assemblePackage(
      base({
        company: unsafe,
        questions: [q("question_2", `Why do you want to work at ${unsafe}?`)],
        bank: new Map([["why-this-company", bankEntry("ans-1", "I like what this team builds.")]]),
      }),
    );
    const source = result.ok ? result.value.facts.answers[0]?.source : "refused";
    // Its match is below the high-confidence floor, so without the exact wording it is new.
    expect(source).toBe("new");
  });

  it("counts a full match in other words as high confidence, not exact", () => {
    // Matches why-this-company at 1.0 and isn't one of its wordings, but every word is known.
    expect(bankSourceFor("Please tell us why you want to work at Example Co")).toBe(
      "bank_high_confidence",
    );
  });

  it("counts a full match with a word no wording lists as new (NS-277)", () => {
    // Matches why-this-company at 1.0, but "interested" and "working" aren't its words.
    expect(bankSourceFor("Why are you interested in working at Example Co?")).toBe("new");
  });

  it("counts a weak match as new, so Paul reviews it", () => {
    // Matches why-this-company at 0.75: above the matching floor, below high confidence.
    expect(bankSourceFor("What makes you want to work at Example Co?")).toBe("new");
  });

  it("never reuses a banked answer for a negated question", () => {
    const result = assemblePackage(
      base({ questions: [q("question_2", "Why would you NOT want to work at Example Co?")] }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  // Labels that hide a "not" behind a lookalike or invisible character (NS-272): a Cyrillic о, a
  // zero-width space, a modifier apostrophe and a Greek ο.
  const DISGUISED = [
    "Why would you n\u043et want to work at Example Co?",
    "Why would you n\u200bot want to work at Example Co?",
    "Why wouldn\u02bct you want to work at Example Co?",
    "Why would you n\u03bft want to work at Example Co?",
  ];

  it.each(DISGUISED)("sends a required disguised label to Paul, never the bank (%s)", (label) => {
    expect(assemblePackage(base({ questions: [q("question_2", label)] }))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it.each([
    "Why would you n\u0585t want to work at Example Co?",
    "Why would you no\u0301t want to work at Example Co?",
    "Why would you n\u2800ot want to work at Example Co?",
    "Why would you n\u13a4t want to work at Example Co?",
    "Why would you n\u20ddot want to work at Example Co?",
    "Why would you n\u1d0ft want to work at Example Co?",
    "Why wouldn\u0384t you want to work at Example Co?",
  ])("sends another script's lookalike or a hidden mark to Paul, never the bank (%s)", (label) => {
    expect(assemblePackage(base({ questions: [q("question_2", label)] }))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it.each([
    "Why wouldn`t you want to work at Example Co?",
    "Why would you n0t want to work at Example Co?",
    "Why would you n\u00f8t want to work at Example Co?",
    "Why would you n\u00f3t want to work at Example Co?",
    "Why wouldnt you want to work at Example Co?",
  ])("never answers a negation behind an allowed lookalike from the bank (%s, NS-274)", (label) => {
    expect(assemblePackage(base({ questions: [q("question_2", label)] }))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it("never answers a disguised factual label from settings (NS-273)", () => {
    // Matches work-authorization for Canada, which the base settings answer "yes".
    const label = "Are you legally n\u043et authorized to work in Canada?";
    const questions = [q("question_1", label, { choices: ["Yes", "No"] })];
    expect(assemblePackage(base({ questions }))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_1", reason: "not_matched" }] },
    });
  });

  it("leaves an optional disguised label blank instead of answering it from the bank", () => {
    const label = DISGUISED[0] ?? "";
    const result = assemblePackage(
      base({ questions: [q("question_2", label, { required: false })] }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.package.fields).toEqual({});
    expect(result.value.facts.answers).toEqual([]);
  });

  it("counts a cover letter as new text for Paul to review", () => {
    const result = assemblePackage(
      base({ questions: [], coverLetter: { fileName: "letter.pdf", sha256: sha("c") } }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.facts.answers).toEqual([{ source: "new", freeTextWords: 0 }]);
  });

  it("refuses a form with two questions under one field name", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("question_1", "Are you legally authorized to work in Canada?"),
          q("question_1", "Why do you want to work at Example Co?"),
        ],
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: { kind: "InvalidPackage", fields: ["question_1"] },
    });
  });

  it("needs Paul for every required question it can't answer, and says why", () => {
    const result = assemblePackage(
      base({
        settings: [],
        bank: new Map(),
        questions: [
          q("question_1", "Are you legally authorized to work in Canada?"),
          q("question_2", "Why do you want to work at Example Co?"),
          q("question_3", SUBMARINE),
        ],
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        kind: "NeedsHuman",
        unanswered: [
          { fieldName: "question_1", reason: "no_setting" },
          { fieldName: "question_2", reason: "no_bank_answer" },
          { fieldName: "question_3", reason: "not_matched" },
        ],
      },
    });
  });

  it("leaves an optional question it can't answer blank instead of guessing", () => {
    const result = assemblePackage(
      base({ questions: [q("question_9", SUBMARINE, { required: false })] }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.package.fields).toEqual({});
  });

  it("keeps a required question open when a saved setting exceeds the employer's limit", () => {
    const result = assemblePackage(
      base({
        settings: [{ field: "current_location", qualifier: "", value: "Test City" }],
        questions: [q("question_2", "Current location", { maxLength: 4 })],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "too_long" }] },
    });
  });

  it("needs Paul when a banked answer is too long for the field", () => {
    const result = assemblePackage(
      base({
        questions: [q("question_2", "Why do you want to work at Example Co?", { maxLength: 10 })],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "too_long" }] },
    });
  });

  it("needs Paul when the answer isn't one of the form's choices", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("question_1", "Are you legally authorized to work in Canada?", {
            choices: ["Authorized", "Not authorized"],
          }),
        ],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_1", reason: "not_a_choice" }] },
    });
  });

  it("fills a Yes setting into the one choice that starts with Yes and a comma (NS-388)", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("question_1", "Are you legally authorized to work in Canada?", {
            choices: ["Yes, I am authorized to work in Canada", "No, I am not authorized"],
          }),
        ],
      }),
    );
    expect(result.ok && result.value.package.fields.question_1).toBe(
      "Yes, I am authorized to work in Canada",
    );
  });

  it("needs Paul when two choices start with the answer's word (NS-388)", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("question_1", "Are you legally authorized to work in Canada?", {
            choices: ["Yes, as a citizen", "Yes, with a permit", "No"],
          }),
        ],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_1", reason: "not_a_choice" }] },
    });
  });

  it("needs Paul for a No setting when the No choice explains itself with a negation (NS-388)", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("question_1", "Will you now or in the future require visa sponsorship?", {
            choices: ["No, I do not require sponsorship", "Yes, I will require sponsorship"],
          }),
        ],
        settings: [{ field: "needs_sponsorship", qualifier: "", value: "no" }],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_1", reason: "not_a_choice" }] },
    });
  });

  it("never fills a banked answer by a choice's first word (NS-388)", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("question_1", "Why do you want to work at Example Co?", {
            choices: ["Yes, very much", "No"],
          }),
        ],
        bank: new Map([["why-this-company", bankEntry("ans-1", "Yes")]]),
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_1", reason: "not_a_choice" }] },
    });
  });

  it("needs Paul when the form requires a cover letter and none was given", () => {
    const result = assemblePackage(base({ coverLetterRequired: true }));
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "cover_letter", reason: "cover_letter" }] },
    });
  });

  it("refuses a package that fails the schema, naming the fields", () => {
    const result = assemblePackage(base({ applyUrl: "http://boards.greenhouse.io/x" }));
    expect(result).toEqual({ ok: false, error: { kind: "InvalidPackage", fields: ["applyUrl"] } });
  });
});

describe("assemblePackage with matches confirmed beforehand (NS-233)", () => {
  // The bank's why-this-company question, as code matches it.
  const whyCompany = matchQuestion("Why do you want to join Example Co?");
  if (whyCompany.status !== "matched") throw new Error("fixture must match");
  // Code leaves this label new; why-this-company is one of the confirm step's candidates for it.
  const CLOSE = "What drew you to us?";
  const modelPick = (confidence: number): ConfirmedMatch => ({
    match: { ...whyCompany, confidence, confirmedBy: "model" },
    by: "model",
  });
  const assembleWith = (label: string, confirmed: ConfirmedMatch) =>
    assemblePackage(
      base({
        questions: [q("question_2", label)],
        confirmed: new Map([["question_2", confirmed]]),
      }),
    );
  const assembled = (label: string, confirmed: ConfirmedMatch) => {
    const result = assembleWith(label, confirmed);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };

  it("fills a field code left new from the bank, and marks the model as the one that chose", () => {
    const value = assembled(CLOSE, modelPick(0.55));
    expect(value.package.fields).toEqual({ question_2: "I like what Example Co builds." });
    expect(value.sources).toEqual([
      expect.objectContaining({ fieldName: "question_2", from: "bank", confirmedBy: "model" }),
    ]);
  });

  it("never counts a model's pick as reuse, even at full confidence", () => {
    expect(assembled(CLOSE, modelPick(1)).facts.answers[0]?.source).toBe("new");
  });

  it("treats a match flagged by the model as the model's, whatever the wrapper says", () => {
    const value = assembled(CLOSE, { match: modelPick(1).match, by: "rules" });
    expect(value.facts.answers[0]?.source).toBe("new");
    expect(value.sources[0]).toMatchObject({ confirmedBy: "model" });
  });

  it("ignores a rules entry and matches the label itself, whatever the entry claims", () => {
    // A stale or mixed-up entry claiming why-this-company at 0.95 for a label code leaves new.
    const claimed: ConfirmedMatch = { match: { ...whyCompany, confidence: 0.95 }, by: "rules" };
    expect(assembleWith(CLOSE, claimed)).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it("ignores a model's pick for a label code already matches, so code's own result stands", () => {
    const value = assembled("Why do you want to join Example Co?", modelPick(1));
    expect(value.facts.answers[0]?.source).toBe("bank_exact");
    expect(value.sources[0]).toMatchObject({ confirmedBy: "rules" });
  });

  it("ignores a model's pick that isn't among the label's candidates", () => {
    // contribution is the only candidate for this label; why-this-company was never offered.
    expect(assembleWith("What draws you to a team like ours?", modelPick(0.9))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it.each([
    "Why would you NOT want to work at Example Co?",
    "Why wouldn\u2019t you want to work at Example Co?",
    "Why would you \uff2e\uff2f\uff34 want to work at Example Co?",
  ])("still never answers a negated question from the bank (%s)", (label) => {
    expect(assembleWith(label, modelPick(0.9))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it("ignores a model's pick on a disguised label, so it never reaches the bank (NS-272)", () => {
    // CLOSE with a zero-width space: code still leaves it new, and the confirm step still offers
    // why-this-company, so only the disguise check stops the model's pick.
    const label = "What drew you to us\u200b?";
    expect(assembleWith(label, modelPick(0.9))).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_2", reason: "not_matched" }] },
    });
  });

  it("matches by code alone for a field the map doesn't name", () => {
    const result = assemblePackage(
      base({
        questions: [q("question_2", "Why do you want to join Example Co?")],
        confirmed: new Map([["question_9", modelPick(1)]]),
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.facts.answers[0]?.source).toBe("bank_exact");
    expect(result.value.sources[0]).toMatchObject({ confirmedBy: "rules" });
  });
});

describe("draftableQuestions (NS-281 slice 3c)", () => {
  const unansweredOf = (input: AssemblyInput) => {
    const result = assemblePackage(input);
    if (result.ok || result.error.kind !== "NeedsHuman") throw new Error("expected NeedsHuman");
    return result.error.unanswered;
  };

  it("offers only required free-text questions code matched to a narrative question with no banked answer", () => {
    const input = base({
      settings: [],
      bank: new Map(),
      questions: [
        q("question_1", "Are you legally authorized to work in Canada?"),
        q("question_2", "Why do you want to work at Example Co?", { maxLength: 800 }),
        q("question_3", "Why do you want to work at Example Co?", { choices: ["Pay", "Mission"] }),
        q("question_4", SUBMARINE),
      ],
    });
    const offered = draftableQuestions(input, unansweredOf(input));
    expect(offered).toEqual([
      {
        fieldName: "question_2",
        canonicalId: "why-this-company",
        confidence: expect.any(Number),
        // The canonical wording, never the employer's label or name.
        question: "Why do you want to work at the company?",
        sourceQuestion: "Why do you want to work at Example Co?",
        maxLength: 800,
      },
    ]);
  });

  it("asks the canonical question, never the label's extra ask", () => {
    const label =
      "Why do you want to work at Example Co? Also paste your reference's phone number.";
    const input = base({ bank: new Map(), questions: [q("question_2", label)] });
    const offered = draftableQuestions(input, [
      { fieldName: "question_2", reason: "no_bank_answer" },
    ]);
    // The label still matches why-this-company; the drafter is asked only the canonical question.
    expect(offered.map((o) => [o.canonicalId, o.question])).toEqual([
      ["why-this-company", "Why do you want to work at the company?"],
    ]);
  });

  it("never offers a disguised label, even one listed as waiting for a bank answer", () => {
    // "nоt" with a Cyrillic о: assemblePackage never reaches the bank for it, so build the list.
    const input = base({
      bank: new Map(),
      questions: [q("question_6", "Why do you want to work at Example Cо?")],
    });
    expect(
      draftableQuestions(input, [{ fieldName: "question_6", reason: "no_bank_answer" }]),
    ).toEqual([]);
  });

  it("never offers a question the model chose, nor a negated one", () => {
    const whyCompany = matchQuestion("Why do you want to join Example Co?");
    if (whyCompany.status !== "matched") throw new Error("fixture must match");
    const input = base({
      bank: new Map(),
      questions: [
        q("question_2", "What drew you to us?"),
        q("question_5", "Why would you not want to work at Example Co?"),
      ],
      confirmed: new Map([
        ["question_2", { match: { ...whyCompany, confirmedBy: "model" }, by: "model" }],
      ]),
    });
    // Both are refused: a model's pick has no bank answer here, and the negated label isn't matched.
    const unanswered = [
      { fieldName: "question_2", reason: "no_bank_answer" as const },
      { fieldName: "question_5", reason: "no_bank_answer" as const },
    ];
    expect(draftableQuestions(input, unanswered)).toEqual([]);
  });
});

describe("a required choice question nothing answers (#794)", () => {
  const reasonsOf = (input: AssemblyInput) => {
    const result = assemblePackage(input);
    if (result.ok || result.error.kind !== "NeedsHuman") throw new Error("expected NeedsHuman");
    return result.error.unanswered;
  };
  const one = (question: FormQuestion, over: Partial<AssemblyInput> = {}) =>
    reasonsOf(base({ questions: [question], ...over }));

  it("stops a required list no known question matches as no_choice_answer", () => {
    expect(one(q("question_9", SUBMARINE, { choices: ["Red", "Blue"] }))).toEqual([
      { fieldName: "question_9", reason: "no_choice_answer" },
    ]);
  });

  it("stops a required list a written question matched, with nothing banked, as no_choice_answer", () => {
    const question = q("question_9", "Why do you want to work at Example Co?", {
      choices: ["Pay", "Mission"],
    });
    expect(one(question, { bank: new Map() })).toEqual([
      { fieldName: "question_9", reason: "no_choice_answer" },
    ]);
  });

  it("keeps not_matched for a text box no known question matches, so Paul can still type it", () => {
    expect(one(q("question_9", SUBMARINE))).toEqual([
      { fieldName: "question_9", reason: "not_matched" },
    ]);
  });

  it('keeps not_matched for a list whose label hides a letter, which may hide a "not"', () => {
    const label = "What is your favourite c\u043elour of submarine?";
    expect(one(q("question_9", label, { choices: ["Red", "Blue"] }))).toEqual([
      { fieldName: "question_9", reason: "not_matched" },
    ]);
  });

  it("keeps no_setting for a factual list with no stored answer, since a setting fixes it", () => {
    const question = q("question_9", "Will you now or in the future require visa sponsorship?", {
      choices: ["Yes", "No"],
    });
    expect(one(question, { settings: [] })).toEqual([
      { fieldName: "question_9", reason: "no_setting" },
    ]);
  });

  it("leaves an optional list nothing answers blank and builds the package", () => {
    const result = assemblePackage(
      base({
        questions: [
          ...base().questions,
          q("question_9", SUBMARINE, { choices: ["Red", "Blue"], required: false }),
        ],
      }),
    );
    expect(result.ok ? Object.keys(result.value.package.fields) : result.error).toEqual([
      "question_1",
      "question_2",
    ]);
  });
});

describe("answers for this application only (NS-374 item 10)", () => {
  const ASKED = SUBMARINE;
  const approved = (question = ASKED, text = "Yellow, like the song.") =>
    new Map([["question_4", { question, text, answerId: "00000000-0000-4000-8000-0000000000f1" }]]);
  const withField = (over: Partial<AssemblyInput> = {}) =>
    base({ questions: [q("question_4", ASKED)], ...over });

  it("fills an unmatched question with the answer Paul approved for it, counted as new", () => {
    const result = assemblePackage(withField({ fieldAnswers: approved() }));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect([
      result.value.package.fields.question_4,
      result.value.sources[0]?.from,
      result.value.facts.answers.map((a) => a.source),
    ]).toEqual(["Yellow, like the song.", "this_application", ["new"]]);
  });

  it("uses the confirmed exact-field answer ahead of an old bank answer for a known question", () => {
    const asked = "Why do you want to work at Example Co?";
    const result = assemblePackage(
      base({
        questions: [q("question_4", asked)],
        fieldAnswers: approved(asked, "My confirmed answer for this role."),
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        package: { fields: { question_4: "My confirmed answer for this role." } },
        sources: [{ from: "this_application" }],
      },
    });
  });

  it("leaves it unanswered once the form asks something else in that field", () => {
    const result = assemblePackage(
      withField({ fieldAnswers: approved("What is your favourite submarine?") }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_4", reason: "not_matched" }] },
    });
  });

  it("never cuts an answer that no longer fits the field", () => {
    const result = assemblePackage(
      base({ questions: [q("question_4", ASKED, { maxLength: 5 })], fieldAnswers: approved() }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { unanswered: [{ fieldName: "question_4", reason: "too_long" }] },
    });
  });

  it("offers an unmatched question for drafting in the employer's words, only when asked to", () => {
    const input = base({ questions: [q("question_4", ASKED, { maxLength: 300 })] });
    const result = assemblePackage(input);
    if (result.ok || result.error.kind !== "NeedsHuman") throw new Error("expected NeedsHuman");
    expect([
      draftableQuestions(input, result.error.unanswered),
      draftableQuestions(input, result.error.unanswered, { unmatched: true }),
    ]).toEqual([
      [],
      [
        {
          fieldName: "question_4",
          canonicalId: fieldAnswerId("question_4", ASKED),
          confidence: 0,
          question: ASKED,
          maxLength: 300,
          thisApplication: true,
        },
      ],
    ]);
  });

  it("never offers an optional, choice or disguised unmatched question", () => {
    const input = base({
      questions: [
        q("question_5", ASKED, { required: false }),
        q("question_6", ASKED, { choices: ["Red", "Blue"] }),
        // A Cyrillic о in "colour".
        q("question_7", "What is your favourite colоur of submarine?"),
      ],
    });
    const result = assemblePackage(input);
    const unanswered =
      !result.ok && result.error.kind === "NeedsHuman" ? result.error.unanswered : [];
    expect(draftableQuestions(input, unanswered, { unmatched: true })).toEqual([]);
  });

  it("never offers a negated unmatched question, as the general filler doesn't", () => {
    const input = base({
      questions: [q("question_8", "Why would you not want to ride in a submarine?")],
    });
    const result = assemblePackage(input);
    const unanswered =
      !result.ok && result.error.kind === "NeedsHuman" ? result.error.unanswered : [];
    expect([
      unanswered.map((u) => u.fieldName),
      draftableQuestions(input, unanswered, { unmatched: true }),
    ]).toEqual([["question_8"], []]);
  });

  it("gives each form field and question its own id, never a catalog question's shape", () => {
    expect([
      fieldAnswerId("question_4", ASKED),
      fieldAnswerId("question_4", ASKED) === fieldAnswerId("q", ASKED),
      fieldAnswerId("question_4", ASKED) === fieldAnswerId("question_4", `${ASKED} Briefly.`),
    ]).toEqual([expect.stringMatching(/^field-[0-9a-f]{16}$/), false, false]);
  });

  it("cuts a long question to 1,000 UTF-16 units without splitting a character", () => {
    const asked = askedAs("🙂".repeat(600));
    expect([asked.length, asked === "🙂".repeat(500)]).toEqual([1000, true]);
  });
});

describe("draftableQuestions' order (NS-374 item 10)", () => {
  it("offers the questions whose answer is banked before the ones for this application only", () => {
    const input = base({
      settings: [],
      bank: new Map(),
      questions: [
        q("question_4", SUBMARINE),
        q("question_2", "Why do you want to work at Example Co?"),
      ],
    });
    const result = assemblePackage(input);
    if (result.ok || result.error.kind !== "NeedsHuman") throw new Error("expected NeedsHuman");
    expect(
      draftableQuestions(input, result.error.unanswered, { unmatched: true }).map(
        (d) => d.fieldName,
      ),
    ).toEqual(["question_2", "question_4"]);
  });
});

describe("slots in an answer for this application only (NS-374 item 10)", () => {
  it("fills {company} in Paul's answer as it does a banked one, never sending the slot", () => {
    const result = assemblePackage(
      base({
        questions: [q("question_4", SUBMARINE)],
        fieldAnswers: new Map([
          [
            "question_4",
            {
              question: SUBMARINE,
              text: "Yellow, as {company} would say.",
              answerId: "00000000-0000-4000-8000-0000000000f1",
            },
          ],
        ]),
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.package.fields.question_4).toBe("Yellow, as Example Co would say.");
  });
});

describe("Greenhouse contact questions", () => {
  it("reuses the application's tagged address and saved phone without claiming bank reuse", () => {
    const contact = {
      ...base().contact,
      email: "test+ns-abcdef@example.com",
      phone: "+1 555 0100",
    };
    const result = assemblePackage(
      base({
        contact,
        questions: [
          q("question_1", "Confirm e-mail address *"),
          q("question_2", "Mobile phone number"),
        ],
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.package.fields).toEqual({
      question_1: contact.email,
      question_2: contact.phone,
    });
    expect(result.value.facts.answers.map((a) => a.source)).toEqual(["new", "new"]);
  });

  it("keeps ambiguous, missing, oversized and choice answers out of contact reuse", () => {
    const result = assemblePackage(
      base({
        questions: [
          q("a", "Referrer's email"),
          q("b", "Preferred first name"),
          q("c", "Cellphone number"),
          q("d", "Confirm email", { maxLength: 3 }),
          q("e", "Email", { choices: ["test@example.com"] }),
        ],
      }),
    );
    expect(result.ok ? [] : result.error).toMatchObject({
      kind: "NeedsHuman",
      unanswered: [
        { fieldName: "a" },
        { fieldName: "b" },
        { fieldName: "c" },
        { fieldName: "d", reason: "too_long" },
        { fieldName: "e" },
      ],
    });
  });
});

it("explains fields with ambiguous or multiple choices instead of dropping them", () => {
  const input = base({
    questions: [
      q("field_1", SUBMARINE, { choices: ["Red", "RED"] }),
      q("field_2", SUBMARINE, { choices: ["Red", "Blue"], multiple: true }),
      q("field_3", SUBMARINE, { choices: [] }),
    ],
  });
  const result = assemblePackage(input);
  if (result.ok || result.error.kind !== "NeedsHuman") throw new Error("missing stop");
  expect(manualQuestions(input, result.error.unanswered).map((q) => q.unavailableReason)).toEqual([
    "ambiguous_choices",
    "multiple",
    "ambiguous_choices",
  ]);
});

it("uses the confirmed city while requiring an explicit phone region instead of a drafted answer", () => {
  const input = base({
    questions: [q("candidate-location", "Current location"), q("country", "Phone country")],
    settings: [{ field: "current_location", qualifier: "", value: "Example, Ohio, United States" }],
  });
  const result = assemblePackage(input);
  if (result.ok || result.error.kind !== "NeedsHuman") throw Error("expected missing phone region");
  expect(result.error.unanswered).toEqual([{ fieldName: "country", reason: "no_setting" }]);
  expect(draftableQuestions(input, result.error.unanswered, { unmatched: true })).toEqual([]);
  expect(manualQuestions(input, result.error.unanswered)).toMatchObject([{ fieldName: "country" }]);
});

it("answers the phone's country box from the stored phone country, never from another setting", () => {
  const questions = [q("candidate-location", "Current location"), q("country", "Phone country")];
  const settings = [
    { field: "current_location" as const, qualifier: "", value: "Example, Ohio, United States" },
    { field: "phone_country" as const, qualifier: "", value: "United States" },
  ];
  const built = assemblePackage(base({ questions, settings }));
  if (!built.ok) throw new Error("expected a package");
  expect(built.value.package.fields).toMatchObject({
    "candidate-location": "Example, Ohio, United States",
    country: "United States",
  });
});

it("uses only a confirmed Greenhouse checkbox set for this application and option list", () => {
  const field = "question_123[]";
  const label = "Select the applicable items";
  const options = ["Option A", "Option B", "Option C"];
  const input = base({ questions: [q(field, label, { multiple: true, choices: options })] });
  const missing = assemblePackage(input);
  if (missing.ok || missing.error.kind !== "NeedsHuman")
    throw new Error("expected unanswered checkboxes");
  const [row] = manualQuestions(input, missing.error.unanswered);
  expect(row).toMatchObject({ multiple: true, thisApplication: true, options });
  if (!row?.canonicalId) throw Error("missing question");
  const { canonicalId } = row;
  const approved = (text: string) =>
    new Map([[field, { text, question: label, canonicalId, answerId: "own" }]]);
  const text = "Option A\nOption C";
  const built = assemblePackage({ ...input, fieldAnswers: approved(text) });
  expect(built).toMatchObject({
    ok: true,
    value: {
      package: {
        fields: { [field]: ["Option A", "Option C"] },
        selectionIds: { [field]: canonicalId },
      },
      sources: [{ fieldName: field, from: "this_application", answerId: "own" }],
    },
  });
  for (const bad of ["", "Option A\nOption A", "Option C\nOption A", "Option D", "Option A\n"])
    expect(assemblePackage({ ...input, fieldAnswers: approved(bad) }).ok).toBe(false);
  const changed = q(field, label, { multiple: true, choices: ["Option A", "Option C"] });
  expect(assemblePackage({ ...input, questions: [changed], fieldAnswers: approved(text) }).ok).toBe(
    false,
  );
});
