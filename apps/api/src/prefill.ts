import { createHash, randomBytes } from "node:crypto";
import type { HandoffFill, HandoffPackageError } from "@northstar/db";
import {
  ApplicationPackage,
  ContactDetails,
  type FillFileMeta,
  type Result,
  type SubmissionAts,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The handoff pre-fill's read (NS-192 slice 2, ADR-0029 option 2, APPLY-006). The extension may
// read one open handoff's approved package only with a one-time grant that Paul's own session
// issued for that handoff in the last 2 minutes: the extension token alone reads nothing
// (ADR-0019's "no reads" holds outside those 2 minutes). The package is re-checked by
// readHandoffPackage at the moment of each read. No grant, field value, contact detail or URL ever
// goes into a span, log or error: refusals are fixed codes.

// How long a grant may be used, and how many may wait at once (oldest dropped first).
export const GRANT_TTL_MS = 2 * 60_000;
const MAX_GRANTS = 20;
// Room for a handoff id and a grant in JSON, nothing more.
const PACKAGE_MAX_BODY = 512;

// The fixed outcome code on the api.request span: never a grant, id or value.
const OUTCOME = "northstar.prefill.outcome";
// When the event write throws: the error's class name only, never its message (NS-192 slice 5).
const RECORD_ERROR = "northstar.prefill.record_error";

// A plain class name ("DatabaseError"), or "Error" for anything else, so nothing the error carries
// in its message or a crafted name reaches the span.
export function errorClassOf(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "Error";
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// Grants in memory, like sessions and passkey challenges: a restart forgets them, which only means
// Paul clicks again. Only each grant's SHA-256 is kept, bound to its handoff.
export function createPrefillGrants(now: () => number) {
  const live = new Map<string, { handoffId: string; expiresAt: number }>();
  return {
    issue(handoffId: string): { grant: string; expiresAt: number } {
      const grant = randomBytes(32).toString("base64url");
      // Expired grants go first, so they never push out a live one.
      for (const [key, g] of live) if (now() >= g.expiresAt) live.delete(key);
      if (live.size >= MAX_GRANTS) {
        const oldest = live.keys().next().value;
        if (oldest !== undefined) live.delete(oldest);
      }
      const expiresAt = now() + GRANT_TTL_MS;
      live.set(sha256(grant), { handoffId, expiresAt });
      return { grant, expiresAt };
    },
    // Used up whatever the answer: a grant tried for another handoff can't be tried again.
    consume(grant: string, handoffId: string): boolean {
      const key = sha256(grant);
      const found = live.get(key);
      live.delete(key);
      return found !== undefined && now() < found.expiresAt && found.handoffId === handoffId;
    },
    // The stored keys (each grant's SHA-256): tests check that nothing but hashes is kept.
    keys(): string[] {
      return [...live.keys()];
    },
  };
}

export type PrefillGrants = ReturnType<typeof createPrefillGrants>;

export type PrefillPorts = {
  // readHandoffFill for the candidate (bin.ts wires packages/db; tests fake it): a deterministic
  // package, or since NS-411 (ADR-0051) a general filler package's labelled first-page values.
  readPackage: (handoffId: string) => Promise<Result<HandoffFill, HandoffPackageError>>;
  // Writes handoff.prefilled (recordHandoffPrefill, NS-192 slice 3): true once it is stored.
  recordPrefill: (input: {
    handoffId: string;
    applicationId: string;
    // `generic` for a general filler handoff's labelled fill (NS-411).
    ats: SubmissionAts;
    fieldCount: number;
    grantKey: string;
    // NS-522: served by the one-click match (ADR-0080), recorded as the extension's.
    via?: "match";
    // NS-523 (ADR-0083): the files served with an armed fill, by role, hash and size only.
    files?: FillFileMeta[];
  }) => Promise<boolean>;
  grants: PrefillGrants;
  // NS-522: a pasted-code grant for a handoff ends any one-click arm for its application.
  onGrant?: (applicationId: string) => void;
};

// readHandoffPackage's refusals as fixed codes and statuses (ADR-0029).
export const REFUSAL: Record<HandoffPackageError["kind"], { status: 404 | 409; error: string }> = {
  NotFound: { status: 404, error: "not_found" },
  Closed: { status: 409, error: "closed" },
  NoPackage: { status: 409, error: "no_package" },
  NotApproved: { status: 409, error: "not_approved" },
  Changed: { status: 409, error: "changed" },
  MayHaveGone: { status: 409, error: "may_have_gone" },
  // An account step's stop (NS-411): nothing to fill before the form opens.
  AccountStage: { status: 409, error: "account_step" },
};

// 32 random bytes, base64url.
const Grant = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const PrefillPackage = z.object({
  handoffId: z.uuid(),
  applicationId: z.uuid(),
  ats: ApplicationPackage.shape.ats,
  applyUrl: ApplicationPackage.shape.applyUrl,
  contact: ApplicationPackage.shape.contact,
  fields: ApplicationPackage.shape.fields,
});

// A general filler handoff's fill (NS-411, ADR-0051): the first-page values Paul approved, by the
// labels the page showed him, and where the extension may fill them. Never a file, password,
// later-page value or the apply URL's path beyond Ashby's posting.
export const LabelFill = z.object({
  fill: z.literal("by_label"),
  handoffId: z.uuid(),
  applicationId: z.uuid(),
  fillAt: z.object({
    host: z.string().min(1).max(253),
    pathPrefix: z.string().max(300),
  }),
  contact: ContactDetails,
  entries: z.array(z.object({ label: z.string().min(1), value: z.string() })).max(200),
});

// One handoff's fill as it is now, recorded in the feed before it leaves (ADR-0029, OBS-001) and
// keyed by `grantKey`, so a retry stores one event. If the event can't be written, nothing is
// served. The pasted-code read and (NS-522) the one-click match both serve through here, so they
// can never serve different things.
export async function servePrefill(
  ports: Pick<PrefillPorts, "recordPrefill">,
  read: HandoffFill,
  grantKey: string,
  span: { setAttribute: (key: string, value: string) => unknown },
  via?: "match",
  // NS-523: the files an armed fill serves beside the values, recorded with them.
  files?: FillFileMeta[],
): Promise<
  | { ok: true; body: z.infer<typeof PrefillPackage> | z.infer<typeof LabelFill> }
  | { ok: false; status: 503; error: string }
> {
  // The pre-fill is in the feed before the package leaves (ADR-0029, OBS-001), keyed by this
  // grant so a retry stores one event. If it can't be written, nothing is served; the grant
  // is already used, so Paul clicks again.
  const recorded = await ports
    .recordPrefill({
      handoffId: read.kind === "package" ? read.package.handoffId : read.fill.handoffId,
      applicationId: read.kind === "package" ? read.package.applicationId : read.fill.applicationId,
      ats: read.kind === "package" ? read.package.ats : "generic",
      fieldCount:
        read.kind === "package"
          ? Object.keys(read.package.fields).length
          : read.fill.entries.length,
      grantKey,
      ...(via === undefined ? {} : { via }),
      ...(files === undefined || files.length === 0 ? {} : { files }),
    })
    .catch((error: unknown) => {
      span.setAttribute(RECORD_ERROR, errorClassOf(error));
      return false;
    });
  if (!recorded) {
    span.setAttribute(OUTCOME, "prefill_unrecorded");
    return { ok: false, status: 503, error: "prefill_unrecorded" };
  }
  span.setAttribute(OUTCOME, "served");
  // Field by field: never spread a row into a response.
  if (read.kind === "by_label") {
    const f = read.fill;
    return {
      ok: true,
      body: {
        fill: "by_label" as const,
        handoffId: f.handoffId,
        applicationId: f.applicationId,
        fillAt: { host: f.fillAt.host, pathPrefix: f.fillAt.pathPrefix },
        contact: f.contact,
        entries: f.entries.map((e) => ({ label: e.label, value: e.value })),
      },
    };
  }
  const p = read.package;
  return {
    ok: true,
    body: {
      handoffId: p.handoffId,
      applicationId: p.applicationId,
      ats: p.ats,
      applyUrl: p.applyUrl,
      contact: p.contact,
      fields: p.fields,
    },
  };
}

export function prefillEndpoints(ports: PrefillPorts): AnyEndpoint[] {
  // Paul's click on the "Needs your hands" card: a grant for one handoff the read would serve.
  const grant = endpoint({
    method: "POST",
    path: "/handoffs/prefill-grant",
    auth: "session",
    input: z.object({ handoffId: z.uuid() }),
    output: z.object({ grant: Grant, expiresAt: z.string() }),
    handler: async ({ handoffId }, { span }) => {
      const pkg = await ports.readPackage(handoffId);
      if (!pkg.ok) {
        span.setAttribute(OUTCOME, REFUSAL[pkg.error.kind].error);
        return { ok: false, ...REFUSAL[pkg.error.kind] };
      }
      const issued = ports.grants.issue(handoffId);
      // Paul chose the code for this handoff, so a one-click arm for it ends (NS-522).
      ports.onGrant?.(
        pkg.value.kind === "package"
          ? pkg.value.package.applicationId
          : pkg.value.fill.applicationId,
      );
      span.setAttribute(OUTCOME, "issued");
      return {
        ok: true,
        body: { grant: issued.grant, expiresAt: new Date(issued.expiresAt).toISOString() },
      };
    },
  });

  // The extension's read: its token and a live grant for this handoff, then the package as it is now.
  const read = endpoint({
    method: "POST",
    path: "/handoffs/package",
    auth: "extension",
    maxBodyBytes: PACKAGE_MAX_BODY,
    // A missing grant reaches the check below (as ""), so it is grant_invalid like any wrong one.
    input: z.object({ handoffId: z.uuid(), grant: z.string().max(100).optional() }),
    output: z.union([PrefillPackage, LabelFill]),
    handler: async ({ handoffId, grant: given }, { span }) => {
      // The grant first: without it nothing is read, so a leaked token alone learns nothing.
      if (!ports.grants.consume(given ?? "", handoffId)) {
        span.setAttribute(OUTCOME, "grant_invalid");
        return { ok: false, status: 403, error: "grant_invalid" };
      }
      const pkg = await ports.readPackage(handoffId);
      if (!pkg.ok) {
        span.setAttribute(OUTCOME, REFUSAL[pkg.error.kind].error);
        return { ok: false, ...REFUSAL[pkg.error.kind] };
      }
      // The grant is already used, so a fill that can't be recorded means Paul clicks again.
      return servePrefill(ports, pkg.value, sha256(given ?? "").slice(0, 16), span);
    },
  });

  return [grant, read];
}
