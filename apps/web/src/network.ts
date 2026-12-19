import { z } from "zod";
import { calendarDay } from "./day-words";

// "People you know" (NS-531, OUT-003): words and shapes for the settings page and the "Ask for a
// warm referral first" card. Names, companies and titles are the people's own, shown as text only.
// A problem with a file names its line and column, never a value from it.

export const NETWORK_HREF = "/settings/network";
export const NETWORK_HEADING = "People you know";
export const NETWORK_INTRO =
  "Add your LinkedIn connections or your contacts. Northstar then shows who you know at the companies you apply to.";
export const NETWORK_KEEPS =
  "It keeps each person's name, company, job title and when you connected. It never keeps an email address, a phone number or a profile link.";
export const NETWORK_SENDS = "Northstar never contacts anyone on this list.";
export const COME_BACK =
  "Someone you forget stays forgotten until you add a newer file that lists them.";
export const LINKEDIN_HOW =
  "On LinkedIn, ask for a copy of your data and pick Connections. You get a file named Connections.csv.";
export const CONTACTS_HOW = "From Google Contacts or Outlook, export your contacts as a CSV file.";
export const ADD_LABEL = "Add a file";
export const SENDING = "Reading the file…";
export const NETWORK_ACCEPT = ".csv,text/csv";
export const NOBODY_YET = "No one added yet.";
export const AT_APPLICATIONS_HEADING = "At companies you're applying to";
export const NONE_AT_APPLICATIONS = "No one you know works at a company you're applying to yet.";
export const FORMER_HEADING = "At companies you worked at";
export const NO_FORMER = "No one you know works at a company you worked at.";
export const WARM_HEADING = "Ask for a warm referral first";
export const FORGET_LABEL = "Forget";
export const FORGET_LIST_LABEL = "Forget this list";
export const FORGET_ALL_LABEL = "Forget everyone";
export const FORGET_SURE = "Forget for good? Northstar deletes them.";
export const YES_FORGET = "Yes, forget";
export const KEEP_LABEL = "Keep";
export const SEE_ALL = "See everyone you know";

// Browser limit: LinkedIn's largest export is about 4 MB.
const MAX_FILE_BYTES = 6_000_000;

export const NETWORK_KINDS = ["linkedin", "contacts"] as const;
export const NETWORK_CODES = [
  "unknown_format",
  "unclosed_quote",
  "no_rows",
  "too_many_rows",
  "bad_date",
  "too_long",
] as const;
const COLUMNS = ["name", "company", "title", "connected_on", "email"] as const;

export const Person = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  company: z.string().nullable(),
  title: z.string().nullable(),
  kind: z.enum(NETWORK_KINDS),
  connectedOn: z.string().nullable(),
});
export type Person = z.infer<typeof Person>;

const People = z.object({ people: z.array(Person), total: z.number() });

export const NetworkView = z.object({
  lists: z.array(
    z.object({
      kind: z.enum(NETWORK_KINDS),
      people: z.number(),
      skipped: z.number(),
      importedAt: z.string(),
    }),
  ),
  atApplications: z.array(People.extend({ company: z.string(), jobId: z.string() })),
  former: People,
});
export type NetworkView = z.infer<typeof NetworkView>;

export const WarmPaths = People.extend({ workedThere: z.boolean() });
export type WarmPaths = z.infer<typeof WarmPaths>;

export const NetworkProblem = z.object({
  line: z.number().nullable(),
  code: z.enum(NETWORK_CODES),
  column: z.enum(COLUMNS).nullable(),
});
export type NetworkProblem = z.infer<typeof NetworkProblem>;

export const NetworkResult = z.object({
  outcome: z.enum(["imported", "unchanged", "refused"]),
  kind: z.enum(NETWORK_KINDS).nullable(),
  people: z.number(),
  skipped: z.number(),
  problems: z.array(NetworkProblem),
  moreProblems: z.number(),
});
export type NetworkResult = z.infer<typeof NetworkResult>;

const KIND_WORDS: Record<(typeof NETWORK_KINDS)[number], string> = {
  linkedin: "LinkedIn connections",
  contacts: "Contacts",
};

