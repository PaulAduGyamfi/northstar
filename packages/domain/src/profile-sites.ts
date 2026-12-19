import { PROFILE_RULE_SITES, type ProfileSite } from "./approval.js";
import { genericHost, hostedAdapter } from "./generic-package.js";
import { ASHBY_HOST } from "./preparable.js";

// Names the job site a package sends on, for the built-in "Your profile only" rule (ADR-0093):
// the deterministic Greenhouse adapter, Ashby's own host or a hosted Lever posting. Any other
// site, or a URL that doesn't parse, is null: the rule never sends there. Read only from the
// stored package's own ATS and apply URL, never from a caller's word.
export function profileSiteOf(ats: string, applyUrl: string): ProfileSite | null {
  if (ats === "greenhouse") return "greenhouse";
  if (ats !== "generic") return null;
  const host = genericHost(applyUrl)?.replace(/\.+$/, "") ?? null;
  if (host === null) return null;
  if (host === ASHBY_HOST) return "ashby";
  if (hostedAdapter(host) === "lever") return "lever";
  return null;
}

// Whether a site name is one the rule may ever send on (a stored fact or a switch's suffix).
export function isProfileSite(value: string): value is ProfileSite {
  return (PROFILE_RULE_SITES as readonly string[]).includes(value);
}
