import { randomUUID } from "node:crypto";
import {
  type AccountMode,
  type AccountStatus,
  type CandidateId,
  err,
  type IllegalAccountMove,
  MAX_NEW_TENANTS_PER_DAY,
  nextAccountStatus,
  ok,
  PAUL_OWNED_REASON,
  type PackageAccount,
  parseDomainEvent,
  type Result,
} from "@northstar/domain";
import { isSpanContextValid, type Span } from "@opentelemetry/api";
import { and, asc, count, desc, eq, gte, sql } from "drizzle-orm";
import { applySubmission } from "./apply-schema.js";
import { CLAIM_STALE_AFTER_MS, gateNow, inSpan } from "./apply-write.js";
import { readConsentPolicy } from "./consent-write.js";
import type { Db } from "./db.js";
import { domainEvent } from "./schema.js";
import { ACCOUNT_REASON_PATTERN, employerTenant, tenantAccountStatus } from "./tenant-schema.js";
import { TENANT_KEY_PATTERN } from "./vault-schema.js";

// The tenant registry's one write path (NS-124, ACC-001, ACC-006). Events carry the tenant key,
// ATS, statuses and reason codes: never the account email or tenant URL.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type AccountActor = "user" | "agent:apply";

const TENANT_KEY = new RegExp(TENANT_KEY_PATTERN);
const REASON = new RegExp(ACCOUNT_REASON_PATTERN);
// The same rules as employer_tenant's CHECKs, checked first so a bad input is a value, not a throw.
const HTTPS_URL = /^https:\/\/[^\s]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

export type TenantView = {
  tenantKey: string;
  ats: string;
  status: AccountStatus;
  createdAt: Date;
  // When the status last changed, or null while it has never left `none`.
  changedAt: Date | null;
  // Paul marked it "I already have an account here" (NS-322 slice 2a): Northstar never makes one.
  paulOwned: boolean;
};

async function appendEvent(
  tx: Tx,
  span: Span,
  input: {
    candidateId: CandidateId;
    tenantId: string;
    type: "tenant.registered" | "tenant.account_changed";
    actor: AccountActor;
    payload: Record<string, unknown>;
    idempotencyKey: string;
    at: Date;
  },
): Promise<void> {
  const context = span.spanContext();
  const parsed = parseDomainEvent({
    id: randomUUID(),
    candidateId: input.candidateId,
    aggregate: `employer_tenant:${input.tenantId}`,
    type: input.type,
    actor: input.actor,
    reason: "",
    inputsSummary: "",
    payload: input.payload,
    links: [],
    traceId: isSpanContextValid(context) ? context.traceId : null,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.at,
  });
  // Every field is built here, so a bad event is a bug, not an input error.
  if (!parsed.ok) throw new Error(`invalid tenant event: ${parsed.error.fields.join(", ")}`);
  await tx.insert(domainEvent).values(parsed.value);
}

// The tenant's row, locked so status moves on it run one at a time (the ACC-006 guard).
async function lockTenant(tx: Tx, candidateId: CandidateId, tenantKey: string) {
  const [t] = await tx
    .select({ id: employerTenant.id, ats: employerTenant.ats })
    .from(employerTenant)
    .where(
      and(eq(employerTenant.candidateId, candidateId), eq(employerTenant.tenantKey, tenantKey)),
    )
    .for("update");
  return t;
}

// Whether Paul ever marked this tenant "I already have an account here" (ADR-0039 item 3).
async function everPaulOwned(tx: Tx, tenantId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: tenantAccountStatus.id })
    .from(tenantAccountStatus)
    .where(
      and(
        eq(tenantAccountStatus.tenantId, tenantId),
        eq(tenantAccountStatus.reason, PAUL_OWNED_REASON),
      ),
    )
    .limit(1);
  return row !== undefined;
}

