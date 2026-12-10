import { type CandidateId, parsePackage } from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import { readDraftedCoverLetterShas } from "./cover-letter-draft-write.js";
import { readCoverLetter } from "./cover-letter-write.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";

// The cover letter an application request will send (NS-390 slice 2b), so the Queue says so on
// its card and shows the file before Paul approves. Read-only, scoped by the server's candidate.
// Only a deterministic package carries one: the general filler's package never does. The letter's
// bytes go back to the caller only, never into a span, an event or an error.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A request whose package sends a cover letter, and whether that letter is still Paul's current
// one: he may have removed or replaced it while the package waited, and stored_file keeps the old
// bytes, so approving would still send them. The Queue refuses to approve one that isn't current.
// `drafted` (NS-390 slice 3): the letter is the one Northstar drafted for the application, not
// Paul's own file, so the Queue serves it to him before he may approve.
export type PackageLetter = { requestId: string; current: boolean; drafted: boolean };

// Which of these requests' stored packages send a cover letter. A stored package that doesn't
// parse throws, so the Queue fails rather than show a card without saying it sends one.
export async function packagesWithCoverLetter(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<PackageLetter[]> {
  const ids = requestIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      requestId: applicationPackage.requestId,
      applicationId: applicationPackage.applicationId,
      pkg: applicationPackage.package,
    })
    .from(applicationPackage)
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        inArray(applicationPackage.requestId, ids),
      ),
    );
  // Paul's current letter, read after the packages: a removal landing between the two reads
  // only makes a letter look not current, never the other way round.
  const own = (await readCoverLetter(db, candidateId))?.sha256 ?? null;
  // The letters Northstar drafted for these packages' applications: the current one where Paul
  // has none of his own, as the package's inputs read it.
  const drafted = await readDraftedCoverLetterShas(
    db,
    candidateId,
    rows.map((r) => r.applicationId),
  );
  return rows.flatMap((r) => {
    const parsed = parsePackage(r.pkg);
    if (!parsed.ok) throw new Error("stored application package does not parse");
    const letter = parsed.value.coverLetter;
    if (letter === null) return [];
    const draftedSha = drafted.get(r.applicationId) ?? null;
    const current = own ?? draftedSha;
    return [
      {
        requestId: r.requestId,
        current: letter.sha256 === current,
        drafted: draftedSha !== null && letter.sha256 === draftedSha,
      },
    ];
  });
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
