// A reply to a graded recruiter email (REC-002, NS-238 slice 2) is fixed text chosen by code from
// the email's grade. It lives here since NS-408 (ADR-0053) so the Gate can check a stored reply's
// body against it; packages/profile builds the package and re-exports these names.

// The grade letters gradeRecruiterMessage gives (packages/sources) and recruiter_grade stores.
export type RecruiterGradeLetter = "A" | "B" | "C" | "D" | "F";
export type RecruiterReplyKind = "interested" | "more_info" | "decline" | "archive";

// REC-002: A or B is worth a conversation, C needs more facts first, D is a polite no. An F has a
// dealbreaker, an upfront fee or a request for sensitive data: replying confirms the address to a
// possible scammer, so the suggestion is to archive it and no reply is drafted.
export function recruiterReplyKind(grade: RecruiterGradeLetter): RecruiterReplyKind {
  if (grade === "A" || grade === "B") return "interested";
  if (grade === "C") return "more_info";
  return grade === "D" ? "decline" : "archive";
}

// One sentence per kind that gets a reply. None uses a commitment word (isCommitmentWord: so no
// "decline", "pay", "start" or "available"), a number or a link (a test checks). Migration 0156's
// commit-time check spells them again; a test holds the two equal.
export const RECRUITER_REPLY_SENTENCES: Record<Exclude<RecruiterReplyKind, "archive">, string> = {
  interested: "I'm interested in this role and would be glad to learn more about it.",
  more_info: "Could you share more about the role, the team and the company?",
  decline: "This role isn't the right fit for me right now, but I appreciate you thinking of me.",
};

// The thank-you between the greeting and the sentence.
export const RECRUITER_REPLY_THANKS = "Thank you for reaching out.";

// The greetings a fixed reply may open with: "Hi," or "Hi <Name>," with a plain ASCII first name,
// the same shape `isNudgeBody` accepts (the builder's own name check is stricter).
const GREETINGS = [/^Hi, /, /^Hi [A-Z][a-z]{1,39}, /];

// Whether a body is exactly the fixed reply for a letter (ADR-0053 item 2): a greeting, the
// thank-you and that letter's sentence, nothing else. An F has no reply, so nothing matches it.
export function isRecruiterReplyBody(body: string, grade: RecruiterGradeLetter): boolean {
  const kind = recruiterReplyKind(grade);
  if (kind === "archive") return false;
  const rest = `${RECRUITER_REPLY_THANKS} ${RECRUITER_REPLY_SENTENCES[kind]}`;
  return GREETINGS.some((greeting) => {
    const head = greeting.exec(body);
    return head !== null && body.slice(head[0].length) === rest;
  });
}