async function currentStatus(tx: Tx, tenantId: string): Promise<AccountStatus> {
  const rows = await tx
    .select({ to: tenantAccountStatus.toStatus })
    .from(tenantAccountStatus)
    .where(eq(tenantAccountStatus.tenantId, tenantId))
    .orderBy(asc(tenantAccountStatus.position));
  return (rows.at(-1)?.to as AccountStatus | undefined) ?? "none";
}

// Registers a tenant once. A second call returns the existing row, whatever URL or email it
// carries: a tenant's details are fixed once its account may exist.
export async function registerTenant(
  db: Db,
  input: {
    candidateId: CandidateId;
    tenantKey: string;
    tenantUrl: string;
    accountEmail: string;
    // Who registers it: the Apply Gateway, or Paul through his "I already have an account here"
    // mark (markAccountPaulOwned).
    actor?: AccountActor;
  },
): Promise<Result<{ tenantId: string; created: boolean }, { kind: "InvalidTenant" }>> {
  const validKey = TENANT_KEY.test(input.tenantKey);
  const validUrl = input.tenantUrl.length <= 2048 && HTTPS_URL.test(input.tenantUrl);
  const validEmail = input.accountEmail.length <= 320 && EMAIL.test(input.accountEmail);
  if (!validKey || !validUrl || !validEmail) return err({ kind: "InvalidTenant" });
  const ats = input.tenantKey.split(":")[0] as string;
  return inSpan("db.tenant.register", { "northstar.tenant.key": input.tenantKey }, (span) =>
    db.transaction(async (tx) => {
      const now = await gateNow(tx);
      const [row] = await tx
        .insert(employerTenant)
        .values({
          candidateId: input.candidateId,
          tenantKey: input.tenantKey,
          ats,
          tenantUrl: input.tenantUrl,
          accountEmail: input.accountEmail,
          createdAt: now,
        })
        .onConflictDoNothing({ target: [employerTenant.candidateId, employerTenant.tenantKey] })
        .returning({ id: employerTenant.id });
      if (!row) {
        const existing = await lockTenant(tx, input.candidateId, input.tenantKey);
        if (!existing) throw new Error("employer_tenant conflict without a row");
        return ok({ tenantId: existing.id, created: false });
      }
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        tenantId: row.id,
        type: "tenant.registered",
        actor: input.actor ?? "agent:apply",
        payload: { tenantKey: input.tenantKey, ats },
        idempotencyKey: `employer_tenant:${row.id}:registered`,
        at: now,
      });
      return ok({ tenantId: row.id, created: true });
    }),
  );
}

export type MoveError =
  | { kind: "NotFound" }
  | { kind: "InvalidReason" }
  | { kind: "StaleStatus"; expected: AccountStatus; actual: AccountStatus }
  | IllegalAccountMove
  // Only Paul takes an account out of needs_human: the way back to `none` would otherwise let an
  // agent start a second account on the tenant (ACC-006). The same goes for `none` →
  // `needs_human`, which is only Paul's "I already have an account here" mark.
  | { kind: "NotPaulsMove" }
  // Paul has his own account here (ADR-0039 item 3): the tenant never goes back to `none`, so a
  // later package can't start a second account beside his.
  | { kind: "PaulOwned" }
  // A claim id belongs to `none` → `creating` alone (a CHECK says the same).
  | { kind: "InvalidClaim" }
  // MAX_NEW_TENANTS_PER_DAY accounts were already started today (ADR-0039 item 9).
  | { kind: "DailyLimit" };

// MAX_NEW_TENANTS_PER_DAY (packages/domain) is counted here by the Gate's clock, under a
// per-candidate lock, so two runs on different tenants can't both take the last one; the engine's
// own read of the count is only a fast path.

// How many accounts this candidate started (`none` → `creating`) since `since`.
async function accountsStartedSince(tx: Tx, candidateId: CandidateId, since: Date) {
  const [row] = await tx
    .select({ n: count() })
    .from(tenantAccountStatus)
    .where(
      and(
        eq(tenantAccountStatus.candidateId, candidateId),
        eq(tenantAccountStatus.fromStatus, "none"),
        eq(tenantAccountStatus.toStatus, "creating"),
        gte(tenantAccountStatus.changedAt, since),
      ),
    );
  return row?.n ?? 0;
}

