import { z } from "zod";

const count = z.number().int().nonnegative().optional();
const LinkProgress = z.object({
  state: z.enum(["connecting", "checking", "done", "unavailable", "stopped", "paused"]),
  checked: z.int().nonnegative(),
  found: z.int().nonnegative(),
  enriched: count,
  recovery: z
    .object({
      state: z.enum(["running", "done", "stopped", "failed", "paused"]),
      checked: z.int().nonnegative(),
      added: z.int().nonnegative(),
    })
    .optional(),
  ready: count,
  pending: count,
});
const AlertScan = z.object({
  state: z.enum([
    "running",
    "done",
    "failed",
    "connect",
    "reconnect",
    "setup",
    "reads_paused",
    "feeds_paused",
  ]),
  checked: count,
  total: count,
  listings: count,
  links: LinkProgress.optional(),
});
export type AlertScan = z.infer<typeof AlertScan>;

export const ManualStatus = z.object({
  state: z.enum(["idle", "running", "done", "busy", "nothing_due", "failed"]),
  linkedin: AlertScan.optional(),
  links: LinkProgress.optional(),
  scanId: z.uuid().optional(),
});
type ManualStatus = z.infer<typeof ManualStatus>;
export type ScanPhase = ManualStatus["state"] | "starting" | "unavailable";

// The API remembers the last outcome indefinitely. Announce it once, only
// to a page that actually observed this scan, then return to the schedule.
export function scanPhase(wasRunning: boolean, next: ManualStatus["state"]): ScanPhase {
  return wasRunning || next === "running" ? next : "idle";
}

export function scanUpdate(wasRunning: boolean, status: ManualStatus, previous?: AlertScan) {
  const phase = scanPhase(wasRunning, status.state);
  let linkedin = phase === "idle" ? undefined : status.linkedin;
  if (linkedin && status.links) {
    // Raw Gmail totals include postings without any employer destination.
    linkedin = { ...linkedin, links: status.links, listings: status.links.ready };
  }
  // A count read can lag the worker. Keep the last available count during
  // this pass so a temporary miss doesn't hide the link while it has focus.
  if (
    wasRunning &&
    previous?.state === "running" &&
    previous.listings !== undefined &&
    linkedin?.state === "running" &&
    linkedin.listings === undefined &&
    linkedin.total === previous.total &&
    linkedin.checked !== undefined &&
    linkedin.checked >= (previous.checked ?? 0)
  ) {
    linkedin = { ...linkedin, listings: previous.listings };
  }
  return {
    phase,
    linkedin,
    // The Gmail import can succeed even when no boards were checked.
    finished: wasRunning && phase !== "running",
  };
}

// A duplicate posting can move to the top without changing the total.
// A finished Gmail pass can also resolve links while boards are still running.
export function alertPageChanged(previous: AlertScan | undefined, next: AlertScan) {
  if (
    next.links &&
    (next.listings !== previous?.listings ||
      next.links.found !== previous?.links?.found ||
      next.links.enriched !== previous?.links?.enriched)
  )
    return true;
  if (next.state !== "running") {
    return (
      previous?.state !== next.state && (previous?.state === "running" || next.state === "done")
    );
  }
  // A link-aware scan reports usable results separately. A Gmail count
  // change alone only moves the progress display. The final read also
  // catches changes in duplicate order or board attribution.
  if (next.links?.ready !== undefined && previous?.links?.ready !== undefined) return false;
  return (
    (next.checked !== undefined && next.checked > 0 && next.checked !== previous?.checked) ||
    (next.listings !== undefined && next.listings !== previous?.listings)
  );
}

export const ALERTS_HREF = "/jobs#matched-jobs";

type Detail = { detail: string; link?: { href: string; label: string } };
const settings = { href: "/settings/google", label: "Google settings" };
const switches = { href: "/health#pause-or-resume", label: "Pause or resume" };
export const alertHelp = {
  setup: { detail: "Set up Google access to read new job alerts.", link: settings },
  connect: { detail: "Connect Gmail to read new job alerts.", link: settings },
  reconnect: { detail: "Reconnect Gmail to resume reading job alerts.", link: settings },
  reads_paused: { detail: "Gmail checks are paused.", link: switches },
  feeds_paused: { detail: "Job feeds are paused.", link: switches },
};

