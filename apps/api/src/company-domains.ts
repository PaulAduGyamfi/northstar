import type {
  AnswerRefusal,
  CompanyDomainRefusal,
  CompanyDomains,
  DomainSuggestion,
} from "@northstar/db";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Company web addresses" on Settings (NS-369, #781): the app version of `jobs domains`. Each of
// Paul's companies with the web and mail addresses saved for it. Mail linking (NS-252), interview
// detection and "Read the company's website" (NS-283) read only these. Session only, and every
// change is Paul's, through setCompanyDomain and its own checks:
// - a plain domain only;
// - never one another company holds;
// - never a freemail, job-site, hosting or bare public-suffix domain.
// A refusal answers a fixed code, never the address back. bin.ts wires packages/db, tests fake it.
//
// Since NS-404 slice 2 the list also carries the addresses Northstar suggests (an email a tag
// linked whose sender Gmail vouched for, or the company's own job page), for Paul to answer Yes or
// No. Nothing is added until he says Yes, and then only through setCompanyDomain as his own entry.

export type CompanyDomainPorts = {
  list: () => Promise<CompanyDomains[]>;
  set: (input: {
    companyId: string;
    domain: string;
    action: "add" | "remove";
  }) => Promise<
    | { ok: true; value: { saved: boolean; domains: string[] } }
    | { ok: false; error: CompanyDomainRefusal }
  >;
  // Paul's open suggestions (NS-404): readDomainSuggestions.
  suggestions: () => Promise<DomainSuggestion[]>;
  // His answer to one: answerDomainSuggestion, which takes only an open suggestion.
  answer: (input: {
    companyId: string;
    domain: string;
    answer: "yes" | "no";
  }) => Promise<{ ok: true } | { ok: false; error: AnswerRefusal }>;
};

const CompanyView = z.object({
  companyId: z.string(),
  // The company's name as saved from a posting: shown as text, hidden characters removed.
  name: z.string(),
  domains: z.array(z.string()),
});

const SuggestionView = z.object({
  companyId: z.string(),
  // The company's stored name, cleaned for display like the list's.
  company: z.string(),
  // The address as stored: lower-case ASCII (a punycode name stays as it is, so no lookalike
  // letters reach the page).
  domain: z.string(),
  // Where it came from: an email Gmail vouched for, or the company's own job page.
  source: z.enum(["mail", "site"]),
  // A site suggestion's job title, cleaned like the name; null for mail (or a title that cleans
  // to nothing).
  jobTitle: z.string().nullable(),
});

// A stored domain is already checked; this only keeps the page from ever showing anything but
// plain address characters.
const PLAIN_DOMAIN = /^[a-z0-9.-]{1,253}$/;

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

// Each refusal as a status and a fixed code the page words.
function refusal(error: CompanyDomainRefusal) {
  if (error.kind === "InvalidDomain")
    return { ok: false, status: 400, error: "invalid_domain" } as const;
  if (error.kind === "SharedDomain")
    return { ok: false, status: 400, error: "shared_domain" } as const;
  if (error.kind === "UnknownCompany")
    return { ok: false, status: 404, error: "not_found" } as const;
  return { ok: false, status: 409, error: "held_by_other" } as const;
}

export function companyDomainEndpoints(ports: CompanyDomainPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/settings/domains",
    auth: "session",
    input: z.object({}),
    // `suggestions` is read apart, so the list still shows when it can't be read (null).
    output: z.object({
      companies: z.array(CompanyView),
      suggestions: z.array(SuggestionView).nullable(),
    }),
    handler: async () => {
      let companies: CompanyDomains[];
      try {
        companies = await ports.list();
      } catch {
        return unavailable;
      }
      let suggestions: z.infer<typeof SuggestionView>[] | null;
      try {
        suggestions = (await ports.suggestions())
          .filter((s) => PLAIN_DOMAIN.test(s.domain))
          .map((s) => ({
            companyId: s.companyId,
            company: postingText(s.company),
            domain: s.domain,
            source: s.source,
            jobTitle: s.jobTitle === null ? null : postingText(s.jobTitle) || null,
          }));
      } catch {
        suggestions = null;
      }
      return {
        ok: true,
        body: {
          companies: companies.map((c) => ({
            companyId: c.companyId,
            name: postingText(c.name),
            domains: c.domains,
          })),
          suggestions,
        },
      };
    },
  });

  const change = endpoint({
    method: "POST",
    path: "/settings/domains",
    auth: "session",
    // The address as Paul typed it: setCompanyDomain trims, lower-cases and checks it.
    input: z.object({
      companyId: z.uuid(),
      domain: z.string().min(1).max(300),
      action: z.enum(["add", "remove"]),
    }),
    output: z.object({ saved: z.boolean(), domains: z.array(z.string()) }),
    handler: async (input) => {
      try {
        const result = await ports.set(input);
        if (!result.ok) return refusal(result.error);
        return { ok: true, body: result.value };
      } catch {
        return unavailable;
      }
    },
  });

  // Paul's Yes or No to one suggestion (NS-404). Only an open suggestion is answered; Yes adds it
  // as his own entry, with setCompanyDomain's checks. A refusal is a fixed code.
  const answer = endpoint({
    method: "POST",
    path: "/settings/domains/answer",
    auth: "session",
    input: z.object({
      companyId: z.uuid(),
      domain: z.string().min(1).max(300),
      answer: z.enum(["yes", "no"]),
    }),
    output: z.object({ answered: z.literal(true) }),
    handler: async (input) => {
      try {
        const result = await ports.answer(input);
        // `held_by_other` only when another company took the address meanwhile; any other
        // refusal of the add is `not_added`, so the page never states the wrong cause.
        if (!result.ok) {
          const error =
            result.error.kind === "NotSuggested"
              ? "not_suggested"
              : result.error.reason === "ClaimedByOther"
                ? "held_by_other"
                : "not_added";
          return { ok: false, status: 409, error } as const;
        }
        return { ok: true, body: { answered: true } as const };
      } catch {
        return unavailable;
      }
    },
  });

  return [list, change, answer];
}
