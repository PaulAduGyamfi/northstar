import type { Loops } from "./loops";

type ScanState = { headline: string; detail: string; tone: "working" | "off" | "trouble" };

// A completed pass is evidence of a check, not proof that a scan is happening this instant.
export function scanningState(loops: Loops | null): ScanState {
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
