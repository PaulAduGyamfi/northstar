import { z } from "zod";

// "Company web addresses" on Settings (NS-369, #781): the API's GET /settings/domains answer and
// its words. Each company has the web and mail addresses Paul saved for it. Northstar reads a
// company's own website only from these, and trusts its email only from these. Every refusal is
// worded here, never shown as the server's code.

export const DOMAINS_HREF = "/settings/domains";

export const DomainCompany = z.object({
  companyId: z.string(),
  name: z.string(),
  domains: z.array(z.string()),
});
export type DomainCompany = z.infer<typeof DomainCompany>;

// An address Northstar suggests for a company (NS-404 slice 2): from an email a tag linked whose
// sender Gmail vouched for, or from the company's own job page. Paul answers Yes or No; nothing
// is saved before his Yes.
export const DomainSuggestion = z.object({
  companyId: z.string(),
  company: z.string(),
  domain: z.string(),
  source: z.enum(["mail", "site"]),
  // A site suggestion's job title, as the API cleaned it; null for mail.
  jobTitle: z.string().nullable().default(null),
});
export type DomainSuggestion = z.infer<typeof DomainSuggestion>;

// `suggestions` is null when the API couldn't read them (and missing from an older API).
export const DomainsBody = z.object({
  companies: z.array(DomainCompany),
  suggestions: z.array(DomainSuggestion).nullable().default(null),
});

// The heading over the suggestions, on Settings and on Activity.
export const SUGGESTIONS_TITLE = "Is this the company's address?";

// What the suggestions are, and that nothing is saved before Paul says yes.
export const SUGGESTIONS_INTRO =
  "Northstar found these addresses. Nothing is saved until you say yes. Then email from it can update your applications.";

// How many suggestions Activity shows before pointing to Settings.
export const ACTIVITY_SUGGESTIONS = 3;

// What Activity shows: nothing when the list couldn't be read (Settings says so), else the first
// few, and whether to link to the rest.
export function activitySuggestions(all: readonly DomainSuggestion[] | null): {
  shown: DomainSuggestion[];
  more: boolean;
} {
  if (all === null) return { shown: [], more: false };
  return { shown: all.slice(0, ACTIVITY_SUGGESTIONS), more: all.length > ACTIVITY_SUGGESTIONS };
}

// The one question per suggestion, with the address as stored (plain letters only).
export function suggestionQuestion(s: DomainSuggestion): string {
  const company = s.company.trim() === "" ? "this company" : s.company;
  return `Is ${s.domain} the web address for ${company}?`;
}

// Why Northstar thinks so, in words. A site suggestion names its job, so Paul can tell a page that
// only claims the company's name (the job title is the posting's text, shown as text).
export function suggestionSource(s: Pick<DomainSuggestion, "source" | "jobTitle">): string {
  if (s.source === "mail") {
    return "An email about one of your applications came from it. Gmail checked the sender.";
  }
  return s.jobTitle === null
    ? "A job page for this company is on it."
    : `The job page for ${s.jobTitle} is on it.`;
}

// What happened after Yes or No, in words. Never the server's code or the address back.
export function answerWords(answer: "yes" | "no", status: number, body: unknown): string {
  const b = (body ?? {}) as { error?: unknown };
  if (status === 200) {
    return answer === "yes" ? "Saved the address." : "Okay. Northstar won't suggest it again.";
  }
  if (status === 401) return "You've been signed out. Sign in again, then try again.";
  if (b.error === "not_suggested") return "That one isn't waiting anymore. Nothing changed.";
  if (b.error === "held_by_other") {
    return "Another company on your list has that address now. Nothing changed.";
  }
  if (b.error === "not_added") return "Couldn't add that address. Nothing changed.";
  return "Couldn't save that right now. Nothing changed. Try again in a minute.";
}

// What the page says first: why these addresses matter.
export const DOMAINS_INTRO =
  "Save each company's own web address, like example.com. Northstar reads its website and trusts its email only from these.";

// An example of what to type, so nobody pastes a full link or an email address.
export const DOMAIN_HINT = "Type the address only, like example.com. Not a link or an email.";

// A company with no address yet, in words.
export const NO_ADDRESS = "No address saved yet.";

// What happened after Add or Remove, in words. Never the server's code or the address back.
export function domainWords(action: "add" | "remove", status: number, body: unknown): string {
  const b = (body ?? {}) as { saved?: unknown; error?: unknown };
  if (status === 200) {
    if (b.saved === false) {
      return action === "add"
        ? "That address was already saved."
        : "That address was already gone.";
    }
    return action === "add" ? "Saved the address." : "Removed the address.";
  }
  if (status === 401) return "You've been signed out. Sign in again, then try again.";
  if (b.error === "invalid_domain") {
    return "That doesn't look like a web address. Type it like example.com.";
  }
  if (b.error === "shared_domain") {
    return "That address is shared by many people, like an email service or a job site. Use the company's own.";
  }
  if (b.error === "held_by_other") {
    return "Another company on your list has that address. Remove it there first.";
  }
  if (b.error === "not_found") return "This company isn't there anymore. Reload the page.";
  return "Couldn't save that right now. Nothing changed. Try again in a minute.";
}
