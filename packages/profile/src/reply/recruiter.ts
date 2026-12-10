import {
  type InboundHeaders,
  type InvalidReply,
  parseReplyPackage,
  RECRUITER_REPLY_SENTENCES,
  RECRUITER_REPLY_THANKS,
  type RecruiterGradeLetter,
  type RecruiterReplyKind,
  type ReplyPackage,
  type Result,
  recruiterReplyKind,
  replyEnvelope,
  replyToOtherDomain,
} from "@northstar/domain";
import { displayName, isNoReplyAddress, type NoReplyAddress } from "./nudge.js";
import { greetingName } from "./validate.js";

// A reply to a graded recruiter email as the reply package the Gate files (REC-002, NS-238
// slice 2): plain code, no model, built like a follow-up nudge. The body is fixed text per kind
// that states no fact, figure, time, link, name (beyond the sender's checked first name) or
// commitment, so there's nothing to cite and nothing to invent (ADR-0004). fileReplyDraft files it
// as an `email_reply` for Paul's approval; nothing is sent (ADR-0002).

// The letters, kinds and sentences live in packages/domain since NS-408 (ADR-0051), so the Gate
// can check a stored reply against them; re-exported here under the same names.
export {
  RECRUITER_REPLY_SENTENCES,
  type RecruiterGradeLetter,
  type RecruiterReplyKind,
  recruiterReplyKind,
} from "@northstar/domain";

export type ArchiveSuggested = { kind: "ArchiveSuggested" };

// The reply's whole body: a greeting (the sender's first name only when greetingName accepts it),
// a thank-you and the kind's sentence.
export function recruiterReplyBody(
  kind: Exclude<RecruiterReplyKind, "archive">,
  senderName: string | null,
): string {
  const name = greetingName(senderName);
  const greeting = name === null ? "Hi," : `Hi ${name},`;
  return `${greeting} ${RECRUITER_REPLY_THANKS} ${RECRUITER_REPLY_SENTENCES[kind]}`;
}

export function recruiterReplyPackage(input: {
  gmailMessageId: string;
  threadId: string;
  inbound: InboundHeaders;
  grade: RecruiterGradeLetter;
}): Result<ReplyPackage, InvalidReply | NoReplyAddress | ArchiveSuggested> {
  const kind = recruiterReplyKind(input.grade);
  // Before the envelope: an F gets no reply whatever its headers say.
  if (kind === "archive") return { ok: false, error: { kind: "ArchiveSuggested" } };
  const envelope = replyEnvelope(input.inbound);
  if (!envelope.ok) return envelope;
  if (isNoReplyAddress(envelope.value.to)) return { ok: false, error: { kind: "NoReplyAddress" } };
  // The From header's own name, never one the caller passes; none when a Reply-To redirects it.
  const from = input.inbound.from;
  const senderName = input.inbound.replyTo === null && from !== null ? displayName(from) : null;
  return parseReplyPackage({
    gmailMessageId: input.gmailMessageId,
    threadId: input.threadId,
    envelope: envelope.value,
    replyToOtherDomain: replyToOtherDomain(input.inbound),
    body: recruiterReplyBody(kind, senderName),
    cites: [],
    followUps: [],
  });
}
