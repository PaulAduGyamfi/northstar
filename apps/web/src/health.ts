import { partName } from "./plain-words";
import type { HealthView } from "./system";

// The Status page's top card (NS-302): what each part's state means for Paul, problems first,
// working parts folded away. The server's own reason stays behind "Show details".

type Part = HealthView["subsystems"][number];
// What meaningOf needs of a part: its code, what kind of part it is and its state.
type PartState = { subsystem: string; kind: Part["kind"]; health: Part["health"] };

export type ProblemRow = {
  key: string;
  health: "degraded" | "down";
  // The status in words, beside its color (WCAG 1.4.1).
  label: string;
  // What it means for Paul, as one sentence.
  meaning: string;
  // The server's own reason, for "Show details" only.
  detail: string;
};

export type StatusView = {
  summary: string;
  problems: ProblemRow[];
  // The parts that work, by name only, behind "Show details".
  working: string[];
};

const LABELS = { healthy: "Working", degraded: "Having trouble", down: "Stopped" } as const;

// What a part's state means, by what kind of part it is: a switch Paul (or a rule) paused, a
// background process that isn't running, or an outside service that isn't answering.
export function meaningOf(part: PartState): string {
  const name = nameOf(part.subsystem);
  if (part.kind === "switch") return `${name} is paused. Resume it below when you're ready.`;
  if (part.kind === "worker") {
    return part.health === "down"
      ? `${name} isn't running, so it waits until Northstar is started again.`
      : `${name} is running slowly.`;
  }
  // A dependency or a job board: an outside service. Northstar retries on its own.
  return part.health === "down"
    ? `No answer from ${lower(name)}. Northstar keeps trying on its own.`
    : `Trouble reaching ${lower(name)}. Northstar keeps trying on its own.`;
}

// partName's own name, or a plain one when it only spelled out a code it doesn't know (that
// spelling can still hold an engineering word such as "worker").
function nameOf(code: string): string {
  const name = partName(code);
  return name === code.replaceAll(/[:_.-]+/g, " ") ? "A part of Northstar" : name;
}

// "A job board on Greenhouse" reads "a job board on Greenhouse" mid-sentence; "Your Gmail" too.
const lower = (name: string) =>
  /^(A|An|Your) /.test(name) ? name[0]?.toLowerCase() + name.slice(1) : name;

// Worst first, as the API sends them; the server's reason and retry time go to details only.
export function statusView(health: HealthView, timeText: (iso: string) => string): StatusView {
  const problems = health.subsystems
    .filter((s) => s.health !== "healthy")
    .map((s) => ({
      key: s.subsystem,
      health: s.health as "degraded" | "down",
      // A switch is paused on purpose, not broken.
      label: s.kind === "switch" ? "Paused" : LABELS[s.health],
      meaning: meaningOf(s),
      detail: s.retryAt ? `${s.reason}. Next try at ${timeText(s.retryAt)}.` : `${s.reason}.`,
    }));
  const working = health.subsystems
    .filter((s) => s.health === "healthy")
    .map((s) => nameOf(s.subsystem));
  const summary =
    health.subsystems.length === 0
      ? STATUS_EMPTY
      : problems.length === 0
        ? "Everything is working."
        : `${problems.length === 1 ? "One thing needs" : `${problems.length} things need`} a look. Everything else keeps working.`;
  return { summary, problems, working };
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
