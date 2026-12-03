import { z } from "zod";
import { whenFull } from "./feed-cards";
import type { ApplicationStatus } from "./pipeline";
import { siteName } from "./plain-words";

// "What was sent" on an application's page (NS-327 slice 2, APPLY-008, DSH-006): the API's
// `GET /applications/sent` answer, worded. The confirmation and labels are the employer's words,
// already plain text from the API; they are shown as text, never as HTML.

export const SentBody = z.object({
  sentAt: z.string(),
  ats: z.string(),
  approvedBy: z.enum(["you", "rule"]),
  confirmation: z.string().nullable(),
  answers: z.array(z.object({ label: z.string(), value: z.string() })),
  requestId: z.string(),
  sameResume: z.boolean().nullable(),
});
export type SentBody = z.infer<typeof SentBody>;

// When and where it went, and whose OK it went out on.
export function sentLine(body: SentBody, now: Date, zone?: string): string {
  return `Northstar sent it on ${siteName(body.ats)} ${sentWhen(body.sentAt, now, zone)}.`;
}

// whenFull's words fitted into a sentence: "2 hours ago", "yesterday at 3:05 PM", "on Monday at
// 3:05 PM", "on Nov 20 at 3:05 PM".
function sentWhen(iso: string, now: Date, zone?: string): string {
  const words = whenFull(iso, now, zone);
  if (words.endsWith("ago") || words === "just now" || words.startsWith("at a time")) return words;
  if (/^(Today|Yesterday) /.test(words)) return words.charAt(0).toLowerCase() + words.slice(1);
  return `on ${words}`;
}

export function approvedLine(body: SentBody): string {
  return body.approvedBy === "you"
    ? "It went out with your OK."
    : "It went out with an OK from one of your rules.";
}

// What the job site said back, or that it said nothing Northstar could read.
export const confirmationLead = (body: SentBody): string =>
  body.confirmation === null
    ? "The job site's last page had no words to show."
    : "The job site's last page said:";

// Only when the proof says another file went out than the one approved: a plain warning. Nothing
// when it is the same, or when Northstar can't tell.
export const resumeWarning = (body: SentBody): string | null =>
  body.sameResume === false ? "The resume that went out isn't the one you approved." : null;

export const NO_ANSWERS = "This application had no questions to answer.";

// The statuses an application reaches only once it went out. With no copy, Northstar can't show
// what went out: Paul may have sent it himself, or Northstar sent it but the job site's last page
// wasn't one it knew, and Paul confirmed it ("I submitted it"). So the line never says who sent it.
// Endings are left out: one may never have been sent at all.
const SENT_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  "submitted",
  "confirmed",
  "in_process",
  "offer",
]);

export const NO_COPY = "Northstar has no copy of what went out for this one.";

export function noCopyLine(status: ApplicationStatus): string | null {
  return SENT_STATUSES.has(status) ? NO_COPY : null;
}
