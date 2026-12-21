import { createHash } from "node:crypto";
import { z } from "zod";
import { err, ok, type Result } from "./result.js";

// The Approval Gate's plain-code half (ADR-0002, NS-119): what can wait for Paul, the facts a
// policy may look at, Paul's auto-approve rules and the evaluator. No model, no I/O: code decides
// whether something may go out, never an LLM.

// Everything that needs a human, in one queue (APR-001).
export const APPROVAL_KINDS = [
  "application_package",
  "answer",
  "email_reply",
  "outreach",
  "profile_fix",
  "growth_plan",
  "prep_plan",
  // Paul reveals one of his own vault passwords (NS-182, CRD-002, ADR-0024): filed, approved and
  // used in one transaction by packages/db's reveal path (vault-write.ts), effective at once (migration
  // 0057), never through the queue.
  "vault_reveal",
  // Publishing the Career DNA share card (NS-525, ADR-0081 item 2): filed by Paul's own click,
  // approved only by him, alone and in the app. No rule, batch, push or notification page.
  "career_dna_publish",
] as const;
export const ApprovalKind = z.enum(APPROVAL_KINDS);
export type ApprovalKind = z.infer<typeof ApprovalKind>;

// The kinds a rule may approve besides application packages (ADR-0043, Paul on 2026-12-09): an
// interview prep plan, grounded answer draft and follow-up nudge, and since NS-408 (ADR-0053) a
// fixed reply to a graded recruiter email. The Gate checks eligibility from storage; typed and
// edited answers stay manual. Answers wait until Paul saves a rule; the fixed-text kinds have a
// built-in rule (BUILT_IN_KIND_RULES).
export const AUTO_KINDS = ["prep_plan", "answer", "follow_up_nudge", "recruiter_reply"] as const;
export type AutoKind = (typeof AUTO_KINDS)[number];

// The request kind each of those rules can approve: a nudge and a recruiter reply are email
// replies the Gate recognized.
export const REQUEST_KIND_OF_AUTO: Record<AutoKind, ApprovalKind> = {
  prep_plan: "prep_plan",
  answer: "answer",
  follow_up_nudge: "email_reply",
  recruiter_reply: "email_reply",
};

// ADR-0053 (Paul, 2026-12-10): the kinds whose content is fixed text Northstar drafts nothing in.
// Each has a built-in rule with no policy set, on unless Paul pauses its switch (a kill switch with
// no row is on, as ADR-0050's PROFILE_SEND_SWITCH). Paul's own saved rule for the kind is tried
// first; a paused switch keeps the kind waiting, his rule included. Migration 0158's checks know
// each rule by its name and its switch by its subsystem.
export const DEFAULT_ON_KINDS = ["prep_plan", "follow_up_nudge", "recruiter_reply"] as const;
export type DefaultOnKind = (typeof DEFAULT_ON_KINDS)[number];
export const BUILT_IN_KIND_RULES: Record<
  DefaultOnKind,
  { name: string; maxPerDay: number; pauseSwitch: string }
> = {
  prep_plan: { name: "Prep plans by default", maxPerDay: 5, pauseSwitch: "agent:auto-prep-plan" },
  follow_up_nudge: {
    name: "Follow-ups by default",
    maxPerDay: 10,
    pauseSwitch: "agent:auto-follow-up",
  },
  recruiter_reply: {
    name: "Recruiter replies by default",
    maxPerDay: 10,
    pauseSwitch: "agent:auto-recruiter-reply",
  },
};

export function isDefaultOnKind(kind: AutoKind): kind is DefaultOnKind {
  return (DEFAULT_ON_KINDS as readonly string[]).includes(kind);
}

// ADR-0053: whether a kind's built-in rule approves a request the Gate found eligible as that kind.
// The Gate calls it only when Paul saved no rule of the kind and its switch is on; `approvedToday`
// is how many of that kind's policy approvals it counted today.
export function evaluateBuiltInKind(kind: DefaultOnKind, approvedToday: number): PolicyOutcome {
  const rule = BUILT_IN_KIND_RULES[kind];
  if (approvedToday >= rule.maxPerDay) {
    return { auto: false, why: [{ rule: rule.name, failed: ["daily_limit"] }] };
  }
  return { auto: true, rule: rule.name };
}

// Every decision takes effect this long after it is made; until then Paul can undo it (UX-016,
// design research brief: ~2 min "undo send" before submit).
export const UNDO_WINDOW_MS = 2 * 60 * 1000;

