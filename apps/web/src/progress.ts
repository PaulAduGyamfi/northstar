import { z } from "zod";

// Live progress in words (NS-318 slice 2b-2): where each application is right now, from the API's
// `progress` (a step code and, for a stop, reason codes; `apps/api/src/progress.ts`). Plain code
// over codes only: an unknown step or code is left out, never shown raw.

// Codes are read as text so a step added on the server later never breaks the whole page.
export const Progress = z.object({
  step: z.string(),
  needs: z.record(z.string(), z.number()).nullable(),
});
export type ProgressView = z.infer<typeof Progress>;

// Each step's short label, for a card or a list.
const STEP_WORDS: Record<string, string> = {
  found: "Found",
  matched: "A strong match",
  not_started: "Waiting to be prepared",
  tailoring: "Tailoring your resume",
  filling: "Filling in the form",
  needs_you: "Needs you",
  your_hands: "Needs your hands",
  waiting: "Waiting for your OK",
  sending: "Sending",
  sent: "Sent",
  interviewing: "Interviewing",
  offer: "Offer",
  closed: "Closed",
};

// Steps that say more than an application's status word (review, NS-318 slice 2b-2): only these
// show beside it on a card or row. The others ("Waiting for your OK" under the same status, "Sent"
// under Submitted) would say the same state twice in other words (UX-020).
const ADDS_TO_STATUS = new Set(["not_started", "tailoring", "filling", "needs_you"]);

export function cardStep(progress: ProgressView | null | undefined): string | null {
  return progress && ADDS_TO_STATUS.has(progress.step) ? stepLabel(progress) : null;
}

export function stepLabel(progress: ProgressView | null | undefined): string | null {
  if (!progress) return null;
  return Object.hasOwn(STEP_WORDS, progress.step) ? (STEP_WORDS[progress.step] ?? null) : null;
}

// The questions the form asks that Northstar couldn't answer, by the package step's codes.
const QUESTION_CODES = new Set([
  "no_setting",
  "no_qualifier",
  "form_mismatch",
  "not_matched",
  "no_bank_answer",
  "too_long",
  "missing_slot",
  "unsafe_company",
  "not_a_choice",
]);

// What one stop asks of Paul, one short phrase per known code. `inputs_changed` (a round whose
// inputs changed mid-run, which goes again by itself) deliberately has none: the general sentence.
const NEED_WORDS: Record<string, string> = {
  no_contact: "add your contact details",
  no_phone: "add your phone number",
  no_resume_file: "add your resume",
  no_ats_source: "fill in this job's form yourself",
  no_form: "fill in this job's form yourself",
  file_upload: "add a file the form asks for",
  cover_letter: "write a cover letter",
  // A required box the general form filler couldn't fill (NS-339).
  unmapped_required: "fill in this job's form yourself",
};

// The phrases for a stop, in a fixed order, each once; questions are counted together.
export function needsWords(needs: Record<string, number> | null): string[] {
  if (needs === null) return [];
  const phrases: string[] = [];
  for (const [code, words] of Object.entries(NEED_WORDS)) {
    if (Object.hasOwn(needs, code) && !phrases.includes(words)) phrases.push(words);
  }
  const questions = Object.entries(needs)
    .filter(([code]) => QUESTION_CODES.has(code))
    .reduce((sum, [, n]) => sum + n, 0);
  if (questions > 0)
    phrases.push(questions === 1 ? "answer 1 question" : `answer ${questions} questions`);
  return phrases;
}

// Where Paul fixes each need himself, so a stop is never a dead end (NS-328 slice 4e). Only needs
// a page of Northstar's own fixes: a form to fill in on the job site has no page here, so it gets
// no link rather than a guess. A question with no saved answer links to the application's own
// answers page (NS-341, below), which needs the application's id.
const NEED_LINKS: { codes: string[]; href: string; label: string }[] = [
  {
    codes: ["no_contact", "no_phone"],
    href: "/settings/contact",
    label: "Add your contact details",
  },
  { codes: ["no_resume_file"], href: "/settings/resume", label: "Add your resume" },
  {
    codes: ["no_setting", "no_qualifier", "form_mismatch"],
    href: "/settings/answers",
    label: "Answer common form questions",
  },
];

