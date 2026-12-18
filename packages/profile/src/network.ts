import { createHash } from "node:crypto";
import { isSharedDomain, normalizeDomain } from "@northstar/db";
import { employerKey } from "./facts.js";
import { parseCsvRows } from "./linkedin.js";

// The people Paul knows (NS-531, OUT-003): his own LinkedIn `Connections.csv` or a contacts CSV
// (Google or Outlook), read into only what a warm-path match needs. Plain code, no model. A file
// with any bad row is refused whole; a problem names its line, column and a fixed code, never the
// value. Never kept: the profile URL, the full email address, a phone, notes or any other column.

export const NETWORK_KINDS = ["linkedin", "contacts"] as const;
export type NetworkKind = (typeof NETWORK_KINDS)[number];

export const NETWORK_CODES = [
  "unknown_format",
  "unclosed_quote",
  "no_rows",
  "too_many_rows",
  "bad_date",
  "too_long",
] as const;
export type NetworkCode = (typeof NETWORK_CODES)[number];

// The columns a problem can name, by what they hold (never the file's own header text).
export type NetworkColumn = "name" | "company" | "title" | "connected_on" | "email";

export type NetworkProblem = {
  line: number | null;
  code: NetworkCode;
  column: NetworkColumn | null;
};

// LinkedIn's own limit on connections; a contacts file is held to the same.
export const MAX_NETWORK_ROWS = 30_000;
// A name, company or title longer than this isn't one.
const MAX_FIELD = 200;

export type NetworkPerson = {
  firstName: string;
  lastName: string;
  company: string | null;
  // The employer-facts key of `company` (NS-112's rule), null when it has no letters or digits.
  companyKey: string | null;
  title: string | null;
  // When Paul connected on LinkedIn (YYYY-MM-DD); null for a contacts file.
  connectedOn: string | null;
  // Only the work email's domain, never the address; a freemail or shared domain is dropped.
  emailDomain: string | null;
};

export type NetworkParse =
  | { ok: true; kind: NetworkKind; people: NetworkPerson[]; skipped: number; sha256: string }
  | { ok: false; problems: NetworkProblem[] };

