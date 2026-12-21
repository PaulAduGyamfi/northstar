import { z } from "zod";
import { calendarDay } from "./day-words";
import { REACH_FAILED } from "./plain-words";

// "Answers for application forms" on Settings (NS-298 slice 4): each factual question in everyday
// words, how its answer is typed, and every answer from the API in plain words. The API checks
// each answer with the same function as `profile settings set`; nothing here decides what is valid,
// and nothing is ever filled in for Paul.

export const FIELDS = [
  "work_authorization",
  "needs_sponsorship",
  "needs_sponsorship_now",
  "needs_sponsorship_future",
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
  "phone_country",
  "age_18_or_older",
  "proof_of_age",
  "recent_government_employment",
  "prominent_public_position",
  "government_contract",
  "outside_work",
  "restrictive_covenant",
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
  // A line under the question on how to write the answer, where forms need a set shape.
  hint?: string;
};

const info = (f: FieldInfo) => f;

// Preserve the old global answer for review only. New sponsorship choices are per country.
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
  info({
    field: "needs_sponsorship_now",
    question: "Do you need visa sponsorship now?",
    input: "yes_no",
    keyedBy: { label: "Country", placeholder: "United States" },
  }),
  info({
    field: "needs_sponsorship_future",
    question: "Will you need visa sponsorship in the future?",
    input: "yes_no",
    keyedBy: { label: "Country", placeholder: "United States" },
  }),
];

