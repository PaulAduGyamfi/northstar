import { createHash } from "node:crypto";
import { z } from "zod";
import { err, ok, type Result } from "./result.js";

// An outreach note filed with the Approval Gate (NS-538, OUT-004, OUT-005, ADR-0085): exactly what
// Paul approves and what a later writer puts in a new Gmail draft. Never sent by Northstar. The
// recipient's address and the body stay in the stored draft, never in an event, span or log.

// One plain email address, lower case: letters, digits and . _ % + ' - before the "@", and a
// dotted host after it. Nothing a mail header could read as another address, a group or a
// comment (no comma, angle bracket, quote, space or control character).
const ADDRESS = /^[a-z0-9._%+'-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const Address = z.string().min(3).max(254).regex(ADDRESS);

// An address as stored: trimmed and lower-cased, or null when it isn't a plain address. Stored
// lower-cased so "Dana@x" and "dana@x" are one person (an opt-out holds for both).
export function normalizeAddress(raw: string): string | null {
  const a = raw.trim().toLowerCase();
  return a.length >= 3 && a.length <= 254 && ADDRESS.test(a) ? a : null;
}

export const OutreachPackage = z
  .object({
    // The outreach target the note is to (outreach_target.id).
    targetId: z.string().uuid(),
    to: Address,
    // Built by code, never the model: no line break or other control character (no header
    // injection).
    subject: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[^\p{Cc}]+$/u),
    // The checked note's sentences (outreachText in packages/profile), joined with spaces.
    body: z
      .string()
      .min(1)
      .max(2000)
      .regex(/^[^\p{Cc}]+$/u),
    // The story and atom ids the note cites.
    cites: z.array(z.string().min(1).max(100)).min(1).max(10),
  })
  .strict();

export type OutreachPackage = z.infer<typeof OutreachPackage>;
export type InvalidOutreach = { kind: "InvalidOutreach"; fields: string[] };

export function parseOutreachPackage(input: unknown): Result<OutreachPackage, InvalidOutreach> {
  const parsed = OutreachPackage.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))];
  return err({ kind: "InvalidOutreach", fields });
}

// The hash the Gate request pins: everything that reaches the draft. Cites are provenance, not
// content, so a change to them alone is the same note.
export function outreachContentSha256(pkg: OutreachPackage): string {
  return createHash("sha256")
    .update(JSON.stringify([pkg.targetId, pkg.to, pkg.subject, pkg.body]))
    .digest("hex");
}

// The Gate subject for a note to one target: its id, which is no personal data.
export function outreachSubject(targetId: string): string {
  return `outreach:${targetId}`;
}

// Where an address came from (OUT-002, ADR-0085 item 2): Paul typed it or an email the company
// sent shows it (`verified`), or code built it from a name and a domain Paul saved for the company
// (`pattern_guess`, always shown as a guess).
export const EMAIL_STATUSES = ["verified", "pattern_guess"] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export const EMAIL_SOURCES = ["paul", "company_mail", "pattern"] as const;
export type EmailSource = (typeof EMAIL_SOURCES)[number];

// The status a source gives: only a pattern is a guess.
export function statusOfSource(source: EmailSource): EmailStatus {
  return source === "pattern" ? "pattern_guess" : "verified";
}

// The usual "first.last@domain" guess, from plain ASCII letters only; null when a name part has
// anything else (an accent, a space, a hyphen), since a guess built from it is likely wrong.
export function guessAddress(firstName: string, lastName: string, domain: string): string | null {
  const part = (s: string) => (/^[A-Za-z]{1,40}$/.test(s.trim()) ? s.trim().toLowerCase() : null);
  const first = part(firstName);
  const last = part(lastName);
  const host = domain.trim().toLowerCase();
  if (first === null || last === null || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return null;
  return `${first}.${last}@${host}`;
}