// The content hash a `vault_reveal` request carries: it names the one tenant the approval may
// open (ADR-0024). The tenant key is a vault key such as `workday:acme`, never a secret.
export function revealContentSha256(tenantKey: string): string {
  return createHash("sha256").update(`vault_reveal:${tenantKey}`).digest("hex");
}

// ADR-0093: the only sites the built-in rule may ever send on, the no-gate sites the freeze
// (ADR-0078) already lets send. The database's own check holds the same list (migration 0195,
// `profile-rule-sql.test.ts`).
export const PROFILE_RULE_SITES = ["greenhouse", "lever", "ashby"] as const;
export type ProfileSite = (typeof PROFILE_RULE_SITES)[number];

// What a producer tells the Gate about an application package. Numbers and flags only: never
// answer text, job titles or company names, since facts are stored with the request.
export const PackageFacts = z
  .object({
    // The fit score (NS-116), 0-100; null until scoring exists for this job.
    fit: z.number().min(0).max(100).nullable(),
    // `known`: a deterministic ATS adapter; `generic`: the LLM-guided form filler (APPLY-003).
    adapter: z.enum(["known", "generic"]),
    // A form shape seen before. First-time forms always need Paul (APPLY-003).
    formSeenBefore: z.boolean(),
    answers: z.array(
      z
        .object({
          source: z.enum(["bank_exact", "bank_high_confidence", "new"]),
          // Length of a free-text answer in words; 0 for a choice or a short field.
          freeTextWords: z.number().int().min(0),
        })
        .strict(),
    ),
    // The run may create an account on the employer's site (ADR-0039 item 1), decided by the Gate
    // from the stored tenant. Absent in facts stored before NS-322, which never created one.
    newAccount: z.boolean().optional(),
    // Every value the package sends is something Paul already stored or approved (ADR-0050 item
    // 1), decided by the Gate from storage. Absent in facts stored before NS-407: reads as false.
    profileOnly: z.boolean().optional(),
    // The job site the package sends on, when it is one the built-in rule may ever send on
    // (ADR-0093 item 3), from `profileSiteOf` over the stored package; null for any other site.
    // Absent in facts stored before NS-552: reads as no site, so the rule waits for Paul.
    site: z.enum(PROFILE_RULE_SITES).nullable().optional(),
  })
  .strict();
export type PackageFacts = z.infer<typeof PackageFacts>;

// One of Paul's auto-approve rules (APPLY-004). A known adapter and a form seen before are always
// required and not configurable: those are the APPLY-003 floor, not a preference.
export const PackageRule = z
  .object({
    name: z.string().trim().min(1).max(80),
    kind: z.literal("application_package"),
    minFit: z.number().int().min(0).max(100),
    // Also accept answers the bank matched with high confidence, not only exact reuse.
    allowHighConfidenceAnswers: z.boolean(),
    maxFreeTextWords: z.number().int().min(0).max(1000),
    // At most this many policy approvals a UTC day (NS-326), never over APPLY-007's 25. Optional:
    // a rule stored before it existed has no limit of its own (the Apply Gateway's pacing still
    // holds).
    maxPerDay: z.number().int().min(1).max(25).optional(),
  })
  .strict();
export type PackageRule = z.infer<typeof PackageRule>;

// A rule for one of the other kinds (ADR-0043): a name and an optional daily limit, no conditions.
// The Gate decides which requests of its kind qualify.
export const KindRule = z
  .object({
    name: z.string().trim().min(1).max(80),
    kind: z.enum(AUTO_KINDS),
    maxPerDay: z.number().int().min(1).max(25).optional(),
  })
  .strict();
export type KindRule = z.infer<typeof KindRule>;

export const PolicyRule = z.discriminatedUnion("kind", [PackageRule, KindRule]);
export type PolicyRule = z.infer<typeof PolicyRule>;

// The built-in rule of ADR-0050 (Paul, 2026-12-10): a package built only from his own stored or
// approved details goes out by itself. It lives in no policy set: it is on unless Paul pauses
// PROFILE_SEND_SWITCH, and the database's own check (migration 0155) knows it by this name.
export const PROFILE_RULE_NAME = "Your profile only";
// Its own daily limit, counted with today's other package approvals by a policy (APPLY-007's 25).
export const PROFILE_RULE_MAX_PER_DAY = 25;
// Its off switch: a kill switch whose missing row means on, so the Gate and the database read it
// the same way (ADR-0050 item 4).
export const PROFILE_SEND_SWITCH = "agent:profile-send";

