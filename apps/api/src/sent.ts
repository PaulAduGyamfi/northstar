import type { PackageAnswer, SentApplication } from "@northstar/db";
import { htmlText } from "@northstar/sources";
import { z } from "zod";
import { postingText, unhiddenText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// What Northstar actually sent for one application (NS-327, APPLY-008, DSH-006): when and on which
// site, who approved it, the confirmation the site showed, the answers as typed, and the approved
// request for the resume preview (`GET /approvals/resume`). Behind Paul's session, read-only. The
// answer is built field by field: never the contact details, files, apply URL, the page's HTML or
// its screenshot. bin.ts wires packages/db, tests fake it.

export type SentPorts = {
  // Null when Northstar never sent this application (or it isn't the candidate's).
  read: (applicationId: string) => Promise<SentApplication | null>;
  // The approved package's answers with their form labels (readPackageAnswers), never the
  // contact details; null when no package is stored behind the request.
  answers: (requestId: string) => Promise<PackageAnswer[] | null>;
};

const SentView = z.object({
  sentAt: z.string(),
  // The site's kind code; the page names it (siteName).
  ats: z.string(),
  approvedBy: z.enum(["you", "rule"]),
  // The confirmation page's visible words, or null when it had none.
  confirmation: z.string().nullable(),
  answers: z.array(z.object({ label: z.string(), value: z.string() })),
  requestId: z.string(),
  sameResume: z.boolean().nullable(),
});

// The employer's confirmation page as plain text: scripts and markup dropped, hidden characters
// removed and cut short by postingText, so only words reach the page, never HTML. The page may
// repeat Paul's own name or email ("we sent a confirmation to …"): it goes back only to him.
export function confirmationText(html: string): string | null {
  const text = postingText(htmlText(html));
  return text.length > 0 ? text : null;
}

// Each answer the approved package filled, with what the proof says was actually typed. A field
// the proof has no value for was never typed, so it is left out; the contact fields aren't package
// answers, so they never appear.
export function sentAnswers(
  answers: PackageAnswer[],
  typed: Record<string, string | string[]>,
): { label: string; value: string }[] {
  return answers.flatMap((a) => {
    if (!Object.hasOwn(typed, a.fieldName)) return [];
    const value = typed[a.fieldName];
    const text = Array.isArray(value) ? value.join(", ") : (value ?? "");
    // The label is the employer's words. The value is Paul's own answer, shown whole as it went,
    // but a picked option is the employer's label too, so hidden characters go either way.
    return [{ label: postingText(a.label), value: unhiddenText(text) }];
  });
}

export function sentEndpoints(ports: SentPorts): AnyEndpoint[] {
  const view = endpoint({
    method: "GET",
    path: "/applications/sent",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    output: SentView,
    handler: async ({ id }) => {
      let found: SentApplication | null;
      let answers: PackageAnswer[] | null = null;
      try {
        found = await ports.read(id);
        if (found !== null) answers = await ports.answers(found.requestId);
      } catch {
        // The store couldn't be read: say so, never "not sent".
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (found === null) return { ok: false, status: 404, error: "not_sent" };
      return {
        ok: true,
        body: {
          sentAt: found.sentAt.toISOString(),
          ats: found.ats,
          approvedBy: found.approvedBy === "policy" ? "rule" : "you",
          confirmation: confirmationText(found.confirmationHtml),
          answers: sentAnswers(answers ?? [], found.fieldValues),
          requestId: found.requestId,
          sameResume: found.sameResume,
        },
      };
    },
  });
  return [view];
}
