import { z } from "zod";
import { jobAnchor } from "./jobs";

// "Paste a job link" (NS-323, SRC-001) on Jobs and Today: the server's answer and the page's
// words, in everyday language (#574). The server decides everything; the checks here only keep an
// empty box from being sent.

export const AddedBody = z.object({
  status: z.enum(["saved", "already_saved", "needs_text", "not_a_job", "bad_link", "failed"]),
  askWhy: z.enum(["sign_in", "not_opened", "unreadable"]).nullable(),
  jobId: z.string().nullable(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  fit: z.object({ score: z.number(), band: z.enum(["queue", "suggest", "skip"]) }).nullable(),
  applied: z.boolean(),
  prepares: z.boolean(),
  canPrepare: z.boolean(),
  // Saved without its title or company (NS-338). Missing from an API served before it.
  draft: z.boolean().optional(),
});
export type Added = z.infer<typeof AddedBody>;

export const ADD_JOB_HEADING = "Add a job you found";
export const LINK_LABEL = "Paste the job's link";
export const ADD_BUTTON = "Add this job";
export const TEXT_LABEL = "Paste the job description";
export const SAVING = "Adding the job…";

// Why Northstar wants the description, said before the box opens.
export function askForText(why: Added["askWhy"]): string {
  if (why === "sign_in") {
    return "That site needs you to sign in, so Northstar can't open it. Copy the job description from the page and paste it below.";
  }
  if (why === "unreadable") {
    return "Northstar couldn't read that job site just now. Copy the job description from the page and paste it below.";
  }
  return "Northstar only opens links from the big job sites. Copy the job description from the page and paste it below.";
}

// The job's name as one line, or a plain stand-in when the posting gave none.
function jobName(a: Added): string {
  if (a.title && a.company) return `${a.title} at ${a.company}`;
  return a.title ?? a.company ?? "The job";
}

// How well it fits, in words a person says.
function fitWords(fit: Added["fit"]): string {
  if (fit === null) return "Northstar will work out how well it fits soon.";
  if (fit.band === "queue") return `It is a strong match: ${fit.score} out of 100.`;
  if (fit.band === "suggest") return `It is a fair match: ${fit.score} out of 100.`;
  return `It is not a close match: ${fit.score} out of 100.`;
}

// Where a saved job is (NS-338): its row under "Added by you" in Jobs, through the row's own
// anchor, so the link and the row can never disagree.
export const SEE_IT = "See it in Jobs";
export const jobHref = (jobId: string): string => `/jobs#${jobAnchor(jobId)}`;

export type AddedView =
  | {
      kind: "saved";
      lines: string[];
      offerPrepare: boolean;
      jobId: string | null;
      // Where to find it: its row in Jobs, or null when the server gave no id.
      seeIt: string | null;
    }
  | { kind: "needs_text"; line: string }
  | { kind: "problem"; line: string };

// The server's answer as what the page shows next.
export function addedView(a: Added): AddedView {
  switch (a.status) {
    case "saved":
    case "already_saved": {
      const lines = [
        a.status === "saved" ? `Added: ${jobName(a)}.` : `You already added ${jobName(a)}.`,
        // A draft has no score coming until its title and company are known.
        a.draft === true
          ? "Northstar couldn't read its title or company. It is under Added by you in Jobs."
          : fitWords(a.fit),
      ];
      if (a.applied) lines.push("This job already has an application. See it in My applications.");
      if (a.prepares) {
        lines.push(
          "Northstar will prepare an application soon, within your daily limit. It will wait under To approve.",
        );
      }
      // A strong match that can still get an application while preparing is off: offer the button.
      return {
        kind: "saved",
        lines,
        offerPrepare: a.canPrepare,
        jobId: a.jobId,
        seeIt: a.jobId === null ? null : jobHref(a.jobId),
      };
    }
    case "needs_text":
      return { kind: "needs_text", line: askForText(a.askWhy) };
    case "not_a_job":
      return {
        kind: "problem",
        line: "That doesn't look like a job. Check that you copied the whole job description.",
      };
    case "bad_link":
      return {
        kind: "problem",
        line: "That isn't a web link. Copy the address from the job's page, then try again.",
      };
    case "failed":
      return { kind: "problem", line: "Northstar couldn't add the job. Try again in a minute." };
  }
}

// A refusal or a lost answer, from the status code alone.
export function addFailedWords(status: number): string {
  if (status === 401) return "You are signed out. Sign in, then try again.";
  if (status === 503) return "Northstar's AI help is paused right now. Try again later.";
  if (status === 400) return "Northstar couldn't use that. Check the link, then try again.";
  return "Northstar couldn't add the job. Try again in a minute.";
}

// The POST body: the link, and the description once Paul pasted one.
export function addBody(url: string, text: string): string {
  const t = text.trim();
  return JSON.stringify(t === "" ? { url: url.trim() } : { url: url.trim(), text: t });
}

// Saving from a description waits on the AI help (its own limit is 180 s), then a scoring pass:
// wait as long as next.config's 240 s proxy limit allows, less a little.
export const ADD_JOB_TIMEOUT_MS = 230_000;
