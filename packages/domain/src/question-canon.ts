// The question canon (ANS-001, ANS-002): the application questions that recur across forms, each
// with its kind and a few wordings. matchQuestion compares a form's question with these wordings.
// Slots in braces ({company}, {skill}, {country}, {city}) stand for any proper name.

export const QUESTION_KINDS = ["factual", "reusable_narrative", "company_specific"] as const;
// factual: answered from profile settings, no drafting. reusable_narrative: answered from the
// answer bank. company_specific: drafted fresh for each company (ANS-001).
export type QuestionKind = (typeof QUESTION_KINDS)[number];

// The profile setting that answers each factual question. The settings themselves arrive with the
// answer bank; these names are the contract between the two. years_of_experience is keyed by the
// question's {skill}: one number for every skill would be invented for most of them, so a skill
// with no stored value goes to Paul, never to a default.
export const FACTUAL_FIELDS = [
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
  // Which country's calling code Paul's phone number has: forms with a separate country box
  // beside the phone (Greenhouse) require it. His own answer, never read off the number: +1 is
  // shared by several countries.
  "phone_country",
  // Eligibility questions many forms ask (NS-397, from the Oracle recording, #817): Yes or No,
  // no qualifier, never defaulted. Each wording is the broad question, so Paul's answer holds for
  // any employer; a question about one employer's own people stays his to answer.
  "age_18_or_older",
  "proof_of_age",
  "recent_government_employment",
  "prominent_public_position",
  "government_contract",
  "outside_work",
  "restrictive_covenant",
] as const;
export type FactualField = (typeof FACTUAL_FIELDS)[number];

// The eligibility fields (NS-397) are answered only when every word of the form's question is one
// of their own wordings' (isKnownWording): the matcher scores word overlap, so "Are you under 18?"
// or "Is your spouse bound by a non-compete?" would otherwise take Paul's answer to another
// question. A label in other words waits for him.
export const KNOWN_WORDING_FIELDS: ReadonlySet<FactualField> = new Set([
  "age_18_or_older",
  "proof_of_age",
  "recent_government_employment",
  "prominent_public_position",
  "government_contract",
  "outside_work",
  "restrictive_covenant",
]);

// Known words alone aren't enough for these fields (NS-397 security review): "Have you worked for
// us within the past five years?" is made only of known words but asks about the hiring company.
// So each field's question must also hold its own key word, and none may point at the employer
// itself or say "for the last" (all of that time, not at any time in it: another question, Paul
// 2026-12-10). The public-position answer covers Paul, his family and close associates, so it
// fills only a question that names them too: "Are you a politically exposed person?" asks about
// Paul alone, and a Yes true only of a relative would answer it wrongly.
const ELIGIBILITY_KEYS: Readonly<Record<string, readonly RegExp[]>> = {
  age_18_or_older: [/\b18\b/],
  proof_of_age: [/\bage\b/, /\bproof\b/],
  // Employed by one, in the last 5 years: "worked with" an agency is another question, and so is
  // another span or none at all (Paul, 2026-12-10).
  recent_government_employment: [
    /\bgovernment\b/,
    /\b(employed|employee|for)\b/,
    /\b(5|five)\b/,
    /\byears\b/,
  ],
  prominent_public_position: [
    /\b(prominent|politically)\b/,
    /\b(family|relatives?|associates?)\b/,
    /\b(5|five)\b/,
    /\byears\b/,
  ],
  government_contract: [/\bgovernment\b/, /\bcontracts?\b/],
  // Work kept once hired: without "hired" or "employed" it may mean until then.
  outside_work: [/\b(paid|unpaid)\b/, /\b(hired|employed)\b/],
  // A restrictive covenant or a non-compete, never a bare "covenant".
  restrictive_covenant: [/\b(non-compete|noncompete|restrictive)\b/],
};
// The "A or B" questions (NS-397 review): a stored "No" to "a non-compete or other covenant" is
// true of either part alone, but a "Yes" may be true of only one. So these answer a "Yes" only to
// one of their own wordings exactly (isExactWording); a "No" still needs only known words.
export const YES_EXACT_FIELDS: ReadonlySet<FactualField> = new Set([
  "prominent_public_position",
  "outside_work",
  "restrictive_covenant",
]);
const ABOUT_THE_EMPLOYER = /\b(us|our|ours|we|this)\b/;
// "For the last 5 years" or "for 5 years": all of a span, or a duration, never "in the last".
const FOR_ALL_OF = /\bfor (the )?((last|past) )?(\d+|five)\b|\bfor the (last|past)\b/;
// "Worked with" or "on" an agency is not working for one.
const WORKED_WITH = /\bworked (with|on)\b/;
// A comparison sign flips or changes the question ("Are you <18 years of age?").
const COMPARISON = /[<>=≤≥≠]/;

