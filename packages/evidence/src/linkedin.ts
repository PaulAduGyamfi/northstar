import { createHash } from "node:crypto";
import { skillsIn } from "./competencies.js";
import { type Proposal, proposal } from "./index.js";

const files = new Map([
  ["certifications.csv", "linkedin_certifications"],
  ["courses.csv", "linkedin_courses"],
  ["projects.csv", "linkedin_projects"],
  ["publications.csv", "linkedin_publications"],
] as const);
function invalid(): never {
  throw Error("Unsupported export");
}
function rows(input: string) {
  if (input.length > 1048576 || input.includes("\0")) invalid();
  const out: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (input[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === "," || ch === "\r" || ch === "\n") {
      if (row.length >= 64) invalid();
      row.push(cell.trim());
      cell = "";
      closed = false;
      if (ch !== ",") {
        if (row.some(Boolean)) out.push(row);
        row = [];
        if (out.length > 1001) invalid();
        if (ch === "\r" && input[i + 1] === "\n") i++;
      }
    } else if (closed) invalid();
    else if (ch === '"') {
      if (cell) invalid();
      quoted = true;
    } else cell += ch;
  }
  if (quoted) invalid();
  return out;
}
// Retain titles and issuer only. Ignore license numbers, links, descriptions,
// collaborators and recommendation text, including quoted multiline cells.
export function linkedInExport(fileName: string, csv: string) {
  const sourceKind = files.get(fileName.toLowerCase() as Parameters<typeof files.get>[0]);
  if (!sourceKind) invalid();
  const [header, ...data] = rows(csv.replace(/^\uFEFF/, ""));
  if (!header) invalid();
  const names = header.map((h) => h.toLowerCase());
  if (new Set(names).size !== names.length) invalid();
  const titleIndex = names.findIndex((h) =>
    [
      "name",
      "title",
      "course name",
      "project name",
      "publication name",
      "certification name",
    ].includes(h),
  );
  if (titleIndex < 0) invalid();
  const issuerIndex = names.findIndex((h) =>
    [
      "authority",
      "issuer",
      "issuing organization",
      "publisher",
      "publication/publisher",
      "publication",
    ].includes(h),
  );
  const items: Proposal[] = [];
  for (const row of data) {
    if (row.length !== header.length) invalid();
    const title = row[titleIndex],
      issuer = row[issuerIndex] || undefined;
    if (!title || [title, issuer].some((v) => v && /^[=+\-@]/.test(v))) continue;
    const result = proposal.safeParse({
      sourceKind,
      externalId: createHash("sha256")
        .update(JSON.stringify([sourceKind, title, issuer]))
        .digest("hex"),
      title,
      issuer,
      skills: skillsIn(title),
    });
    if (result.success) items.push(result.data);
  }
  return { items, skipped: data.length - items.length };
}
