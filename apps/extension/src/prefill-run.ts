import {
  type ByHandTarget,
  type ByHandValues,
  byHandEntries,
  byHandFilledMessage,
  byHandMessage,
  byHandSite,
  byHandTarget,
  type FillPosition,
  type LabelFill,
  type LabelFillResult,
  type LabelledValue,
  labelFillEntries,
  labelFillTarget,
  looksLikeLabelFill,
  looksLikeValues,
  valuesRequest,
} from "./by-hand.js";
import type { PageCounts } from "./page-tally.js";
import {
  type Fill,
  type FillResult,
  type FillTarget,
  filledMessage,
  fillTarget,
  type PrefillPackage,
  packageRequest,
  prefillMessage,
  prefillPlan,
} from "./prefill.js";
import type { Settings } from "./settings.js";

// The popup's "Fill this form" (NS-192 slice 4, ADR-0030): the code Paul pasted from the "Needs
// your hands" card, sent once, then the fill on the tab he is on. Plain code over ports so tests
// use fakes; popup.ts only wires it to Chrome. The code is never stored or logged.

// The handoff's UUID, a dot, then the grant: 32 random bytes in base64url (apps/api/src/prefill.ts).
const CODE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i;

export function parsePrefillCode(raw: string): { handoffId: string; grant: string } | null {
  const match = CODE.exec(raw.trim());
  if (!match?.[1] || !match[2]) return null;
  return { handoffId: match[1].toLowerCase(), grant: match[2] };
}

export type PrefillPorts = {
  // The stored settings, checked like capture's (checkSettings).
  settings: () => Promise<{ ok: true; settings: Settings } | { ok: false; message: string }>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  // The active tab as Chrome reports it now (activeTab gives its URL after Paul's click).
  activeTab: () => Promise<{ id?: number; url?: string } | undefined>;
  // fillForm injected into that tab's main frame only, re-checking `at` in the page; null when
  // Chrome refused.
  inject: (tabId: number, fills: Fill[], at: FillTarget) => Promise<FillResult | null>;
  // fillByLabel injected into that tab's main frame only, re-checking the host in the page
  // (NS-402, ADR-0048); null when Chrome refused.
  injectByLabel: (
    tabId: number,
    entries: LabelledValue[],
    at: ByHandTarget,
    // Paul's employment record for date fields (NS-512); none for a handoff's labelled fill.
    positions: FillPosition[],
  ) => Promise<LabelFillResult | null>;
  // Told a finished page's counts (NS-524), so the one-click fill can keep its page tally. Counts
  // only; a fill that moved or that Chrome refused tells nothing.
  counted?: (counts: PageCounts) => void;
};

// A label fill's counts: the boxes left for Paul are counted, never named here.
function labelCounts(result: LabelFillResult): PageCounts {
  return {
    filled: result.filled,
    skipped: result.skipped,
    needsClick: result.needsClick?.length ?? 0,
  };
}

export const BAD_CODE_MESSAGE =
  "That isn't a code from Northstar. Copy the code for this application again.";
export const NO_TAB_MESSAGE = "There is no form open to fill.";
export const UNREACHABLE_MESSAGE =
  "Northstar isn't running on this computer. Start it, then try again.";
const NOT_FILLED_MESSAGE = "Chrome didn't let the extension fill this page, so nothing was filled.";

