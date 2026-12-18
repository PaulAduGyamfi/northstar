import {
  type ApplicationPackage,
  ASHBY_HOST,
  type CandidateId,
  err,
  type GenericApplicationPackage,
  genericHost,
  genericPackageSha256,
  hostedFormHost,
  hostedPostingPath,
  ok,
  packageSha256,
  packageSubject,
  parseGenericPackage,
  parsePackage,
  type Result,
} from "@northstar/domain";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import { applySubmission, applySubmissionPress } from "./apply-schema.js";
import { inSpan } from "./apply-write.js";
import { approvalDecision, approvalRequest } from "./approval-schema.js";
import { verifyApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { MAY_HAVE_GONE_REASONS } from "./handoff-write.js";

// The approved package behind one open handoff (NS-192, APPLY-006), for the extension's pre-fill
// in Paul's own tab. Read-only. Everything is checked here, on the server, at the moment of the
// read: the handoff is the candidate's and still open, the approval behind its submission still
// verifies, and the stored package still hashes to what the Gate pinned. Field values go back to
// the caller only: never into a span, an event or an error.

export type HandoffPackage = {
  handoffId: string;
  applicationId: string;
  ats: ApplicationPackage["ats"];
  applyUrl: string;
  contact: ApplicationPackage["contact"];
  fields: ApplicationPackage["fields"];
  // The files Paul approved with the package (NS-523, ADR-0083): named by hash, read by the caller
  // only for an armed fill and hashed again there.
  files: HandoffFiles;
};

// A handoff's approved files by hash: the resume, and the cover letter when the package has one.
export type HandoffFiles = {
  resume: { fileName: string; sha256: string };
  coverLetter: { fileName: string; sha256: string } | null;
};

export type HandoffPackageError =
  // No such handoff for this candidate: another candidate's reads the same as a missing one.
  | { kind: "NotFound" }
  // Paul already said "I submitted it" or "I gave up".
  | { kind: "Closed" }
  // Filed before packages were stored (NS-192): there is nothing to fill from.
  | { kind: "NoPackage" }
  // The approval no longer verifies (rejected, undone, withdrawn, …): its reason code only.
  | { kind: "NotApproved"; reason: string }
  // The stored package no longer hashes to the content the Gate pinned.
  | { kind: "Changed" }
  // The stop was one where the form may already have gone out (NS-383): never filled again.
  | { kind: "MayHaveGone" }
  // An account step stopped before the form opened (NS-411): nothing to fill there.
  | { kind: "AccountStage" };

export async function readHandoffPackage(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
): Promise<Result<HandoffPackage, HandoffPackageError>> {
  // inSpan records the outcome (the kind only), never a value.
  return inSpan("db.apply.handoff_package", {}, () => read(db, candidateId, handoffId));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The open handoff behind a read, with the decision its submission ran under: the checks every
// pre-fill read makes first, deterministic or general filler.
type OpenHandoff = {
  handoffId: string;
  applyUrl: string;
  applicationId: string;
  decisionId: string;
  stage: string;
  // Submit was pressed, or may have been (NS-389's press row).
  pressed: boolean;
};

async function openHandoffRow(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
): Promise<Result<OpenHandoff, HandoffPackageError>> {
  if (!UUID.test(handoffId)) return err({ kind: "NotFound" });
  // Separate statements, not one transaction: every row read here is append-only, so the worst
  // race is a handoff Paul closes just after this read, which the next read reports as Closed.
  const [h] = await db
    .select({
      handoffId: applyHandoff.id,
      applyUrl: applyHandoff.applyUrl,
      applicationId: applySubmission.applicationId,
      decisionId: applySubmission.decisionId,
      reason: applySubmission.reason,
      stage: applyHandoff.stage,
      done: applyHandoffDone.id,
      // The wording sweep (2026-12-10): only a stop after the recorded press may have sent it.
      pressed: sql<boolean>`exists (select 1 from ${applySubmissionPress} where ${applySubmissionPress.submissionId} = ${applySubmission.id})`,
    })
    .from(applyHandoff)
    .innerJoin(applySubmission, eq(applySubmission.id, applyHandoff.submissionId))
    .leftJoin(applyHandoffDone, eq(applyHandoffDone.handoffId, applyHandoff.id))
    .where(and(eq(applyHandoff.id, handoffId), eq(applyHandoff.candidateId, candidateId)));
  if (!h) return err({ kind: "NotFound" });
  if (h.done !== null) return err({ kind: "Closed" });
  if (h.pressed && MAY_HAVE_GONE_REASONS.some((r) => r === h.reason)) {
    return err({ kind: "MayHaveGone" });
  }
  return ok({
    handoffId: h.handoffId,
    applyUrl: h.applyUrl,
    applicationId: h.applicationId,
    decisionId: h.decisionId,
    stage: h.stage,
    pressed: h.pressed,
  });
}

async function read(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
): Promise<Result<HandoffPackage, HandoffPackageError>> {
  const opened = await openHandoffRow(db, candidateId, handoffId);
  if (!opened.ok) return opened;
  return readDeterministicFor(db, candidateId, opened.value);
}

async function readDeterministicFor(
  db: Db,
  candidateId: CandidateId,
  h: OpenHandoff,
): Promise<Result<HandoffPackage, HandoffPackageError>> {
  // The package stored behind the request this submission's decision approved.
  const [row] = await db
    .select({
      contentSha256: applicationPackage.contentSha256,
      package: applicationPackage.package,
    })
    .from(approvalDecision)
    .innerJoin(applicationPackage, eq(applicationPackage.requestId, approvalDecision.requestId))
    .where(
      and(
        eq(approvalDecision.id, h.decisionId),
        eq(approvalDecision.candidateId, candidateId),
        eq(applicationPackage.candidateId, candidateId),
      ),
    );
  if (!row) return err({ kind: "NoPackage" });
  const parsed = parsePackage(row.package);
  // A package that no longer parses, or hashes to anything but what the Gate pinned, isn't the
  // package Paul approved.
  if (!parsed.ok || packageSha256(parsed.value) !== row.contentSha256) {
    return err({ kind: "Changed" });
  }
  const pkg = parsed.value;
  // The package must be the one this handoff's submission was for.
  if (pkg.applicationId !== h.applicationId) return err({ kind: "Changed" });

  // The approval still stands now, for exactly this content (ADR-0002: checked at the moment of
  // use, never trusted from earlier).
  const verified = await verifyApproval(db, {
    candidateId,
    decisionId: h.decisionId,
    kind: "application_package",
    subject: packageSubject(pkg),
    contentSha256: row.contentSha256,
  });
  if (!verified.ok) return err({ kind: "NotApproved", reason: verified.error.kind });

  return ok({
    handoffId: h.handoffId,
    applicationId: h.applicationId,
    ats: pkg.ats,
    applyUrl: h.applyUrl,
    contact: pkg.contact,
    fields: pkg.fields,
    files: {
      resume: { fileName: pkg.resume.fileName, sha256: pkg.resume.sha256 },
      coverLetter:
        pkg.coverLetter === null
          ? null
          : { fileName: pkg.coverLetter.fileName, sha256: pkg.coverLetter.sha256 },
    },
  });
}

// What the extension may fill for one open handoff (NS-411, ADR-0051): a deterministic package
// as before, or a general filler package's labelled first-page values. Everything is checked as
// readHandoffPackage checks it, at the moment of the read. Values go back to the caller only.
export type HandoffLabelFill = {
  handoffId: string;
  applicationId: string;
  // Where the fill may act: the approved apply URL's host and, on Ashby's shared host, the
  // posting's own path. Worked out here so the extension copies no rule.
  fillAt: { host: string; pathPrefix: string };
  contact: GenericApplicationPackage["contact"];
  // Each labelled first-page value Paul approved, by the label the page showed him.
  entries: { label: string; value: string }[];
  // The files Paul approved with the package (NS-523, ADR-0083).
  files: HandoffFiles;
};

export type HandoffFill =
  | { kind: "package"; package: HandoffPackage }
  | { kind: "by_label"; fill: HandoffLabelFill };

export async function readHandoffFill(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
): Promise<Result<HandoffFill, HandoffPackageError>> {
  // inSpan records the outcome (the kind only), never a value.
  return inSpan("db.apply.handoff_fill", {}, async () => {
    const opened = await openHandoffRow(db, candidateId, handoffId);
    if (!opened.ok) return opened;
    const deterministic = await readDeterministicFor(db, candidateId, opened.value);
    if (deterministic.ok) return ok({ kind: "package" as const, package: deterministic.value });
    // A general filler round is stored in its own table, never in both (NS-316 slice 8c).
    if (deterministic.error.kind !== "NoPackage") return deterministic;
    // An account step stopped before the form opened: nothing on the page is a form field Paul
    // approved, so the server never serves a fill there (the card offers none either).
    if (opened.value.stage === "account") return err({ kind: "AccountStage" as const });
    // A general filler run may have sent page 1 before any of its stops (a challenge after the
    // press, a later page's question; NS-411 security review), so once a press is recorded its
    // answers are never filled again, whatever the reason: a second press could send it twice.
    // A press recorded only for account pages before the form fails safe the same way.
    if (opened.value.pressed) return err({ kind: "MayHaveGone" as const });
    const generic = await readGenericFor(db, candidateId, opened.value);
    return generic.ok ? ok({ kind: "by_label" as const, fill: generic.value }) : generic;
  });
}

// The page field kinds fillByLabel can fill by their label: a text box, a text area, a list and a
// radio group. Never a file, a checkbox group or a combobox (a site's own widget, or a lookup box
// whose suggestion only the driver picks).
const LABEL_FILL_KINDS: ReadonlySet<string> = new Set([
  "text",
  "textarea",
  "select",
  "radio_group",
]);

// Where a general filler handoff may be filled: the apply URL's host, and on Ashby's host, which
// serves every company, the posting's own path (`/<org>/<posting id>`). The Gate already held an
// Ashby apply URL to `ashbyApplyUrlOf`'s shape, so its first two parts are the org and posting.
// Null for a URL the general filler could never have opened.
export function handoffFillTarget(applyUrl: string): { host: string; pathPrefix: string } | null {
  const named = genericHost(applyUrl);
  if (named === null) return null;
  // A trailing dot names the same host: read it away, so Ashby's is always recognized.
  const host = named.replace(/\.+$/, "");
  if (!host.includes(".")) return null;
  if (hostedFormHost(host)) {
    const pathPrefix = hostedPostingPath(applyUrl);
    return pathPrefix ? { host, pathPrefix } : null;
  }
  if (host !== ASHBY_HOST) return { host, pathPrefix: "" };
  const [org, posting] = new URL(applyUrl).pathname.split("/").filter((p) => p !== "");
  if (org === undefined || posting === undefined) return null;
  return { host, pathPrefix: `/${org}/${posting}` };
}

async function readGenericFor(
  db: Db,
  candidateId: CandidateId,
  h: OpenHandoff,
): Promise<Result<HandoffLabelFill, HandoffPackageError>> {
  const [row] = await db
    .select({
      contentSha256: genericApplicationPackage.contentSha256,
      package: genericApplicationPackage.package,
    })
    .from(approvalDecision)
    .innerJoin(
      genericApplicationPackage,
      eq(genericApplicationPackage.requestId, approvalDecision.requestId),
    )
    .where(
      and(
        eq(approvalDecision.id, h.decisionId),
        eq(approvalDecision.candidateId, candidateId),
        eq(genericApplicationPackage.candidateId, candidateId),
      ),
    );
  if (!row) return err({ kind: "NoPackage" });
  const parsed = parseGenericPackage(row.package);
  if (!parsed.ok || genericPackageSha256(parsed.value) !== row.contentSha256) {
    return err({ kind: "Changed" });
  }
  const pkg = parsed.value;
  if (pkg.applicationId !== h.applicationId) return err({ kind: "Changed" });
  const fillAt = handoffFillTarget(pkg.applyUrl);
  if (fillAt === null) return err({ kind: "Changed" });
  // The approval still stands now, for exactly this content (ADR-0002), under the subject the
  // Gate filed it with (requestGenericPackageApproval: the deterministic shape).
  const verified = await verifyApproval(db, {
    candidateId,
    decisionId: h.decisionId,
    kind: "application_package",
    subject: `application_package:${pkg.packageId}`,
    contentSha256: row.contentSha256,
  });
  if (!verified.ok) return err({ kind: "NotApproved", reason: verified.error.kind });

  const byLocator = new Map(pkg.firstPage.page.fields.map((f) => [f.locator, f]));
  const entries: { label: string; value: string }[] = [];
  for (const mapped of pkg.firstPage.fields) {
    const field = byLocator.get(mapped.locator);
    if (field === undefined || field.label === null) continue;
    if (!LABEL_FILL_KINDS.has(field.kind) || mapped.key.source === "file") continue;
    entries.push({ label: field.label, value: mapped.value });
  }
  return ok({
    handoffId: h.handoffId,
    applicationId: h.applicationId,
    fillAt,
    contact: pkg.contact,
    entries,
    files: {
      resume: { fileName: pkg.resume.fileName, sha256: pkg.resume.sha256 },
      coverLetter:
        pkg.coverLetter === undefined || pkg.coverLetter === null
          ? null
          : { fileName: pkg.coverLetter.fileName, sha256: pkg.coverLetter.sha256 },
    },
  });
}

// The package behind one Gate decision (NS-242), for the submission workflow's activity: the
// workflow carries only ids and the package's hash, so Paul's contact details and answers never
// enter Temporal's history. Read-only. It checks the stored package is the one the caller names
// (this hash, this application) and still hashes to what the Gate pinned. It does not verify the
// approval: the Apply Gateway does that itself at the moment it acts (ADR-0002), and its refusals
// (an open undo window, a withdrawal) must reach the workflow as the Gate's own.
export type DecisionPackageError =
  // No package stored behind that decision's request: another candidate's reads the same.
  | { kind: "NoPackage" }
  // The stored package isn't the one named, or no longer hashes to what the Gate pinned.
  | { kind: "Mismatch" };

export async function readDecisionPackage(
  db: Db,
  candidateId: CandidateId,
  named: { decisionId: string; applicationId: string; contentSha256: string },
): Promise<Result<ApplicationPackage | GenericApplicationPackage, DecisionPackageError>> {
  // inSpan records the outcome (the kind only), never a value.
  return inSpan("db.apply.decision_package", {}, () => readForDecision(db, candidateId, named));
}

async function readForDecision(
  db: Db,
  candidateId: CandidateId,
  named: { decisionId: string; applicationId: string; contentSha256: string },
): Promise<Result<ApplicationPackage | GenericApplicationPackage, DecisionPackageError>> {
  // A decision id that isn't a uuid can't name a row (and would fail the query's cast).
  if (!UUID.test(named.decisionId)) return err({ kind: "NoPackage" });
  const deterministic = await readDeterministic(db, candidateId, named);
  // A general filler round (NS-316 slice 8c) is stored in its own table, never in both.
  return deterministic.ok || deterministic.error.kind === "Mismatch"
    ? deterministic
    : readGeneric(db, candidateId, named);
}

async function readDeterministic(
  db: Db,
  candidateId: CandidateId,
  named: { decisionId: string; applicationId: string; contentSha256: string },
): Promise<Result<ApplicationPackage, DecisionPackageError>> {
  const [row] = await db
    .select({
      contentSha256: applicationPackage.contentSha256,
      package: applicationPackage.package,
    })
    .from(approvalDecision)
    .innerJoin(applicationPackage, eq(applicationPackage.requestId, approvalDecision.requestId))
    .where(
      and(
        eq(approvalDecision.id, named.decisionId),
        eq(approvalDecision.candidateId, candidateId),
        eq(applicationPackage.candidateId, candidateId),
      ),
    );
  if (!row) return err({ kind: "NoPackage" });
  // The decision approved other content than the workflow was started for.
  if (row.contentSha256 !== named.contentSha256) return err({ kind: "Mismatch" });
  const parsed = parsePackage(row.package);
  if (!parsed.ok || packageSha256(parsed.value) !== row.contentSha256) {
    return err({ kind: "Mismatch" });
  }
  // The package must be for the application the workflow runs for.
  if (parsed.value.applicationId !== named.applicationId) return err({ kind: "Mismatch" });
  return ok(parsed.value);
}

// The same checks for a general filler package (ADR-0034): the hash is genericPackageSha256.
async function readGeneric(
  db: Db,
  candidateId: CandidateId,
  named: { decisionId: string; applicationId: string; contentSha256: string },
): Promise<Result<GenericApplicationPackage, DecisionPackageError>> {
  const [row] = await db
    .select({
      contentSha256: genericApplicationPackage.contentSha256,
      package: genericApplicationPackage.package,
    })
    .from(approvalDecision)
    .innerJoin(
      genericApplicationPackage,
      eq(genericApplicationPackage.requestId, approvalDecision.requestId),
    )
    .where(
      and(
        eq(approvalDecision.id, named.decisionId),
        eq(approvalDecision.candidateId, candidateId),
        eq(genericApplicationPackage.candidateId, candidateId),
      ),
    );
  if (!row) return err({ kind: "NoPackage" });
  if (row.contentSha256 !== named.contentSha256) return err({ kind: "Mismatch" });
  const parsed = parseGenericPackage(row.package);
  if (!parsed.ok || genericPackageSha256(parsed.value) !== row.contentSha256) {
    return err({ kind: "Mismatch" });
  }
  if (parsed.value.applicationId !== named.applicationId) return err({ kind: "Mismatch" });
  return ok(parsed.value);
}

// The `application_package` requests among these ids that have no package stored behind them,
// deterministic or (since NS-336) general filler (NS-316, the safety slice): the Queue never
// approves one, since there is nothing Paul can read for it. Ids only.
export async function missingPackages(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const rows = await db
    .select({ id: approvalRequest.id })
    .from(approvalRequest)
    .where(
      and(
        eq(approvalRequest.candidateId, candidateId),
        eq(approvalRequest.kind, "application_package"),
        inArray(approvalRequest.id, [...requestIds]),
        notExists(
          db
            .select({ one: applicationPackage.id })
            .from(applicationPackage)
            .where(eq(applicationPackage.requestId, approvalRequest.id)),
        ),
        // A general filler package has its own Queue view since NS-336, and since NS-322 the card
        // words any account step as ADR-0039 item 1 asks, so one with an account is shown too.
        // An Oracle site's package (NS-391 slice 4) signs the employer's statement in Paul's name,
        // which its card says (slice 4b-1), and since slice 4c a run fills its address boxes, so it
        // is approved like any other generic package, on its own card.
        notExists(
          db
            .select({ one: genericApplicationPackage.id })
            .from(genericApplicationPackage)
            .where(eq(genericApplicationPackage.requestId, approvalRequest.id)),
        ),
      ),
    );
  return rows.map((r) => r.id);
}