// Header names, matched lower case and trimmed. LinkedIn's are fixed; the contacts names are
// Google's and Outlook's exports.
const COLUMNS: Record<"first" | "last" | "full" | "company" | "title" | "email", string[]> = {
  first: ["first name", "given name"],
  last: ["last name", "family name"],
  full: ["name"],
  company: ["company", "organization name", "organization 1 - name"],
  title: ["position", "job title", "organization title", "organization 1 - title"],
  email: ["email address", "e-mail address", "e-mail 1 - value", "email"],
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// LinkedIn writes "15 Mar 2021". Anything else is a bad date; an empty cell is no date.
export function connectedDate(raw: string): string | null | "bad" {
  const t = raw.trim();
  if (t === "") return null;
  const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(t);
  const month = m ? MONTHS.indexOf((m[2] ?? "").toLowerCase()) + 1 : 0;
  if (!m || month === 0) return "bad";
  const day = Number(m[1]);
  const year = Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  // 31 Feb rolls over: not a real day.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "bad";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// The domain of the first address in a cell (Google joins several with " ::: "), or null.
export function workDomain(raw: string): string | null {
  const first = raw.split(":::")[0]?.trim() ?? "";
  const at = first.lastIndexOf("@");
  return at < 1 ? null : keptDomain(first.slice(at + 1));
}

// A domain worth keeping: a plain domain that isn't freemail or shared by many companies.
export function keptDomain(raw: string): string | null {
  const domain = normalizeDomain(raw);
  return domain === null || isSharedDomain(domain) ? null : domain;
}

// The company key a person or a company is matched by, or null when there is nothing to match.
export function networkCompanyKey(name: string | null): string | null {
  if (name === null) return null;
  const key = employerKey(name);
  return key === "" ? null : key;
}

const indexOf = (header: string[], names: string[]) =>
  header.findIndex((h) => names.includes(h.trim().toLowerCase()));

type Layout = {
  kind: NetworkKind;
  first: number;
  last: number;
  full: number;
  company: number;
  title: number;
  email: number;
  connected: number;
};

// LinkedIn's file opens with a few notes lines; its header is the first row naming both
// "First Name" and "Connected On". A contacts file's header is its first row.
function layoutOf(rows: { cells: string[] }[]): { at: number; layout: Layout } | null {
  const linkedin = rows.findIndex(
    (r) => indexOf(r.cells, ["connected on"]) >= 0 && indexOf(r.cells, COLUMNS.first) >= 0,
  );
  // Not LinkedIn (-1): the header is the first row.
  const at = Math.max(linkedin, 0);
  const header = rows[at]?.cells ?? [];
  const layout: Layout = {
    kind: linkedin >= 0 ? "linkedin" : "contacts",
    first: indexOf(header, COLUMNS.first),
    last: indexOf(header, COLUMNS.last),
    full: indexOf(header, COLUMNS.full),
    company: indexOf(header, COLUMNS.company),
    title: indexOf(header, COLUMNS.title),
    email: indexOf(header, COLUMNS.email),
    connected: indexOf(header, ["connected on"]),
  };
  const hasName = (layout.first >= 0 && layout.last >= 0) || layout.full >= 0;
  return hasName && layout.company >= 0 ? { at, layout } : null;
}

// "Ada Lovelace" from a single Name column: the last word is the last name.
function splitName(full: string): { firstName: string; lastName: string } {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { firstName: words[0] ?? "", lastName: "" };
  return { firstName: words.slice(0, -1).join(" "), lastName: words.at(-1) ?? "" };
}

export function parseNetwork(text: string): NetworkParse {
  const rows = parseCsvRows(text);
  if (!rows.ok)
    return { ok: false, problems: [{ line: null, code: "unclosed_quote", column: null }] };
  const found = layoutOf(rows.value);
  if (found === null) {
    return { ok: false, problems: [{ line: null, code: "unknown_format", column: null }] };
  }
  const { at, layout } = found;
  const body = rows.value.slice(at + 1);
  if (body.length === 0)
    return { ok: false, problems: [{ line: null, code: "no_rows", column: null }] };
  if (body.length > MAX_NETWORK_ROWS) {
    return { ok: false, problems: [{ line: null, code: "too_many_rows", column: null }] };
  }
  const cell = (cells: string[], i: number) => (i < 0 ? "" : (cells[i] ?? "").trim());
  const problems: NetworkProblem[] = [];
  const people: NetworkPerson[] = [];
  let skipped = 0;
  for (const { cells, line } of body) {
    const parts =
      layout.first >= 0 && layout.last >= 0
        ? { firstName: cell(cells, layout.first), lastName: cell(cells, layout.last) }
        : { firstName: "", lastName: "" };
    // A contacts file may fill only its Name column for some people.
    const name =
      parts.firstName === "" && parts.lastName === "" ? splitName(cell(cells, layout.full)) : parts;
    const company = cell(cells, layout.company);
    const title = cell(cells, layout.title);
    const connected = connectedDate(cell(cells, layout.connected));
    const rowProblems: NetworkProblem[] = [];
    if (name.firstName.length > MAX_FIELD || name.lastName.length > MAX_FIELD) {
      rowProblems.push({ line, code: "too_long", column: "name" });
    }
    if (company.length > MAX_FIELD) rowProblems.push({ line, code: "too_long", column: "company" });
    if (title.length > MAX_FIELD) rowProblems.push({ line, code: "too_long", column: "title" });
    if (connected === "bad") rowProblems.push({ line, code: "bad_date", column: "connected_on" });
    if (rowProblems.length > 0) {
      problems.push(...rowProblems);
      continue;
    }
    const companyKey = networkCompanyKey(company === "" ? null : company);
    const emailDomain = workDomain(cell(cells, layout.email));
    // No name to show, or nothing to match by (contacts exports hold many such rows): left out
    // and counted, never stored, and never a reason to refuse the file.
    if (
      (name.firstName === "" && name.lastName === "") ||
      (companyKey === null && emailDomain === null)
    ) {
      skipped += 1;
      continue;
    }
    people.push({
      ...name,
      company: company === "" ? null : company,
      companyKey,
      title: title === "" ? null : title,
      connectedOn: connected === "bad" ? null : connected,
      emailDomain,
    });
  }
  if (problems.length > 0) return { ok: false, problems };
  const sha256 = createHash("sha256").update(text).digest("hex");
  return { ok: true, kind: layout.kind, people, skipped, sha256 };
}
