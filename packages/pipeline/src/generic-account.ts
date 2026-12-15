import {
  assignTag,
  type Db,
  readAccountTenant,
  readConsentPolicy,
  registerTenant,
} from "@northstar/db";
import {
  accountTenantOf,
  type CandidateId,
  type ContactDetails,
  generateMailTag,
  isTaggableAddress,
  type PackageAccount,
  portalTenant,
  taggedAddress,
} from "@northstar/domain";

// The general filler package's account part (ADR-0039 item 1, NS-322): for an apply page on a job
// site behind an account wall (Workday today, `accountTenantOf`), the producer registers the
// tenant and gives it its own tagged address (item 6, VER-007) before it builds the package, so the
// package's account email is the registry's. The mode comes from the stored status, as the Gate
// derives it again inside the filing (`deriveAccount`); the Gate's word is final. Plain code over
// the database; nothing is opened, typed or sent here.

export type AccountPart =
  // Not a job site with an account wall: the package has no account part.
  | { kind: "none" }
  | { kind: "account"; account: PackageAccount }
  // Northstar won't create an account there and can't sign in: Paul's own account (ADR-0039 item
  // 3), a tenant waiting on him or locked, or a sign-up the consent policy keeps for him.
  | { kind: "needs_you" };

// The package step's code for that stop (ADR-0039 item 1's `account_needs_you`).
export const ACCOUNT_NEEDS_YOU = "account_needs_you";

export async function accountPartFor(
  db: Db,
  input: {
    candidateId: CandidateId;
    applyUrl: string;
    contact: ContactDetails;
    portal?: "create" | "login";
  },
): Promise<AccountPart> {
  const tenant = input.portal ? portalTenant(input.applyUrl) : accountTenantOf(input.applyUrl);
  if (tenant === null) return { kind: "none" };
  // The registry first: a tenant registered earlier keeps its own address and site.
  let view = await readAccountTenant(db, input.candidateId, tenant.tenantKey);
  if (view === null) {
    if (input.portal === "login") return { kind: "needs_you" };
    // An address that can't take a tag (it already has its own `+` part) would make Paul's own
    // address the account's for good, and he may have an account there he never marked:
    // Northstar would sign up beside it (ADR-0039 item 3). So it waits for Paul (security review).
    if (!isTaggableAddress(input.contact.email)) return { kind: "needs_you" };
    // One address per tenant, kept for good once assigned, so every application there signs in
    // with the same one. Tagged only for a tenant Northstar registers itself.
    const { tag } = await assignTag(db, {
      candidateId: input.candidateId,
      target: { tenantKey: tenant.tenantKey },
      newTag: generateMailTag,
    });
    const registered = await registerTenant(db, {
      candidateId: input.candidateId,
      tenantKey: tenant.tenantKey,
      tenantUrl: tenant.tenantUrl,
      accountEmail: taggedAddress(input.contact.email, tag),
      actor: "agent:apply",
    });
    if (!registered.ok) return { kind: "needs_you" };
    view = await readAccountTenant(db, input.candidateId, tenant.tenantKey);
    if (view === null) return { kind: "needs_you" };
  }
  if (view.paulOwned || view.status === "needs_human" || view.status === "locked") {
    return { kind: "needs_you" };
  }
  // The Gate files an account only on the site it was registered on (`deriveAccount`): a tenant
  // first seen on another of Workday's data-centre hosts waits for Paul here, not as a refused
  // filing every run (reviewer).
  if (hostOf(view.tenantUrl) !== hostOf(input.applyUrl)) return { kind: "needs_you" };
  if (input.portal === "login" && view.status === "none") return { kind: "needs_you" };
  const mode = view.status === "active" ? "sign_in" : "create";
  // Until notices are checked one by one (ADR-0039 item 5), only the `auto` policy lets Northstar
  // make an account; under "ask per site" a sign-up waits for Paul, as the Gate requires.
  if (mode === "create" && (await readConsentPolicy(db, input.candidateId)) !== "auto") {
    return { kind: "needs_you" };
  }
  return {
    kind: "account",
    account: { tenantKey: tenant.tenantKey, mode, email: view.email, noticeSha256: null },
  };
}

// A URL's host, lowercased, or null when it isn't a URL (deriveAccount's own rule).
function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}
