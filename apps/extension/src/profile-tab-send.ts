import type { Settings } from "./settings.js";

// Sends the profile tab's three yes/no facts to Northstar (NS-530 slice 7b). Kept apart from the
// tab reader so the file that builds a request never names the site it read.

export type ProfileFacts = { headline: boolean; about: boolean; featured: boolean };

// A store and a short answer: a minute is plenty, and the popup never waits forever (RES-005).
export const PROFILE_TAB_TIMEOUT_MS = 60_000;

export function profileTabRequest(
  settings: Settings,
  facts: ProfileFacts,
): { url: string; init: RequestInit } {
  return {
    url: `${settings.apiOrigin}/extension/profile-tab`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${settings.token}` },
      // Exactly the three booleans: the server refuses anything else.
      body: JSON.stringify({
        headline: facts.headline === true,
        about: facts.about === true,
        featured: facts.featured === true,
      }),
      signal: AbortSignal.timeout(PROFILE_TAB_TIMEOUT_MS),
    },
  };
}

// Worded from the status and the count only, never from anything else the server sends.
export function profileTabResult(status: number, body: unknown): string {
  if (status === 401 || status === 403)
    return "Your extension key was not accepted. Check the extension's options.";
  if (status === 503) return "Northstar couldn't save the check. Try again in a minute.";
  if (status === 0) return "Northstar didn't answer. Check that it's running, then try again.";
  const findings =
    status === 200 && body && typeof body === "object" && "findings" in body ? body.findings : null;
  if (!Array.isArray(findings)) return "Northstar couldn't check this profile. Try again.";
  if (findings.length === 0) return "Checked. Nothing to fix on this profile.";
  // The findings and what each is worth show on Account → My profile → Profile grade (NS-554).
  return `Checked. Northstar found ${findings.length} ${findings.length === 1 ? "thing" : "things"} to improve. See ${findings.length === 1 ? "it" : "them"} under Profile grade in Northstar.`;
}
