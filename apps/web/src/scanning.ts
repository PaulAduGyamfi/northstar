import type { Loops } from "./loops";
import { type AlertScan, alertMessage, type ScanPhase } from "./manual-scan";

export { type ScanPhase, scanPhase } from "./manual-scan";

type ScanState = { headline: string; detail: string; tone: "working" | "off" | "trouble" };

// A completed pass is evidence of a check, not proof that a scan is happening this instant.
function boardTime(at: string | null, zone: string, now?: number) {
  if (!at) return "No successful board scan yet";
  if (now !== undefined) {
    const minutes = Math.floor((now - Date.parse(at)) / 60_000);
    // Leave the full timestamp in Scan details, and on screen for clock skew.
    if (minutes >= 0) {
      if (!minutes) return "Scanned just now";
      if (minutes < 60) return `Scanned ${minutes}m ago`;
      if (minutes < 1440) return `Scanned ${Math.floor(minutes / 60)}h ago`;
      return `Scanned ${Math.floor(minutes / 1440)}d ago`;
    }
  }
  const time = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
    minute: "2-digit",
    second: "2-digit",
    timeZone: zone,
    timeZoneName: "short",
  }).format(new Date(at));
  return `Last board scan · ${time}`;
}

export function scanningState(loops: Loops | null, zone = "UTC"): ScanState {
  if (loops === null)
    return {
      headline: "Checking scan status",
      detail: "Northstar could not read the latest scan yet.",
      tone: "trouble",
    };
  const boards = loops.loops.find((loop) => loop.key === "board_poll");
  const discovery = loops.loops.find((loop) => loop.key === "discovery_seed");
  if (!boards || !discovery)
    return {
      headline: "Scan status unavailable",
      detail: "Open Status to check the background jobs.",
      tone: "trouble",
    };
  if (boards.setting?.on === false && discovery.setting?.on === false)
    return {
      headline: "Job search is paused",
      detail: "Turn on finding new companies and board checks in Settings to find matches.",
      tone: "off",
    };
  if (boards.lastPass?.outcome === "failed" || discovery.lastPass?.outcome === "failed")
    return {
      headline: "Job search needs attention",
      detail: "A recent check failed. Northstar will retry; open Status for details.",
      tone: "trouble",
    };
  if (
    (boards.setting?.on && boards.lastPass && boards.lastPass.minutesAgo > 5) ||
    (discovery.setting?.on && discovery.lastPass && discovery.lastPass.minutesAgo > 2160)
  )
    return {
      headline: "Job search has stopped checking",
      detail: "The latest background check is overdue. Open Status to see what stopped.",
      tone: "trouble",
    };
  if (boards.lastPass?.outcome === "off" && discovery.lastPass?.outcome === "off")
    return {
      headline: "Job search is paused",
      detail: "Background checks are off or still need setup. Open Status for the reason.",
      tone: "off",
    };
  const boardLine =
    boards.setting?.on === false
      ? "Watched board checks are off"
      : loops.lastBoardScan !== undefined
        ? boardTime(loops.lastBoardScan, zone)
        : boards.lastPass === null
          ? "Watched boards have not been checked yet"
          : `Watched boards checked ${ago(boards.lastPass.minutesAgo)}`;
  const discoveryLine =
    discovery.setting?.on === false
      ? "Finding new companies is off"
      : discovery.lastPass === null
        ? "Finding new companies has not run yet"
        : `New companies checked ${ago(discovery.lastPass.minutesAgo)}`;
  return {
    headline: "Looking for your next match",
    detail: `${boardLine}. ${discoveryLine}.`,
    tone: "working",
  };
}

function ago(minutes: number): string {
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"} ago`;
}

const boardResult = {
  done: "Job boards checked",
  failed: "Board check failed",
  busy: "Board check already running",
  nothing_due: "No boards due",
};

export function scanMessage(
  phase: ScanPhase,
  loops: Loops | null,
  zone = "UTC",
  linkedin?: AlertScan,
  now?: number,
): ScanState & { running: boolean; link?: { href: string; label: string } } {
  // A board check can finish before Gmail or fail independently. Only describe
  // both checks when the server reported them for this run.
  if (linkedin && phase !== "idle" && phase !== "starting" && phase !== "unavailable") {
    return {
      running: phase === "running",
      tone: phase === "failed" || linkedin.state === "failed" ? "trouble" : "working",
      headline:
        phase === "running"
          ? linkedin.links?.recovery?.state === "running"
            ? "Checking saved job details"
            : linkedin.state === "running"
              ? "Checking for jobs"
              : "Scanning job boards"
          : boardResult[phase],
      ...alertMessage(linkedin),
    };
  }
  const background = scanningState(loops, zone);
  const resting = { running: false, tone: background.tone };
  if (
    background.tone !== "working" &&
    (phase === "idle" || phase === "done" || phase === "busy" || phase === "nothing_due")
  ) {
    return { ...background, running: false };
  }
  switch (phase) {
    case "running":
      return {
        running: true,
        tone: "working",
        headline: "Scanning job boards",
        detail: "New matches will appear below.",
      };
    case "starting":
      return {
        ...resting,
        headline: "Starting a scan…",
        detail: "Requesting board and Gmail checks.",
      };
    case "unavailable":
      return {
        ...resting,
        tone: "trouble",
        headline: "Scan status unavailable",
        detail: "We couldn’t confirm the scan. Check Status for updates.",
      };
    case "failed":
      return { ...resting, tone: "trouble", headline: "Scan failed", detail: "Please try again." };
    case "busy":
      return {
        ...resting,
        headline: "A background check was already running",
        detail: "No extra scan was needed.",
      };
    case "nothing_due":
      return { ...resting, headline: "No boards due", detail: "Checks will resume on schedule." };
    default: {
      const boards = loops?.loops.find((l) => l.key === "board_poll");
      const checked = boards?.setting?.on !== false && boards?.lastPass?.outcome === "ran";
      return {
        ...resting,
        headline: phase === "done" ? "Scan complete" : "Job scan",
        detail:
          loops?.lastBoardScan !== undefined && boards?.setting?.on !== false
            ? boardTime(loops.lastBoardScan, zone, now)
            : checked && boards.lastPass
              ? `Checked ${ago(boards.lastPass.minutesAgo)}`
              : background.detail,
      };
    }
  }
}

// Decorative pins illustrate the user's job list. The API doesn't identify
// the company being checked. Empty positions become ordinary radar blips.
export function radarCompanies(jobs: readonly { company: string | null }[]) {
  const names = new Map<string, string>();
  for (const job of jobs) {
    const name = job.company?.trim();
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    if (names.size === 4) break;
  }
  return [...names.values()];
}
