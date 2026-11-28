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
  anthropic: "AI help (Claude)",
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
export const siteName = (code: string) => SITES[code] ?? code.replaceAll("_", " ");
const site = siteName;

// The name a person sees for one part of Northstar. A code it doesn't know is spelled out in
// words (separators become spaces) rather than shown as code.
export function partName(code: string): string {
  const fixed = PARTS[code];
  if (fixed) return fixed;
  const [kind, rest = ""] = code.split(/:(.*)/s);
  if (kind === "source") return `New jobs from ${site(rest)}`;
  if (kind === "adapter") return `Applying on ${site(rest)}`;
  if (kind === "ats") return `${site(rest)} application pages`;
  if (kind === "agent") return `AI help: ${rest.replaceAll("-", " ")}`;
  // A board's code ends in its watch id, which means nothing to a person: name its site only.
  if (kind === "board") return `A job board on ${site(rest.split(":")[0] ?? "")}`;
  return code.replaceAll(/[:_.-]+/g, " ");
}

// An employer account by its key, "<site>:<employer>" (the vault's tenant key), as words:
// "acme on Workday". The key itself is never shown.
export function accountName(key: string): string {
  const [ats = "", employer = ""] = key.split(/:(.*)/s);
  return employer === ""
    ? siteName(ats)
    : `${employer.replaceAll(/[-_]/g, " ")} on ${siteName(ats)}`;
}
