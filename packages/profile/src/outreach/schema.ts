import { z } from "zod";

// The structured output of the outreach-draft route (OUT-004, NS-538): a short note to one person
// at a company Paul applies to. As in a reply, every sentence about Paul cites his stories or
// atoms with a verbatim excerpt; a sentence that cites nothing is framing, and validate.ts holds
// framing to the fixed sentences code built for this person and job.
const Cite = z.object({
  // A story or atom id from the evidence the route was given.
  id: z.string().min(1),
  // An excerpt copied exactly from that item's text.
  quote: z.string().min(1),
});

const Sentence = z.object({
  text: z.string().min(1),
  // Empty: framing. Otherwise a claim, checked like an answer-draft sentence.
  cites: z.array(Cite),
});

export const OutreachDraft = z.object({
  // A greeting, why this person, one or two proof points, one small ask, a sign-off.
  sentences: z.array(Sentence).min(3).max(7),
});

export type OutreachDraft = z.infer<typeof OutreachDraft>;
