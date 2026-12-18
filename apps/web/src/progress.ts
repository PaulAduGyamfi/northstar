import { z } from "zod";
import { safeHref } from "./handoffs";
import type { ApplicationView } from "./pipeline";

// Live progress in words (NS-318 slice 2b-2): where each application is right now, from the API's
// `progress` (a step code and, for a stop, reason codes; `apps/api/src/progress.ts`). Plain code
// over codes only: an unknown step or code is left out, never shown raw.

// Codes are read as text so a step added on the server later never breaks the whole page.
export const Progress = z.object({
  step: z.string(),
  stepStartedAt: z.string().optional(),
  needs: z.record(z.string(), z.number()).nullable(),
  // How long this step usually takes (NS-337 slice 2), only while Northstar is working on it.
  estimate: z.object({ startedAt: z.string(), usualMinutes: z.number() }).optional(),
});
export type ProgressView = z.infer<typeof Progress>;

// Duration, not a wall-clock time. Hours keep counting after midnight.
export function elapsedTime(start: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  const short = `${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return { seconds, label: hours ? `${pad(hours)}:${short}` : short };
}

// Each step's short label, for a card or a list.
const STEP_WORDS: Record<string, string> = {
  found: "Found",
  matched: "A strong match",
  not_started: "Waiting to be prepared",
  // NS-431: preparing is on, but Northstar isn't running.
  not_running: "Waits until Northstar is running",
  tailoring: "Tailoring your resume",
  filling: "Filling in the form",
  needs_you: "Needs you",
  your_hands: "Finish it yourself",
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
const ADDS_TO_STATUS = new Set(["not_started", "not_running", "tailoring", "filling", "needs_you"]);

export function cardStep(progress: ProgressView | null | undefined): string | null {
  if (progress?.step === "needs_you" && needsWords(progress.needs).length > 0) {
    return progressLine(progress);
  }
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
  "no_choice_answer",
]);

// Every stop code where GET /applications/questions can explain what is missing or blocked.
export const ALL_QUESTION_CODES: readonly string[] = [...QUESTION_CODES, "unmapped_required"];

// What one stop asks of Paul, one short phrase per known code. `inputs_changed` (a round whose
// inputs changed mid-run, which goes again by itself) deliberately has none: the general sentence.
const NEED_WORDS: Record<string, string> = {
  no_contact: "add your contact details",
  no_phone: "add your phone number",
  // Named as the page shows it: "Your postal address" on Settings → "Your contact details".
  no_address: "add your postal address in Settings, under Your contact details",
  no_resume_file: "add your resume",
  // NS-403: the copy made for this job failed its check, so nothing goes out until it passes.
  invalid_resume: "check your resume, since the copy for this job failed its check",
  file_upload: "add a file the form asks for",
  cover_letter: "write a cover letter",
  unmapped_required: "review a field Northstar cannot fill",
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

// Stops the app cannot clear with one of its known inputs.
export function hasUnsupportedNeeds(needs: ProgressView["needs"]): boolean {
  if (!needs || Object.keys(needs).every((code) => code === "inputs_changed")) return false;
  return Object.keys(needs).some(
    (code) =>
      code !== "inputs_changed" &&
      code !== "no_bank_answer" &&
      !NEED_LINKS.some((link) => link.codes.includes(code)),
  );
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
  // NS-391: an Oracle site's form requires it; the card is on the contact details page.
  { codes: ["no_address"], href: "/settings/contact", label: "Add your postal address" },
  {
    codes: ["no_resume_file", "invalid_resume"],
    href: "/settings/resume",
    label: "Add your resume",
  },
  { codes: ["cover_letter"], href: "/settings/cover-letter", label: "Add your cover letter" },
  // NS-339: sending applications is off (mostly Paul's feature setting) or paused, so the general
  // filler can't open the job site. The settings page is where he turns sending on; nothing is
  // switched from here.
  { codes: ["browser_off"], href: "/settings/features", label: "Check how sending is set" },
  // No browser Northstar may use on this computer (none set up, or one that can't be used safely):
  // Status says what to set up. Turning sending on wouldn't help, so it never links there.
  { codes: ["no_browser"], href: "/health", label: "See what to set up" },
  {
    codes: ["no_setting", "no_qualifier", "form_mismatch"],
    href: "/settings/answers",
    label: "Answer common form questions",
  },
  // NS-393: the answers Paul copies into the job site's form himself.
  { codes: ["apply_by_hand"], href: "/settings/answers", label: "See your saved answers" },
  // NS-322: the site's account is Paul's own, waiting on him or locked: Job site accounts shows it.
  { codes: ["account_needs_you"], href: "/settings/accounts", label: "See your job site accounts" },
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

// The sentence for a stop no phrase covers (NS-339). Order matters: when a stop carries several of
// these codes, the first listed here is the one the page says.
const STOP_SENTENCES: Record<string, string> = {
  no_ats_source: "Northstar can't fill forms on this job site yet.",
  required_disclosure:
    "The job site needs a personal choice or consent. Review it on the job site.",
  no_form: "Northstar could not read this job's form.",
  invalid_package: "Northstar could not finish the form for this job.",
  // The general filler's stops (NS-316 slice 8b).
  browser_off:
    "Send applications you approved is off, or Sending applications is paused. So Northstar can't open the job site.",
  no_browser: "Northstar has no browser set up on this computer to open the job site.",
  no_apply_page: "Northstar could not find where to apply for this job.",
  page_challenge: "The job site asked for a check only you can pass.",
  not_a_form: "Northstar could not find a form to fill on the job site.",
  inputs_changed: "Your details changed while Northstar worked. It can try again on its next pass.",
  // NS-393: Northstar never opens these sites; it gets the resume ready and Paul applies there.
  apply_by_hand: "This job site needs you to sign in, so you apply there yourself.",
  account_needs_you:
    "Northstar won't use an account on this job site for you, so you apply there yourself.",
  account_wall_not_ready:
    "Northstar can't fill this job site's form yet, so you apply there yourself.",
};

// Codes the page has words or a link for. A stop with none of these still gets a way forward: a
// link to Status (`fallbackLink`), so "needs you" is never a dead end.
function knownCode(code: string): boolean {
  return (
    Object.hasOwn(NEED_WORDS, code) ||
    QUESTION_CODES.has(code) ||
    Object.hasOwn(STOP_SENTENCES, code) ||
    NEED_LINKS.some((l) => l.codes.includes(code))
  );
}

// Where to look when a stop's reasons are all unknown, or it gave none: Status, which lists what
// is stuck or paused. Null when the page already names a reason.
export function fallbackLink(
  needs: Record<string, number> | null,
): { href: string; label: string } | null {
  if (needs !== null && Object.keys(needs).some(knownCode)) return null;
  return { href: "/health", label: "See what needs a look" };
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
    case "not_running":
      return "Northstar isn't running, so nothing is working on this one yet. It starts once Northstar runs.";
    case "tailoring":
      return "Northstar is tailoring your resume for this job.";
    case "filling":
      return "Northstar is filling in the job's form.";
    case "needs_you": {
      const needs = progress.needs;
      const phrases = needsWords(needs);
      // No phrase: the first stop sentence that applies, in the order they are listed.
      if (phrases.length === 0 && needs) {
        for (const [code, sentence] of Object.entries(STOP_SENTENCES)) {
          if (Object.hasOwn(needs, code)) return sentence;
        }
      }
      return phrases.length === 0
        ? "Northstar needs something from you before it can go on."
        : `Northstar needs you to ${joined(phrases)}.`;
    }
    case "your_hands":
      // Not always a person-check (NS-431): the card under "Finish it yourself" says which stop.
      return "Northstar stopped and needs you to finish it. Its card under Finish it yourself says why.";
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
  not_running: { at: "tailoring", label: "Waits until Northstar is running" },
  needs_you: { at: "filling", label: "Needs you" },
  your_hands: { at: "sending", label: "Finish it yourself" },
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

// Before the first worker pass the step describes future work. An already approved
// application likewise needs no second OK, even while it is being held.
export function applicationSteps(app: ApplicationView): JourneyStep[] | null {
  const steps = journeySteps(app.progress);
  const approved = app.status === "awaiting_approval" && app.blocker?.stage === "approved_waiting";
  if (!steps || (!approved && !app.pickup)) return steps;
  return steps.map((step) =>
    step.state === "now" ? { ...step, label: approved ? "Approved" : "Waiting for pickup" } : step,
  );
}

// How far along the journey an application is (NS-337), as a whole percentage: the place of the
// step it has reached, so it never moves inside a step and never runs ahead of what happened.
// Null when it has no place on the journey (closed, or a step this page doesn't know).
export function progressPercent(progress: ProgressView | null | undefined): number | null {
  const steps = journeySteps(progress);
  if (steps === null) return null;
  const now = steps.findIndex((s) => s.state === "now");
  // No step is "now" at the end of the journey: every one is done.
  if (now < 0) return 100;
  return Math.round((now / (steps.length - 1)) * 100);
}

export const percentWords = (percent: number): string =>
  percent >= 100 ? "All the way" : `About ${percent}% of the way`;

// What "Working on now" lists: applications Northstar itself is moving right now.
const WORKING = new Set(["tailoring", "filling", "sending"]);

// Whether Northstar itself is moving this application right now (NS-337): only then does the page
// show motion. A stop for Paul, or a wait for his OK, is still: nothing is happening.
export const isWorking = (progress: ProgressView | null | undefined): boolean =>
  progress !== null && progress !== undefined && WORKING.has(progress.step);

export const WORKING_WORD = "Working…";

// How much longer a working step should take (NS-337 slice 2), from when it began and how long it
// usually takes. Worked out in the browser only (`now` is its own clock), never on the server, so
// the page never shows a time that was already stale when it arrived. Null when there's nothing to
// say: no estimate, a time that can't be read, or a step that isn't working.
export function timeLeftWords(
  progress: ProgressView | null | undefined,
  now: number,
): string | null {
  if (!isWorking(progress) || !progress?.estimate) return null;
  const started = Date.parse(progress.estimate.startedAt);
  const usual = progress.estimate.usualMinutes;
  if (Number.isNaN(started) || !Number.isFinite(usual) || usual <= 0) return null;
  // A start a little ahead of this browser's clock counts as just now.
  const elapsed = Math.max(0, now - started) / 60_000;
  // A step that began over 6 hours ago is mostly waiting (say it sat while preparing was off),
  // which the usual time can't speak to: the same cutoff as the runs the median counts.
  if (elapsed > LONGEST_STEP_MINUTES) return null;
  const left = usual - elapsed;
  // Past the usual time, never a negative number or a made-up new guess.
  if (left <= 0) return TAKING_LONGER;
  if (left < 1.5) return "About a minute left";
  return `About ${Math.round(left)} minutes left`;
}

export const TAKING_LONGER = "Taking longer than usual";
const LONGEST_STEP_MINUTES = 6 * 60;

// The by-hand site's own posting (the API's `byHandUrl`), for a job Paul applies to himself
// (NS-393): only with that stop, and only an https link (`safeHref`). The page opens it in a new tab with no referrer or opener.
export function applyByHandLink(
  needs: Record<string, number> | null,
  byHandUrl: string | null | undefined,
): { href: string; label: string } | null {
  if (needs === null || !Object.hasOwn(needs, "apply_by_hand") || !byHandUrl) return null;
  const href = safeHref(byHandUrl);
  return href ? { href, label: "Apply on the job site" } : null;
}

// The question stops Northstar can't fix with what is stored now (robustness pass 2026-12-10, #794):
// a later setting, saved answer or form change may still clear one. The same list as
// `packages/domain`'s `NO_FIX_QUESTION_REASONS` (held equal by its parity test), which lets Paul say
// he applied himself. Other question codes stay Northstar's to finish (settings, typed answers,
// drafts): showing the job site then could send the application twice.
export const NO_FIX_CODES = [
  "too_long",
  "not_a_choice",
  "missing_slot",
  "unsafe_company",
  "no_choice_answer",
  "page_challenge",
  "not_a_form",
  "no_apply_page",
  "account_wall_not_ready",
  "required_disclosure",
];

// Whether to offer Paul the job site for a question stop. A by-hand site's stop has its own section.
export function stoppedOnQuestions(needs: Record<string, number> | null): boolean {
  if (needs === null || Object.hasOwn(needs, "apply_by_hand")) return false;
  return NO_FIX_CODES.some((code) => Object.hasOwn(needs, code));
}

export const APPLY_YOURSELF_HEADING = "Or apply on the job site yourself";
// Pressing "I applied" stops Northstar from preparing it again once a later change clears the stop.
export const APPLY_YOURSELF_HINT =
  "If Northstar can't answer these questions, you can send it yourself. Press I applied as soon as you do, so Northstar doesn't prepare it again.";

// The job's own posting, for a question stop: only an https link (`safeHref`).
export function applyYourselfLink(
  needs: Record<string, number> | null,
  postingUrl: string | null | undefined,
): { href: string; label: string } | null {
  if (!stoppedOnQuestions(needs) || !postingUrl) return null;
  const href = safeHref(postingUrl);
  return href ? { href, label: "Open the job posting" } : null;
}
