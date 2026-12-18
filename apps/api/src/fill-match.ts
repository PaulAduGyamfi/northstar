import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ARM_TTL_MS, type ArmPage, armPageFits, MATCH_LIMITS } from "@northstar/domain";
import { z } from "zod";
import {
  type ByHandPorts,
  type CheckedTarget,
  checkTarget,
  serveByHandValues,
  Values,
} from "./by-hand-fill.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { LabelFill, PrefillPackage, type PrefillPorts, REFUSAL, servePrefill } from "./prefill.js";

// One-click extension fill (NS-522; ADR-0080, accepted option 1: the armed window). Paul's click in
// the web app arms one application for 10 minutes. The extension then sends the tab's address and
// gets that application's fill once, only when the tab passes the code flow's page rule for it
// (`armPageFits`). Outside an arm the extension token alone reads nothing. The values are exactly
// what the pasted-code reads serve (`servePrefill`, `serveByHandValues`). Arms and limits live in
// memory, like grants and sessions: a restart forgets them, and Paul arms again. No address, host,
// path or value goes into a span, log or error: outcomes are fixed codes.

const OUTCOME = "northstar.one_click.outcome";
// How long the job's name may take to read after a fill was served (NS-522 slice 2).
const ABOUT_TIMEOUT_MS = 2_000;
// Room for one tab address in JSON, nothing more (ADR-0080: 4 KB).
const MATCH_MAX_BODY = 4096;
// A stand-in id for the reads a request makes when nothing is armed, so the answer takes about as
// long as a real miss (ADR-0080): never an application's.
const STAND_IN = "00000000-0000-4000-8000-000000000000";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// What an arm points at: an open handoff, or an application stopped for Paul to apply himself.
export type ArmTarget = { kind: "handoff"; handoffId: string } | { kind: "by_hand" };

export type Arm = {
  // The arm's own key (16 hex): its events and the served fill are keyed by it, so one arm can
  // never give two fills or two events.
  key: string;
  applicationId: string;
  target: ArmTarget;
  expiresAt: number;
  // When the extension was given this arm's fill; null until then.
  usedAt: number | null;
  // Whether a second request for this arm was already recorded (once per arm).
  reuseRecorded: boolean;
};

// One arm at a time (ADR-0080): a new one replaces the old one.
export function createFillArms(now: () => number) {
  let arm: Arm | null = null;
  const live = (): Arm | null => (arm !== null && now() < arm.expiresAt ? arm : null);
  return {
    // A fresh arm's key, made before the arm exists so its event can be written first.
    newKey(): string {
      return sha256(randomUUID()).slice(0, 16);
    },
    arm(applicationId: string, target: ArmTarget, key: string): Arm {
      arm = {
        key,
        applicationId,
        target,
        expiresAt: now() + ARM_TTL_MS,
        usedAt: null,
        reuseRecorded: false,
      };
      return arm;
    },
    // The arm in effect, used or not, or null once it expired.
    current: live,
    // Used up at the first request whose page passes, before the later checks (ADR-0080).
    use(a: Arm): void {
      a.usedAt = now();
    },
    // Paul marked the application applied, or asked for a pasted code for it.
    disarm(applicationId: string): void {
      if (arm?.applicationId === applicationId) arm = null;
    },
    // What the web app shows on the button for this application.
    state(
      applicationId: string,
    ):
      | { state: "armed"; until: number }
      | { state: "used"; at: number }
      | { state: "expired" }
      | { state: "none" } {
      if (arm === null || arm.applicationId !== applicationId) return { state: "none" };
      if (arm.usedAt !== null) return { state: "used", at: arm.usedAt };
      if (now() >= arm.expiresAt) return { state: "expired" };
      return { state: "armed", until: arm.expiresAt };
    },
  };
}
export type FillArms = ReturnType<typeof createFillArms>;

