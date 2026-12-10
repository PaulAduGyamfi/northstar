import { type CandidateId, parsePackage } from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";

// The cover letter an application request will send (NS-390 slice 2b), so the Queue says so on
// its card and shows the file before Paul approves. Read-only, scoped by the server's candidate.
// Only a deterministic package carries one: the general filler's package never does. The letter's
// bytes go back to the caller only, never into a span, an event or an error.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Which of these requests' stored packages send a cover letter. A stored package that doesn't
// parse throws, so the Queue fails rather than show a card without saying it sends one.
export async function packagesWithCoverLetter(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  const ids = requestIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const rows = await db
    .select({ requestId: applicationPackage.requestId, pkg: applicationPackage.package })
    .from(applicationPackage)
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        inArray(applicationPackage.requestId, ids),
      ),
    );
  return rows
    .filter((r) => {
      const parsed = parsePackage(r.pkg);
      if (!parsed.ok) throw new Error("stored application package does not parse");
      return parsed.value.coverLetter !== null;
    })
    .map((r) => r.requestId);
}

export type PackageCoverLetter =
  // The package sends no cover letter.
  | { kind: "none" }
  // The letter it sends: the stored PDF, or null when the file isn't stored.
  | { kind: "letter"; pdf: Uint8Array | null };

// One request's cover letter, or null when the candidate has no deterministic package behind it.
export async function readPackageCoverLetter(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<PackageCoverLetter | null> {
  if (!UUID.test(requestId)) return null;
  const [row] = await db
    .select({ pkg: applicationPackage.package })
    .from(applicationPackage)
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        eq(applicationPackage.requestId, requestId),
      ),
    );
  if (!row) return null;
  const parsed = parsePackage(row.pkg);
  if (!parsed.ok) throw new Error("stored application package does not parse");
  const letter = parsed.value.coverLetter;
  if (letter === null) return { kind: "none" };
  return { kind: "letter", pdf: await readStoredFile(db, candidateId, letter.sha256) };
}
