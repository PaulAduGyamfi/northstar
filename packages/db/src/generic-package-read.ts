import {
  type CandidateId,
  type ContactKeyField,
  type GenericApplicationPackage,
  genericHost,
  type PostalAddressField,
  parseGenericPackage,
  type ValueKey,
} from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";

// The Queue's read of a general filler package (NS-336, ADR-0034 item 5): what Paul approves before
// Northstar fills a form on a site with no deterministic adapter. Read-only and the candidate's own.
// It gives the site the details go to (the apply URL's host, on its own line in the Queue: ADR-0034
// item 5, since the site's own script can send typed values anywhere), whether approving also
// creates or signs in to an account there, each mapped first-page field's label and what fills it,
// and the later-page values. A contact or resume key gives its name only, never the value (Paul's
// own details stay out of the view, as `readPackageAnswers` leaves out the contact). It never gives
// the full apply URL (a path or query can carry tokens), a locator or the account's email. Labels
// are the employer's untrusted text: the API cleans them.

// What fills a field: a contact detail or the resume by name, or a value Paul approves.
export type GenericFill =
  | { from: "contact"; field: ContactKeyField }
  | { from: "resume" }
  // The cover letter (NS-390), by name; the Queue shows the file itself apart.
  | { from: "cover_letter" }
  // A part of Paul's postal address (NS-391 slice 4b), named, never its value.
  | { from: "address"; field: PostalAddressField }
  | { from: "value"; value: string };

export type GenericPackageView = {
  // The apply URL's host, lowercased: the site that receives what is typed.
  host: string;
  // What approving also does to an account on that site (NS-322), by mode only; null for none.
  account: "create" | "sign_in" | null;
  // The first page's mapped fields, in the page's own order.
  fields: { label: string | null; required: boolean; fill: GenericFill }[];
  // The values later pages may use, each with how many fields it may fill.
  laterPages: { fill: GenericFill; maxUses: number }[];
  // An Oracle site's package (NS-391 slice 4b): the name its e-signature takes, which the Gate made
  // from Paul's stored name, or null when it signs nothing (the run stops before that page). Null
  // for any other package. Paul approves the signature knowingly: it is shown, never auto-approved.
  oracle: { signature: string | null } | null;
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
  if (key.source === "file")
    return key.file === "cover_letter" ? { from: "cover_letter" } : { from: "resume" };
  if (key.source === "address") return { from: "address", field: key.field };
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
    // Ticked boxes are stored one per line (NS-498), which a page would run together.
    const value = m.optionIndexes === undefined ? m.value : m.value.split("\n").join("; ");
    return [{ label: field.label, required: field.required, fill: fillOf(m.key, value) }];
  });
  const laterPages = pkg.laterPageValues.map((v) => ({
    fill: fillOf(v.key, v.value),
    maxUses: v.maxUses,
  }));
  // The Gate checked the host when it filed the package (`genericHost`); a URL it can't read here
  // would be a stored package the Gate never accepted.
  const host = genericHost(pkg.applyUrl);
  if (host === null) throw new Error("stored generic package has no usable host");
  const oracle = pkg.oracle === undefined ? null : { signature: pkg.oracle.signature };
  return { host, account: pkg.account?.mode ?? null, fields, laterPages, oracle };
}

// The site and any account step of each request among these that has a stored general filler
// package (NS-336, ADR-0034 item 5): the Queue shows them on the card itself, without a click, and
// approves such a request only on its own card, never in a batch. Host and mode only.
export async function genericPackageSites(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<
  {
    requestId: string;
    host: string | null;
    account: "create" | "sign_in" | null;
    // An Oracle site's e-signature (NS-391 slice 4c): the card shows it without a click, since
    // approving lets Northstar sign the company's statement with Paul's name.
    oracle: { signature: string | null } | null;
  }[]
> {
  const ids = requestIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: genericApplicationPackage.requestId, package: genericApplicationPackage.package })
    .from(genericApplicationPackage)
    .where(
      and(
        eq(genericApplicationPackage.candidateId, candidateId),
        inArray(genericApplicationPackage.requestId, ids),
      ),
    );
  // One package whose site can't be shown (it doesn't parse, or its host isn't plain letters,
  // digits, dots and dashes) fails small: its host is null, so its card says it can't be approved
  // here and the Queue refuses to approve it, while every other request still shows.
  return rows.map((row) => {
    const parsed = parseGenericPackage(row.package);
    const host = parsed.ok ? genericHost(parsed.value.applyUrl) : null;
    const shown = host !== null && SHOWN_HOST.test(host) ? host : null;
    const account = parsed.ok ? (parsed.value.account?.mode ?? null) : null;
    const oracle =
      parsed.ok && parsed.value.oracle !== undefined
        ? { signature: parsed.value.oracle.signature }
        : null;
    return { requestId: row.id, host: shown, account, oracle };
  });
}

// A host the Queue shows whole: letters, digits, dots and dashes, at most 253 characters (a
// non-ASCII name arrives as punycode). Anything else, such as an underscore, isn't shown.
export const SHOWN_HOST = /^[a-z0-9.-]{1,253}$/;

// Which of these requests have a stored general filler package (the batch guard's question).
export async function genericPackageRequests(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  return (await genericPackageSites(db, candidateId, requestIds)).map((s) => s.requestId);
}
