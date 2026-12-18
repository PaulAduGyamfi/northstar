import { createHash, randomBytes } from "node:crypto";
import {
  buildCardView,
  type CandidateId,
  type CardChoices,
  type CardRefusal,
  type CardView,
  cardViewSha256,
  err,
  ok,
  parseCardView,
  type Result,
} from "@northstar/domain";
import { and, count, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { approvalRequest } from "./approval-schema.js";
import { requestCardApproval, verifyApproval } from "./approval-write.js";
import {
  careerDnaLink,
  careerDnaLinkViews,
  careerDnaPublishRequest,
} from "./career-dna-publish-schema.js";
import { type CareerDnaDimensionSnapshot, careerDnaReport } from "./career-dna-schema.js";
import type { Db } from "./db.js";
import { readFeatureSettings } from "./feature-setting-write.js";
import { isSubsystemOn } from "./kill-switch-write.js";
import { profileSource, role } from "./profile-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate, domainEvent } from "./schema.js";

// The Publish Gateway's write path (NS-525, ADR-0081 items 1, 2, 3, 7, 10 and 11): the only code
// that files a card for approval, publishes a link or revokes one. Its callers are the API's
// session endpoints and the share_card setting's write; the public read is apps/api's
// public-card.ts, through `readLiveCardView` and `countCardView` here.
//
// A token is minted here, returned once to Paul's own request and never stored: only its SHA-256
// is (as sessions and prefill grants hash theirs). No event, span or error carries the token, its
// hash or any part of either.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const PUBLISH_SWITCH = "publish";
// ADR-0081 item 11: at most this many links published per candidate per UTC day.
export const MAX_PUBLISHES_PER_DAY = 10;
export const PUBLISHED = "career_dna.published";
export const REVOKED = "career_dna.revoked";

type RevokeReason = "by_you" | "replaced" | "feature_off";

export type CardRequestError =
  | { kind: "Off" }
  | { kind: "Paused" }
  | { kind: "NoReport" }
  | { kind: "CantShow"; refusal: CardRefusal }
  | { kind: "AlreadyWaiting" }
  | { kind: "BadClick" };

export type PublishError =
  | { kind: "Off" }
  | { kind: "Paused" }
  | { kind: "DailyLimit" }
  | { kind: "NotFound" }
  // verifyApproval's own refusal (an open undo window, an undo, a withdrawal, a rejection).
  | { kind: "NotApproved"; reason: string; retryAt?: Date }
  // The card as stored no longer rebuilds to the approved view: Paul publishes again.
  | { kind: "Changed" };

// Published now (the token, shown once), or a replay of a publish already done.
export type PublishResult =
  | { kind: "published"; token: string; linkId: string }
  | { kind: "already"; state: "published" | "revoked" };

// A database error's message lists the query's parameters (a token's hash, a view). Every
// function here throws a fresh error with only its own fixed name instead, never the driver's
// (ADR-0081 item 6: no error carries the token, its hash or any part of either).
async function scrubbed<R>(name: string, run: () => Promise<R>): Promise<R> {
  try {
    return await run();
  } catch {
    throw new Error(`${name} failed`);
  }
}

const safeSpan = <R>(name: string, run: Parameters<typeof inSpan<R>>[2]): Promise<R> =>
  scrubbed(name, () => inSpan<R>(name, {}, run));

export const tokenSha256 = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

// share_card must be on (default off, ADR-0081 item 12) and `publish` not paused.
async function gate(db: Db, candidateId: CandidateId): Promise<"Off" | "Paused" | null> {
  const stored = await readFeatureSettings(db, candidateId);
  // Paul's stored value only, on purpose: a starting setting in the settings file never turns
  // publishing on (ADR-0081 item 12: off until a hosting ADR exists).
  if (stored.share_card !== "on") return "Off";
  if (!(await isSubsystemOn(db, candidateId, PUBLISH_SWITCH))) return "Paused";
  return null;
}

// What the view is built from: a report version and the current resume's locked roles, in resume
// order. Never a title, and never anything the view doesn't allow.
async function cardSource(
  tx: Tx,
  candidateId: CandidateId,
  version: number | null,
): Promise<{
  id: string;
  version: number;
  view: (c: CardChoices) => ReturnType<typeof buildCardView>;
} | null> {
  const [report] = await tx
    .select()
    .from(careerDnaReport)
    .where(
      and(
        eq(careerDnaReport.candidateId, candidateId),
        version === null ? undefined : eq(careerDnaReport.version, version),
      ),
    )
    .orderBy(desc(careerDnaReport.version))
    .limit(1);
  if (!report) return null;
  const roles = await tx
    .select({
      employer: role.employer,
      startMonth: role.startMonth,
      endMonth: role.endMonth,
      isCurrent: role.isCurrent,
    })
    .from(role)
    .innerJoin(profileSource, eq(profileSource.id, role.sourceId))
    .where(
      and(
        eq(role.candidateId, candidateId),
        eq(role.locked, true),
        eq(profileSource.kind, "resume"),
        isNull(profileSource.supersededAt),
      ),
    )
    .orderBy(role.position);
  const source = {
    report: {
      createdAt: report.createdAt,
      archetypeLabel: report.archetypeLabel,
      dimensions: report.dimensions.map((d: CareerDnaDimensionSnapshot) => ({
        key: d.key,
        band: d.band,
        points: d.points,
        evidenceCount: d.evidenceCount,
      })),
    },
    roles,
  };
  return { id: report.id, version: report.version, view: (c) => buildCardView(source, c) };
}

// Paul's click on "Publish": builds the view from storage with his choices, files a
// `career_dna_publish` request for it and stores that view, in one transaction. `clickKey` is the
// page's idempotency key for this click: the same click twice files once.
export async function requestCardPublish(
  db: Db,
  input: { candidateId: CandidateId; choices: CardChoices; clickKey: string },
): Promise<Result<{ requestId: string; view: CardView; replayed: boolean }, CardRequestError>> {
  return safeSpan("career_dna.request_publish", async (span) => {
    // A UUID the page made for this click: it names the request (the Gate's subject shape).
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.clickKey)) {
      return err({ kind: "BadClick" });
    }
    const held = await gate(db, input.candidateId);
    if (held) return err({ kind: held });
    return db.transaction(async (tx) => {
      // One filing at a time per candidate.
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      const source = await cardSource(tx, input.candidateId, null);
      if (!source) return err({ kind: "NoReport" } as const);
      const built = source.view(input.choices);
      if (!built.ok) return err({ kind: "CantShow", refusal: built.refusal } as const);
      const contentSha256 = cardViewSha256(built.view);
      const filed = await requestCardApproval(tx as unknown as Db, {
        candidateId: input.candidateId,
        // The click's own key names the request, so the same click replays as one request.
        subject: `career_dna:${input.clickKey}`,
        contentSha256,
        idempotencyKey: `career_dna:${input.candidateId}:request:${input.clickKey}`,
      });
      if (!filed.ok) {
        // The same click key with a different card: that click filed already. Anything else is a
        // bug in this path, never hidden as "already waiting".
        if (
          filed.error.kind === "IdempotencyKeyReused" ||
          filed.error.kind === "SubjectAlreadyRequested"
        ) {
          return err({ kind: "AlreadyWaiting" } as const);
        }
        throw new Error(`career_dna.request_publish refused: ${filed.error.kind}`);
      }
      const { requestId } = filed.value;
      // The stored view is what To approve previews and what a publish must equal.
      await tx
        .insert(careerDnaPublishRequest)
        .values({
          candidateId: input.candidateId,
          requestId,
          reportId: source.id,
          reportVersion: source.version,
          choices: input.choices,
          view: built.view,
          contentSha256,
        })
        .onConflictDoNothing();
      span.setAttribute("northstar.career_dna.replayed", filed.value.replayed);
      return ok({ requestId, view: built.view, replayed: filed.value.replayed });
    });
  });
}

