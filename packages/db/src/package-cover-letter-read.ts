import { type CandidateId, parseGenericPackage, parsePackage } from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import { readDraftedCoverLetterShas } from "./cover-letter-draft-write.js";
import { readCoverLetter } from "./cover-letter-write.js";
import type { Db } from "./db.js";
import { readStoredFile } from "./file-write.js";
import { genericApplicationPackage } from "./generic-package-schema.js";

// The cover letter an application request will send (NS-390 slice 2b), so the Queue says so on
// its card and shows the file before Paul approves. Read-only, scoped by the server's candidate.
// A deterministic package or, since NS-390's general filler slice, a generic one. The letter's
// bytes go back to the caller only, never into a span, an event or an error.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A request whose package sends a cover letter, and whether that letter is still Paul's current
// one: he may have removed or replaced it while the package waited, and stored_file keeps the old
// bytes, so approving would still send them. The Queue refuses to approve one that isn't current.
// `drafted` (NS-390 slice 3): the letter is the one Northstar drafted for the application, not
// Paul's own file, so the Queue serves it to him before he may approve.
export type PackageLetter = { requestId: string; current: boolean; drafted: boolean };

// The letter a stored package sends, by request, from either table: a deterministic package's
// `coverLetter`, or (NS-390) a general filler package's. A stored row that doesn't parse throws.
// A request id is in one table at most (each table's foreign key names its own request), so the
// two lists never hold the same request twice.
type LetterRow = { requestId: string; applicationId: string; sha256: string | null };

async function letterRows(
  db: Db,
  candidateId: CandidateId,
  ids: readonly string[],
): Promise<LetterRow[]> {
  const fixed = await db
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
  const generic = await db
    .select({
      requestId: genericApplicationPackage.requestId,
      pkg: genericApplicationPackage.package,
    })
    .from(genericApplicationPackage)
    .where(
      and(
        eq(genericApplicationPackage.candidateId, candidateId),
        inArray(genericApplicationPackage.requestId, ids),
      ),
    );
  return [
    ...fixed.map((r) => {
      const parsed = parsePackage(r.pkg);
      if (!parsed.ok) throw new Error("stored application package does not parse");
      return {
        requestId: r.requestId,
        applicationId: r.applicationId,
        sha256: parsed.value.coverLetter?.sha256 ?? null,
      };
    }),
    ...generic.map((r) => {
      const parsed = parseGenericPackage(r.pkg);
      if (!parsed.ok) throw new Error("stored generic package does not parse");
      return {
        requestId: r.requestId,
        applicationId: parsed.value.applicationId,
        sha256: parsed.value.coverLetter?.sha256 ?? null,
      };
    }),
  ];
}

// Which of these requests' stored packages send a cover letter. A stored package that doesn't
// parse throws, so the Queue fails rather than show a card without saying it sends one.
export async function packagesWithCoverLetter(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<PackageLetter[]> {
  const ids = requestIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return [];
  const rows = await letterRows(db, candidateId, ids);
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
    if (r.sha256 === null) return [];
    const draftedSha = drafted.get(r.applicationId) ?? null;
    const current = own ?? draftedSha;
    return [
      {
        requestId: r.requestId,
        current: r.sha256 === current,
        drafted: draftedSha !== null && r.sha256 === draftedSha,
      },
    ];
  });
}

export type PackageCoverLetter =
  // The package sends no cover letter.
  | { kind: "none" }
  // The letter it sends: the stored PDF, or null when the file isn't stored.
  | { kind: "letter"; pdf: Uint8Array | null };

// One request's cover letter, or null when the candidate has no stored package behind it.
export async function readPackageCoverLetter(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<PackageCoverLetter | null> {
  if (!UUID.test(requestId)) return null;
  const [row] = await letterRows(db, candidateId, [requestId]);
  if (!row) return null;
  if (row.sha256 === null) return { kind: "none" };
  return { kind: "letter", pdf: await readStoredFile(db, candidateId, row.sha256) };
}