// The match endpoint's limits (ADR-0080): requests a minute and an hour, served or not, and a
// lockout after too many misses within its window, whatever was served in between.
export function createMatchLimiter(now: () => number) {
  let requests: number[] = [];
  let misses: number[] = [];
  let lockedUntil = 0;
  return {
    // Whether this request may be answered at all; counted either way.
    allow(): boolean {
      const t = now();
      requests = requests.filter((at) => t - at < 60 * 60_000);
      const lastMinute = requests.filter((at) => t - at < 60_000).length;
      const allowed =
        t >= lockedUntil &&
        lastMinute < MATCH_LIMITS.perMinute &&
        requests.length < MATCH_LIMITS.perHour;
      requests.push(t);
      return allowed;
    },
    // A request whose page didn't pass. Returns the lockout's key and miss count when this miss
    // started one, so it is recorded once.
    miss(): { lockoutKey: string; misses: number } | null {
      const t = now();
      misses = misses.filter((at) => t - at < MATCH_LIMITS.missWindowMs);
      misses.push(t);
      if (misses.length < MATCH_LIMITS.missesBeforeLockout) return null;
      const count = misses.length;
      misses = [];
      lockedUntil = t + MATCH_LIMITS.lockoutMs;
      return { lockoutKey: randomBytes(8).toString("hex"), misses: count };
    },
  };
}
export type MatchLimiter = ReturnType<typeof createMatchLimiter>;

export type FillMatchPorts = {
  arms: FillArms;
  limiter: MatchLimiter;
  // The pasted-code reads' own ports, so a match serves exactly what they serve.
  handoff: Pick<PrefillPorts, "readPackage" | "recordPrefill">;
  byHand: Pick<ByHandPorts, "target" | "values" | "recordPrefill" | "allowsVisit">;
  // Whether one-click matching is on (`agent:one-click-fill`, off until Paul turns it on). A read
  // that fails counts as off.
  switchOn: () => Promise<boolean>;
  // packages/db's recordExtensionFillEvent: true once stored.
  recordArmed: (applicationId: string, armKey: string) => Promise<boolean>;
  recordReused: (applicationId: string, armKey: string) => Promise<void>;
  recordThrottled: (lockoutKey: string, misses: number) => Promise<void>;
  // The armed application's job title and company (readFeedNames), so the popup can say what it
  // filled (NS-522 slice 2). Read after the fill is served; a failed read leaves it out.
  about?: (applicationId: string) => Promise<{ jobTitle: string | null; company: string | null }>;
  // The web app's origin (NORTHSTAR_WEB_ORIGIN), so a served fill can name the application's page
  // in Northstar, where Paul arms its next page or says he submitted it (NS-524).
  webOrigin?: string;
};

// The job a fill is for, as the popup shows it: the candidate's own title and company, or nulls.
const About = z.object({ jobTitle: z.string().nullable(), company: z.string().nullable() });

type Span = { setAttribute: (key: string, value: string) => unknown };

// Where the armed application may be filled, read now, or null when its checks no longer hold.
async function armPage(
  ports: FillMatchPorts,
  arm: Arm,
): Promise<
  | { page: ArmPage; serve: "handoff"; read: Awaited<ReturnType<PrefillPorts["readPackage"]>> }
  | { page: ArmPage; serve: "by_hand"; target: CheckedTarget }
  | null
> {
  if (arm.target.kind === "handoff") {
    const read = await ports.handoff.readPackage(arm.target.handoffId);
    if (!read.ok) return null;
    const v = read.value;
    // Never serve another application's fill under this arm.
    const appId = v.kind === "package" ? v.package.applicationId : v.fill.applicationId;
    if (appId !== arm.applicationId) return null;
    const page: ArmPage =
      v.kind === "package"
        ? { kind: "package", ats: v.package.ats, applyUrl: v.package.applyUrl }
        : { kind: "label", fillAt: v.fill.fillAt };
    return { page, serve: "handoff", read };
  }
  const checked = await checkTarget(ports.byHand, arm.applicationId);
  if (!checked.ok) return null;
  const t = checked.target;
  if (t.site === "employer") {
    if (t.fillAt === null) return null;
    return { page: { kind: "label", fillAt: t.fillAt }, serve: "by_hand", target: t };
  }
  return { page: { kind: "by_hand_site", site: t.site }, serve: "by_hand", target: t };
}

