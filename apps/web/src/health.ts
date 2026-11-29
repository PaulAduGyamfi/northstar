import { partName } from "./plain-words";
import type { HealthView } from "./system";

// The Status page's top card (NS-302): what each part's state means for Paul, problems first,
// working parts folded away. The server's own reason stays behind "Show details", except where it
// names a command (a board's), which never shows.

type Part = HealthView["subsystems"][number];
// What meaningOf needs of a part: its code, what kind of part it is, its state and the server's
// reason (read only to tell a stopped job board from one that is still retrying).
type PartState = { subsystem: string; kind: Part["kind"]; health: Part["health"]; reason: string };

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
  problems: ProblemRow[];
  // The parts that work, by name, each name once, behind "Show details".
  working: string[];
};

const LABELS = { healthy: "Working", degraded: "Having trouble", down: "Stopped" } as const;

// A board's state comes only as the server's reason (packages/domain health.ts `fromWatch`:
// "Quarantined after …" or "Backing off after …"). Matching its first word is brittle; a reason
// it doesn't recognise reads as still retrying, which the Companies page then corrects.
const isStoppedBoard = (p: PartState) => p.kind === "board" && p.reason.startsWith("Quarantined");

const COMPANIES = { href: "/settings/companies", text: "Go to Companies to watch" };

// What a part's state means, by what kind of part it is: a switch someone paused, a background
// process that isn't running, a company's job list, or an outside service that isn't answering.
export function meaningOf(part: PartState): string {
  const name = nameOf(part.subsystem);
  if (part.kind === "switch") return `${name} is paused. You can resume it below.`;
  // The domain marks a background process only healthy or down (`fromWorker`).
  if (part.kind === "worker") return `${name} isn't running. It starts with Northstar.`;
  if (part.kind === "board") {
    // Wording as on the Companies page (src/company-watch.ts), where Try again lives.
    return isStoppedBoard(part)
      ? `Northstar stopped checking ${lower(name)} after several tries that didn't work. Choose Try again for it on Companies to watch.`
      : `${name}: the last checks didn't work. Northstar keeps trying, less often for now.`;
  }
  return part.health === "down"
    ? `${name}: no answer right now. Northstar keeps trying on its own.`
    : `${name}: having trouble right now. Northstar keeps trying on its own.`;
}

// partName's own name, or a plain one when it only spelled out a code it doesn't know (that
// spelling can still hold an engineering word such as "worker").
function nameOf(code: string): string {
  const name = partName(code);
  return name === code.replaceAll(/[:_.-]+/g, " ") ? "A part of Northstar" : name;
}

// "A job board on Greenhouse" reads "a job board on Greenhouse" mid-sentence.
const lower = (name: string) => (/^(A|An) /.test(name) ? `a${name.slice(1)}` : name);

// A server reason ends with one full stop, never two.
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// Worst first, as the API sends them; the server's reason and retry time go to details only.
export function statusView(health: HealthView, timeText: (iso: string) => string): StatusView {
  const problems = health.subsystems
    .filter((s) => s.health !== "healthy")
    .map((s) => ({
      // A code can be both a switch and a breaker (`push`, `source:<site>`): key by both.
      key: `${s.kind}:${s.subsystem}`,
      health: s.health as "degraded" | "down",
      // A switch is paused on purpose, not broken.
      // A stopped board waits for Paul's Try again, so it reads as stopped.
      label: s.kind === "switch" ? "Paused" : isStoppedBoard(s) ? "Stopped" : LABELS[s.health],
      meaning: meaningOf(s),
      // A board's reason names a command: its meaning says what to do instead.
      detail:
        s.kind === "board"
          ? null
          : s.retryAt
            ? `${sentence(s.reason)} Next try at ${timeText(s.retryAt)}.`
            : sentence(s.reason),
      link: isStoppedBoard(s) ? COMPANIES : null,
    }));
  const paused = problems.filter((p) => p.label === "Paused").length;
  const needs = problems.length - paused;
  return {
    summary: summaryOf(health.subsystems.length, needs, paused),
    problems,
    working: workingNames(health.subsystems.filter((s) => s.health === "healthy")),
  };
}

// "2 things need a look. One thing is paused. Everything else keeps working."
function summaryOf(parts: number, needs: number, paused: number): string {
  if (parts === 0) return STATUS_EMPTY;
  if (needs === 0 && paused === 0) return "Everything is working.";
  const lines = [
    needs === 0 ? null : needs === 1 ? "One thing needs a look." : `${needs} things need a look.`,
    paused === 0 ? null : paused === 1 ? "One thing is paused." : `${paused} things are paused.`,
    "Everything else keeps working.",
  ];
  return lines.filter((l) => l !== null).join(" ");
}

// Each working part's name once: boards on one site are counted ("3 job boards on Greenhouse"),
// and a name shared by a switch and a breaker shows once.
function workingNames(parts: Part[]): string[] {
  const counts = new Map<string, number>();
  for (const p of parts) {
    const name = nameOf(p.subsystem);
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
