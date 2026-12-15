import type { MessageHeaders } from "./gmail.js";
import { isStampedDelivery } from "./link/step.js";
import { ALERT_DOMAIN, authenticatedDomains, isAlertSender } from "./prefilter.js";

// Gmail sometimes quotes its eight-character DKIM signature prefix. Normalize
// only that final property of a DKIM pass. Other quotes and escapes (including
// quoted envelope addresses) still fail the shared Authentication-Results check.
const QUOTED_SIGNATURE =
  /(;\s*dkim=pass\s+(?:header\.[ids]=[^\s();"\\]+\s+){1,3}header\.b=)"([a-z0-9+/]{8})"(?=\s*(?:;|$))/gi;

export function trustedAlert(mail: MessageHeaders, mailbox: string): boolean {
  return (
    isAlertSender(mail.from) &&
    mail.senderDomain === ALERT_DOMAIN &&
    isStampedDelivery(mail, mailbox) &&
    !mail.labelIds?.some((l) => l === "SPAM" || l === "TRASH") &&
    authenticatedDomains(
      mail.authenticationResults?.replace(QUOTED_SIGNATURE, "$1$2") ?? null,
    ).includes(ALERT_DOMAIN)
  );
}

const BADGE =
  /^(?:Fast growing|Top applicant|Apply with resume & profile|Easy Apply|Actively recruiting|This company is actively hiring|Be an early applicant|Promoted)$/i;
const CONNECTIONS = /^(?:1 connection|(?:[2-9]|[1-9]\d{1,5}) connections)$/i;
const VIEW =
  /^View job:\s+https:\/\/(?:www\.)?linkedin\.com\/(?:comm\/)?jobs\/view\/([1-9]\d{0,19})\/?(?:[?#]\S*)?$/i;

type Card = { postingId: string; title: string; company: string; location: string };

// Gmail's plain-text alternative, in English. No URL, tracking value, subject,
// greeting or footer leaves this parser. Unknown layouts are skipped.
export function alertCards(body: string): Card[] {
  const cards = new Map<string, Card>();
  if (body.length > 500_000) return [];
  for (const block of body.split(/^[-]{8,}\s*$/m).slice(0, 100)) {
    const lines = block
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const end = lines.findIndex((line) => VIEW.test(line));
    const postingId = VIEW.exec(lines[end] ?? "")?.[1];
    if (!postingId) continue;
    const fields = lines.slice(0, end);
    if (/^Hi .+,$/.test(fields[0] ?? "")) fields.splice(0, 2);
    while (fields.length) {
      const last = fields.at(-1) ?? "";
      if (!BADGE.test(last) && !CONNECTIONS.test(last)) break;
      fields.pop();
    }
    const [title, company, location] = fields;
    if (
      fields.length !== 3 ||
      !title ||
      !company ||
      !location ||
      fields.some((s) => s.length > 200 || /[\p{Cc}\p{Cf}<>@]|https?:/iu.test(s))
    )
      continue;
    cards.set(postingId, { postingId, title, company, location });
  }
  return [...cards.values()];
}
