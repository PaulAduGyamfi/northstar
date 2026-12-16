import { classifyByRules } from "./classify-rules.js";
import type { FullMessage } from "./gmail.js";
import { tagFromDeliveredTo } from "./link/tag.js";
import { hasVerificationCode, hasVerificationSubject } from "./verify/detect.js";

const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
// Ashby imports the board slug (example-corp or examplecorp). Ignore only slug separators.
const companyKey = (s: string) => s.replace(/[ _-]/g, "");
const negative =
  /\b(?:unfortunately|regret to|not (?:yet )?(?:been |be )?(?:receive|submit|accept|process|complete)\w*|not (?:be )?(?:proceeding|moving forward|selected|received|submitted|complete)|other candidates|decided (?:to|not)|unsuccessful|incomplete|withdrawn|rejected|finish (?:your|the) application|complete your application|verify your email|verification code)\b/i;

// Use only after the link step authenticated the sender for this application. Require the
// original Delivered-To tag again, plus receipt wording naming the employer. A general
// "interest" subject needs an explicit acknowledgement of applying for this exact role.
export function matchesTaggedReceipt(
  mail: FullMessage,
  expected: { gmailMessageId: string; tag: string; company: string; title: string },
): boolean {
  const tag = tagFromDeliveredTo(mail.deliveredTo);
  if (
    mail.id !== expected.gmailMessageId ||
    tag.kind !== "tag" ||
    tag.tag !== expected.tag ||
    mail.labelIds?.some((l) => ["SENT", "DRAFT", "SPAM", "TRASH"].includes(l)) ||
    hasVerificationSubject(mail.subject) ||
    hasVerificationCode(mail.senderDomain, mail.body)
  )
    return false;
  const subject = normalize(mail.subject).replace(/[.!]$/, "");
  const body = normalize(mail.body);
  const company = normalize(expected.company).replace(/[.!]$/, "");
  const title = normalize(expected.title);
  if (
    !companyKey(company) ||
    !title ||
    hasVerificationSubject(body) ||
    negative.test(body) ||
    negative.test(subject)
  )
    return false;
  const role =
    /(?:thank you|thanks)(?: so much)? for applying (?:to|for) (?:the )?([^.!?]{1,180}?) (?:role|position)\b/.exec(
      body,
    )?.[1];
  if (role && role !== title) return false;
  // A company-only subject may name the role in the body instead. Match the whole
  // title, including commas and punctuation. A different role at this employer is unsafe.
  const named = /(?:received|review) your application for (?:the )?(.+)/.exec(body)?.[1];
  if (
    named &&
    !(
      named.startsWith(title) &&
      /^(?:$|[.!?]|, (?:and|we)| (?:role|position|at)\b)/.test(named.slice(title.length))
    )
  )
    return false;
  const interest = /^(?:thanks|thank you) for your interest in (.+)$/.exec(subject)?.[1];
  if (interest) return companyKey(interest) === companyKey(company) && role === title;
  const prefix = `confirmation- your ${title} application with `;
  if (subject.startsWith(prefix))
    return companyKey(subject.slice(prefix.length)) === companyKey(company);
  const confirmation = classifyByRules({
    subject: subject
      .replace(/^you['’]re in! /, "")
      .replace("applying to work with ", "applying to "),
  });
  return (
    confirmation !== null &&
    companyKey(confirmation.company) === companyKey(company) &&
    (confirmation.role === null || confirmation.role === title)
  );
}
