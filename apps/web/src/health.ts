import { partName } from "./plain-words";
import { inGuide } from "./setup-guide";
import { type HealthView, isBuilt } from "./system";

// The Status page's top card (NS-302): what each part's state means for Paul, problems first,
// working parts folded away. The server's own reason stays behind "Show details", except a
// board's, whose meaning already says the same and where to act.

type Part = HealthView["subsystems"][number];
// What meaningOf needs of a part: its code, what kind of part it is, its state and the server's
// reason (read only to tell a stopped job board from one that is still retrying).
// `cause` (NS-367) says why the sending pool stopped, so it is worded without matching the reason.
type PartState = {
  subsystem: string;
  kind: Part["kind"];
  health: Part["health"];
  reason: string;
  cause?: Part["cause"];
};

export type ProblemRow = {
  key: string;
  health: "degraded" | "down";
  // The status in words, beside its color (WCAG 1.4.1).
  label: string;
  // What it means for Paul, as one sentence or two.
  meaning: string;
  // The server's own reason, for "Show details" only; null when there is none to show.
  detail: string | null;
  // Where Paul can act on it, when that is another page.
  link: { href: string; text: string } | null;
};

export type StatusView = {
  summary: string;
  // The problems that need a look, less what Paul paused himself.
  needs: number;
  problems: ProblemRow[];
  // The parts that work, by name, each name once, behind "Show details".
  working: string[];
};

// A part's status in a word or two, which never contradicts its meaning (NS-312): only a switch
// Paul paused and a background process that isn't running are stopped. A board whose checks kept
// failing is still checked once a day or less (NS-374 item 33). Anything else is still being retried, so
// it reads as such, however bad it is.
export function labelOf(p: PartState): string {
  if (p.kind === "switch") return "Paused";
  if (isSlowBoard(p)) return "Checked now and then";
  if (p.kind === "worker") return "Not running";
  // A sign-in Google stopped honouring (NS-360): only Paul connecting again fixes it.
  if (p.kind === "connection") return "Needs reconnecting";
  // A setting Paul changes before it can work: the sending browser (NS-360 slice 2) or scoring's
  // inputs, a resume and job preferences (NS-379).
  if (p.kind === "setup") return "Needs setting up";
  return p.kind === "dependency" && p.health === "down" ? "Not answering" : "Having trouble";
}

// A board's state comes only as the server's reason (packages/domain health.ts `fromWatch`:
// "Checking … only once a day …" or "Checking … less often …"). Matching its first words is
// brittle; a reason it doesn't recognise reads as still retrying, which the Companies page then
// corrects.
const isSlowBoard = (p: PartState) =>
  p.kind === "board" && p.reason.startsWith("Checking this company's job board only once a day");

const COMPANIES = { href: "/settings/companies", text: "Go to Companies to watch" };
const RECONNECT = { href: "/settings/google", text: "Go to Gmail and Calendar" };
// Where sending can be turned off while the browser isn't set up (NS-360 slice 2).
const FEATURES = { href: "/settings/features", text: "Go to What Northstar does for you" };

// Scoring's inputs (NS-379): one part per missing input, each sending Paul to the page that adds it.
// Codes as in packages/domain's health.ts (SCORING_RESUME_PART, SCORING_PREFERENCES_PART).
const SCORING: Record<string, { meaning: string; link: { href: string; text: string } }> = {
  "scoring:resume": {
    meaning:
      "Northstar can't score new jobs until you add your resume. It still saves them, and scores them once you add it.",
    link: { href: "/settings/resume", text: "Go to Your resume" },
  },
  "scoring:preferences": {
    meaning:
      "Northstar can't score new jobs until you say what jobs you want. It still saves them, and scores them once you do.",
    link: { href: "/settings/jobs", text: "Go to What jobs you want" },
  },
};

// Only the table's own codes: never one inherited from Object's prototype (`toString`).
const scoringOf = (subsystem: string) =>
  Object.hasOwn(SCORING, subsystem) ? SCORING[subsystem] : undefined;

