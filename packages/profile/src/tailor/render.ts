import { normalize } from "../validate.js";
import type { MasterResume, MasterRole, TailoredResume } from "./types.js";

// The ATS-safe plain-text resume (NS-117): one column, fixed upper-case headers, `- ` bullets, no
// tables or columns a parser could scramble. The PDF and DOCX renderers (TLR-005, NS-145) lay out
// these same lines. Employer, title, school, degree and dates come from the master, never from
// the tailored resume (CPG-004).

export const HEADERS = ["SUMMARY", "EXPERIENCE", "PROJECTS", "EDUCATION", "SKILLS"] as const;
export type Header = (typeof HEADERS)[number];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2021-03" → "Mar 2021"; "2017" stays "2017" (a year-only date keeps its precision).
function showMonth(month: string): string {
  const [year, mm] = month.split("-");
  const name = mm === undefined ? undefined : MONTHS[Number(mm) - 1];
  return name ? `${name} ${year}` : (year ?? month);
}

// "Mar 2021 – Present" only when the role is current: an unknown end is shown as nothing.
function dates(role: MasterRole): string {
  const start = role.startMonth ? showMonth(role.startMonth) : null;
  const end = role.isCurrent ? "Present" : role.endMonth ? showMonth(role.endMonth) : null;
  return [start, end].filter((d): d is string => d !== null).join(" – ");
}

const withDates = (head: string, when: string) => (when === "" ? head : `${head} · ${when}`);

// The contact block (NS-333): Paul's full name, then his email and phone, or nothing without a
// stored contact. The PDF and DOCX bold the first line, so they ask for it here.
export function contactLines(master: MasterResume): string[] {
  const c = master.contact;
  if (c === undefined || c === null) return [];
  const name = normalize(`${c.firstName} ${c.lastName}`);
  const reach = [c.email, c.phone].filter((x): x is string => x !== null && x.trim() !== "");
  return reach.length === 0 ? [name] : [name, reach.map((x) => normalize(x)).join(" · ")];
}

// The file's own title (NS-334): "<First> <Last> resume", from Paul's stored contact, so a viewer,
// a browser tab and an employer's download say whose resume it is. Never a company or job: the
// same title goes to every employer. "Resume" without a stored contact.
export function resumeTitle(master: MasterResume): string {
  const c = master.contact;
  if (c === undefined || c === null) return "Resume";
  const name = normalize(`${c.firstName} ${c.lastName}`);
  return name === "" ? "Resume" : `${name} resume`;
}

export function renderResumeText(resume: TailoredResume, master: MasterResume): string {
  const roles = new Map(master.roles.map((r) => [r.id, r]));
  const blocks: string[][] = [];
  // Who the resume is: first, as an ATS parser expects, and not under any header. It must stay
  // the first block: the PDF and DOCX treat line 0 as the name whenever there is a contact.
  const contact = contactLines(master);
  if (contact.length > 0) blocks.push(contact);
  // The same normalised text the validator checked, so the two can't disagree (a line break
  // the validator would read as a space is never written as one).
  const bullets = (lines: { text: string }[]) => lines.map((l) => `- ${normalize(l.text)}`);

  if (resume.summary.length > 0)
    blocks.push(["SUMMARY", ...resume.summary.map((l) => normalize(l.text))]);

  const experience: string[] = [];
  const byDate = (id: string | null) => {
    const role = id ? roles.get(id) : undefined;
    return role
      ? [
          role.isCurrent ? "current" : (role.endMonth ?? role.startMonth ?? ""),
          role.startMonth ?? "",
        ].join("/")
      : "";
  };
  for (const section of [...resume.sections].sort((a, b) =>
    byDate(b.roleId).localeCompare(byDate(a.roleId)),
  )) {
    const role = section.roleId === null ? undefined : roles.get(section.roleId);
    if (!role) continue;
    if (experience.length > 0) experience.push("");
    experience.push(withDates(`${role.title}, ${role.employer}`, dates(role)));
    experience.push(...bullets(section.lines));
  }
  if (experience.length > 0) blocks.push(["EXPERIENCE", ...experience]);

  // Project atoms, then Paul's independent work (NS-231) under the same header: one projects
  // section, as an ATS expects, each entry headed like a role (title · dates).
  const projects = [
    ...bullets(resume.sections.filter((s) => s.roleId === null).flatMap((s) => s.lines)),
  ];
  for (const entry of resume.independentWork?.entries ?? []) {
    const until = entry.end === null ? "Present" : showMonth(entry.end);
    projects.push(withDates(normalize(entry.title), `${showMonth(entry.start)} – ${until}`));
    projects.push(...bullets(entry.lines));
  }
  if (projects.length > 0) blocks.push(["PROJECTS", ...projects]);

  if (master.education.length > 0) {
    blocks.push([
      "EDUCATION",
      ...master.education.map((e) => {
        const head = [e.degree, e.field, e.school].filter((x): x is string => !!x).join(", ");
        return withDates(head, e.endMonth ? showMonth(e.endMonth) : "");
      }),
    ]);
  }

  if (resume.skills.length > 0) {
    blocks.push(["SKILLS", resume.skills.map((s) => normalize(s.name)).join(", ")]);
  }

  return `${blocks.map((b) => b.join("\n")).join("\n\n")}\n`;
}

// The headers a rendered text uses, in order: what the ATS re-parse must find again.
export function headersIn(rendered: string): Header[] {
  const lines = new Set(rendered.split("\n"));
  return HEADERS.filter((h) => lines.has(h));
}
