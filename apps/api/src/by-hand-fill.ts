import { createHash, randomBytes } from "node:crypto";
import {
  type ByHandSite,
  CANONICAL_QUESTIONS,
  type ContactDetails,
  type FillFileMeta,
  isSafeCompany,
} from "@northstar/domain";
import { adaptAnswer, answerFactual } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf, GRANT_TTL_MS } from "./prefill.js";

// The by-hand fill (NS-402, ADR-0048, amending ADR-0029/0030). A job on a site Paul applies to
// himself (Google careers, Deloitte, Apple) has no approved package and no handoff, so the extension's
// "Fill this form" gets a second kind of grant: one Paul's session issues for one application that
// stopped with `apply_by_hand`. With it, the extension reads only Paul's stored contact details,
// his factual settings answers and his banked answers, each under a canonical question's wording.
// Never a draft, file, password or another application's value. Paul always presses Submit on the
// site himself, so no Gate approval is asked. No grant, label or value ever reaches a span or log.

const MAX_GRANTS = 20;
// Room for an application id and a grant in JSON, nothing more.
const VALUES_MAX_BODY = 512;
// Enough for every canonical wording with a few qualifiers each; more is a bug, not a form.
export const MAX_ANSWERS = 400;
const MAX_LABEL = 300;
const MAX_VALUE = 5000;

const OUTCOME = "northstar.by_hand.outcome";
const RECORD_ERROR = "northstar.by_hand.record_error";

// A stored employment date ("YYYY-MM" or "YYYY-MM-DD"), and how many positions are served.
const DATE = /^\d{4}-\d{2}(-\d{2})?$/;
const MAX_POSITIONS = 30;

