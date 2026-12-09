import type { CompanyDomainRefusal, CompanyDomains } from "@northstar/db";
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
};

const CompanyView = z.object({
  companyId: z.string(),
  // The company's name as saved from a posting: shown as text, hidden characters removed.
  name: z.string(),
  domains: z.array(z.string()),
});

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
    output: z.object({ companies: z.array(CompanyView) }),
    handler: async () => {
      let companies: CompanyDomains[];
      try {
        companies = await ports.list();
      } catch {
        return unavailable;
      }
      return {
        ok: true,
        body: {
          companies: companies.map((c) => ({
            companyId: c.companyId,
            name: postingText(c.name),
            domains: c.domains,
          })),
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

  return [list, change];
}