const NO_MATCH = { ok: false as const, status: 404 as const, error: "no_match" };

// A miss: counted toward the lockout, which is recorded once when this miss starts it.
async function miss(ports: FillMatchPorts, span: Span, outcome: string) {
  span.setAttribute(OUTCOME, outcome);
  const lockout = ports.limiter.miss();
  if (lockout !== null) {
    // Best effort: the lockout holds whether or not its event could be written.
    await ports.recordThrottled(lockout.lockoutKey, lockout.misses).catch(() => undefined);
  }
  return NO_MATCH;
}

const ArmInput = z.union([
  z.object({ handoffId: z.uuid() }).strict(),
  z.object({ applicationId: z.uuid() }).strict(),
]);

export function fillMatchEndpoints(ports: FillMatchPorts): AnyEndpoint[] {
  // The job's title and company for a fill already served, or nothing when they can't be read.
  const aboutOf = async (applicationId: string) => {
    if (ports.about === undefined) return {};
    // A short limit of its own: the fill is already served, so a slow read only drops the name.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => done(null), ABOUT_TIMEOUT_MS);
    });
    const read = await Promise.race([ports.about(applicationId).catch(() => null), late]);
    clearTimeout(timer);
    return read ? { about: { jobTitle: read.jobTitle, company: read.company } } : {};
  };
  // What a served fill adds for the popup: the job's names and the application's page in the web
  // app (NS-524). Only after the fill was served: whoever holds the arm already has far more.
  const extrasOf = async (applicationId: string) => ({
    ...(await aboutOf(applicationId)),
    ...(ports.webOrigin === undefined
      ? {}
      : { page: `${ports.webOrigin.replace(/\/+$/, "")}/pipeline/${applicationId}` }),
  });

  // Paul's click on "Fill with the extension": arms one application for 10 minutes, after the same
  // checks a pasted-code grant gets.
  const arm = endpoint({
    method: "POST",
    path: "/applications/fill-arm",
    auth: "session",
    input: ArmInput,
    output: z.object({ applicationId: z.uuid(), expiresAt: z.string() }),
    handler: async (input, { span }) => {
      let on: boolean;
      try {
        on = await ports.switchOn();
      } catch {
        on = false;
      }
      if (!on) {
        span.setAttribute(OUTCOME, "switch_off");
        return { ok: false, status: 409, error: "one_click_off" };
      }
      let applicationId: string;
      let target: ArmTarget;
      try {
        if ("handoffId" in input) {
          const read = await ports.handoff.readPackage(input.handoffId);
          if (!read.ok) {
            span.setAttribute(OUTCOME, REFUSAL[read.error.kind].error);
            return { ok: false, ...REFUSAL[read.error.kind] };
          }
          const v = read.value;
          applicationId = v.kind === "package" ? v.package.applicationId : v.fill.applicationId;
          target = { kind: "handoff", handoffId: input.handoffId };
        } else {
          const checked = await checkTarget(ports.byHand, input.applicationId);
          if (!checked.ok) {
            span.setAttribute(OUTCOME, checked.error);
            return checked;
          }
          applicationId = input.applicationId;
          target = { kind: "by_hand" };
        }
      } catch {
        span.setAttribute(OUTCOME, "unavailable");
        return { ok: false, status: 503, error: "unavailable" };
      }
      // In the feed before the arm exists; if it can't be written, nothing is armed.
      const key = ports.arms.newKey();
      const recorded = await ports.recordArmed(applicationId, key).catch(() => false);
      if (!recorded) {
        span.setAttribute(OUTCOME, "arm_unrecorded");
        return { ok: false, status: 503, error: "unavailable" };
      }
      const armed = ports.arms.arm(applicationId, target, key);
      span.setAttribute(OUTCOME, "armed");
      return {
        ok: true,
        body: { applicationId, expiresAt: new Date(armed.expiresAt).toISOString() },
      };
    },
  });

  // The button's state: armed until when, used when, expired, or none.
  const state = endpoint({
    method: "GET",
    path: "/applications/fill-arm",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({
      state: z.enum(["armed", "used", "expired", "none"]),
      at: z.string().optional(),
    }),
    handler: async ({ applicationId }) => {
      const s = ports.arms.state(applicationId);
      if (s.state === "armed") {
        return { ok: true, body: { state: "armed" as const, at: new Date(s.until).toISOString() } };
      }
      if (s.state === "used") {
        return { ok: true, body: { state: "used" as const, at: new Date(s.at).toISOString() } };
      }
      return { ok: true, body: { state: s.state } };
    },
  });

  // The extension's one-click read: the armed application's fill, once, on a page that passes.
  const match = endpoint({
    method: "POST",
    path: "/extension/handoff-match",
    auth: "extension",
    maxBodyBytes: MATCH_MAX_BODY,
    input: z.object({ url: z.string().min(1).max(2048) }),
    output: z.union([
      PrefillPackage.extend({
        fill: z.literal("package"),
        about: About.optional(),
        page: z.string().optional(),
      }),
      LabelFill.extend({ about: About.optional(), page: z.string().optional() }),
      Values.extend({
        fill: z.literal("by_hand"),
        about: About.optional(),
        page: z.string().optional(),
      }),
    ]),
    handler: async ({ url }, { span }) => {
      // Every miss below answers the same `no_match`; the reason is the span's outcome only.
      if (!ports.limiter.allow()) {
        span.setAttribute(OUTCOME, "throttled");
        return NO_MATCH;
      }
      let on: boolean;
      try {
        on = await ports.switchOn();
      } catch {
        on = false;
      }
      const current = ports.arms.current();
      let found: Awaited<ReturnType<typeof armPage>>;
      try {
        if (current === null) {
          // The same reads as a real arm's of either kind, on a stand-in, so time doesn't show
          // whether one exists.
          await checkTarget(ports.byHand, STAND_IN).catch(() => undefined);
          await ports.handoff.readPackage(STAND_IN).catch(() => undefined);
          found = null;
        } else {
          found = await armPage(ports, current);
        }
      } catch {
        found = null;
      }
      if (!on) {
        span.setAttribute(OUTCOME, "switch_off");
        return NO_MATCH;
      }
      if (current === null) return miss(ports, span, "not_armed");
      if (found === null || !armPageFits(url, found.page)) return miss(ports, span, "no_page");
      if (current.usedAt !== null) {
        // Asked for again after it was filled: maybe someone else used the arm first. Paul sees a
        // feed line and a warning on Status; nothing is served.
        span.setAttribute(OUTCOME, "reused");
        if (!current.reuseRecorded) {
          current.reuseRecorded = true;
          await ports.recordReused(current.applicationId, current.key).catch(() => undefined);
        }
        return NO_MATCH;
      }
      // Paul may have ended or replaced the arm, or it may have run out, during the reads above:
      // only the arm in effect now is served. No await between this check and its use.
      if (ports.arms.current() !== current) return miss(ports, span, "arm_ended");
      // Used up now, before anything else can go wrong (ADR-0080).
      ports.arms.use(current);
      try {
        if (found.serve === "handoff") {
          // armPage gives a handoff's page only for a read that worked; kept for the type.
          if (!found.read.ok) {
            span.setAttribute(OUTCOME, "no_page");
            return NO_MATCH;
          }
          const served = await servePrefill(
            ports.handoff,
            found.read.value,
            current.key,
            span,
            "match",
          );
          if (!served.ok) return NO_MATCH;
          const body =
            "fill" in served.body ? served.body : { fill: "package" as const, ...served.body };
          return { ok: true, body: { ...body, ...(await extrasOf(current.applicationId)) } };
        }
        const served = await serveByHandValues(
          ports.byHand,
          current.applicationId,
          found.target,
          current.key,
          span,
          "match",
        );
        if (!served.ok) return NO_MATCH;
        return {
          ok: true,
          body: {
            fill: "by_hand" as const,
            ...served.body,
            ...(await extrasOf(current.applicationId)),
          },
        };
      } catch {
        // A read that failed after the arm was used is still the one answer for every miss.
        span.setAttribute(OUTCOME, "serve_failed");
        return NO_MATCH;
      }
    },
  });

  return [arm, state, match];
}
