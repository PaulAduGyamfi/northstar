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

export const DomainsBody = z.object({ companies: z.array(DomainCompany) });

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