// Each site's own daily limit for the built-in rule (ADR-0095): approvals it makes on that site in
// a UTC day, under the rule's 25 across all sites. Ashby started at 2 for its canary (Paul,
// 2026-12-19); Paul raised it to 5 on 2026-12-20 after two verified Ashby sends that day.
// Raising one above 5 needs its verified-submit rate and the approaching-limit alert.
export const PROFILE_SITE_DAILY_LIMIT: Readonly<Record<ProfileSite, number>> = {
  greenhouse: 5,
  lever: 5,
  ashby: 5,
};

// Each site's opt-in switch (ADR-0093 item 2): unlike every other switch, a site is admitted only
// while its newest row says on, so no row means off. The prefix is the database check's too.
export const PROFILE_SITE_SWITCH_PREFIX = `${PROFILE_SEND_SWITCH}.`;
export function profileSiteSwitch(site: ProfileSite): string {
  return `${PROFILE_SITE_SWITCH_PREFIX}${site}`;
}

// ADR-0050: whether the built-in rule approves a package. Only facts the Gate derived from storage
// say `profileOnly`; a new account (accepting a site's terms) always waits, and so does the day's
// 26th policy approval. Paul's own rules are tried first (evaluatePolicies).
// Since NS-552 (ADR-0093) it also needs the package's site among the sites Paul has switched on
// (`admitted`, read by the caller): no site, or one he hasn't admitted, waits for him.
// Since NS-564 (ADR-0095) also under the site's own daily limit (`siteApprovedToday`: the rule's
// approvals on the package's site today, counted by the caller).
export function evaluateProfileRule(
  facts: PackageFacts | null,
  approvedToday: number,
  admitted: readonly ProfileSite[],
  siteApprovedToday: number,
): PolicyOutcome {
  if (facts === null) return { auto: false, why: "missing_facts" };
  const failed: PolicyCondition[] = [];
  if (facts.profileOnly !== true) failed.push("profile_only");
  if (facts.newAccount === true) failed.push("new_account");
  const site = facts.site ?? null;
  if (site === null || !admitted.includes(site)) failed.push("site_not_admitted");
  else if (siteApprovedToday >= PROFILE_SITE_DAILY_LIMIT[site]) failed.push("site_daily_limit");
  if (approvedToday >= PROFILE_RULE_MAX_PER_DAY) failed.push("daily_limit");
  if (failed.length === 0) return { auto: true, rule: PROFILE_RULE_NAME };
  return { auto: false, why: [{ rule: PROFILE_RULE_NAME, failed }] };
}

export function isPackageRule(rule: PolicyRule): rule is PackageRule {
  return rule.kind === "application_package";
}

// A whole set of rules, saved and replaced together. Names identify the rule in decisions and in
// the feed, so they must be unique.
// The built-in rules' names (ADR-0053), which a saved rule may not take.
const BUILT_IN_RULE_NAMES = new Set(Object.values(BUILT_IN_KIND_RULES).map((r) => r.name));

export const PolicySet = z
  .array(PolicyRule)
  .max(20)
  .refine((rules) => new Set(rules.map((r) => r.name)).size === rules.length, {
    message: "rule names must be unique",
  })
  // ADR-0050's and ADR-0053's built-in rules have these names and no set: a saved rule must never
  // share one, or the database's own check of the built-in rules would refuse its every approval.
  .refine(
    (rules) => rules.every((r) => r.name !== PROFILE_RULE_NAME && !BUILT_IN_RULE_NAMES.has(r.name)),
    {
      message: "this rule name is Northstar's own",
    },
  );

export type InvalidPolicySet = { kind: "InvalidPolicySet"; fields: string[] };

// Checks a policy set before anything stores it. The error names the bad fields, never values.
export function parsePolicySet(input: unknown): Result<PolicyRule[], InvalidPolicySet> {
  const parsed = PolicySet.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
  return err({ kind: "InvalidPolicySet", fields });
}

export type PolicyCondition =
  | "fit"
  | "adapter"
  | "form_seen_before"
  | "answers_reused"
  | "free_text_length"
  | "daily_limit"
  // A new account on a third party's site, accepting its terms: Paul taps once per new employer.
  | "new_account"
  // ADR-0050: a value the package sends isn't one Paul stored or approved himself.
  | "profile_only"
  // ADR-0093: the package's job site isn't one Paul has switched on for the built-in rule.
  | "site_not_admitted"
  // ADR-0095: the built-in rule made its daily limit of approvals on this job site today.
  | "site_daily_limit";