export function needsLinks(
  needs: Record<string, number> | null,
  // NS-341: the application's own id, for its page of questions with no saved answer.
  applicationId?: string,
): { href: string; label: string }[] {
  if (needs === null) return [];
  const links = NEED_LINKS.filter((l) => l.codes.some((c) => Object.hasOwn(needs, c))).map(
    ({ href, label }) => ({ href, label }),
  );
  // A question with no saved answer: Paul types it on the application's own page (NS-341).
  if (applicationId !== undefined && Object.hasOwn(needs, "no_bank_answer")) {
    links.push({
      href: `/pipeline/${encodeURIComponent(applicationId)}/answers`,
      label: "Type the answers it needs",
    });
  }
  return links;
}

// Every need in one sentence with a way forward (NS-339, #660): what Northstar needs, and a
// button to where Paul gives it. A need with no page here sends him to the job site itself (the
// job's own https link, a new tab); one that fixes itself says so; codes it doesn't know still
// get a sentence and a link to Status, so a stop is never a dead end.
export type NeedAction = {
  sentence: string;
  link: { href: string; label: string; external: boolean } | null;
};

// The needs Paul gives on the job site, because Northstar can't fill that part of the form.
const ON_THE_SITE: { codes: string[]; sentence: string }[] = [
  {
    codes: ["no_ats_source", "no_form"],
    sentence: "Northstar can't fill in this job site's form yet.",
  },
  {
    codes: ["unmapped_required"],
    sentence: "The form has a box Northstar can't fill in.",
  },
  {
    codes: ["not_matched", "too_long", "missing_slot", "unsafe_company", "not_a_choice"],
    sentence: "The form asks a question only you can answer on the job site.",
  },
  { codes: ["file_upload"], sentence: "The form asks for a file Northstar can't add." },
  { codes: ["cover_letter"], sentence: "The form asks for a cover letter." },
];

// The needs one of Northstar's own pages fixes, in the same order as their links.
const IN_THE_APP: { codes: string[]; sentence: string }[] = [
  { codes: ["no_contact"], sentence: "Northstar needs your name and email for the form." },
  { codes: ["no_phone"], sentence: "The form asks for a phone number, and none is saved." },
  { codes: ["no_resume_file"], sentence: "Northstar needs your resume to send with it." },
  {
    codes: ["no_setting", "no_qualifier", "form_mismatch"],
    sentence: "The form asks a common question you haven't answered yet.",
  },
];

export const APPLY_YOURSELF = "Apply on the job site yourself";
export const NO_LINK_LINE = "Find this job on the company's own site to apply there.";
export const SOMETHING_ELSE = "Northstar needs something from you before it can go on.";

export function needsActions(
  needs: Record<string, number> | null,
  applicationId: string,
  // The job's own link from the API (https only); null when it has none.
  jobLink: string | null,
): NeedAction[] {
  const has = (codes: string[]) => needs !== null && codes.some((c) => Object.hasOwn(needs, c));
  const actions: NeedAction[] = [];
  // Northstar's own pages first: each fixes the need for every application after this one too.
  const links = needsLinks(needs, applicationId);
  for (const need of IN_THE_APP) {
    if (!has(need.codes)) continue;
    const link = NEED_LINKS.find((l) => l.codes.some((c) => need.codes.includes(c)));
    actions.push({
      sentence: need.sentence,
      link: link ? { href: link.href, label: link.label, external: false } : null,
    });
  }
  if (needs !== null && Object.hasOwn(needs, "no_bank_answer")) {
    const n = needs.no_bank_answer ?? 1;
    const typed = links.find((l) => l.href.endsWith("/answers"));
    actions.push({
      sentence:
        n === 1
          ? "The form asks 1 question with no saved answer."
          : `The form asks ${n} questions with no saved answer.`,
      link: typed ? { ...typed, external: false } : null,
    });
  }
  // Then the job site: one button for all of them, on the last sentence.
  const onSite = ON_THE_SITE.filter((need) => has(need.codes));
  onSite.forEach((need, i) => {
    const last = i === onSite.length - 1;
    actions.push({
      sentence: last && jobLink === null ? `${need.sentence} ${NO_LINK_LINE}` : need.sentence,
      link:
        last && jobLink !== null ? { href: jobLink, label: APPLY_YOURSELF, external: true } : null,
    });
  });
  if (has(["inputs_changed"])) {
    actions.push({
      sentence: "Something changed while Northstar was working. It will try again by itself.",
      link: null,
    });
  }
  // Nothing it knows: still a sentence and somewhere to look.
  if (actions.length === 0) {
    actions.push({
      sentence: SOMETHING_ELSE,
      link: { href: "/health", label: "See what needs a look", external: false },
    });
  }
  return actions;
}