// The approved request's stored row, by its decision.
async function requestOfDecision(tx: Tx, candidateId: CandidateId, decisionId: string) {
  const result = (await tx.execute(sql`
    select p.request_id, r.subject, p.report_version, p.choices, p.view, p.content_sha256
    from approval_decision d
    join approval_request r on r.id = d.request_id and r.candidate_id = d.candidate_id
    join career_dna_publish_request p on p.request_id = r.id
    where d.id = ${decisionId} and d.candidate_id = ${candidateId}
      and r.kind = 'career_dna_publish'`)) as unknown as {
    rows: {
      request_id: string;
      subject: string;
      report_version: number;
      choices: CardChoices;
      view: unknown;
      content_sha256: string;
    }[];
  };
  return result.rows[0] ?? null;
}

// Publishes an approved card (ADR-0081 items 2, 3, 6, 11). The view is rebuilt from the pinned
// report version, the stored choices and the locked roles now, hashed, and checked by
// verifyApproval: what Paul approved, exactly, or nothing. Keyed by the decision: a replay never
// makes a second link, and says whether the link is live or revoked (its token can't be shown
// again). Publishing replaces the live link, revoking it in the same transaction.
export async function publishCard(
  db: Db,
  input: { candidateId: CandidateId; decisionId: string },
): Promise<Result<PublishResult, PublishError>> {
  return safeSpan("career_dna.publish", async (span) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.decisionId)) {
      return err({ kind: "NotFound" });
    }
    const [existing] = await db
      .select({ revokedAt: careerDnaLink.revokedAt })
      .from(careerDnaLink)
      .where(
        and(
          eq(careerDnaLink.candidateId, input.candidateId),
          eq(careerDnaLink.decisionId, input.decisionId),
        ),
      );
    if (existing) {
      span.setAttribute("northstar.career_dna.outcome", "replayed");
      return ok({ kind: "already", state: existing.revokedAt ? "revoked" : "published" });
    }
    const held = await gate(db, input.candidateId);
    if (held) return err({ kind: held });
    const stored = await db.transaction((tx) =>
      requestOfDecision(tx, input.candidateId, input.decisionId),
    );
    if (!stored) return err({ kind: "NotFound" });
    // Rebuilt from storage, never the client: the pinned version, the stored choices, the roles.
    const source = await db.transaction((tx) =>
      cardSource(tx, input.candidateId, stored.report_version),
    );
    const rebuilt = source?.view(stored.choices);
    const view = rebuilt?.ok ? rebuilt.view : null;
    if (!view || cardViewSha256(view) !== stored.content_sha256) return err({ kind: "Changed" });
    const verified = await verifyApproval(db, {
      candidateId: input.candidateId,
      decisionId: input.decisionId,
      kind: "career_dna_publish",
      subject: stored.subject,
      contentSha256: stored.content_sha256,
    });
    if (verified.ok && verified.value.decidedBy !== "user") {
      // No rule may approve this kind (migration 0138); refuse here too, before any write.
      return err({ kind: "NotApproved", reason: "NotPaul" });
    }
    if (!verified.ok) {
      // The undo window's end: the page says when Publish can be pressed (ADR-0081 item 2).
      const retryAt =
        verified.error.kind === "UndoWindowOpen" ? verified.error.effectiveAt : undefined;
      return err({
        kind: "NotApproved",
        reason: verified.error.kind,
        ...(retryAt ? { retryAt } : {}),
      });
    }
    const token = randomBytes(32).toString("base64url");
    return db.transaction(async (tx) => {
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("update");
      // Checked again under the lock: a double click's second call replays, never a second link.
      const [raced] = await tx
        .select({ revokedAt: careerDnaLink.revokedAt })
        .from(careerDnaLink)
        .where(
          and(
            eq(careerDnaLink.candidateId, input.candidateId),
            eq(careerDnaLink.decisionId, input.decisionId),
          ),
        );
      if (raced) {
        return ok({ kind: "already", state: raced.revokedAt ? "revoked" : "published" } as const);
      }
      if ((await publishedToday(tx, input.candidateId)) >= MAX_PUBLISHES_PER_DAY) {
        return err({ kind: "DailyLimit" } as const);
      }
      await revokeLive(tx, span, input.candidateId, "replaced");
      const [link] = await tx
        .insert(careerDnaLink)
        .values({
          candidateId: input.candidateId,
          decisionId: input.decisionId,
          requestId: stored.request_id,
          tokenSha256: tokenSha256(token),
          reportVersion: stored.report_version,
          choices: stored.choices,
          view,
          contentSha256: stored.content_sha256,
        })
        .returning({ id: careerDnaLink.id, publishedAt: careerDnaLink.publishedAt });
      if (!link) throw new Error("career_dna_link insert returned nothing");
      await tx
        .insert(careerDnaLinkViews)
        .values({ linkId: link.id, candidateId: input.candidateId });
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `candidate:${input.candidateId}`,
        type: PUBLISHED,
        actor: "user",
        reason: "You published your Career DNA card",
        payload: { linkId: link.id, reportVersion: stored.report_version, choices: stored.choices },
        idempotencyKey: `career_dna:${input.candidateId}:publish:${input.decisionId}`,
        at: link.publishedAt,
      });
      span.setAttribute("northstar.career_dna.outcome", "published");
      return ok({ kind: "published", token, linkId: link.id } as const);
    });
  });
}

