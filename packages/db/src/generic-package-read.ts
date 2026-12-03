import {
  type CandidateId,
  type GenericApplicationPackage,
  parseGenericPackage,
  type ValueKey,
} from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";

// The Queue's read of a general filler package (NS-336, ADR-0034 item 5): what Paul approves before
// Northstar fills a form on a site with no deterministic adapter. Read-only and the candidate's own.
// It gives each mapped first-page field's label and what fills it, and the later-page values. A
// contact or resume key gives its name only, never the value (Paul's own details stay out of the
// view, as `readPackageAnswers` leaves out the contact). It never gives the apply URL, a locator, the
// form's host or the account part. Labels are the employer's untrusted text: the API cleans them.

// What fills a field: a contact detail or the resume by name, or a value Paul approves.
export type GenericFill =
  | { from: "contact"; field: "firstName" | "lastName" | "email" | "phone" }
  | { from: "resume" }
  | { from: "value"; value: string };

export type GenericPackageView = {
  // The first page's mapped fields, in the page's own order.
  fields: { label: string | null; required: boolean; fill: GenericFill }[];
  // The values later pages may use, each with how many fields it may fill.
  laterPages: { fill: GenericFill; maxUses: number }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The stored generic package behind a request, or null when there is none for this candidate.
// A stored row that doesn't parse throws: the Gate only stores packages that do.
export async function readGenericPackage(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<GenericApplicationPackage | null> {
  if (!UUID.test(requestId)) return null;
  const [row] = await db
    .select({ package: genericApplicationPackage.package })
    .from(genericApplicationPackage)
    .where(
      and(
        eq(genericApplicationPackage.candidateId, candidateId),
        eq(genericApplicationPackage.requestId, requestId),
      ),
    );
  if (!row) return null;
  const parsed = parseGenericPackage(row.package);
  if (!parsed.ok) throw new Error("stored generic package does not parse");
  return parsed.value;
}

// What fills a field, from its key and resolved value.
function fillOf(key: ValueKey, value: string): GenericFill {
  if (key.source === "contact") return { from: "contact", field: key.field };
  if (key.source === "file") return { from: "resume" };
  return { from: "value", value };
}

export async function readGenericPackageView(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<GenericPackageView | null> {
  const pkg = await readGenericPackage(db, candidateId, requestId);
  if (pkg === null) return null;
  const mapped = new Map(pkg.firstPage.fields.map((f) => [f.locator, f]));
  // The page's order, so Paul reads the fields as the form shows them.
  const fields = pkg.firstPage.page.fields.flatMap((field) => {
    const m = mapped.get(field.locator);
    if (m === undefined) return [];
    return [{ label: field.label, required: field.required, fill: fillOf(m.key, m.value) }];
  });
  const laterPages = pkg.laterPageValues.map((v) => ({
    fill: fillOf(v.key, v.value),
    maxUses: v.maxUses,
  }));
  return { fields, laterPages };
}