export function alertMessage(scan: AlertScan): Detail {
  const { links } = scan;
  if (!links) return mailMessage(scan);
  const { state, pending, found, checked, enriched, recovery } = links;
  const ready = links.ready ?? scan.listings;
  const showLink = ready
    ? { href: ALERTS_HREF, label: `View ${ready} ${ready === 1 ? "listing" : "listings"}` }
    : undefined;
  const status = mailMessage(scan);
  const help = scan.state !== "running" && scan.state !== "done";
  const gmail =
    scan.state === "done" &&
    scan.total !== undefined &&
    (pending || checked || recovery?.checked || recovery?.state === "running")
      ? `Gmail · ${scan.total} LinkedIn ${scan.total === 1 ? "email" : "emails"} checked`
      : status.detail;
  const link = help ? status.link : showLink;
  // Details can arrive from a saved company URL even when Chrome is closed.
  // The combined count already includes those jobs. Never add them twice.
  const checkingSaved = recovery?.state === "running";
  const updated = enriched ?? recovery?.added;
  const progress = [];
  if (checkingSaved)
    progress.push(
      `${recovery.checked} saved ${recovery.checked === 1 ? "posting" : "postings"} checked`,
    );
  else if (state === "checking" && (pending || checked))
    progress.push(`${checked} ${checked === 1 ? "job" : "jobs"} checked`);
  else if (recovery?.state === "done" && recovery.checked && !updated)
    progress.push("No new details found for saved postings");
  if (found || (checked && !updated && !progress.length))
    progress.push(`${found} company ${found === 1 ? "link" : "links"} found`);
  if (updated) progress.push(`Details added for ${updated} ${updated === 1 ? "job" : "jobs"}`);
  let detail = progress.length ? `${gmail}\n${progress.join(" · ")}` : gmail;
  if (checkingSaved) return { detail, link };
  if (recovery?.state === "stopped") detail += " · Stopped checking company postings.";
  else if (recovery?.state === "failed")
    detail += " · Couldn’t finish checking saved postings. Try again.";
  else if (recovery?.state === "paused" && !help)
    detail += " · Checks for saved postings are paused.";
  else if (pending && state === "connecting") detail += " · Connecting to Chrome…";
  else if (pending && state === "unavailable")
    detail += " · Set up or reload the Northstar extension, then refresh this page.";
  else if (pending && state === "stopped")
    detail += " · Job check stopped. Check LinkedIn in Chrome and try again.";
  else if (pending && state === "paused" && !help) detail += " · LinkedIn checks are paused.";
  if (pending && !help)
    detail += ` · ${pending} ${pending === 1 ? "posting needs" : "postings need"} a link or job details`;
  return { detail, link };
}

function mailMessage({ state, checked, total, listings }: AlertScan): Detail {
  switch (state) {
    case "running":
      return {
        detail:
          checked !== undefined && total
            ? `Gmail · ${checked} of ${total} LinkedIn emails checked`
            : "Checking Gmail for LinkedIn alerts from the past 30 days.",
        link: listings
          ? {
              href: ALERTS_HREF,
              label: `View ${listings} ${listings === 1 ? "listing" : "listings"}`,
            }
          : undefined,
      };
    case "done":
      if (total === 0 && !listings) {
        return { detail: "No LinkedIn alerts found in Gmail in the past 30 days." };
      }
      if (total === undefined || listings === undefined) {
        return { detail: "Gmail checked for LinkedIn alerts from the past 30 days." };
      }
      return {
        detail: `Gmail · ${total} LinkedIn ${total === 1 ? "email" : "emails"} checked · ${listings} ${listings === 1 ? "listing" : "listings"} in 30 days`,
        link: listings ? { href: ALERTS_HREF, label: "View listings" } : undefined,
      };
    case "failed":
      return {
        detail: "Gmail check failed. Try again.",
        link: { href: "/health", label: "Open Status" },
      };
    default:
      return alertHelp[state];
  }
}
