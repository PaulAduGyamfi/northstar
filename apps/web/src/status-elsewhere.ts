import { segmentOf } from "./activity-feed";
import type { ApplicationView } from "./pipeline";

// Things that need Paul but live on other pages (#794): an application stopped for him, and an
// email that may change an application. The "needs your attention" push counts both and opens
// Status, so Status points to where each is decided. Counts come only from the pages' own lists
// (GET /applications, GET /inbox/status-proposals); a list that couldn't be read adds no line,
// never a guess and never a zero.

export type ElsewhereLine = { key: string; line: string; href: string; text: string };

// Applications stopped for Paul: Activity's "Needs you" bucket (`segmentOf`, the one every page
// counts by, NS-431), less the ones waiting for his OK in To approve, which has its own count and
// push. The line says "stopped" so it never reads as the whole Needs you count.
export function stoppedForYou(apps: readonly ApplicationView[]): number {
  return apps.filter((app) => segmentOf(app) === "needs" && app.status !== "awaiting_approval")
    .length;
}

export function elsewhereLines(
  apps: readonly ApplicationView[] | null,
  proposals: number | null,
): ElsewhereLine[] {
  const lines: ElsewhereLine[] = [];
  const stopped = apps === null ? 0 : stoppedForYou(apps);
  if (stopped > 0) {
    lines.push({
      key: "applications",
      line:
        stopped === 1
          ? "One application stopped and needs you to finish it."
          : `${stopped} applications stopped and need you to finish them.`,
      href: "/pipeline",
      text: "See your applications",
    });
  }
  if (proposals !== null && proposals > 0) {
    lines.push({
      key: "inbox",
      line:
        proposals === 1
          ? "One email may change an application."
          : `${proposals} emails may change an application.`,
      href: "/inbox",
      text: "Check them in the Inbox",
    });
  }
  return lines;
}