const COLUMN_WORDS: Record<(typeof COLUMNS)[number], string> = {
  name: "the name",
  company: "the company",
  title: "the job title",
  connected_on: "the date you connected",
  email: "the email",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const people = (n: number) => (n === 1 ? "1 person" : `${n.toLocaleString("en-US")} people`);

export const personName = (p: Person) => `${p.firstName} ${p.lastName}`.trim();

// Contact names stay local. Only employers should go through the company logo lookup.
export function personInitials(person: Person) {
  return [person.firstName, person.lastName]
    .map((name) => Array.from(name.trim())[0]?.toUpperCase())
    .join("");
}

// "Staff Engineer at Initech", or what there is of it.
export function personRole(p: Person): string | null {
  if (p.title && p.company) return `${p.title} at ${p.company}`;
  return p.title ?? p.company;
}

// How Paul knows them: "LinkedIn connection since Mar 2021", or "In your contacts".
export function howKnown(p: Person): string {
  if (p.kind === "contacts") return "In your contacts";
  const [year, month] = (p.connectedOn ?? "").split("-");
  const name = MONTHS[Number(month) - 1];
  return name && year ? `LinkedIn connection since ${name} ${year}` : "LinkedIn connection";
}

export function listLine(list: NetworkView["lists"][number]): string {
  return `${KIND_WORDS[list.kind]}: ${people(list.people)}, added ${calendarDay(list.importedAt)}.`;
}

// The card's first line on a job or an application.
export function warmLines(view: WarmPaths, company: string | null): string[] {
  const where = company ?? "this company";
  const lines = [
    `You know ${people(view.total)} at ${where}. Ask one of them to refer you before you apply.`,
  ];
  if (view.workedThere) lines.push(`You worked at ${where} too, so you may know people in common.`);
  if (view.total > view.people.length) {
    lines.push(`Showing ${view.people.length} of them.`);
  }
  return lines;
}

export function moreLine(shown: number, total: number): string | null {
  const rest = total - shown;
  if (rest <= 0) return null;
  return `And ${rest.toLocaleString("en-US")} more ${rest === 1 ? "person" : "people"}.`;
}

export function problemWords(p: NetworkProblem): string {
  switch (p.code) {
    case "unknown_format":
      return "This file isn't a list of people we can read. Check you picked the right file.";
    case "unclosed_quote":
      return "The file is cut off partway. Export it again and add the new file.";
    case "no_rows":
      return "The file has no people in it.";
    case "too_many_rows":
      return "The file has more than 30,000 people. Split it into smaller files.";
    case "bad_date":
      return `Line ${p.line}: ${COLUMN_WORDS.connected_on} isn't a date.`;
    case "too_long":
      return `Line ${p.line}: ${p.column ? COLUMN_WORDS[p.column] : "a value"} is far too long.`;
  }
}

export function resultLines(r: NetworkResult): string[] {
  if (r.outcome === "refused") {
    const lines = [
      "Nothing was added. Fix these lines in the file, then add it again.",
      ...r.problems.map(problemWords),
    ];
    if (r.moreProblems > 0) lines.push(`And ${r.moreProblems} more problems.`);
    return lines;
  }
  const what = r.kind === null ? "people you know" : KIND_WORDS[r.kind];
  if (r.outcome === "unchanged") return [`That file is already added. Nothing changed.`];
  const lines = [`Added ${people(r.people)} from your ${what.toLowerCase()}.`];
  if (r.skipped > 0) {
    lines.push(`Left out ${people(r.skipped)} with no name or company to go by.`);
  }
  return lines;
}

export function importErrorWords(status: number, error: string | undefined): string {
  if (error === "file_type") return "Pick a file whose name ends in .csv.";
  if (error === "empty") return "That file is empty.";
  if (error === "file_name") return "That file's name can't be read. Rename it and try again.";
  if (status === 413) return "That file is too big.";
  return "Nothing was added. Try again in a minute.";
}

export function forgotWords(forgotten: number | null): string {
  if (forgotten === null) return "Nothing was forgotten. Try again in a minute.";
  if (forgotten === 0) return "There was no one to forget.";
  return `Forgot ${people(forgotten)}.`;
}

export function fileProblem(file: { name: string; size: number }): string | null {
  if (!file.name.toLowerCase().endsWith(".csv")) return "Pick a file whose name ends in .csv.";
  if (file.size > MAX_FILE_BYTES) return "That file is too big for a list of people.";
  if (file.size === 0) return "That file is empty.";
  return null;
}