export type PolicyOutcome =
  | { auto: true; rule: string }
  | {
      auto: false;
      // Why it waits for Paul, for the feed: a fixed reason, or each rule's failed conditions.
      why:
        | "no_policies"
        | "never_auto"
        | "missing_facts"
        // Set by the Gate, not the evaluator: Paul rejected or undid this subject before, so a
        // new request for it always waits for him.
        | "declined_before"
        // Set by the Gate: the application was once offered "apply on the job site yourself"
        // (#794), so Paul may have applied already and a rule never sends it again.
        | "offered_by_hand"
        // Set by the Gate: Paul sent the application back from a form's stop (NS-420). It may
        // have gone already, by Northstar's press or his own hand on the site, so a rule never
        // sends it again.
        | "sent_back_by_you"
        // Set by the Gate: the package sends a resume Claude reworded (NS-187), which Paul
        // approves himself (#794).
        | "reworded_resume"
        // Set by the Gate: Paul paused this kind's switch (ADR-0053), so no rule approves it.
        | "kind_paused"
        | { rule: string; failed: PolicyCondition[] }[];
    };

// The key a tailored version Claude reworded carries in its stored resume (NS-187): written by
// packages/profile's tailor and read by the Gate (`resumeIsReworded`, #794). One constant, so a
// rename can never leave the Gate's check silently reading nothing.
export const REWORDED_RESUME_KEY = "rewordedFrom";

// Decides whether a request may skip Paul. Default is always "wait". An application package is
// approved only with facts that satisfy every condition of at least one package rule; one of the
// ADR-0043 kinds only when the Gate found it `eligible` as that kind and a rule of that kind is
// set. The first matching rule wins. `approvedToday` is how many live policy approvals of this
// request's kind the Gate counted today (NS-326), for each rule's daily limit; the Gate counts
// them, so this stays plain code.
export function evaluatePolicies(
  kind: ApprovalKind,
  facts: PackageFacts | null,
  rules: readonly PolicyRule[],
  approvedToday = 0,
  // The rule kind the Gate found this request eligible for, from storage; null when none.
  eligible: AutoKind | null = null,
): PolicyOutcome {
  if (kind === "application_package") return evaluatePackage(facts, rules, approvedToday);
  if (eligible === null || REQUEST_KIND_OF_AUTO[eligible] !== kind) {
    return { auto: false, why: "never_auto" };
  }
  const mine = rules.filter((r) => r.kind === eligible);
  if (mine.length === 0) return { auto: false, why: "no_policies" };
  const misses: { rule: string; failed: PolicyCondition[] }[] = [];
  for (const rule of mine) {
    if (rule.maxPerDay !== undefined && approvedToday >= rule.maxPerDay) {
      misses.push({ rule: rule.name, failed: ["daily_limit"] });
      continue;
    }
    return { auto: true, rule: rule.name };
  }
  return { auto: false, why: misses };
}

function evaluatePackage(
  facts: PackageFacts | null,
  allRules: readonly PolicyRule[],
  approvedToday: number,
): PolicyOutcome {
  const rules = allRules.filter(isPackageRule);
  if (rules.length === 0) return { auto: false, why: "no_policies" };
  if (facts === null) return { auto: false, why: "missing_facts" };
  const misses: { rule: string; failed: PolicyCondition[] }[] = [];
  for (const rule of rules) {
    const failed = failedConditions(rule, facts);
    if (rule.maxPerDay !== undefined && approvedToday >= rule.maxPerDay) failed.push("daily_limit");
    if (failed.length === 0) return { auto: true, rule: rule.name };
    misses.push({ rule: rule.name, failed });
  }
  return { auto: false, why: misses };
}

function failedConditions(rule: PackageRule, facts: PackageFacts): PolicyCondition[] {
  const failed: PolicyCondition[] = [];
  // No score yet counts as a miss: a missing fact never approves.
  if (facts.fit === null || facts.fit < rule.minFit) failed.push("fit");
  if (facts.adapter !== "known") failed.push("adapter");
  if (!facts.formSeenBefore) failed.push("form_seen_before");
  const reused = facts.answers.every(
    (a) =>
      a.source === "bank_exact" ||
      (rule.allowHighConfidenceAnswers && a.source === "bank_high_confidence"),
  );
  if (!reused) failed.push("answers_reused");
  if (facts.answers.some((a) => a.freeTextWords > rule.maxFreeTextWords)) {
    failed.push("free_text_length");
  }
  if (facts.newAccount === true) failed.push("new_account");
  return failed;
}