// The record's positions as the extension takes them: employer and dates only, a date of any other
// shape (never stored, but never trusted) dropping the position.
function fillPositions(
  stored: { employer: string; startDate: string; endDate: string | null }[] | undefined,
): { employer: string; start: string; end: string | null }[] {
  return (stored ?? [])
    .filter(
      (p) =>
        p.employer.length > 0 &&
        p.employer.length <= MAX_LABEL &&
        DATE.test(p.startDate) &&
        (p.endDate === null || DATE.test(p.endDate)),
    )
    .slice(0, MAX_POSITIONS)
    .map((p) => ({ employer: p.employer, start: p.startDate, end: p.endDate }));
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// Its own store, apart from the handoff grants: a handoff code never opens this read, and a
// by-hand code never opens the package read (ADR-0048, "never accept each other's codes"). Only
// each grant's SHA-256 is kept, bound to its application, as in createPrefillGrants.
export function createByHandGrants(now: () => number) {
  const live = new Map<string, { applicationId: string; expiresAt: number }>();
  return {
    issue(applicationId: string): { grant: string; expiresAt: number } {
      const grant = randomBytes(32).toString("base64url");
      for (const [key, g] of live) if (now() >= g.expiresAt) live.delete(key);
      if (live.size >= MAX_GRANTS) {
        const oldest = live.keys().next().value;
        if (oldest !== undefined) live.delete(oldest);
      }
      const expiresAt = now() + GRANT_TTL_MS;
      live.set(sha256(grant), { applicationId, expiresAt });
      return { grant, expiresAt };
    },
    // Used up whatever the answer, so a grant tried for another application can't be tried again.
    consume(grant: string, applicationId: string): boolean {
      const key = sha256(grant);
      const found = live.get(key);
      live.delete(key);
      return (
        found !== undefined && now() < found.expiresAt && found.applicationId === applicationId
      );
    },
    keys(): string[] {
      return [...live.keys()];
    },
  };
}

export type ByHandGrants = ReturnType<typeof createByHandGrants>;

// What the grant and the read check: the application is the candidate's, its newest step is the
// `apply_by_hand` stop, and its job has a by-hand posting (`byHandUrlOf`). Null: not found.
// Since NS-477 also a Copilot page: `site` is `employer` and `fillAt` names where the extension may
// fill it (the page's host, and a shared host's posting path); null for a by-hand site.
export type FillAt = { host: string; pathPrefix: string };
export type ByHandTarget = {
  stopped: boolean;
  site: ByHandSite | "employer" | null;
  fillAt: FillAt | null;
  company: string | null;
};

export type Setting = { field: string; qualifier: string; value: string };
export type BankedAnswer = { canonicalId: string; shortText: string; longText: string | null };

export type ByHandPorts = {
  target: (applicationId: string) => Promise<ByHandTarget | null>;
  // Paul's stored details: contact (readContact), settings (readProfileSettings) and the newest
  // banked answer per canonical question (readNewestBankAnswers). Candidate-wide, none per job.
  values: () => Promise<{
    contact: ContactDetails | null;
    settings: Setting[];
    bank: BankedAnswer[];
    // Since NS-512 the official employment record (readEmploymentFacts), for the extension's date
    // fields only: each position's employer and dates, never its title.
    positions?: { employer: string; startDate: string; endDate: string | null }[];
  }>;
  // Writes by_hand.prefilled (recordByHandPrefill): true once it is stored.
  recordPrefill: (input: {
    applicationId: string;
    answerCount: number;
    contact: boolean;
    grantKey: string;
    // NS-522: served by the one-click match (ADR-0080), recorded as the extension's.
    via?: "match";
    // NS-523 (ADR-0083): the files served with an armed fill, by role, hash and size only.
    files?: FillFileMeta[];
  }) => Promise<boolean>;
  grants: ByHandGrants;
  // NS-522: a pasted-code grant for an application ends any one-click arm for it.
  onGrant?: (applicationId: string) => void;
  // Whether a Copilot page's host may be filled at all (NS-477): the API's `termsFor`, so a site
  // whose terms forbid automated use never gets the extension's fill. Unbound, none may.
  allowsVisit?: (host: string) => boolean;
};

export type LabelledValue = { label: string; value: string };

const SLOT = /\{([^{}]*)\}/g;

// Each slot filled from `fill`, or null when a slot has no value (that wording is left out).
function filled(wording: string, fill: (slot: string) => string | null): string | null {
  let missing = false;
  const text = wording.replace(SLOT, (_, slot: string) => {
    const v = fill(slot);
    if (v === null) missing = true;
    return v ?? "";
  });
  return missing ? null : text;
}

// The labelled values for one application: every wording of each canonical question Paul's
// stored details answer, filled and answered by plain code. `{company}` is this application's
// company only, and only a name isSafeCompany accepts; other slots take the setting's own stored
// qualifiers. A label that would get two different values is dropped: the extension fills only
// what is certain (ADR-0048). Pure, so tests need no database.
export function byHandAnswers(
  company: string | null,
  settings: readonly Setting[],
  bank: readonly BankedAnswer[],
): LabelledValue[] {
  const safeCompany = company !== null && isSafeCompany(company) ? company : null;
  const pairs: LabelledValue[] = [];
  const add = (label: string, value: string) => {
    if (label.length > MAX_LABEL || value.length === 0 || value.length > MAX_VALUE) return;
    pairs.push({ label, value });
  };
  for (const q of CANONICAL_QUESTIONS) {
    const wordings = [q.text, ...q.examples];
    if (q.kind === "factual" && q.factualField !== null) {
      const qualifiers = [
        ...new Set(
          settings.filter((s) => s.field === q.factualField && s.qualifier).map((s) => s.qualifier),
        ),
      ];
      for (const wording of wordings) {
        const slots = [...wording.matchAll(SLOT)].map((m) => m[1]);
        // A wording with one non-company slot is tried once per stored qualifier.
        const choices = slots.some((s) => s !== "company") ? qualifiers : [null];
        for (const qualifier of choices) {
          const label = filled(wording, (slot) => (slot === "company" ? safeCompany : qualifier));
          if (label === null) continue;
          const answer = answerFactual(label, settings);
          if (answer.status === "answered" && answer.canonical.id === q.id)
            add(label, answer.answer);
        }
      }
      continue;
    }
    const stored = bank.find((b) => b.canonicalId === q.id);
    if (!stored) continue;
    const adapted = adaptAnswer(stored, { company: safeCompany, maxLength: null });
    if (adapted.status !== "ok") continue;
    for (const wording of wordings) {
      const label = filled(wording, (slot) => (slot === "company" ? safeCompany : null));
      if (label !== null) add(label, adapted.text);
    }
  }
  return oneValuePerLabel(pairs).slice(0, MAX_ANSWERS);
}

// Each label once (case and outer spaces aside); a label given two different values is dropped,
// since the extension fills only what is certain (ADR-0048).
export function oneValuePerLabel(pairs: readonly LabelledValue[]): LabelledValue[] {
  const found = new Map<string, LabelledValue | null>();
  for (const { label, value } of pairs) {
    const key = label.trim().toLowerCase();
    const seen = found.get(key);
    if (seen === undefined) found.set(key, { label, value });
    else if (seen !== null && seen.value !== value) found.set(key, null);
  }
  return [...found.values()].filter((v): v is LabelledValue => v !== null);
}

const Grant = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const Values = z.object({
  applicationId: z.uuid(),
  site: z.enum(["google", "deloitte", "apple", "employer"]),
  // Only for a Copilot page (NS-477): where the extension may fill it. Null for a by-hand site.
  fillAt: z.object({ host: z.string(), pathPrefix: z.string() }).nullable(),
  contact: z
    .object({
      firstName: z.string(),
      lastName: z.string(),
      email: z.string(),
      phone: z.string().nullable(),
    })
    .nullable(),
  answers: z
    .array(z.object({ label: z.string().max(MAX_LABEL), value: z.string().max(MAX_VALUE) }))
    .max(MAX_ANSWERS),
  // NS-512: present only when the record has positions.
  positions: z
    .array(
      z.object({
        employer: z.string().max(MAX_LABEL),
        start: z.string().regex(DATE),
        end: z.string().regex(DATE).nullable(),
      }),
    )
    .max(MAX_POSITIONS)
    .optional(),
});

type Refusal = { ok: false; status: 404 | 409; error: string };

export type CheckedTarget = ByHandTarget & { site: ByHandSite | "employer" };

export async function checkTarget(
  ports: Pick<ByHandPorts, "target" | "allowsVisit">,
  applicationId: string,
): Promise<{ ok: true; target: CheckedTarget } | Refusal> {
  const target = await ports.target(applicationId);
  if (target === null) return { ok: false, status: 404, error: "not_found" };
  if (!target.stopped || target.site === null)
    return { ok: false, status: 409, error: "not_by_hand" };
  // A Copilot page is filled only where its host may be (NS-477): never one whose terms forbid it.
  if (
    target.site === "employer" &&
    (target.fillAt === null || !(ports.allowsVisit?.(target.fillAt.host) ?? false))
  )
    return { ok: false, status: 409, error: "not_by_hand" };
  return { ok: true, target: { ...target, site: target.site } };
}

// Paul's values for one application stopped for him by hand, as they are now, recorded in the feed
// before anything leaves (OBS-001) and keyed by `grantKey` so a retry stores one event. If the
// event can't be written, nothing is served. The pasted-code read and (NS-522) the one-click match
// both serve through here, so they can never serve different things.
export async function serveByHandValues(
  ports: Pick<ByHandPorts, "values" | "recordPrefill">,
  applicationId: string,
  target: CheckedTarget,
  grantKey: string,
  span: { setAttribute: (key: string, value: string) => unknown },
  via?: "match",
  // NS-523: the files an armed fill serves beside the values, recorded with them.
  files?: FillFileMeta[],
): Promise<{ ok: true; body: z.infer<typeof Values> } | { ok: false; status: 503; error: string }> {
  const stored = await ports.values();
  const answers = byHandAnswers(target.company, stored.settings, stored.bank);
  const positions = fillPositions(stored.positions);
  const recorded = await ports
    .recordPrefill({
      applicationId,
      answerCount: answers.length,
      contact: stored.contact !== null,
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
  const c = stored.contact;
  return {
    ok: true,
    body: {
      applicationId,
      site: target.site,
      fillAt:
        target.site === "employer" && target.fillAt !== null
          ? { host: target.fillAt.host, pathPrefix: target.fillAt.pathPrefix }
          : null,
      // Field by field: never spread a row into a response.
      contact:
        c === null
          ? null
          : { firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone },
      answers,
      ...(positions.length > 0 ? { positions } : {}),
    },
  };
}

export function byHandFillEndpoints(ports: ByHandPorts): AnyEndpoint[] {
  // Paul's click on the application page: a grant for one application stopped for him by hand.
  const grant = endpoint({
    method: "POST",
    path: "/applications/by-hand-grant",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({ grant: Grant, expiresAt: z.string() }),
    handler: async ({ applicationId }, { span }) => {
      const checked = await checkTarget(ports, applicationId);
      if (!checked.ok) {
        span.setAttribute(OUTCOME, checked.error);
        return checked;
      }
      const issued = ports.grants.issue(applicationId);
      // Paul chose the code for this application, so a one-click arm for it ends (NS-522).
      ports.onGrant?.(applicationId);
      span.setAttribute(OUTCOME, "issued");
      return {
        ok: true,
        body: { grant: issued.grant, expiresAt: new Date(issued.expiresAt).toISOString() },
      };
    },
  });

  // The extension's read: its token and a live by-hand grant for this application, then the
  // values as they are now.
  const read = endpoint({
    method: "POST",
    path: "/applications/by-hand-values",
    auth: "extension",
    maxBodyBytes: VALUES_MAX_BODY,
    input: z.object({ applicationId: z.uuid(), grant: z.string().max(100).optional() }),
    output: Values,
    handler: async ({ applicationId, grant: given }, { span }) => {
      // The grant first: without it nothing is read, so a leaked token alone learns nothing.
      if (!ports.grants.consume(given ?? "", applicationId)) {
        span.setAttribute(OUTCOME, "grant_invalid");
        return { ok: false, status: 403, error: "grant_invalid" };
      }
      // Checked again now: the stop may have cleared in the 2 minutes since the grant.
      const checked = await checkTarget(ports, applicationId);
      if (!checked.ok) {
        span.setAttribute(OUTCOME, checked.error);
        return checked;
      }
      // The grant is already used, so a value that can't be recorded means Paul clicks again.
      return serveByHandValues(
        ports,
        applicationId,
        checked.target,
        sha256(given ?? "").slice(0, 16),
        span,
      );
    },
  });

  return [grant, read];
}