// Midnight UTC of the day `now` falls in.
const utcDayStart = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

// Moves a tenant's account from `from` to `to`, only if `from` is still current and the state
// machine allows it (packages/domain, tenant-account.ts).
export async function moveAccount(
  db: Db,
  input: {
    candidateId: CandidateId;
    tenantKey: string;
    from: AccountStatus;
    to: AccountStatus;
    reason: string;
    actor: AccountActor;
    // Only on `none` → `creating`: the submission claim whose run starts the account.
    claimId?: string;
  },
): Promise<Result<{ status: AccountStatus }, MoveError>> {
  if (!REASON.test(input.reason)) return err({ kind: "InvalidReason" });
  if (input.claimId !== undefined && !(input.from === "none" && input.to === "creating")) {
    return err({ kind: "InvalidClaim" });
  }
  if (input.from === "needs_human" && input.actor !== "user") return err({ kind: "NotPaulsMove" });
  // Straight from `none` to `needs_human` is only Paul's own mark, under its own reason.
  // And its reason belongs to that move alone: on any other move, by anyone, it would leave a
  // permanent "Paul owns this" mark he never made (the table is append-only).
  const paulsMark = input.from === "none" && input.to === "needs_human";
  const markReason = input.reason === PAUL_OWNED_REASON;
  if ((paulsMark || markReason) && !(paulsMark && markReason && input.actor === "user")) {
    return err({ kind: "NotPaulsMove" });
  }
  const allowed = nextAccountStatus(input.from, input.to);
  if (!allowed.ok) return allowed;
  return inSpan(
    "db.tenant.move",
    { "northstar.tenant.key": input.tenantKey, "northstar.tenant.to": input.to },
    (span) =>
      db.transaction(
        async (tx): Promise<Result<{ status: AccountStatus }, MoveError>> => {
          const tenant = await lockTenant(tx, input.candidateId, input.tenantKey);
          if (!tenant) return err({ kind: "NotFound" });
          const actual = await currentStatus(tx, tenant.id);
          if (actual !== input.from) {
            return err({ kind: "StaleStatus", expected: input.from, actual });
          }
          // Checked under the tenant's row lock, so a mark that lands first is always seen.
          if (input.to === "none" && (await everPaulOwned(tx, tenant.id))) {
            return err({ kind: "PaulOwned" });
          }
          const now = await gateNow(tx);
          if (input.from === "none" && input.to === "creating") {
            // Taken after the tenant's lock, always in that order, so two starts never deadlock.
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtext(${`account_create:${input.candidateId}`}))`,
            );
            const started = await accountsStartedSince(tx, input.candidateId, utcDayStart(now));
            if (started >= MAX_NEW_TENANTS_PER_DAY) return err({ kind: "DailyLimit" });
          }
          const [row] = await tx
            .insert(tenantAccountStatus)
            .values({
              candidateId: input.candidateId,
              tenantId: tenant.id,
              fromStatus: input.from,
              toStatus: input.to,
              reason: input.reason,
              actor: input.actor,
              claimId: input.claimId ?? null,
              changedAt: now,
            })
            .returning({ id: tenantAccountStatus.id });
          if (!row) throw new Error("tenant_account_status insert returned no row");
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            tenantId: tenant.id,
            type: "tenant.account_changed",
            actor: input.actor,
            payload: {
              tenantKey: input.tenantKey,
              ats: tenant.ats,
              from: input.from,
              to: input.to,
              reason: input.reason,
            },
            idempotencyKey: `tenant_account_status:${row.id}`,
            at: now,
          });
          return ok({ status: input.to });
        },
        // The ACC-006 guard relies on READ COMMITTED: after waiting on the tenant's row lock, the
        // status read sees what the other caller committed. A snapshot isolation level would not.
        { isolationLevel: "read committed" },
      ),
  );
}

// ACC-006: the only way to start creating an account. Of any number of callers, one moves the
// tenant from `none` to `creating`; every other gets AlreadyStarted with the current status, so
// it signs in or waits instead of creating a second account.
export async function beginAccountCreation(
  db: Db,
  input: {
    candidateId: CandidateId;
    tenantKey: string;
    actor: AccountActor;
    // The submission claim whose run creates the account (ADR-0039 item 3), kept on the move.
    claimId?: string;
  },
): Promise<
  Result<
    { status: "creating" },
    | { kind: "NotFound" }
    | { kind: "AlreadyStarted"; status: AccountStatus }
    | { kind: "DailyLimit" }
  >
> {
  const moved = await moveAccount(db, {
    ...input,
    from: "none",
    to: "creating",
    reason: "started",
  });
  if (moved.ok) return ok({ status: "creating" });
  if (moved.error.kind === "StaleStatus") {
    return err({ kind: "AlreadyStarted", status: moved.error.actual });
  }
  if (moved.error.kind === "NotFound") return err({ kind: "NotFound" });
  if (moved.error.kind === "DailyLimit") return err({ kind: "DailyLimit" });
  // "started" is a valid reason and none → creating is allowed, so nothing else can happen.
  throw new Error(`beginAccountCreation: ${moved.error.kind}`);
}

// The account a package may use, checked by the Gate against the stored tenant (ADR-0039 item 1,
// NS-322 slice 2b), inside the transaction that files the request. The Gate decides `create` or
// `sign_in` from the tenant's status, never the producer: `active` signs in; `none`, or
// `creating` / `verifying` left by a crashed run, creates. A tenant at `needs_human` or `locked`
// (Paul's own account included) is refused: Northstar won't create there and can't sign in. So is
// any tenant Paul ever marked his own, whatever its status now, and a tenant on another host than
// the package's apply URL: Paul's approval names one site. Each refusal names the package's field
// only, never a value.
export async function deriveAccount(
  tx: Tx,
  candidateId: CandidateId,
  account: PackageAccount,
  applyUrl: string,
): Promise<Result<{ mode: AccountMode; newAccount: boolean }, { fields: string[] }>> {
  const [tenant] = await tx
    .select({
      id: employerTenant.id,
      email: employerTenant.accountEmail,
      url: employerTenant.tenantUrl,
    })
    .from(employerTenant)
    .where(
      and(
        eq(employerTenant.candidateId, candidateId),
        eq(employerTenant.tenantKey, account.tenantKey),
      ),
    )
    .for("update");
  // The producer registers the tenant before it builds the package (ADR-0039 item 1).
  if (!tenant) return err({ fields: ["package.account.tenantKey"] });
  // The tenant is the apply URL's own site: never another employer's account.
  const host = hostOf(tenant.url);
  if (host === null || host !== hostOf(applyUrl)) {
    return err({ fields: ["package.account.tenantKey"] });
  }
  if (tenant.email !== account.email) return err({ fields: ["package.account.email"] });
  const status = await currentStatus(tx, tenant.id);
  // Paul's own account stays his even after he moves it on (to `active`): Northstar has no
  // password for it and never signs in there (ADR-0039 item 3).
  if (status === "needs_human" || status === "locked" || (await everPaulOwned(tx, tenant.id))) {
    return err({ fields: ["package.account"] });
  }
  const mode: AccountMode = status === "active" ? "sign_in" : "create";
  if (account.mode !== mode) return err({ fields: ["package.account.mode"] });
  // Consent fails closed until the consent slice checks notices (ADR-0039 item 5): under `auto`
  // a package pins no notice, and under `ask_per_tenant` nothing creates an account yet.
  const policy = await readConsentPolicy(tx as unknown as Db, candidateId);
  // Only a package that creates an account accepts a notice; signing in accepts nothing.
  if ((policy === "auto" || mode === "sign_in") && account.noticeSha256 !== null) {
    return err({ fields: ["package.account.noticeSha256"] });
  }
  if (policy !== "auto" && mode === "create") return err({ fields: ["package.account"] });
  return ok({ mode, newAccount: mode === "create" });
}

// A URL's host, lowercased, or null when it isn't a URL.
const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};

// Paul's "I already have an account here" mark (ADR-0039 item 3, ACC-006): registers the tenant
// under his own address, which his account uses, and moves it `none` → `needs_human` with reason
// `paul_owned`, as Paul. Northstar never creates an account there, and applying stays a handoff.
// Marking it again answers `alreadyMarked` with its current status; a tenant Northstar already
// started is refused with its status, since an account of Northstar's may exist there.
// A tenant registered earlier under another address (its tenant tag, or his contact address before
// he changed it) is marked all the same (NS-322 slice 5a, both reviews): refusing would leave it at
// `none`, free for Northstar to start an account beside his. The registry's address never changes
// and is never used for a marked tenant (the Gate refuses its packages, `deriveAccount`).
export async function markAccountPaulOwned(
  db: Db,
  input: { candidateId: CandidateId; tenantKey: string; tenantUrl: string; accountEmail: string },
): Promise<
  Result<
    { status: AccountStatus; alreadyMarked: boolean },
    { kind: "InvalidTenant" } | { kind: "AlreadyStarted"; status: AccountStatus }
  >
> {
  const registered = await registerTenant(db, { ...input, actor: "user" });
  if (!registered.ok) return registered;
  const moved = await moveAccount(db, {
    candidateId: input.candidateId,
    tenantKey: input.tenantKey,
    from: "none",
    to: "needs_human",
    reason: PAUL_OWNED_REASON,
    actor: "user",
  });
  if (moved.ok) return ok({ status: "needs_human", alreadyMarked: false });
  if (moved.error.kind !== "StaleStatus") {
    // The tenant was just registered, and Paul's mark is an allowed move: nothing else can happen.
    throw new Error(`markAccountPaulOwned: ${moved.error.kind}`);
  }
  // Read the mark and the status together, under the tenant's lock, so the answer is current.
  const now = await db.transaction(async (tx) => {
    const tenant = await lockTenant(tx, input.candidateId, input.tenantKey);
    if (!tenant) throw new Error("markAccountPaulOwned: registered tenant not found");
    return {
      marked: await everPaulOwned(tx, tenant.id),
      status: await currentStatus(tx, tenant.id),
    };
  });
  if (now.marked) return ok({ status: now.status, alreadyMarked: true });
  return err({ kind: "AlreadyStarted", status: now.status });
}

// Paul's tenants, oldest first, with each one's current status. A handful of rows per tenant, so
// the newest is picked here rather than in SQL.
export async function listTenants(db: Db, candidateId: CandidateId): Promise<TenantView[]> {
  const tenants = await db
    .select({
      id: employerTenant.id,
      tenantKey: employerTenant.tenantKey,
      ats: employerTenant.ats,
      createdAt: employerTenant.createdAt,
    })
    .from(employerTenant)
    .where(eq(employerTenant.candidateId, candidateId))
    .orderBy(asc(employerTenant.createdAt), asc(employerTenant.tenantKey));
  const moves = await db
    .select({
      tenantId: tenantAccountStatus.tenantId,
      to: tenantAccountStatus.toStatus,
      at: tenantAccountStatus.changedAt,
      reason: tenantAccountStatus.reason,
    })
    .from(tenantAccountStatus)
    .where(eq(tenantAccountStatus.candidateId, candidateId))
    .orderBy(asc(tenantAccountStatus.position));
  const latest = new Map<string, { to: string; at: Date }>();
  const owned = new Set<string>();
  for (const m of moves) {
    latest.set(m.tenantId, m);
    // Ever marked counts, as everPaulOwned reads it: the mark never goes away.
    if (m.reason === PAUL_OWNED_REASON) owned.add(m.tenantId);
  }
  return tenants.map((t) => {
    const last = latest.get(t.id);
    return {
      tenantKey: t.tenantKey,
      ats: t.ats,
      status: (last?.to as AccountStatus | undefined) ?? "none",
      createdAt: t.createdAt,
      changedAt: last?.at ?? null,
      paulOwned: owned.has(t.id),
    };
  });
}

// What the account steps read about one tenant before acting (NS-322 slice 3d), with no lock:
// every move they make is checked again by moveAccount, which refuses a stale `from`. Null when the
// tenant isn't registered. The email is the registry's own, compared with the package's and never
// put in an event or span.
export type AccountTenantView = {
  status: AccountStatus;
  email: string;
  // The site the tenant was registered on (`https://<host>/`): the Gate files a package only for
  // an apply URL on this same host (`deriveAccount`), so the producer checks it first (NS-322).
  tenantUrl: string;
  paulOwned: boolean;
  // The claim whose run moved it `none` → `creating` most recently, or null.
  startedByClaim: string | null;
  // That claim is still in progress, unfinished and younger than CLAIM_STALE_AFTER_MS by the
  // Gate's clock: its run may still be creating the account (ACC-006).
  startClaimLive: boolean;
};

export async function readAccountTenant(
  db: Db,
  candidateId: CandidateId,
  tenantKey: string,
): Promise<AccountTenantView | null> {
  if (!TENANT_KEY.test(tenantKey)) return null;
  return db.transaction(async (tx) => {
    const [tenant] = await tx
      .select({
        id: employerTenant.id,
        email: employerTenant.accountEmail,
        url: employerTenant.tenantUrl,
      })
      .from(employerTenant)
      .where(
        and(eq(employerTenant.candidateId, candidateId), eq(employerTenant.tenantKey, tenantKey)),
      );
    if (!tenant) return null;
    const [start] = await tx
      .select({ claimId: tenantAccountStatus.claimId })
      .from(tenantAccountStatus)
      .where(
        and(
          eq(tenantAccountStatus.tenantId, tenant.id),
          eq(tenantAccountStatus.fromStatus, "none"),
          eq(tenantAccountStatus.toStatus, "creating"),
        ),
      )
      .orderBy(desc(tenantAccountStatus.position))
      .limit(1);
    const startedByClaim = start?.claimId ?? null;
    return {
      status: await currentStatus(tx, tenant.id),
      email: tenant.email,
      tenantUrl: tenant.url,
      paulOwned: await everPaulOwned(tx, tenant.id),
      startedByClaim,
      startClaimLive: startedByClaim !== null && (await claimLive(tx, candidateId, startedByClaim)),
    };
  });
}

// A submission claim still under way by the Gate's clock: the same rule as `liveClaim` in
// vault-write.ts (the account opening and seal) and the stale-claim sweep; change them together.
async function claimLive(tx: Tx, candidateId: CandidateId, claimId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: applySubmission.id })
    .from(applySubmission)
    .where(
      and(
        eq(applySubmission.id, claimId),
        eq(applySubmission.candidateId, candidateId),
        eq(applySubmission.status, "in_progress"),
        sql`${applySubmission.finishedAt} is null`,
        sql`${applySubmission.startedAt} > northstar_gate_now() - ${`${CLAIM_STALE_AFTER_MS} milliseconds`}::interval`,
      ),
    );
  return row !== undefined;
}

// How many accounts this candidate started today (UTC, by the Gate's clock). The engine's fast
// path only: beginAccountCreation counts again under a lock.
export async function countAccountsStartedToday(db: Db, candidateId: CandidateId): Promise<number> {
  return db.transaction(async (tx) => {
    const now = await gateNow(tx);
    return accountsStartedSince(tx, candidateId, utcDayStart(now));
  });
}