// Links published today (UTC), by the database's clock: ADR-0081 item 11's limit.
async function publishedToday(tx: Tx, candidateId: CandidateId): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, candidateId),
        eq(domainEvent.type, PUBLISHED),
        gte(
          domainEvent.occurredAt,
          sql`date_trunc('day', northstar_gate_now() at time zone 'utc') at time zone 'utc'`,
        ),
      ),
    );
  return row?.n ?? 0;
}

// Revokes the candidate's live link, if any, inside the caller's transaction, with its event.
async function revokeLive(
  tx: Tx,
  span: Parameters<typeof appendEvent>[1],
  candidateId: CandidateId,
  reason: RevokeReason,
): Promise<string | null> {
  const [live] = await tx
    .select({
      id: careerDnaLink.id,
      reportVersion: careerDnaLink.reportVersion,
      choices: careerDnaLink.choices,
    })
    .from(careerDnaLink)
    .where(and(eq(careerDnaLink.candidateId, candidateId), isNull(careerDnaLink.revokedAt)))
    .for("update");
  if (!live) return null;
  // The guard trigger stamps the time from the Gate's clock; the value here is only a placeholder.
  const [done] = await tx
    .update(careerDnaLink)
    .set({ revokedAt: new Date(), revokeReason: reason })
    .where(eq(careerDnaLink.id, live.id))
    .returning({ revokedAt: careerDnaLink.revokedAt });
  await appendEvent(tx, span, {
    candidateId,
    aggregate: `candidate:${candidateId}`,
    type: REVOKED,
    actor: "user",
    reason: "You revoked your Career DNA card's link",
    payload: { linkId: live.id, reportVersion: live.reportVersion, choices: live.choices, reason },
    idempotencyKey: `career_dna:${candidateId}:revoke:${live.id}`,
    at: done?.revokedAt ?? new Date(),
  });
  return live.id;
}

