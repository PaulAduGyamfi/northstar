import { PROFILE_SETTING_FIELDS, QUALIFIED_SETTING_FIELDS } from "@northstar/db";
import { describe, expect, it } from "vitest";
import {
  answerFactual,
  parseQualifier,
  parseSettingValue,
  QUALIFIED_FIELDS,
  type Setting,
} from "./factual.js";
import { FACTUAL_FIELDS } from "./question-canon.js";

// Factual answers from profile settings (NS-141, ANS-001). Synthetic settings only.

const s = (field: string, value: string, qualifier = ""): Setting => ({ field, qualifier, value });

describe("the settings fields", () => {
  it("are the same in packages/db as the question canon's factual fields", () => {
    expect([...PROFILE_SETTING_FIELDS]).toEqual([...FACTUAL_FIELDS]);
  });

  it("are keyed by a qualifier for the same fields in packages/db and here", () => {
    expect([...QUALIFIED_SETTING_FIELDS].sort()).toEqual([...QUALIFIED_FIELDS].sort());
  });
});

describe("parseSettingValue", () => {
  it("normalizes yes/no, years, arrangements, dates and https URLs", () => {
    expect([
      parseSettingValue("needs_sponsorship", "Y"),
      parseSettingValue("years_of_experience", "05"),
      parseSettingValue("work_arrangement", "On-site"),
      parseSettingValue("earliest_start_date", "2027-01-15"),
      parseSettingValue("linkedin_url", "https://www.example.com/in/test"),
    ]).toEqual([
      { ok: true, value: "yes" },
      { ok: true, value: "5" },
      { ok: true, value: "onsite" },
      { ok: true, value: "2027-01-15" },
      { ok: true, value: "https://www.example.com/in/test" },
    ]);
  });

  it("refuses a non-https URL, a negative number, a bad date and a non-yes/no", () => {
    expect([
      parseSettingValue("portfolio_url", "http://example.com"),
      parseSettingValue("portfolio_url", "https://user:pw@example.com"),
      parseSettingValue("years_of_experience", "-3"),
      parseSettingValue("years_of_experience", "5+"),
      parseSettingValue("earliest_start_date", "2027-02-30"),
      parseSettingValue("willing_to_relocate", "maybe"),
      parseSettingValue("work_arrangement", "sometimes"),
      parseSettingValue("notice_period", "two\nweeks"),
    ]).toEqual([
      { ok: false, error: "not_https_url" },
      { ok: false, error: "not_https_url" },
      { ok: false, error: "not_whole_years" },
      { ok: false, error: "not_whole_years" },
      { ok: false, error: "not_iso_date" },
      { ok: false, error: "not_yes_no" },
      { ok: false, error: "not_arrangement" },
      { ok: false, error: "bad_text" },
    ]);
  });
});

describe("parseQualifier and text values", () => {
  it("refuse control characters", () => {
    expect([
      parseSettingValue("notice_period", "2 weeks\u001b[2J"),
      parseQualifier("Go\u0007"),
    ]).toEqual([{ ok: false, error: "bad_text" }, null]);
  });
});

