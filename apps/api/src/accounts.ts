import type { TenantView } from "@northstar/db";
import { ACCOUNT_STATUSES, accountTenantOf, oracleTenantOf, portalTenant } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Paul's employer accounts (NS-124, ACC-001): each tenant and its account status, for Settings →
// Accounts. Needs his session. It never returns the account email, a URL or anything from the
// vault: the list is built field by field, never spread.
//
// Since NS-322 slice 5 also Paul's "I already have an account here" (ADR-0039 item 3): he pastes a
// link to the site, code reads its tenant (`accountTenantOf`, never fetched), and the mark is
// stored under his own contact address, so Northstar never makes an account there beside his.
// This endpoint is the mark's only caller, always as Paul (a boundary test holds it).

// What storing the mark answered. The port reads Paul's contact address itself.
export type MarkResult =
  | { kind: "marked" }
  | { kind: "already_marked" }
  | { kind: "no_contact" }
  | { kind: "already_started" };

export type AccountsPorts = {
  listTenants: () => Promise<TenantView[]>;
  // Whether a password is sealed for the tenant (#794): a yes or no only, never a byte.
  hasPassword: (tenantKey: string) => Promise<boolean>;
  markPaulOwned: (tenant: { tenantKey: string; tenantUrl: string }) => Promise<MarkResult>;
};

const Accounts = z.object({
  items: z.array(
    z.object({
      tenantKey: z.string(),
      ats: z.string(),
      status: z.enum(ACCOUNT_STATUSES),
      createdAt: z.string(),
      changedAt: z.string().nullable(),
      paulOwned: z.boolean(),
      // Whether Northstar saved a password here: "Reveal password" shows only then (#794).
      hasPassword: z.boolean(),
    }),
  ),
});

// A link, at most 2,000 characters (accountTenantOf reads no more).
const MarkInput = z.object({ link: z.string().min(1).max(2000) }).strict();
const Marked = z.object({ result: z.enum(["marked", "already_marked"]) });

export function accountsEndpoints(ports: AccountsPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/accounts",
    auth: "session",
    input: z.object({}),
    output: Accounts,
    handler: async () => {
      let tenants: TenantView[];
      try {
        tenants = await ports.listTenants();
      } catch {
        // The registry can't be read (Postgres down): the page says so.
        return { ok: false, status: 503, error: "unavailable" };
      }
      // A check that fails says "saved": Reveal then says plainly if nothing is (never hides one).
      const saved = await Promise.all(
        tenants.map((t) => ports.hasPassword(t.tenantKey).catch(() => true)),
      );
      return {
        ok: true,
        body: {
          items: tenants.map((t, i) => ({
            tenantKey: t.tenantKey,
            ats: t.ats,
            status: t.status,
            createdAt: t.createdAt.toISOString(),
            changedAt: t.changedAt?.toISOString() ?? null,
            paulOwned: t.paulOwned,
            hasPassword: saved[i] ?? true,
          })),
        },
      };
    },
  });
  const markMine = endpoint({
    method: "POST",
    path: "/accounts/mine",
    auth: "session",
    input: MarkInput,
    output: Marked,
    handler: async ({ link }) => {
      // Only a site Northstar knows has accounts; the link itself is never fetched or kept.
      const oracle = oracleTenantOf(link);
      let tenant =
        accountTenantOf(link) ??
        (oracle ? { tenantKey: oracle.tenantKey, tenantUrl: oracle.siteUrl } : null);
      let result: MarkResult;
      try {
        if (!tenant) {
          const portal = portalTenant(link);
          if (portal && (await ports.listTenants()).some((t) => t.tenantKey === portal.tenantKey))
            tenant = portal;
        }
        if (!tenant) return { ok: false, status: 400, error: "not_an_account_site" };
        result = await ports.markPaulOwned(tenant);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      switch (result.kind) {
        case "marked":
        case "already_marked":
          return { ok: true, body: { result: result.kind } };
        // No contact address to register it under: Settings → Contact first.
        case "no_contact":
        // Northstar already started an account there: an account of its own may exist.
        case "already_started":
          return { ok: false, status: 409, error: result.kind };
      }
    },
  });
  return [list, markMine];
}
