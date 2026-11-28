import { z } from "zod";

// "Answers for application forms" on Settings (NS-298 slice 4): each factual question in everyday
// words, how its answer is typed, and every answer from the API in plain words. The API checks
// each answer with the same function as `profile settings set`; nothing here decides what is valid,
// and nothing is ever filled in for Paul.

export const FIELDS = [
  "work_authorization",
  "needs_sponsorship",
  "years_of_experience",
  "current_location",
  "willing_to_relocate",
  "work_arrangement",
  "earliest_start_date",
  "notice_period",
  "salary_expectation",
  "referral_source",
  "previously_employed",
  "linkedin_url",
  "portfolio_url",
] as const;
export type AnswerField = (typeof FIELDS)[number];

export type StoredAnswer = { field: AnswerField; qualifier: string; value: string };
const isField = (f: string): f is AnswerField => (FIELDS as readonly string[]).includes(f);
// A field this page doesn't know yet (one added to the API first) is left out, never a reason to
// show nothing.
export const AnswersBody = z
  .object({
    answers: z.array(z.object({ field: z.string(), qualifier: z.string(), value: z.string() })),
  })
  .transform((b) => ({
    answers: b.answers.flatMap((a) => (isField(a.field) ? [{ ...a, field: a.field }] : [])),
  }));

// How an answer is typed: a choice of two or three, or a box of one kind.
export type InputKind = "yes_no" | "arrangement" | "years" | "date" | "link" | "text";

export type FieldInfo = {
  field: AnswerField;
  question: string;
  input: InputKind;
  // For the fields keyed by a country, skill or company: what to call it.
  keyedBy?: { label: string; placeholder: string };
  // A visible name for the answer's own box, where the question alone doesn't say what to type.
  valueLabel?: string;
};

const info = (f: FieldInfo) => f;

// The two questions almost every form asks, first; the rest some forms ask.
export const MAIN_QUESTIONS: FieldInfo[] = [
  info({
    field: "work_authorization",
    question: "Are you allowed to work in this country?",
    input: "yes_no",
    keyedBy: { label: "Country", placeholder: "United States" },
  }),
  info({
    field: "needs_sponsorship",
    question: "Will you need a company to sponsor your visa?",
    input: "yes_no",
  }),
];

export const OTHER_QUESTIONS: FieldInfo[] = [
  info({ field: "current_location", question: "Where do you live now?", input: "text" }),
  info({
    field: "willing_to_relocate",
    question: "Would you move for the right job?",
    input: "yes_no",
  }),
  info({ field: "work_arrangement", question: "How do you want to work?", input: "arrangement" }),
  info({
    field: "earliest_start_date",
    question: "The earliest day you could start",
    input: "date",
  }),
  info({
    field: "notice_period",
    question: "How much notice you need to give, like 2 weeks",
    input: "text",
  }),
  info({ field: "salary_expectation", question: "The pay you ask for on forms", input: "text" }),
  info({
    field: "referral_source",
    question: "How you heard about the job, when a form asks",
    input: "text",
  }),
  info({
    field: "years_of_experience",
    question: "Years of experience with a skill",
    input: "years",
    keyedBy: { label: "Skill", placeholder: "Python" },
    valueLabel: "Years",
  }),
  info({
    field: "previously_employed",
    question: "Have you worked at this company before?",
    input: "yes_no",
    keyedBy: { label: "Company", placeholder: "Acme" },
  }),
  info({ field: "linkedin_url", question: "Your LinkedIn page", input: "link" }),
  info({ field: "portfolio_url", question: "Your portfolio or personal site", input: "link" }),
];

// The choices for the fields answered by picking one.
export const CHOICES: Record<"yes_no" | "arrangement", { value: string; label: string }[]> = {
  yes_no: [
    { value: "yes", label: "Yes" },
    { value: "no", label: "No" },
  ],
  arrangement: [
    { value: "remote", label: "Remote" },
    { value: "hybrid", label: "Hybrid (some days in the office)" },
    { value: "onsite", label: "In the office" },
  ],
};

// A stored value as the page shows it.
export function valueWords(input: InputKind, value: string): string {
  if (input === "yes_no" || input === "arrangement")
    return CHOICES[input].find((c) => c.value === value)?.label ?? value;
  if (input === "years") return value === "1" ? "1 year" : `${value} years`;
  return value;
}

// The answers stored for one field: one for most, one per country, skill or company for the rest.
export function answersFor(answers: StoredAnswer[], field: AnswerField): StoredAnswer[] {
  return answers.filter((a) => a.field === field);
}

// What to fix, for each check the API names.
const FIX: Record<string, string> = {
  not_yes_no: "Choose Yes or No.",
  not_whole_years: "Type a whole number of years, from 0 to 60.",
  not_iso_date: "Pick a real date.",
  not_arrangement: "Choose Remote, Hybrid or In the office.",
  not_https_url: "Paste a link that starts with https://.",
  bad_text: "Type one line of up to 200 characters.",
  bad_length: "Keep it to one line of up to 200 characters, or a link of up to 300.",
  qualifier_required: "Fill in the box above the answer, up to 100 characters.",
};

// What the page says after Save, for one question.
export function answerSaveWords(
  status: number,
  body: { saved?: unknown; error?: unknown },
  keyedBy?: string,
): string {
  if (status === 200)
    return body.saved === true ? "Saved." : "Nothing changed: that answer was already saved.";
  if (status === 400 && typeof body.error === "string" && body.error.startsWith("invalid:")) {
    const code = body.error.slice("invalid:".length);
    if (code === "qualifier")
      return `Not saved: fill in the ${(keyedBy ?? "box").toLowerCase()}, up to 100 characters.`;
    const fix = Object.hasOwn(FIX, code) ? FIX[code] : undefined;
    return fix ? `Not saved. ${fix}` : "Not saved: check the answer.";
  }
  if (status === 401) return "Not saved: sign in again.";
  return "Not saved. Try again in a moment.";
}
