import { z } from "zod";
import {
  DuplicateOf,
  duplicateLine,
  fitWords,
  jobPage,
  notQueuedLine,
  openUnverifiedLine,
  postedWords,
  pressSubmitLine,
  safeLink,
  sameCompanyLine,
  whyLines,
} from "./jobs";
import { STATUS_WORDS } from "./pipeline";
import { inQueue, mayStar } from "./queue-actions";

// One job's own page (the job queue, slice 1; Paul: "inspect those jobs, like job description, see
// how much they're paying, see more details"). The API's answer and the plain words it is shown
// in. Every posting field is the employer's text, already cleaned by the API (hidden characters
// gone, cut to size); the page shows it as text only, never HTML, and links to the posting only
// when it is https.

export const JobDetailBody = z.object({
  id: z.string(),
  state: z.enum(["ready", "draft", "closed"]),
  title: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  remote: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  pay: z
    .object({
      min: z.number().nullable(),
      max: z.number().nullable(),
      currency: z.string().nullable(),
      period: z.enum(["year", "month", "hour"]).nullable(),
    })
    .nullable(),
  ageHours: z.number(),
  firstSeenOnly: z.boolean().optional(),
  description: z.array(z.string()),
  fit: z
    .object({
      score: z.number(),
      band: z.enum(["queue", "suggest", "skip"]),
      reason: z.string().nullable(),
      stretch: z.boolean(),
    })
    .nullable(),
  why: z
    .object({
      title: z.string(),
      levelMismatch: z.boolean(),
      pay: z.string(),
      place: z.string(),
      mustHave: z.object({ matched: z.number(), total: z.number() }),
      missing: z.array(z.string()),
      dealbreaker: z.boolean(),
    })
    .nullable(),
  url: z.string().nullable(),
  application: z
    .object({
      id: z.string(),
      status: z.string(),
      kept: z.boolean().optional(),
      // Paul removed it and may put it back (NS-417). Optional: an older API sends none.
      canPutBack: z.boolean().optional(),
    })
    .nullable(),
  // As on Jobs (NS-354, NS-374 finding 6). Optional: an API served before them sends neither.
  appliedAtCompany: z.boolean().optional(),
  // NS-409. Optional: an API served before it sends none.
  duplicateOf: DuplicateOf.nullable().optional(),
  notQueued: z.enum(["cant_prepare", "too_old", "needs_google"]).nullable().optional(),
  // NS-477. Optional: an API served before it sends none.
  pressSubmit: z.literal(true).optional(),
  // NS-592: Northstar can't check whether this posting is still open. Only present when true.
  openUnverified: z.literal(true).optional(),
});
export type JobDetailView = z.infer<typeof JobDetailBody>;

export { jobPage };

const PERIOD_WORDS = { year: "a year", month: "a month", hour: "an hour" } as const;
// The currencies written with their sign; any other code is written after the amount.
const SIGNS: Record<string, string> = { USD: "$", GBP: "£", EUR: "€", CAD: "CA$", AUD: "A$" };

const amount = (n: number, currency: string | null): string => {
  const digits = Math.round(n).toLocaleString("en-US");
  if (currency === null) return digits;
  const sign = SIGNS[currency];
  return sign === undefined ? `${digits} ${currency}` : `${sign}${digits}`;
};

// The pay the posting states, in words ("$150,000 to $180,000 a year"), or null when it states
// none. Never a guess: a posting with no pay says so on the page.
export function payWords(pay: JobDetailView["pay"]): string | null {
  if (pay === null || (pay.min === null && pay.max === null)) return null;
  const per = pay.period === null ? "" : ` ${PERIOD_WORDS[pay.period]}`;
  if (pay.min !== null && pay.max !== null && pay.min !== pay.max) {
    return `${amount(pay.min, pay.currency)} to ${amount(pay.max, pay.currency)}${per}`;
  }
  if (pay.min !== null && pay.max !== null) return `${amount(pay.min, pay.currency)}${per}`;
  if (pay.min !== null) return `From ${amount(pay.min, pay.currency)}${per}`;
  return `Up to ${amount(pay.max as number, pay.currency)}${per}`;
}
export const NO_PAY = "The posting doesn't say what it pays.";

const REMOTE_WORDS = { remote: "Remote", hybrid: "Hybrid", onsite: "On site" } as const;

export const STATE_WORDS = {
  ready: null,
  draft: "Northstar couldn't read this job's title or company.",
  closed: "The job posting has closed.",
} as const;
export const NO_DESCRIPTION = "Northstar has no description saved for this job.";
export const DESCRIPTION_HEADING = "About the job";
export const OPEN_POSTING = "Open the job posting";
export const SEE_APPLICATION = "See your application";
export const BACK_TO_JOBS = "Back to Jobs";

export type JobPageView = {
  title: string;
  where: string;
  posted: string;
  pay: string;
  fit: string;
  why: string[];
  state: string | null;
  description: string[];
  link: string | null;
  // Its application's status in words and its page, or null with none.
  application: { words: string; href: string } | null;
  // "Star it" and "Remove from queue" (NS-405 slice 2), while its application hasn't gone out.
  queue: { applicationId: string; kept: boolean; canStar: boolean } | null;
  // "Put it back" (NS-417): the application Paul removed, while he may still put it back.
  putBack: string | null;
  // The job's id for "Prepare an application", only when it can still get one.
  queueId: string | null;
  // Why Northstar won't prepare it by itself, said beside that button (as on Jobs).
  sameCompany: string | null;
  // The same role as a job he already applied to (NS-409), with a link to that application.
  duplicate: ReturnType<typeof duplicateLine>;
  notQueued: string | null;
  // NS-477: Paul presses Submit on the job's own site; the extension fills the form.
  pressSubmit: string | null;
  // NS-592: Northstar can't check whether the posting is still open.
  openUnverified: string | null;
};

const isStatus = (s: string): s is keyof typeof STATUS_WORDS => Object.hasOwn(STATUS_WORDS, s);

export function jobPageView(j: JobDetailView): JobPageView {
  const mode = j.remote === null ? null : REMOTE_WORDS[j.remote];
  const place = [j.company, j.location, mode === j.location ? null : mode].filter(
    (x): x is string => x !== null,
  );
  return {
    title: j.title ?? "Untitled job",
    where: place.length === 0 ? "Company and place unknown" : place.join(" · "),
    posted: postedWords(j),
    pay: payWords(j.pay) ?? NO_PAY,
    fit: fitWords(j.fit, null, j.why),
    why: whyLines(j.why),
    state: STATE_WORDS[j.state],
    description: j.description,
    link: safeLink(j.url),
    application:
      j.application === null
        ? null
        : {
            // An unknown status code is never shown raw.
            words: isStatus(j.application.status)
              ? STATUS_WORDS[j.application.status]
              : "You have an application for this job.",
            href: `/pipeline/${encodeURIComponent(j.application.id)}`,
          },
    queue:
      j.application !== null && inQueue(j.application.status)
        ? {
            applicationId: j.application.id,
            kept: j.application.kept === true,
            canStar: mayStar(j.application.status),
          }
        : null,
    putBack: j.application?.canPutBack === true ? j.application.id : null,
    queueId:
      j.application === null && j.state === "ready" && !j.duplicateOf?.confirmed ? j.id : null,
    sameCompany: j.state === "ready" ? sameCompanyLine(j) : null,
    duplicate: j.state === "ready" ? duplicateLine(j) : null,
    notQueued: j.state === "ready" ? notQueuedLine(j) : null,
    pressSubmit: pressSubmitLine(j),
    openUnverified: j.state === "ready" ? openUnverifiedLine(j) : null,
  };
}
