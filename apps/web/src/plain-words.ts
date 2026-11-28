// Plain words (NS-292 slice 4, #493): the everyday names the pages use for Northstar's own codes,
// so no one has to know what "source:greenhouse" or "worker:pipeline" means.

// A browser call that got no answer: what happened and what to do, never a component's name.
export const REACH_FAILED = "Couldn't reach Northstar. Try again in a minute.";

// Fixed parts of Northstar, by their code.
const PARTS: Record<string, string> = {
  auto_apply: "Sending applications",
  outreach_send: "Sending messages to people",
  inbox_auto_label: "Labelling your email",
  push: "Notifications",
  vault: "Saved passwords",
  gmail: "Your Gmail",
  gmail_drafts: "Gmail drafts",
  gmail_labels: "Gmail labels",
  calendar: "Your Google Calendar",
  calendar_writes: "Adding prep time to your calendar",
  anthropic: "Writing help (Claude)",
  openai: "Spotting duplicate jobs",
  "worker:pipeline": "Background work",
  "worker:apply-browser": "Filling in applications",
};

// A job site by its code, as people know it.
const SITES: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  smartrecruiters: "SmartRecruiters",
  workable: "Workable",
  workday: "Workday",
  hn_hiring: "Hacker News hiring posts",
  feed: "job feeds",
};
const site = (code: string) => SITES[code] ?? code.replaceAll("_", " ");

// The name a person sees for one part of Northstar. A code it doesn't know is spelled out in
// words (separators become spaces) rather than shown as code.
export function partName(code: string): string {
  const fixed = PARTS[code];
  if (fixed) return fixed;
  const [kind, rest = ""] = code.split(/:(.*)/s);
  if (kind === "source") return `New jobs from ${site(rest)}`;
  if (kind === "adapter") return `Applying on ${site(rest)}`;
  if (kind === "ats") return `${site(rest)} application pages`;
  if (kind === "agent") return `Writing help: ${rest.replaceAll("-", " ")}`;
  if (kind === "board") {
    const [ats = "", board = ""] = rest.split(":");
    return `${board.replaceAll(/[-_]/g, " ")} job board (${site(ats)})`;
  }
  return code.replaceAll(/[:_.-]+/g, " ");
}