// Whether a form's question may take this eligibility field's answer: every key word present,
// nothing pointing at the employer, no "for the last". Any other field passes.
export function fitsEligibility(field: FactualField, question: string): boolean {
  const keys = ELIGIBILITY_KEYS[field];
  if (keys === undefined) return true;
  const text = question.normalize("NFKC").toLowerCase();
  if (
    ABOUT_THE_EMPLOYER.test(text) ||
    FOR_ALL_OF.test(text) ||
    WORKED_WITH.test(text) ||
    COMPARISON.test(text)
  )
    return false;
  return keys.every((key) => key.test(text));
}

export interface CanonicalQuestion {
  readonly id: string;
  readonly kind: QuestionKind;
  // Set for factual questions only (a test checks it).
  readonly factualField: FactualField | null;
  // The canonical wording, shown to Paul.
  readonly text: string;
  // Other wordings that mean the same thing. Each must match this question exactly (a test checks
  // that no wording is closer to, or as close to, another question).
  readonly examples: readonly string[];
}

export const CANONICAL_QUESTIONS = [
  // Factual: answered from profile settings.
  {
    id: "work-authorization",
    kind: "factual",
    factualField: "work_authorization",
    text: "Are you legally authorized to work in {country}?",
    examples: [
      "Are you eligible to work in {country}?",
      "Do you have the right to work in {country}?",
    ],
  },
  {
    id: "sponsorship",
    kind: "factual",
    factualField: "needs_sponsorship",
    text: "Will you now or in the future require visa sponsorship?",
    examples: [
      "Do you need sponsorship?",
      "Will you require sponsorship to work in {country}?",
      "Will you now or in the future require visa sponsorship to work in {country}?",
      "Do you now or in the future require visa sponsorship to continue working in {country}?",
      "Will you now or in the future require sponsorship to legally work in {country}?",
      "Do you now or will you in the future require work sponsorship to work full-time in {country}?",
    ],
  },
  {
    id: "years-experience",
    kind: "factual",
    factualField: "years_of_experience",
    text: "How many years of experience do you have with {skill}?",
    examples: ["Years of {skill} experience", "How many years have you worked with {skill}?"],
  },
  {
    id: "current-location",
    kind: "factual",
    factualField: "current_location",
    text: "Where are you currently located?",
    examples: [
      "Where are you based?",
      "What city do you currently live in?",
      "Location",
      "Current location",
      "Your location",
      "Your current location",
    ],
  },
  {
    id: "phone-country",
    kind: "factual",
    factualField: "phone_country",
    text: "Which country is your phone number from?",
    examples: ["Phone country"],
  },
  {
    id: "relocation",
    kind: "factual",
    factualField: "willing_to_relocate",
    text: "Are you willing to relocate?",
    examples: ["Would you be open to relocating to {city}?", "Are you open to relocation?"],
  },
  {
    id: "work-arrangement",
    kind: "factual",
    factualField: "work_arrangement",
    text: "Do you prefer remote, hybrid or on-site work?",
    examples: ["Are you comfortable working on-site?", "Are you open to a hybrid arrangement?"],
  },
  {
    id: "start-date",
    kind: "factual",
    factualField: "earliest_start_date",
    text: "What is your earliest start date?",
    examples: ["When can you start?", "When would you be available to start?"],
  },
  {
    id: "notice-period",
    kind: "factual",
    factualField: "notice_period",
    text: "What is your notice period?",
    examples: ["How much notice do you need to give your current employer?"],
  },
  {
    id: "salary-expectation",
    kind: "factual",
    factualField: "salary_expectation",
    text: "What are your salary expectations?",
    examples: ["What is your desired salary?", "What are your compensation expectations?"],
  },
  {
    id: "referral-source",
    kind: "factual",
    factualField: "referral_source",
    text: "How did you hear about this role?",
    examples: [
      "How did you find this job?",
      "Who referred you?",
      "How did you hear about {company}?",
    ],
  },
  {
    id: "previously-employed",
    kind: "factual",
    factualField: "previously_employed",
    // Every wording names employment: "Have you worked with {skill} before?" is another question.
    text: "Have you previously been employed by {company}?",
    examples: ["Are you a former employee of {company}?", "Have you ever been employed here?"],
  },
  {
    id: "linkedin-url",
    kind: "factual",
    factualField: "linkedin_url",
    text: "LinkedIn profile URL",
    examples: ["Link to your LinkedIn", "LinkedIn Profile", "Linkedln Profile"],
  },
  {
    id: "portfolio-url",
    kind: "factual",
    factualField: "portfolio_url",
    text: "Portfolio or personal website",
    examples: [
      "Link to your GitHub or portfolio",
      "Link to your GitHub or other portfolio of past work",
      "GitHub Profile",
      "Website",
    ],
  },
  {
    id: "age-18",
    kind: "factual",
    factualField: "age_18_or_older",
    text: "Are you at least 18 years of age?",
    examples: ["Are you 18 years or older?", "Are you over the age of 18?"],
  },
  {
    id: "proof-of-age",
    kind: "factual",
    factualField: "proof_of_age",
    text: "If hired, can you furnish proof of your age?",
    examples: ["Can you provide proof of age if hired?"],
  },
  {
    id: "government-employment",
    kind: "factual",
    factualField: "recent_government_employment",
    text: "Have you been employed by a government agency in the last 5 years?",
    examples: [
      "Have you worked for a government agency within the past five years?",
      "Have you worked for any government agency in the last 5 years?",
      "In the last 5 years, have you been a government employee?",
    ],
  },
  {
    id: "public-position",
    kind: "factual",
    factualField: "prominent_public_position",
    text: "Have you, a family member or a close associate held a prominent public position in the last 5 years?",
    examples: [
      "Have you, or any of your family members or close associates, held a prominent public position within the last 5 years?",
    ],
  },
  {
    id: "government-contract",
    kind: "factual",
    factualField: "government_contract",
    text: "Are you a party to any government contract?",
    examples: [
      "Do you hold contracts with a government body?",
      "Are you currently involved in a government contract?",
    ],
  },
  {
    id: "outside-work",
    kind: "factual",
    factualField: "outside_work",
    text: "Do you have other paid or unpaid work that you plan to continue if hired?",
    examples: [
      "Do you have any other paid or unpaid work you intend to continue if hired?",
      "Will you continue other paid or unpaid work while employed here?",
    ],
  },
  {
    id: "restrictive-covenant",
    kind: "factual",
    factualField: "restrictive_covenant",
    text: "Are you bound by a non-compete agreement or other restrictive covenant?",
    examples: [
      "Are you bound by a non-compete agreement or any other restrictive covenant?",
      "Do you have any restrictive covenants with a current or former employer?",
    ],
  },

  // Reusable narrative: answered from the answer bank, citing stories.
  {
    id: "about-yourself",
    kind: "reusable_narrative",
    factualField: null,
    text: "Tell us about yourself.",
    examples: ["Tell me about yourself.", "Introduce yourself.", "Tell us about your background."],
  },
  {
    id: "challenging-project",
    kind: "reusable_narrative",
    factualField: null,
    text: "Describe a challenging project you worked on.",
    examples: [
      "Tell me about the most difficult problem you have solved.",
      "What is the hardest technical problem you have worked on?",
    ],
  },
  {
    id: "accomplishment",
    kind: "reusable_narrative",
    factualField: null,
    text: "What accomplishment are you most proud of?",
    examples: ["What is your greatest achievement?", "Describe your biggest accomplishment."],
  },
  {
    id: "conflict",
    kind: "reusable_narrative",
    factualField: null,
    text: "Tell me about a time you had a conflict with a colleague.",
    examples: [
      "Describe a disagreement with a coworker and how you resolved it.",
      "How do you handle conflict?",
    ],
  },
  {
    id: "failure",
    kind: "reusable_narrative",
    factualField: null,
    text: "Tell me about a time you failed.",
    examples: ["Describe a mistake you made.", "Tell me about a setback and how you handled it."],
  },
  {
    id: "leadership",
    kind: "reusable_narrative",
    factualField: null,
    text: "Describe a time you led a team.",
    examples: [
      "Tell me about your leadership experience.",
      "Give an example of when you took the lead.",
    ],
  },
  {
    id: "ambiguity",
    kind: "reusable_narrative",
    factualField: null,
    text: "Tell me about a time you worked with unclear requirements.",
    examples: ["How do you handle ambiguity?", "Describe a situation with a lot of uncertainty."],
  },
  {
    id: "strengths",
    kind: "reusable_narrative",
    factualField: null,
    text: "What are your greatest strengths?",
    examples: ["What is your biggest strength?"],
  },
  {
    id: "weaknesses",
    kind: "reusable_narrative",
    factualField: null,
    text: "What is your biggest weakness?",
    examples: ["What is an area you are working to improve?", "What are your weaknesses?"],
  },
  {
    id: "why-leaving",
    kind: "reusable_narrative",
    factualField: null,
    text: "Why are you leaving your current job?",
    examples: [
      "Why did you leave your last position?",
      "Why do you want to leave your current role?",
    ],
  },
  {
    id: "career-goals",
    kind: "reusable_narrative",
    factualField: null,
    text: "What are your career goals?",
    examples: ["Where do you see yourself in five years?", "What are your long-term goals?"],
  },
  {
    id: "work-style",
    kind: "reusable_narrative",
    factualField: null,
    text: "Describe your ideal work environment.",
    examples: [
      "What kind of team environment helps you do your best work?",
      "Describe your ideal manager.",
    ],
  },

  // Company-specific narrative: drafted fresh, with company research and a bank template.
  {
    id: "why-this-company",
    kind: "company_specific",
    factualField: null,
    text: "Why do you want to work at {company}?",
    examples: [
      "Why us?",
      "Why {company}?",
      "Why do you want to work here?",
      "Why do you want to join {company}?",
      "What interests you about {company}?",
    ],
  },
  {
    id: "why-this-role",
    kind: "company_specific",
    factualField: null,
    text: "Why are you interested in this role?",
    examples: ["What excites you about this position?", "Why do you want this job?"],
  },
  {
    id: "company-knowledge",
    kind: "company_specific",
    factualField: null,
    text: "What do you know about {company}?",
    examples: ["What do you know about us?"],
  },
  {
    id: "contribution",
    kind: "company_specific",
    factualField: null,
    text: "What would you bring to {company}?",
    examples: ["How would you contribute to our team?", "What would you bring to the team?"],
  },
] as const satisfies readonly CanonicalQuestion[];

export type CanonicalQuestionId = (typeof CANONICAL_QUESTIONS)[number]["id"];