// The sending browser's setup (NS-360 slice 2), by how bad it is: with no browser nothing can be
// sent; with Playwright's headless shell only other career sites' forms can't be filled.
export const NO_BROWSER_MEANING = `Sending is on, but Northstar has no browser to send with. Set one up as ${inGuide("turningOn")} says.`;
export const HEADLESS_MEANING = `Northstar's browser can send on job sites it knows, but can't fill forms on other career sites. Change it as ${inGuide("turningOn")} says.`;

// The sending pool stopped while sending may be on (NS-367): its browser won't start, or Northstar
// can't read whether sending is on. Neither sends anything; each starts again by itself.
export const START_FAILED_MEANING =
  "Sending is on, but Northstar's browser won't start, so nothing is being sent. Northstar tries again every 30 seconds. The window where you started Northstar says why.";
export const SETTING_UNREADABLE_MEANING =
  "Northstar can't read its settings right now, so it stopped sending to be safe. Sending starts again once it can read them.";

// What a part's state means, by what kind of part it is: a switch someone paused, a background
// process that isn't running, a company's job list, or an outside service that isn't answering.
export function meaningOf(part: PartState): string {
  const name = partName(part.subsystem);
  if (part.kind === "switch") return `${name} is paused. You can resume it below.`;
  if (part.cause === "start_failed") return START_FAILED_MEANING;
  if (part.cause === "setting_unreadable") return SETTING_UNREADABLE_MEANING;
  // The domain marks a background process only healthy or down (`fromWorker`).
  if (part.kind === "worker") return `${name} isn't running. It starts with Northstar.`;
  const scoring = scoringOf(part.subsystem);
  if (scoring) return scoring.meaning;
  if (part.kind === "setup") {
    return part.health === "down" ? NO_BROWSER_MEANING : HEADLESS_MEANING;
  }
  if (part.kind === "connection") {
    return "Google stopped letting Northstar read your Gmail and Calendar. New email and interviews wait until you connect them again.";
  }
  if (part.kind === "board") {
    // Wording as on the Companies page (src/company-watch.ts), where Try again lives.
    return isSlowBoard(part)
      ? `Northstar checks ${lower(name)} only once a day or less because its checks didn't work. Choose Try again for it on Companies to watch to check it now.`
      : `${name}: the last checks didn't work. Northstar keeps trying, less often for now.`;
  }
  return part.health === "down"
    ? `${name}: no answer right now. Northstar keeps trying on its own.`
    : `${name}: having trouble right now. Northstar keeps trying on its own.`;
}

// "A job board on Greenhouse" reads "a job board on Greenhouse" mid-sentence.
const lower = (name: string) => (/^(A|An) /.test(name) ? `a${name.slice(1)}` : name);

// A server reason ends with one full stop, never two.
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// Where Paul can act on a part, when that is another page.
function linkOf(s: PartState): { href: string; text: string } | null {
  if (isSlowBoard(s)) return COMPANIES;
  const scoring = scoringOf(s.subsystem);
  if (scoring) return scoring.link;
  if (s.kind === "connection") return RECONNECT;
  // Sending can be turned off there until a browser is set up.
  if (s.kind === "setup" && s.health === "down") return FEATURES;
  // A browser that won't start: sending can be turned off there meanwhile (NS-367).
  if (s.cause === "start_failed") return FEATURES;
  return null;
}

