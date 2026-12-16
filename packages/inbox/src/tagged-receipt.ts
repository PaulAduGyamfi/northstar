import { classifyByRules } from "./classify-rules.js";
import type { FullMessage } from "./gmail.js";
import { tagFromDeliveredTo } from "./link/tag.js";
import { hasVerificationCode, hasVerificationSubject } from "./verify/detect.js";

const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
// Ashby imports the board slug (example-corp or examplecorp). Ignore only slug separators.
const companyKey = (s: string) => s.replace(/[ _-]/g, "");
const negative =
  /\b(?:unfortunately|regret to|not (?:yet )?(?:been |be )?(?:receiv|submit|accept|process|complet|proceed|moving forward|select)\w*|other candidates|decided (?:to|not)|unsuccessful|incomplete|withdrawn|rejected|in draft|saved as a draft|(?:finish|complete|submit) (?:your|the|this) application|verify your email|verification code)\b/i;
const acknowledgement =
  /\b(?:we(?: have|'ve)? (?:just |successfully )?received your application|your application (?:has been|was|is) (?:successfully )?(?:received|submitted)|(?:thank you|thanks)(?: so much)? for applying\b|we(?:'ll| will| can't wait to| are excited to) review your application)/;

// Inspect each explicit role, including passive "your application for … has been received".
// Never interpolate job text in a regular expression. A prefix alone could match level II.
function matchingRoles(
  body: string,
  title: string,
  company: string,
): "none" | "match" | "conflict" {
  const mentions = /\b(?:your application for (?:the )?|applying for (?:the )?|applying to the )/g;
  let found = false;
  for (const mention of body.matchAll(mentions)) {
    const rest = body.slice(mention.index + mention[0].length);
    if (!rest.startsWith(title)) return "conflict";
    const after = rest.slice(title.length).replace(/^ (?:role|opening|position)\b/, "");
    const employer = /^ (?:at|with) (.+?)(?:[.!?](?: |$)|, |$)/.exec(after)?.[1];
    if (
      employer
        ? companyKey(employer) !== companyKey(company)
        : !/^(?:$|[.!?]|, (?:and|we)| [—–-] | (?:has been|was|is)\b)/.test(after)
    )
      return "conflict";
    found = true;
  }
  return found ? "match" : "none";
}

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
  const body = normalize(mail.body).replaceAll("’", "'");
  const company = normalize(expected.company).replace(/[.!]$/, "");
  const title = normalize(expected.title);
  if (
    !companyKey(company) ||
    !title ||
    hasVerificationSubject(body) ||
    !acknowledgement.test(body) ||
    negative.test(body.replace(/n't\b/g, " not")) ||
    negative.test(subject)
  )
    return false;
  const roles = matchingRoles(body, title, company);
  if (roles === "conflict") return false;
  const interest = /^(?:thanks|thank you) for your interest in (.+)$/.exec(subject)?.[1];
  if (interest) return companyKey(interest) === companyKey(company) && roles === "match";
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