// The answer's shape, checked before prefillPlan reads it: a wrong answer from the API ends in a
// message instead of an exception that leaves the popup on "Filling…".
export function looksLikePackage(body: unknown): body is PrefillPackage {
  if (body === null || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  const c = b.contact as Record<string, unknown> | null | undefined;
  return (
    typeof b.ats === "string" &&
    typeof b.applyUrl === "string" &&
    typeof b.fields === "object" &&
    b.fields !== null &&
    typeof c === "object" &&
    c !== null &&
    typeof c.firstName === "string" &&
    typeof c.lastName === "string" &&
    typeof c.email === "string" &&
    (c.phone === null || typeof c.phone === "string")
  );
}

export async function runPrefill(rawCode: string, ports: PrefillPorts): Promise<string> {
  // A bad code sends nothing, so a typo never uses up a grant.
  const code = parsePrefillCode(rawCode);
  if (code === null) return BAD_CODE_MESSAGE;
  const checked = await ports.settings().catch(() => null);
  if (checked === null) return prefillMessage("");
  if (!checked.ok) return `${checked.message} Open the extension's options.`;

  // A tab on a site Paul applies to himself (NS-402) takes the by-hand read; any other tab the
  // handoff read, as before. The two host lists never overlap, so one code shape serves both,
  // and each grant store refuses the other's codes.
  const first = await ports.activeTab().catch(() => undefined);
  if (first?.url !== undefined && byHandSite(first.url) !== null) {
    return runByHand(code.handoffId, code.grant, checked.settings, ports);
  }

  const { url, init } = packageRequest(checked.settings, code.handoffId, code.grant);
  let res: Response;
  try {
    res = await ports.fetch(url, init);
  } catch {
    return UNREACHABLE_MESSAGE;
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error =
      body !== null && typeof body === "object" && "error" in body ? String(body.error) : "";
    // Not a handoff's grant: it may be a Copilot application's (NS-477), whose page can be on any
    // site. The handoff store reads nothing for a grant it never issued, so the code is still good.
    if (error === "grant_invalid") {
      return runByHand(code.handoffId, code.grant, checked.settings, ports);
    }
    return prefillMessage(error);
  }
  // A job site the general filler opened (NS-411, ADR-0051): its approved answers by label.
  if (looksLikeLabelFill(body)) return fillByLabels(body, ports);
  if (!looksLikePackage(body)) return prefillMessage("bad_answer");
  return fillPackage(body, ports);
}

// A deterministic package's fill (ADR-0029, ADR-0030), shared by the pasted code and (NS-522) the
// one-click match: only on the tab Paul is on now, only where prefillPlan accepts it.
export async function fillPackage(pkg: PrefillPackage, ports: PrefillPorts): Promise<string> {
  // The tab is read again here, after the network wait, so a tab Paul switched to meanwhile is
  // the one checked, and the fill goes to that same tab id.
  const tab = await ports.activeTab().catch(() => undefined);
  if (tab?.id === undefined || tab.url === undefined) return NO_TAB_MESSAGE;
  const plan = prefillPlan(pkg, tab.url);
  if (!plan.ok) return prefillMessage(plan.refusal);
  const at = fillTarget(tab.url);
  if (at === null) return prefillMessage("not_https");
  const result = await ports.inject(tab.id, plan.fills, at).catch(() => null);
  if (result === null) return NOT_FILLED_MESSAGE;
  // The page navigated away between the check and the fill: nothing was touched.
  if (result.moved) return prefillMessage("wrong_page");
  ports.counted?.({ filled: result.filled, skipped: result.skipped, needsClick: 0 });
  return filledMessage(result);
}

// The by-hand read and fill (NS-402, ADR-0048): Paul's stored details by label, only on the job's
// own by-hand site, in the tab's main frame.
async function runByHand(
  applicationId: string,
  grant: string,
  settings: Settings,
  ports: PrefillPorts,
): Promise<string> {
  const { url, init } = valuesRequest(settings, applicationId, grant);
  let res: Response;
  try {
    res = await ports.fetch(url, init);
  } catch {
    return UNREACHABLE_MESSAGE;
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error =
      body !== null && typeof body === "object" && "error" in body ? String(body.error) : "";
    return byHandMessage(error);
  }
  if (!looksLikeValues(body)) return byHandMessage("bad_answer");
  return fillValues(body, ports);
}

// Paul's stored values by label (ADR-0048), shared by the pasted code and (NS-522) the one-click
// match: only on the job's own site or the Copilot page the server named.
export async function fillValues(body: ByHandValues, ports: PrefillPorts): Promise<string> {
  // Read again after the network wait: the tab Paul is on now is the one checked and filled.
  const tab = await ports.activeTab().catch(() => undefined);
  if (tab?.id === undefined || tab.url === undefined) return NO_TAB_MESSAGE;
  // A Copilot page (NS-477) only on the host and path the server named; a by-hand site only on
  // that site's own target.
  const at =
    body.site === "employer"
      ? body.fillAt
        ? labelFillTarget(tab.url, body.fillAt)
        : null
      : byHandSite(tab.url) === body.site
        ? byHandTarget(tab.url)
        : null;
  if (at === null) return byHandMessage("wrong_site");
  const result = await ports
    .injectByLabel(tab.id, byHandEntries(body), at, body.positions ?? [])
    .catch(() => null);
  if (result === null) return NOT_FILLED_MESSAGE;
  // Moved partway (during a dropdown's wait): some fields may be filled, so never say none were.
  if (result.moved) return byHandMessage(result.filled > 0 ? "moved_partway" : "moved");
  ports.counted?.(labelCounts(result));
  return byHandFilledMessage(result);
}

// A general filler handoff's fill (NS-411, ADR-0051): the approved first-page answers by their
// labels, only on the tab the server named (the apply host and, on Ashby, the posting's path), in
// its main frame, through ADR-0048's fillByLabel, which checks the page's host and path again.
export async function fillByLabels(fill: LabelFill, ports: PrefillPorts): Promise<string> {
  // Read again after the network wait: the tab Paul is on now is the one checked and filled.
  const tab = await ports.activeTab().catch(() => undefined);
  if (tab?.id === undefined || tab.url === undefined) return NO_TAB_MESSAGE;
  const at = labelFillTarget(tab.url, fill.fillAt);
  if (at === null) return byHandMessage("wrong_site");
  const result = await ports
    .injectByLabel(tab.id, labelFillEntries(fill), at, [])
    .catch(() => null);
  if (result === null) return NOT_FILLED_MESSAGE;
  // Moved partway (during a dropdown's wait): some fields may be filled, so never say none were.
  if (result.moved) return byHandMessage(result.filled > 0 ? "moved_partway" : "moved");
  ports.counted?.(labelCounts(result));
  return byHandFilledMessage(result);
}