// Worst first, as the API sends them; the server's reason and retry time go to details only.
// `stuck` is how many items wait under "Needs your attention" (the page's own dead-letter read),
// so the headline never says everything works above a stuck item (the 2026-12-10 click-through);
// null when that list couldn't be read, so the headline doesn't claim nothing is stuck either.
// `neverStarted` is true when no background loop has ever run: Northstar was never started, so the
// headline says that first and never "Everything is working."
export function statusView(
  health: HealthView,
  timeText: (iso: string) => string,
  extra: { stuck?: number | null; neverStarted?: boolean; elsewhere?: number } = {},
): StatusView {
  // A switch for a feature Northstar doesn't have stays off the page (NS-312) unless it is still
  // paused from before, so the nav's health dot never turns amber with nothing here to explain it.
  const parts = health.subsystems.filter((s) => isBuilt(s.subsystem) || s.health !== "healthy");
  const problems = parts
    .filter((s) => s.health !== "healthy")
    .map((s) => ({
      // A code can be both a switch and a breaker (`push`, `source:<site>`): key by both.
      key: `${s.kind}:${s.subsystem}`,
      health: s.health as "degraded" | "down",
      label: labelOf(s),
      meaning: meaningOf(s),
      // A board's reason repeats its meaning, which already says where to act.
      detail:
        s.kind === "board"
          ? null
          : s.retryAt
            ? `${sentence(s.reason)} Next try at ${timeText(s.retryAt)}.`
            : sentence(s.reason),
      link: linkOf(s),
    }));
  const paused = problems.filter((p) => p.label === "Paused").length;
  const needs = problems.length - paused;
  return {
    summary: summaryOf(
      parts.length,
      needs,
      paused,
      // Not `?? 0`: null (the list couldn't be read) must stay null.
      extra.stuck === undefined ? 0 : extra.stuck,
      extra.neverStarted === true,
      extra.elsewhere ?? 0,
    ),
    // How many need a look, less what Paul paused himself: Today's count too (NS-328).
    needs,
    problems,
    working: workingNames(parts.filter((s) => s.health === "healthy")),
  };
}

// "2 things need a look. One thing is paused. Everything else keeps working."
// Every part works, but something below waits for Paul on another page (#794).
export const WAITING_ELSEWHERE = "Northstar is working. Some things below are waiting for you.";

// Said first when Northstar has never run (the 2026-12-10 click-through).
export const NEVER_STARTED = "Northstar hasn't started yet, so it isn't looking for jobs.";

function summaryOf(
  parts: number,
  needs: number,
  paused: number,
  stuck: number | null,
  neverStarted: boolean,
  elsewhere: number,
): string {
  const stuckLine =
    stuck === null
      ? "The list of stuck items can't be read right now."
      : stuck === 0
        ? null
        : stuck === 1
          ? "One item is stuck: see Needs your attention."
          : `${stuck} items are stuck: see Needs your attention.`;
  if (neverStarted) return stuckLine === null ? NEVER_STARTED : `${NEVER_STARTED} ${stuckLine}`;
  if (parts === 0) return stuckLine ?? STATUS_EMPTY;
  // Things waiting on other pages (`elsewhereLines`, #794) are listed under the headline: it says
  // so instead of "Everything is working." above them.
  if (needs === 0 && paused === 0 && stuck === 0)
    return elsewhere > 0 ? WAITING_ELSEWHERE : "Everything is working.";
  const lines = [
    needs === 0 ? null : needs === 1 ? "One thing needs a look." : `${needs} things need a look.`,
    paused === 0 ? null : paused === 1 ? "One thing is paused." : `${paused} things are paused.`,
    stuckLine,
    "Everything else keeps working.",
  ];
  return lines.filter((l) => l !== null).join(" ");
}

// Each working part's name once: boards on one site are counted ("3 job boards on Greenhouse"),
// and a name shared by a switch and a breaker shows once.
function workingNames(parts: Part[]): string[] {
  const counts = new Map<string, number>();
  for (const p of parts) {
    const name = partName(p.subsystem);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const BOARD = "A job board on ";
  return [...counts].map(([name, n]) =>
    n > 1 && name.startsWith(BOARD) ? `${n} job boards on ${name.slice(BOARD.length)}` : name,
  );
}

// What the page says before anything has run (NS-302).
export const STATUS_EMPTY =
  "Nothing has run yet. Once Northstar starts looking for jobs, you'll see here whether each part is working.";

// "Nov 28, 3:05 PM": a time without seconds, in the reader's own clock. A time it can't read
// shows as "a time Northstar couldn't read", never "Invalid Date".
export const shortTime = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? "a time Northstar couldn't read"
    : at.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
};