export const OTHER_QUESTIONS: FieldInfo[] = [
  info({
    field: "phone_country",
    question: "Which country is your phone number from?",
    input: "text",
    // Greenhouse's country box beside the phone takes only a name from its own list.
    hint: "Write the country's name the way job sites list it, such as: United States.",
  }),
  info({
    field: "current_location",
    question: "Where do you live now?",
    input: "text",
    // Some job sites (Ashby, NS-401) only take a place their own list offers, word for word.
    hint: "Write it the way job sites list places, such as: Springfield, Ohio, United States.",
  }),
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
  // Yes or No questions many forms ask about you (NS-397). Each is about you in general, never
  // one company, so one answer serves every form.
  info({ field: "age_18_or_older", question: "Are you 18 or older?", input: "yes_no" }),
  info({
    field: "proof_of_age",
    question: "If hired, can you show proof of your age?",
    input: "yes_no",
  }),
  info({
    field: "recent_government_employment",
    question: "Have you worked for a government office in the last 5 years?",
    input: "yes_no",
  }),
  info({
    field: "prominent_public_position",
    question:
      "In the last 5 years, have you, your family or people close to you held a high public office?",
    input: "yes_no",
  }),
  info({
    field: "government_contract",
    question: "Do you take part in any government contract?",
    input: "yes_no",
  }),
  info({
    field: "outside_work",
    question: "Do you have other paid or unpaid work you plan to keep if hired?",
    input: "yes_no",
  }),
  info({
    field: "restrictive_covenant",
    question: "Are you bound by a non-compete or a similar promise to a past employer?",
    input: "yes_no",
  }),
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
  if (input === "date") return calendarDay(value);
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

// What's typed for one question on the page (NS-314): the answer, and for a question asked per
// country, skill or company, that box too.
export type Draft = { value: string; qualifier: string };
export type AnswerToSave = { field: AnswerField; value: string; qualifier: string };

// Which answers one Save sends (NS-314; not the Queue's `changedAnswers`): a single question's answer when it is filled in and
// differs from the saved one; a keyed question's row when both its boxes are filled. A keyed row
// with one box filled is sent nowhere and named in `incomplete`, so the page can point it out.
export function answersToSave(
  questions: FieldInfo[],
  drafts: Partial<Record<AnswerField, Draft>>,
  stored: StoredAnswer[],
): { toSave: AnswerToSave[]; incomplete: AnswerField[] } {
  const toSave: AnswerToSave[] = [];
  const incomplete: AnswerField[] = [];
  for (const q of questions) {
    const draft = drafts[q.field];
    const value = draft?.value.trim() ?? "";
    const qualifier = draft?.qualifier.trim() ?? "";
    if (q.keyedBy) {
      if (value !== "" && qualifier !== "") toSave.push({ field: q.field, value, qualifier });
      else if (value !== "" || qualifier !== "") incomplete.push(q.field);
      continue;
    }
    const saved = answersFor(stored, q.field)[0]?.value ?? "";
    if (value !== "" && value !== saved) toSave.push({ field: q.field, value, qualifier: "" });
  }
  return { toSave, incomplete };
}

// How one Save went, counted (NS-314).
export type SaveTally = {
  saved: number;
  // Accepted, but the same answer was already saved.
  unchanged: number;
  refused: number;
  incomplete: number;
  // Northstar didn't answer, so whatever came after wasn't sent.
  unreachable: boolean;
};

const answers = (n: number) => (n === 1 ? "1 answer" : `${n} answers`);

// The one line after Save (NS-314): what was saved, and where to look for what wasn't.
export function saveSummary(t: SaveTally): string {
  const lines: string[] = [];
  if (t.saved > 0) lines.push(`Saved ${answers(t.saved)}.`);
  if (t.refused > 0)
    lines.push(
      t.refused === 1
        ? "1 answer wasn't saved: see the note by its question."
        : `${t.refused} answers weren't saved: see the notes by their questions.`,
    );
  if (t.incomplete > 0)
    lines.push(
      t.incomplete === 1
        ? "Fill in both boxes for the question marked above."
        : "Fill in both boxes for the questions marked above.",
    );
  if (t.unreachable) lines.push(`${REACH_FAILED} Nothing more was saved.`);
  if (lines.length > 0) return lines.join(" ");
  return t.unchanged > 0
    ? "Nothing changed: those answers were already saved."
    : "Nothing to save: no answer changed.";
}

// The note by a keyed question whose row has only one box filled (NS-314).
export const incompleteWords = (keyedBy: string) =>
  `Not saved: fill in both the ${keyedBy.toLowerCase()} and the answer.`;

// One answer's request (NS-314): the API's status and body, or a throw when Northstar didn't
// answer. Passed in, so the save loop is plain code a test can drive.
export type PostAnswer = (
  answer: AnswerToSave,
) => Promise<{ status: number; body: { saved?: unknown; error?: unknown } }>;

// Sends each changed answer in turn through the API's own checks (NS-314). A refusal gets its fix
// by its question and the rest still go; no answer at all stops here, the one that timed out says
// it may have gone through, and everything typed stays. `cleared` lists the answers accepted.
export async function saveAnswers(
  toSave: AnswerToSave[],
  post: PostAnswer,
  options: {
    keyedByOf: (field: AnswerField) => string | undefined;
    isTimeout: (error: unknown) => boolean;
    timedOutWords: string;
  },
): Promise<{
  tally: Omit<SaveTally, "incomplete">;
  notes: Partial<Record<AnswerField, string>>;
  cleared: AnswerField[];
}> {
  const tally = { saved: 0, unchanged: 0, refused: 0, unreachable: false };
  const notes: Partial<Record<AnswerField, string>> = {};
  const cleared: AnswerField[] = [];
  for (const answer of toSave) {
    try {
      const { status, body } = await post(answer);
      if (status === 200 && typeof body.saved === "boolean") {
        if (body.saved === true) tally.saved += 1;
        else tally.unchanged += 1;
        cleared.push(answer.field);
      } else {
        tally.refused += 1;
        notes[answer.field] = answerSaveWords(status, body, options.keyedByOf(answer.field));
      }
    } catch (error) {
      tally.unreachable = true;
      if (options.isTimeout(error)) notes[answer.field] = options.timedOutWords;
      break;
    }
  }
  return { tally, notes, cleared };
}

// The answers an application's form waits on (#794, the API's `settings`), each named by this
// page's own question and linked to it, with why when a saved answer is there but doesn't serve.
// An unknown key or reason is left out, never shown raw.
const MISSING_WHY: Record<string, string | null> = {
  no_setting: null,
  no_qualifier: "Add one for the country, skill or company this form names.",
  form_mismatch: "Your saved answer doesn't match the choices this form gives.",
};

export function missingAnswerRows(
  settings: readonly { field: string; reason: string }[] | undefined,
): { href: string; question: string; why: string | null }[] {
  const all = [...MAIN_QUESTIONS, ...OTHER_QUESTIONS];
  return (settings ?? []).flatMap(({ field, reason }) => {
    const info = all.find((i) => i.field === field);
    if (!info || !Object.hasOwn(MISSING_WHY, reason)) return [];
    return [
      {
        href: `/settings/answers#answer-${info.field}-question`,
        question: info.question,
        why: MISSING_WHY[reason] ?? null,
      },
    ];
  });
}

export const MISSING_ANSWERS_HEADING = "Answers to add in Settings";
export const MISSING_ANSWERS_INTRO =
  "The form asks these questions. Save your answer once, and Northstar uses it on every form.";