const joined = (phrases: string[]) =>
  phrases.length <= 1
    ? (phrases[0] ?? "")
    : `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}`;

// One plain sentence about where an application is now, or null when there is nothing to say.
export function progressLine(progress: ProgressView | null | undefined): string | null {
  if (!progress) return null;
  switch (progress.step) {
    case "not_started":
      return "Preparing applications is turned off, so nothing is working on this one yet.";
    case "tailoring":
      return "Northstar is tailoring your resume for this job.";
    case "filling":
      return "Northstar is filling in the job's form.";
    case "needs_you": {
      const phrases = needsWords(progress.needs);
      return phrases.length === 0
        ? "Northstar needs something from you before it can go on."
        : `Northstar needs you to ${joined(phrases)}.`;
    }
    case "your_hands":
      return "A check only you can pass stopped it. Finish it on the job site.";
    default:
      // Sending and the rest: the status sentence above already says it.
      return null;
  }
}

// The journey every application takes, in order, for its own page.
const JOURNEY = ["found", "matched", "tailoring", "filling", "waiting", "sending", "sent"] as const;

export type JourneyStep = { label: string; state: "done" | "now" | "next" };

// Where a step that isn't on the journey sits on it, and what it reads there.
const OFF_JOURNEY: Record<string, { at: (typeof JOURNEY)[number]; label: string }> = {
  not_started: { at: "tailoring", label: "Waiting to be prepared" },
  needs_you: { at: "filling", label: "Needs you" },
  your_hands: { at: "sending", label: "Needs your hands" },
};

// The journey with each step done, now or next; null for a closed application or an unknown
// step, which has no place on it. Interviewing and an offer come after Sent, so all are done.
export function journeySteps(progress: ProgressView | null | undefined): JourneyStep[] | null {
  if (!progress) return null;
  const step = progress.step;
  if (step === "interviewing" || step === "offer")
    return JOURNEY.map((s) => ({ label: STEP_WORDS[s] ?? s, state: "done" }));
  const off = Object.hasOwn(OFF_JOURNEY, step) ? OFF_JOURNEY[step] : undefined;
  const at = off?.at ?? step;
  const index = JOURNEY.indexOf(at as (typeof JOURNEY)[number]);
  if (index < 0) return null;
  // Sent is the end: nothing is still happening there.
  if (at === "sent") return JOURNEY.map((s) => ({ label: STEP_WORDS[s] ?? s, state: "done" }));
  return JOURNEY.map((s, i) => ({
    label: i === index && off ? off.label : (STEP_WORDS[s] ?? s),
    state: i < index ? "done" : i === index ? "now" : "next",
  }));
}

// What "Working on now" lists: applications Northstar itself is moving right now.
const WORKING = new Set(["tailoring", "filling", "sending"]);
export const WORKING_MAX = 5;

export type WorkingItem = { applicationId: string; title: string; label: string };

// Newest status change first (a step within a status doesn't reorder it), at most WORKING_MAX.
export function workingNow(
  apps: {
    applicationId: string;
    updatedAt: string;
    progress?: ProgressView | null;
    title: string;
  }[],
): WorkingItem[] {
  return apps
    .filter((a) => a.progress && WORKING.has(a.progress.step))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, WORKING_MAX)
    .map((a) => ({
      applicationId: a.applicationId,
      title: a.title,
      label: stepLabel(a.progress) ?? "",
    }));
}

export const NOTHING_WORKING = "Northstar isn't working on an application right now.";
