import { z } from "zod";

// Drafted replacements for the Profile grade's text fixes (NS-558 slice 2, GRD-003): which fixes
// offer a draft, and the words around it. The API drafts only on Paul's press, and every sentence
// cites his stories or resume lines. Nothing is stored or sent: he pastes it himself (ADR-0003).

// The fixes a model drafts for, by finding code, and the kind the API takes.
export const DRAFTABLE: Readonly<Record<string, "linkedin_about" | "github_readme">> = {
  linkedin_no_about: "linkedin_about",
  github_no_profile_readme: "github_readme",
};

// The headline fix needs no model: Paul's saved one-line summary is his headline (NS-231), shown
// with its own Copy button on that page.
export const HEADLINE_CODE = "linkedin_no_headline";
export const HEADLINE_HREF = "/settings/thesis";
export const HEADLINE_LINK = "Use your one-line summary as your headline";

// Whether drafting is on (`GET /profile/grade/drafting`). A failed read offers nothing.
export const DraftingBody = z.object({ on: z.boolean() });

// What `POST /profile/grade/draft` answers.
export const DraftedBody = z.object({
  text: z.string().min(1),
  cites: z.number().int().nonnegative(),
});

export const DRAFT_LABEL = "Draft it";
export const DRAFTING_LABEL = "Drafting…";
// The route has a two-minute limit; the page waits a little longer.
export const DRAFT_TIMEOUT_MS = 130_000;

export const DRAFT_NOTE =
  "Here is a draft. Read it, change what you like, then paste it yourself. Northstar never posts it.";
export const COPIED = "Copied. Paste it into your profile.";
export const COPY_FAILED = "Couldn't copy. Select the draft and copy it yourself.";
export const TIMED_OUT = "The draft took too long. Try again later.";

// How many of Paul's items the draft rests on, so he knows it says only what they say.
export function citesLine(cites: number): string {
  return cites === 1
    ? "Every sentence comes from 1 of your stories or resume lines."
    : `Every sentence comes from ${cites} of your stories and resume lines.`;
}

// What the page shows for the API's answer to "Draft it": the draft when the answer is one, else
// the words for its refusal code (an answer with no readable code reads as the general one).
export function answerView(
  ok: boolean,
  reply: unknown,
): { draft: z.infer<typeof DraftedBody> } | { message: string } {
  const drafted = ok ? DraftedBody.safeParse(reply) : null;
  if (drafted?.success) return { draft: drafted.data };
  const code =
    typeof reply === "object" && reply !== null && "error" in reply
      ? (reply as { error: unknown }).error
      : null;
  return { message: draftProblem(typeof code === "string" ? code : null) };
}

// Each answer that shows no draft, in words. An unknown code reads as the general one.
export function draftProblem(code: string | null): string {
  switch (code) {
    case "no_evidence":
      return "Add your resume or a story first, so there is something to draft from.";
    case "not_drafted":
      return "Northstar couldn't write a draft that sticks to your own words. Try again later.";
    case "off":
      return "Drafting isn't turned on.";
    case "paused":
      return "Drafting is paused right now. Try again later.";
    case "busy":
      return "A draft is already being written. Wait a moment, then try again.";
    default:
      return "The draft couldn't be made right now. Nothing is lost.";
  }
}
