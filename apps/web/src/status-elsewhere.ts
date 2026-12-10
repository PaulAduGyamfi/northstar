import { applicationLane } from "./activity";
import type { ApplicationView } from "./pipeline";

// Things that need Paul but live on other pages (#794): an application stopped for him, and an
// email that may change an application. The "needs your attention" push counts both and opens
// Status, so Status points to where each is decided. Counts come only from the pages' own lists
// (GET /applications, GET /inbox/status-proposals); a list that couldn't be read adds no line,
// never a guess and never a zero.

export type ElsewhereLine = { key: string; line: string; href: string; text: string };

// Applications stopped for Paul: Activity's "Needs you" lane, less the ones waiting for his OK in
// To approve, which has its own count and push.
export function stoppedForYou(apps: readonly ApplicationView[]): number {
  return apps.filter(
    (app) => applicationLane(app) === "attention" && app.status !== "awaiting_approval",
  ).length;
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
          ? "One application is waiting for you."
          : `${stopped} applications are waiting for you.`,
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
