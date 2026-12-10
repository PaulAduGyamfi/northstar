import {
  type CandidateId,
  type GenericApplicationPackage,
  genericPackageSha256,
  LaterPageValue,
  laterValueNeedsTick,
  parseGenericPackage,
  valueKeyId,
} from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { approvalEdit, approvalRequest } from "./approval-schema.js";
import {
  type EditError,
  type EditResult,
  editRequest,
  listPendingApprovals,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { deriveGenericPackage, storeGenericPackage } from "./generic-package-approval.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { type PackageInputs, readPackageInputs } from "./package-read.js";
import { deriveAccount } from "./tenant-write.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// How many values one tick may add: a form can't take more pages than MAX_GENERIC_PAGES anyway,
// and a long list is no one's reading.
const MAX_TICKS = 20;

// Paul ticks later-page values that need his tick (ADR-0034 item 6: APPLY-012 fields, keyed and
// eligibility settings, banked answers; NS-162 slice 3) on a waiting general filler package. The
// edited package keeps everything it had and lists each ticked value once (`maxUses` 1). In one
// transaction the Gate derives it again from storage (every value resolved now, every one `new`),
// the old request is withdrawn by Paul, the new one is filed under the same subject and the edited
// package is stored behind it, so it waits for his approval like any other. Errors name parts by
// position, never a value.
export async function tickGenericLaterValues(
  db: Db,
  input: { candidateId: CandidateId; requestId: string; values: readonly unknown[] },
): Promise<{ ok: true; value: EditResult } | { ok: false; error: EditError }> {
  if (!UUID.test(input.requestId)) return { ok: false, error: { kind: "NotFound" } };
  if (input.values.length === 0 || input.values.length > MAX_TICKS) {
    return { ok: false, error: { kind: "InvalidRequest", fields: ["values"] } };
  }
  const values: LaterPageValue[] = [];
  const refused: string[] = [];
  input.values.forEach((raw, i) => {
    const parsed = LaterPageValue.safeParse(raw);
    // Only a setting or banked answer that needs a tick comes this way, once (a plain setting is
    // the producer's to list; a contact detail or file never is). Since slice 3c To approve shows
    // a banked answer's whole text before Paul ticks it.
    if (
      !parsed.success ||
      (parsed.data.key.source !== "setting" && parsed.data.key.source !== "answer") ||
      !laterValueNeedsTick(parsed.data.key) ||
      parsed.data.maxUses !== 1
    ) {
      refused.push(`values.${i}`);
    } else values.push(parsed.data);
  });
  if (refused.length > 0) return { ok: false, error: { kind: "InvalidRequest", fields: refused } };

  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    const [row] = await scoped
      .select({
        requestId: genericApplicationPackage.requestId,
        package: genericApplicationPackage.package,
      })
      .from(genericApplicationPackage)
      .where(
        and(
          eq(genericApplicationPackage.candidateId, input.candidateId),
          eq(genericApplicationPackage.requestId, input.requestId),
        ),
      );
    if (!row) return { ok: false as const, error: { kind: "NotFound" as const } };
    const stored = parseGenericPackage(row.package);
    if (!stored.ok) throw new Error("stored generic package does not parse");
    // A key already on the list, or ticked twice, is no new tick.
    const listed = new Set(stored.value.laterPageValues.map((v) => valueKeyId(v.key)));
    const again = values
      .map((v, i) => ({ id: valueKeyId(v.key), i }))
      .filter(({ id }, at, all) => listed.has(id) || all.findIndex((o) => o.id === id) !== at)
      .map(({ i }) => `values.${i}`);
    if (again.length > 0) {
      return { ok: false as const, error: { kind: "InvalidRequest" as const, fields: again } };
    }
    const editedInput = {
      ...stored.value,
      laterPageValues: [...stored.value.laterPageValues, ...values],
    };
    // A repeat of a tick that already committed answers from the stored link first.
    const [done] = await scoped
      .select({ requestId: approvalEdit.requestId, sha: approvalRequest.contentSha256 })
      .from(approvalEdit)
      .innerJoin(approvalRequest, eq(approvalRequest.id, approvalEdit.requestId))
      .where(eq(approvalEdit.previousRequestId, row.requestId));
    if (done) {
      const parsed = parseGenericPackage(editedInput);
      if (!parsed.ok || genericPackageSha256(parsed.value) !== done.sha) {
        return { ok: false as const, error: { kind: "NotPending" as const } };
      }
      const value = { requestId: done.requestId, previousRequestId: row.requestId, replayed: true };
      return { ok: true as const, value };
    }
    const derived = await deriveGenericPackage(scoped, input.candidateId, editedInput, {
      ticked: true,
    });
    if (!derived.ok) {
      const invalid = derived.error.kind === "InvalidRequest" ? derived.error.fields : ["package"];
      return { ok: false as const, error: { kind: "InvalidRequest" as const, fields: invalid } };
    }
    const { pkg, sha } = derived.value;
    let facts = derived.value.facts;
    // A site behind an account wall: the account part is checked again as at filing.
    if (pkg.account !== undefined) {
      const account = await deriveAccount(tx, input.candidateId, pkg.account, pkg.applyUrl);
      if (!account.ok) {
        return {
          ok: false as const,
          error: { kind: "InvalidRequest" as const, fields: account.error.fields },
        };
      }
      facts = { ...facts, newAccount: account.value.newAccount };
    }
    const edited = await editRequest(scoped, {
      candidateId: input.candidateId,
      requestId: row.requestId,
      newContentSha256: sha,
      packageFacts: facts,
    });
    if (!edited.ok || edited.value.replayed) return edited;
    await storeGenericPackage(scoped, input.candidateId, edited.value.requestId, pkg);
    return edited;
  });
}

// What To approve needs to offer Paul later-page values to tick (NS-162 slice 3): the waiting
// generic package's page-1 map and list, and his settings read now. Server-side only: the API
// answers the browser in words. Null when no generic package is stored behind the request.
// `pending` says whether the request still waits for Paul (no live decision, not withdrawn): only
// then is there anything to tick, since a tick is an edit and the Gate edits only a waiting one.
export async function readGenericTickContext(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<{
  firstPage: GenericApplicationPackage["firstPage"]["fields"];
  laterPageValues: LaterPageValue[];
  settings: PackageInputs["settings"];
  // The newest banked answer per question and the job's company, for banked answers to tick.
  bank: PackageInputs["bank"];
  companyName: string | null;
  // Whether the package is an Oracle site's (NS-391 slice 4): its sections take only the settings
  // `oracleSettingAllowed` names, so nothing else is offered for a tick.
  oracle: boolean;
  pending: boolean;
} | null> {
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
  const stored = parseGenericPackage(row.package);
  if (!stored.ok) throw new Error("stored generic package does not parse");
  const inputs = await readPackageInputs(db, candidateId, stored.value.applicationId);
  // The Gate's own queue rule, so "waiting" means the same thing here as in To approve.
  const waiting = await listPendingApprovals(db, candidateId, "application_package");
  return {
    firstPage: stored.value.firstPage.fields,
    laterPageValues: stored.value.laterPageValues,
    settings: inputs?.settings ?? [],
    bank: inputs?.bank ?? [],
    companyName: inputs?.companyName ?? null,
    oracle: stored.value.oracle !== undefined,
    pending: waiting.some((p) => p.requestId === requestId),
  };
}