describe("answerFactual", () => {
  const settings = [
    s("work_authorization", "yes", "Canada"),
    s("years_of_experience", "6", "Go"),
    s("years_of_experience", "3", "Rust"),
    s("notice_period", "2 weeks"),
    s("work_arrangement", "hybrid"),
  ];

  it.each([
    "Will you now or in the future require visa sponsorship to work in the United States?",
    "Do you now or in the future require visa sponsorship to continue working in the United States?",
    "Will you now or in the future require sponsorship to legally work in the U.S.?",
    "Do you now or will you in the future require work sponsorship to work full-time in the U.S.?",
  ])("reuses both US sponsorship periods and refuses an old general answer for %s", (question) => {
    const now = s("needs_sponsorship_now", "no", "United States");
    const setting = s("needs_sponsorship_future", "no", "United States");
    expect(answerFactual(question, [s("needs_sponsorship", "no")]).status).toBe("unanswered");
    expect(answerFactual(question, [now, setting])).toMatchObject({
      status: "answered",
      answer: "No",
      setting,
    });
  });

  it.each(["Github Profile", "Link to your GitHub or other portfolio of past work"])(
    "reuses the portfolio setting for %s",
    (question) => {
      const setting = s("portfolio_url", "https://github.com/example");
      expect(answerFactual(question, [setting])).toMatchObject({
        status: "answered",
        answer: "https://github.com/example",
        setting,
      });
    },
  );

  it("reuses the referral source setting for a company-named wording", () => {
    const setting = s("referral_source", "Job board");
    expect(answerFactual("How did you hear about Acme?", [setting])).toMatchObject({
      status: "answered",
      answer: "Job board",
      setting,
    });
  });

  it("answers authorization for the stored country with Yes", () => {
    const a = answerFactual("Are you legally authorized to work in Canada?", settings);
    expect(a).toEqual({
      status: "answered",
      answer: "Yes",
      canonical: {
        id: "work-authorization",
        text: "Are you legally authorized to work in {country}?",
      },
      setting: s("work_authorization", "yes", "Canada"),
      confidence: a.status === "answered" ? a.confidence : -1,
      needsReview: true,
    });
  });

  it("does not answer authorization for a country with no stored value", () => {
    const a = answerFactual("Are you legally authorized to work in Germany?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("answers years with a skill's stored number", () => {
    const a = answerFactual("How many years of experience do you have with Go?", settings);
    expect(a.status === "answered" && a.answer).toBe("6");
  });

  it("never defaults years for a skill with no value", () => {
    const a = answerFactual("How many years of experience do you have with Python?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("matches a skill as a whole word only", () => {
    const a = answerFactual("How many years of experience do you have with Golang?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("does not pick one when the question names two stored skills", () => {
    const a = answerFactual("How many years of experience do you have with Go and Rust?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("does not answer authorization for a stored country listed with another", () => {
    const a = answerFactual(
      "Are you legally authorized to work in Canada and the United States?",
      settings,
    );
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("does not answer years for a stored skill listed with an unstored one", () => {
    const a = answerFactual("How many years of experience do you have with Go and Kubernetes?", [
      s("years_of_experience", "6", "Go"),
    ]);
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("answers for a stored qualifier whose own name holds a separator", () => {
    const a = answerFactual("Have you previously been employed by Smith & Jones?", [
      s("previously_employed", "no", "Smith & Jones"),
    ]);
    expect(a.status === "answered" && a.answer).toBe("No");
  });

  it("never gives a number to a yes/no question with an 'or' in it", () => {
    const a = answerFactual("Have you worked with Go for 5 or more years?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("no_qualifier");
  });

  it("calls a yes/no question over a number of years a form mismatch", () => {
    const a = answerFactual("Do you have more than 5 years of experience with Go?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("form_mismatch");
  });

  it("calls a narrative question not factual", () => {
    const a = answerFactual("Tell us about yourself.", settings);
    expect(a).toEqual({ status: "unanswered", reason: "not_factual", canonical: null });
  });

  it("calls a factual field with no setting no_setting", () => {
    const a = answerFactual("What are your salary expectations?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("no_setting");
  });

  it("calls a yes/no question over a text value a form mismatch", () => {
    const a = answerFactual("Are you comfortable working on-site?", settings);
    expect(a.status === "unanswered" && a.reason).toBe("form_mismatch");
  });

  it("answers a choice question with the stored arrangement", () => {
    const a = answerFactual("Do you prefer remote, hybrid or on-site work?", settings);
    expect(a.status === "answered" && a.answer).toBe("Hybrid");
  });

  it("answers a text field with its value", () => {
    const a = answerFactual("What is your notice period?", settings);
    expect(a.status === "answered" && a.answer).toBe("2 weeks");
  });
});

describe("the eligibility questions (NS-397)", () => {
  const ELIGIBILITY = [
    "age_18_or_older",
    "proof_of_age",
    "recent_government_employment",
    "prominent_public_position",
    "government_contract",
    "outside_work",
    "restrictive_covenant",
  ] as const;

  it("take Yes or No and nothing else, with no country, skill or company", () => {
    expect(
      ELIGIBILITY.map((f) => [
        parseSettingValue(f, "Yes"),
        parseSettingValue(f, "n"),
        parseSettingValue(f, "sometimes"),
        QUALIFIED_FIELDS.has(f),
      ]),
    ).toEqual(
      ELIGIBILITY.map(() => [
        { ok: true, value: "yes" },
        { ok: true, value: "no" },
        { ok: false, error: "not_yes_no" },
        false,
      ]),
    );
  });

  it("answer a form's wording from Paul's stored setting", () => {
    const settings = [s("age_18_or_older", "yes"), s("restrictive_covenant", "no")];
    const answers = [
      answerFactual("Are you 18 years of age or older?", settings),
      answerFactual(
        "Are you bound by a non-compete agreement or any other restrictive covenant?",
        settings,
      ),
    ];
    expect(
      answers.map((a) =>
        a.status === "answered" ? [a.answer, a.setting.field, a.needsReview] : a,
      ),
    ).toEqual([
      ["Yes", "age_18_or_older", true],
      ["No", "restrictive_covenant", true],
    ]);
  });

  it("are never defaulted: a question with no stored answer goes to Paul", () => {
    const a = answerFactual("Are you currently involved in any government contract?", []);
    expect(a.status === "unanswered" && a.reason).toBe("no_setting");
  });
});

describe("the eligibility questions in other words (NS-397)", () => {
  // Every field answered "yes", so any wrong match would show up as an answer.
  const settings = [
    "age_18_or_older",
    "proof_of_age",
    "recent_government_employment",
    "prominent_public_position",
    "government_contract",
    "outside_work",
    "restrictive_covenant",
  ].map((field) => s(field, "yes"));
  const fieldOf = (q: string) => {
    const a = answerFactual(q, settings);
    return a.status === "answered" ? a.setting.field : a.reason;
  };

  it("answers the wordings real forms use", () => {
    const cases: [string, string][] = [
      ["Are you 18 years of age or older?", "age_18_or_older"],
      ["If hired, can you provide proof of age?", "proof_of_age"],
      [
        "Have you worked for any government agency in the last 5 years?",
        "recent_government_employment",
      ],
      [
        "Have you, or any of your family members or close associates, held a prominent public position within the last 5 years?",
        "prominent_public_position",
      ],
      ["Are you currently involved in any government contract?", "government_contract"],
      [
        "Do you have any other paid or unpaid work you intend to continue if hired?",
        "outside_work",
      ],
      [
        "Are you bound by a non-compete agreement or any other restrictive covenant?",
        "restrictive_covenant",
      ],
    ];
    expect(cases.map(([q]) => [q, fieldOf(q)])).toEqual(cases);
  });

  it("never answers a question that only looks like one of them", () => {
    const others = [
      "Are you under 18 years of age?",
      "Are you younger than 18 years of age?",
      "Are you at least 21 years of age?",
      "Have you been employed by Example Corp in the last 5 years?",
      "Have you been employed by a government agency in the last 10 years?",
      "Have you been employed by a foreign government agency in the last 5 years?",
      "Has a family member been employed by a government agency in the last 5 years?",
      "Have you been employed by the US federal government in the last 5 years?",
      "Is your spouse bound by a non-compete agreement?",
      "Will you sign a non-compete agreement?",
      "Has your company been a party to any government contract?",
      "Are you a party to any government contract with Example Corp?",
      "Do you have other paid or unpaid work that you plan to stop if hired?",
      "If hired, can you furnish proof of your identity?",
      "If hired, can you furnish proof of your vaccination?",
      "Have you, a family member or a close associate held a prominent position at Example Corp?",
      // The security re-review's: known words alone, but about the employer or another span.
      "Have you worked for us within the past five years?",
      "Have you been employed by us in the last 5 years?",
      "Have you been employed by this agency in the last 5 years?",
      "Have you been employed by our agency in the last 5 years?",
      "Have you worked for any agency in the last 5 years?",
      "Are you currently involved in a contract with us?",
      "Do you have any restrictive covenants with us?",
      "Have you been employed by a government agency for the last 5 years?",
      // About Paul alone: the stored answer also covers his family.
      "Have you held a prominent public position in the last 5 years?",
      "Are you a politically exposed person?",
      // The re-review's: narrower than an "A or B" question, so a Yes may not hold for it.
      "Are you a family member of a politically exposed person?",
      "Are you subject to a non-solicitation agreement?",
      "Do you intend to keep any outside employment?",
      "If hired, can you provide proof?",
      // The final security pass's.
      "Are you <18 years of age?",
      "Have you worked with a government agency in the last 5 years?",
      "Have you worked for a government agency for 5 years?",
      "Have you, a family member or a close associate held a prominent public position?",
      "Have you or a family member held a public position in the last 5 years?",
    ];
    expect(others.map((q) => [q, fieldOf(q)])).toEqual(others.map((q) => [q, "not_factual"]));
  });

  it("reads a leading 'If hired,' as still a yes/no question", () => {
    const a = answerFactual("If hired, can you furnish proof of your age?", [
      s("proof_of_age", "no"),
    ]);
    expect(a.status === "answered" && a.answer).toBe("No");
  });
});

describe("the 'A or B' eligibility questions (NS-397)", () => {
  it("answer No to a narrower wording, since No to both parts is No to each", () => {
    const a = answerFactual("Are you bound by a non-compete or any other restrictive covenant?", [
      s("restrictive_covenant", "no"),
    ]);
    expect(a.status === "answered" && a.answer).toBe("No");
  });

  it("answer Yes only to their own exact wording", () => {
    const yes = [s("restrictive_covenant", "yes")];
    const exact = answerFactual(
      "Are you bound by a non-compete agreement or any other restrictive covenant?",
      yes,
    );
    const other = answerFactual(
      "Are you bound by a non-compete or any other restrictive covenant?",
      yes,
    );
    expect([exact.status === "answered" && exact.answer, other.status]).toEqual([
      "Yes",
      "unanswered",
    ]);
  });
});