// Paul's Revoke (ADR-0081 item 7): never refused while a link is live, whatever the setting or
// switch; with none live it does nothing. Also called by the share_card setting's write when it
// turns off (`feature_off`), in that write's own transaction.
export async function revokeCardLink(
  db: Db | Tx,
  input: { candidateId: CandidateId; reason: "by_you" | "feature_off" },
): Promise<{ revoked: boolean }> {
  return safeSpan("career_dna.revoke", async (span) => {
    const revoked = await (db as Db).transaction((tx) =>
      revokeLive(tx, span, input.candidateId, input.reason),
    );
    return { revoked: revoked !== null };
  });
}

// The public read (ADR-0081 item 6): the live link's stored view for a token's hash, parsed
// strictly again, or null. Serving checks (setting, switch) are the caller's `serving`.
export async function readLiveCardView(db: Db, hash: string): Promise<CardView | null> {
  return scrubbed("career_dna.read_live", async () => {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null;
    const [row] = await db
      .select({ view: careerDnaLink.view })
      .from(careerDnaLink)
      .where(and(eq(careerDnaLink.tokenSha256, hash), isNull(careerDnaLink.revokedAt)));
    return row ? parseCardView(row.view) : null;
  });
}

// Whether the public card may be served for the link's candidate now: share_card on, publish not
// paused. A token that names no live link is the same `false`.
export async function cardServing(db: Db, hash: string): Promise<boolean> {
  return scrubbed("career_dna.serving", async () => {
    if (!/^[0-9a-f]{64}$/.test(hash)) return false;
    const [row] = await db
      .select({ candidateId: careerDnaLink.candidateId })
      .from(careerDnaLink)
      .where(and(eq(careerDnaLink.tokenSha256, hash), isNull(careerDnaLink.revokedAt)));
    if (!row) return false;
    return (await gate(db, row.candidateId as CandidateId)) === null;
  });
}

// Adds one view to the live link's counter (ADR-0081 item 8): nothing about the visitor.
export async function countCardView(db: Db, hash: string): Promise<void> {
  return scrubbed("career_dna.count_view", async () => {
    if (!/^[0-9a-f]{64}$/.test(hash)) return;
    await db.execute(sql`
      update career_dna_link_views v set views = v.views + 1
      from career_dna_link l
      where l.id = v.link_id and l.token_sha256 = ${hash} and l.revoked_at is null`);
  });
}

// The ids among requestIds that ask to publish the Career DNA card (ADR-0081 item 2): the API
// approves one only on its own card, never in a batch, whatever else the batch held.
export async function cardRequests(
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
        eq(approvalRequest.kind, "career_dna_publish"),
        inArray(approvalRequest.id, [...requestIds]),
      ),
    );
  return rows.map((r) => r.id);
}

// What the share panel shows (NS-525 part 4b), read-only: the live link (when it was published,
// its views, whether the card it froze differs from the one storage builds now with the same
// choices), an approved request not yet published, and a request still waiting. Never a token or
// its hash.
export type CardStatus = {
  live: { publishedAt: Date; views: number; outOfDate: boolean } | null;
  ready: { decisionId: string; effectiveAt: Date } | null;
  waiting: { requestId: string } | null;
};

export async function readCardStatus(db: Db, candidateId: CandidateId): Promise<CardStatus> {
  return scrubbed("career_dna.status", async () => {
    const [live] = await db
      .select({
        publishedAt: careerDnaLink.publishedAt,
        choices: careerDnaLink.choices,
        contentSha256: careerDnaLink.contentSha256,
        views: careerDnaLinkViews.views,
      })
      .from(careerDnaLink)
      .leftJoin(careerDnaLinkViews, eq(careerDnaLinkViews.linkId, careerDnaLink.id))
      .where(and(eq(careerDnaLink.candidateId, candidateId), isNull(careerDnaLink.revokedAt)));
    let outOfDate = false;
    if (live) {
      // The card storage builds now, with the live link's own choices: any difference is news.
      const now = await db.transaction((tx) => cardSource(tx, candidateId, null));
      const rebuilt = now?.view(live.choices);
      outOfDate = !rebuilt?.ok || cardViewSha256(rebuilt.view) !== live.contentSha256;
    }
    const ready = (await db.execute(sql`
      select d.id as decision_id, d.effective_at
      from approval_decision d
      join approval_request r on r.id = d.request_id and r.candidate_id = d.candidate_id
      where r.candidate_id = ${candidateId} and r.kind = 'career_dna_publish'
        and d.decision = 'approved' and d.decided_by = 'user'
        and not exists (select 1 from approval_undo u where u.decision_id = d.id)
        and not exists (select 1 from approval_withdrawal w where w.request_id = r.id)
        and not exists (select 1 from career_dna_link l where l.decision_id = d.id)
      order by d.decided_at desc
      limit 1`)) as unknown as { rows: { decision_id: string; effective_at: Date | string }[] };
    const waiting = (await db.execute(sql`
      select r.id as request_id
      from approval_request r
      where r.candidate_id = ${candidateId} and r.kind = 'career_dna_publish'
        and not exists (select 1 from approval_withdrawal w where w.request_id = r.id)
        and not exists (
          select 1 from approval_decision d
          where d.request_id = r.id
            and not exists (select 1 from approval_undo u where u.decision_id = d.id)
        )
      order by r.requested_at desc
      limit 1`)) as unknown as { rows: { request_id: string }[] };
    const r = ready.rows[0];
    const w = waiting.rows[0];
    return {
      live: live ? { publishedAt: live.publishedAt, views: live.views ?? 0, outOfDate } : null,
      ready: r ? { decisionId: r.decision_id, effectiveAt: new Date(r.effective_at) } : null,
      waiting: w ? { requestId: w.request_id } : null,
    };
  });
}

// To approve's preview (ADR-0081 item 2): exactly the stored view of a waiting or decided
// `career_dna_publish` request, the candidate's own, parsed strictly. Null for anything else.
export async function readCardRequestView(
  db: Db,
  candidateId: CandidateId,
  requestId: string,
): Promise<CardView | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId))
    return null;
  return scrubbed("career_dna.request_view", async () => {
    const [row] = await db
      .select({ view: careerDnaPublishRequest.view })
      .from(careerDnaPublishRequest)
      .where(
        and(
          eq(careerDnaPublishRequest.candidateId, candidateId),
          eq(careerDnaPublishRequest.requestId, requestId),
        ),
      );
    return row ? parseCardView(row.view) : null;
  });
}
