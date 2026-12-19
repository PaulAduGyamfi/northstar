// Feed lines (OBS-002): one plain sentence per domain event, for the activity feed. Pure code.
// A line uses only named payload fields of known event types, each checked for shape first, so
// a payload written wrong (or by a future writer) can't break the feed or put free text on
// screen. Ids are never shown. Events whose writers already give a full sentence in the second
// person as `reason` (the funnel, mail sorting) need no template; any type without one shows
// its reason (NS-311).

import { BUILT_IN_KIND_RULES, PROFILE_RULE_NAME } from "./approval.js";
import {
  inSentence,
  isPluralPart,
  partName,
  siteName,
  UNKNOWN_PART,
  UNKNOWN_SITE,
} from "./part-names.js";

export type FeedEvent = {
  type: string;
  actor: string;
  reason: string;
  payload: Record<string, unknown>;
};

type Payload = Record<string, unknown>;

// A name from a fixed vocabulary (dependency, subsystem, ATS, status, band, table): lowercase
// words joined by `_ . : -`. Anything else is treated as missing.
const NAME = /^[a-z0-9]+([_.:-][a-z0-9]+)*$/;
// An error name as breakers store it (TimeoutError, RateLimited).
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

function name(p: Payload, key: string): string | undefined {
  const v = p[key];
  return typeof v === "string" && v.length <= 64 && NAME.test(v) ? v : undefined;
}

function count(p: Payload, key: string): number | undefined {
  const v = p[key];
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
}

// A tenant or ATS name as a verification window stores it ("Acme", "Workday"): letters, digits,
// spaces and a few marks, never markup (the same CHECK as verification_window in packages/db).
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 .&'-]{0,63}$/;

function label(p: Payload, key: string): string | undefined {
  const v = p[key];
  return typeof v === "string" && LABEL.test(v) ? v : undefined;
}

// "Acme", or "an employer account" when the name is missing or malformed. Never the job site's
// software (NS-328 slice 4j): the ATS stays in the payload only.
function tenantAts(p: Payload): string {
  return label(p, "tenant") ?? "an employer account";
}

const words = (s: string) => s.replaceAll("_", " ");

// Where a job site account stands now, in the words Settings → Job site accounts uses (web's
// ACCOUNT_WORDS, in sentence-middle case): keep the two equal.
const ACCOUNT_NOW: Record<string, string> = {
  creating: "being set up",
  verifying: "waiting for the email to confirm it",
  active: "ready",
  locked: "locked, so sign in yourself to unlock it",
  needs_human: "needs you",
};

// A tenant key (`workday:globex`) as Job site accounts names it (web's `accountName`, which this
// matches): "globex on Workday", or the job site alone when the key names no employer. A missing or
// odd key is "a job site".
function accountName(key: string | undefined): string {
  if (key === undefined) return UNKNOWN_SITE;
  const at = key.indexOf(":");
  const site = siteName(at === -1 ? key : key.slice(0, at));
  const employer = at === -1 ? "" : key.slice(at + 1).replaceAll(/[-_]/g, " ");
  return employer === "" ? site : `${employer} on ${site}`;
}
const capitalize = (s: string) => (s === "" ? s : s[0]?.toUpperCase() + s.slice(1));
const lowerFirst = (s: string) => (s === "" ? s : s[0]?.toLowerCase() + s.slice(1));
const who = (actor: string) => (actor === "user" ? "You" : "Northstar");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// A watched job list in everyday words. Since NS-328 slice 4j (Paul on #656) an activity line
// never names the job site's software ("a Greenhouse board"): it reads "a company's job list". The
// two watch kinds that aren't a company's list read as what they are. The event never holds the
// company (db.md: no board name), so the line can't name it either.
function board(p: Payload): string {
  const ats = name(p, "ats");
  if (ats === "hn_hiring" || ats === "feed") return "a job list";
  return "a company's job list";
}

// Where a job or application came from, without the site's software name (NS-328 slice 4j): a
// known job site is "the company's job site"; null when the site is missing or unknown. The two watch kinds that aren't job sites read as what
// they are (only `job.ingested` can carry them: a handoff's site is always an apply ATS).
function siteThing(p: Payload): string | null {
  const ats = name(p, "ats");
  if (!ats) return null;
  if (ats === "hn_hiring" || ats === "feed") return "a job list";
  if (siteName(ats) === UNKNOWN_SITE) return null;
  return "the company's job site";
}

// "the company's job site", or "a form" when the site is unknown (human handoffs, NS-121).
const form = (p: Payload): string => siteThing(p) ?? "a form";

// The challenge a handoff stopped at, in plain words (NEEDS_HUMAN_REASONS' challenge codes).
const CHALLENGE_WORDS: Record<string, string> = {
  captcha: "a CAPTCHA",
  login: "a sign-in",
  mfa: "a verification code",
  account: "an account sign-up",
};

// Why an application stopped for Paul, in the "Finish it yourself" card's own words (NS-432): the
// feed and the card say one stop one way. The web app's REASONS (`apps/web/src/handoffs.ts`) is a
// copy, held equal by its parity test. No site or software name (NS-328).
export const HANDOFF_STOP_WORDS: Record<string, string> = {
  unmapped_required: "questions Northstar has no answer for",
  mfa: "a code or link sent to your email",
  login: "a sign-in",
  account: "a sign-in or a new account",
  captcha: "a check that you're a person",
  form_changed: "the page changed",
  driver_error: "Northstar couldn't read the page",
  no_confirmation: "the site gave no clear receipt",
  outcome_unknown: "Northstar could not tell if it was sent",
  status_conflict: "the status changed before sending",
};

// The handoff's own opening event repeats the submission's stop, so the feed and timelines leave
// it out (NS-432: one line per stop). Kept for the run inspector.
export const FEED_HIDDEN_TYPES: readonly string[] = ["handoff.opened"];

// Why an application stopped for Paul, in plain words (NEEDS_HUMAN_REASONS, NS-120).
const STOP_WORDS: Record<string, string> = {
  ...CHALLENGE_WORDS,
  unmapped_required: "a required question it can't answer",
  // Every way the gateway ends at form_changed: no form, a form off the job site, a form shape it
  // refuses, a field it can't map or a missing file (NS-305 review).
  form_changed: "a form Northstar can't fill in safely by itself",
  no_confirmation: "no thank-you page after sending",
  driver_error: "a browser error, so it may or may not have gone out",
  outcome_unknown: "an earlier attempt that never finished",
  status_conflict: "an application that wasn't waiting for approval",
};

// A watched board's tier as how often it is read (the poller's schedule in packages/sources:
// tier 1 every 10 minutes, 2 every 20, 3 hourly), never the word "tier" (NS-305, #493).
const TIER_WORDS: Record<number, string> = {
  1: "checked every 10 minutes",
  2: "checked every 20 minutes",
  3: "checked every hour",
};

// A switch's or breaker's code in plain words for inside a sentence (NS-308, `partName`), never
// the code itself; "a part of Northstar" when it's missing or unknown.
function part(p: Payload, key: string): string {
  const code = name(p, key);
  return inSentence(code === undefined ? UNKNOWN_PART : partName(code));
}

// Where an application's move ended up, in UX-020's words (NS-310, NS-328 slice 4f): the board's
// "found", "getting ready", "waiting for your OK", "closed", never a status code, and never
// "rejected" (UX-045).
const MOVE_WORDS: Record<string, string> = {
  discovered: "Found a job to apply to",
  scored: "Checked how well the job fits you",
  queued: "Getting ready: Northstar will prepare the application",
  package_ready: "Prepared the application",
  awaiting_approval: "The application is waiting for your OK",
  submitting: "Sending the application",
  needs_human: "The application needs you to finish it",
  submitted: "Sent the application",
  confirmed: "The company confirmed it got your application",
  in_process: "You're interviewing for this job",
  offer: "You got an offer",
  rejected: "The application is closed",
  ghosted: "The application is closed",
  withdrawn: "The application is closed",
};

type Template = (p: Payload, e: FeedEvent) => string;

// The feed's words for each built-in kind rule's approval (ADR-0053): fixed, never from a payload.
const BUILT_IN_FEED: Record<string, string> = {
  [BUILT_IN_KIND_RULES.prep_plan.name]: "interview prep time on your Northstar calendar",
  [BUILT_IN_KIND_RULES.follow_up_nudge.name]: "a short follow-up for your Gmail drafts",
  [BUILT_IN_KIND_RULES.recruiter_reply.name]: "a set reply to a recruiter for your Gmail drafts",
};

const TEMPLATES: Record<string, Template> = {
  "breaker.opened": (p) => {
    const dep = part(p, "dependency");
    const n = count(p, "consecutiveFailures");
    const after = n === undefined ? "repeated failures" : plural(n, "failed try", "failed tries");
    const e = p.lastError;
    const error = typeof e === "string" && ERROR_NAME.test(e) ? ` (${e})` : "";
    // No verb to agree with the name, and never "Paused your Gmail" (NS-309).
    return `${capitalize(dep)} stopped working after ${after}${error}. Northstar will try again soon`;
  },
  // The vault (NS-122): the tenant key and purpose code only, never anything secret.
  // The vault's `tenant` is the tenant key, named as Job site accounts names it (#794).
  "vault_secret.stored": (p) => {
    const tenant = accountName(name(p, "tenant"));
    const v = count(p, "version");
    return `${v !== undefined && v > 1 ? "Changed" : "Saved"} the password for ${tenant}`;
  },
  "vault.opened": (p) => {
    const tenant = accountName(name(p, "tenant"));
    const purpose = name(p, "purpose");
    return `Used the saved password for ${tenant}${purpose ? ` to ${words(purpose)}` : ""}`;
  },
  // Verification windows (NS-151, VER-005): the tenant and ATS only, never a code or link.
  "verification.verified": (p) => `Verified email for ${tenantAts(p)}`,
  "verification.resend": (p) => `Sent the email code again for ${tenantAts(p)}`,
  "verification.needs_human": (p) =>
    `Couldn't verify email for ${tenantAts(p)}: finish it yourself`,
  // Mail links (NS-158): the step or reason only, never an address, subject or sender.
  "mail.linked": (p) => {
    const by: Record<string, string> = {
      tag: "its tagged address",
      thread: "its thread",
      sender: "its verified sender",
    };
    const step = name(p, "step");
    const how = step && by[step] ? ` by ${by[step]}` : "";
    // A tag or thread link from an unauthenticated sender says so (INB-011).
    const unverified =
      p.senderVerified === false && step !== "sender" ? " (sender not verified)" : "";
    return `Linked an email to its application${how}${unverified}`;
  },
  // An email that may change a status but couldn't prove it (NS-321): waits for Paul.
  "mail.status_proposed": (p) => {
    const to = name(p, "to");
    const moved = to !== undefined && Object.hasOwn(MOVE_WORDS, to) ? MOVE_WORDS[to] : undefined;
    return moved
      ? `An email may mean: ${lowerFirst(moved)}. Check it in the Inbox`
      : "An email may change an application: check it in the Inbox";
  },
  "mail.status_proposal_dismissed": () => "You said an email didn't change the application",
  "mail.link_queued": (p) => {
    const reason = name(p, "reason");
    if (reason === "unknown_tag")
      return "An email to an unknown tagged address needs you to link it";
    if (reason === "ambiguous")
      return "An email could belong to more than one application: link it";
    return "An email couldn't be linked to an application: link it";
  },
  "handoff.opened": (p) => {
    const reason = name(p, "reason");
    // A challenge, or (NS-361) a required question the approved package didn't answer.
    const challenge =
      (reason && Object.hasOwn(STOP_WORDS, reason) ? STOP_WORDS[reason] : undefined) ?? "a check";
    return `Finish it yourself: ${form(p)} stopped at ${challenge}`;
  },
  "handoff.resolved": (p, e) => {
    const outcome = name(p, "outcome");
    if (outcome === "submitted") return `${who(e.actor)} finished an application by hand`;
    if (outcome === "gave_up") return `${who(e.actor)} set an application aside after a challenge`;
    // NS-420: sent back to be prepared again, after Paul checked it didn't go out, or before any
    // press.
    if (outcome === "retry_not_sent")
      return `${who(e.actor)} said an application didn't go through and asked for it again`;
    if (outcome === "retry") return `${who(e.actor)} asked for an application to be prepared again`;
    // NS-427: the company's own email showed a stopped application went through.
    if (outcome === "mail_confirmed")
      return "The company's email showed an application went through, so it no longer needs you";
    return `${who(e.actor)} closed an application that needed you`;
  },
  // Employer accounts and consent (NS-124): the tenant key, statuses and notice kind only, never
  // the account email, a URL or a notice's text. Shown as Job site accounts shows them ("globex on
  // Workday", its status words; #794's click-through found the raw key and codes here).
  "tenant.registered": (p) =>
    `Added ${accountName(name(p, "tenantKey"))} to your job site accounts`,
  "tenant.account_changed": (p, e) => {
    const site = accountName(name(p, "tenantKey"));
    const to = name(p, "to");
    // Paul's "I already have an account here" (NS-322): his own, as the accounts page says it.
    // It is the one move into needs_human made by Paul himself (his "My account is ready" moves to
    // active), so the line knows it by that, never naming the mark (paul-owned-boundary.test.ts).
    if (to === "needs_human" && e.actor === "user") {
      return `You have your own account for ${site}, so Northstar won't make one there`;
    }
    if (to === "none") return `Northstar has no account for ${site} yet`;
    const now = to && Object.hasOwn(ACCOUNT_NOW, to) ? ACCOUNT_NOW[to] : undefined;
    return now ? `Your account for ${site}: ${now}` : `Your account for ${site} changed`;
  },
  "consent.recorded": (p) => {
    const notice: Record<string, string> = {
      terms: "the candidate terms",
      privacy: "the privacy notice",
    };
    const kind = name(p, "kind");
    const what = (kind && notice[kind]) ?? "a notice";
    return `Accepted ${what} for ${accountName(name(p, "tenantKey"))}`;
  },
  "consent.policy_set": (p, e) => {
    const policy = name(p, "policy");
    if (policy === "auto") {
      return `${who(e.actor)} chose to let Northstar accept job sites' terms and privacy notices. Marketing emails are always turned down`;
    }
    if (policy === "ask_per_tenant") {
      return `${who(e.actor)} set notices to be asked about per employer`;
    }
    return `${who(e.actor)} changed the consent policy`;
  },
  "breaker.probing": (p) => `Trying ${part(p, "dependency")} again with one test call`,
  "breaker.closed": (p) => {
    const code = name(p, "dependency");
    const verb = code !== undefined && isPluralPart(code) ? "are" : "is";
    return `${capitalize(part(p, "dependency"))} ${verb} working again`;
  },
  "kill_switch.set": (p, e) => {
    const on = p.enabled === true ? "on" : p.enabled === false ? "off" : undefined;
    const subsystem = part(p, "subsystem");
    return on
      ? `${who(e.actor)} switched ${on} ${subsystem}`
      : `${who(e.actor)} changed ${subsystem}`;
  },

  "source.watched": (p, e) => {
    const how = TIER_WORDS[count(p, "tier") ?? 0];
    return `${who(e.actor)} started watching ${board(p)}${how ? ` (${how})` : ""}`;
  },
  "source.polled": (p) => {
    if (name(p, "outcome") === "failed") return `Couldn't check ${board(p)}`;
    const added = count(p, "added");
    const seen = count(p, "seen");
    if (added === undefined || seen === undefined) return capitalize(`checked ${board(p)}`);
    return `Checked ${board(p)}: ${added} new of ${plural(seen, "job", "jobs")}`;
  },
  "source.quarantined": (p) => {
    const n = count(p, "failures");
    const after = n === undefined ? "" : ` after ${plural(n, "try", "tries")} that didn't work`;
    return `Now checking ${board(p)} only once a day or less${after}`;
  },
  "source.retried": (p, e) => `${who(e.actor)} started checking ${board(p)} again`,
  "source.unwatched": (p, e) => `${who(e.actor)} stopped watching ${board(p)}`,
  // Automatic discovery (NS-317): always tier 3, checked every hour.
  // Since NS-330 also from Common Crawl's public index (`via: "crawl"`).
  "source.discovered": () =>
    "Northstar found a company's job list and started checking it every hour",

  "job.ingested": (p) => {
    // From the company's job site (NS-328 slice 4j). A board read and a pasted link both store
    // `ats_api`, so the line can't tell them apart.
    const from = name(p, "ats") === undefined ? "a link" : (siteThing(p) ?? "a posting");
    const draft = p.draft === true ? " as a draft: some fields are missing" : "";
    return `Added a job from ${from}${draft}`;
  },
  "job.merged": (p) => {
    const n = count(p, "sources");
    return `Found the same job again${n === undefined ? "" : ` (${n} sources now)`}`;
  },
  "job.draft_completed": (p, e) => {
    const field = name(p, "field");
    return `${who(e.actor)} completed a draft job${field ? ` (${words(field)})` : ""}`;
  },
  "job.scored": (p) => {
    const score = count(p, "score");
    const band = name(p, "band");
    if (score === undefined) return "Scored a job";
    return `Scored a job ${score}${band ? ` (${words(band)})` : ""}`;
  },
  "preferences.changed": (p, e) => {
    const v = count(p, "toVersion");
    return `${who(e.actor)} changed your search preferences${v ? ` (version ${v})` : ""}`;
  },
  "preferences.rescored": (p) => {
    const jobs = count(p, "jobs");
    const v = count(p, "version");
    const what = jobs === undefined ? "jobs" : plural(jobs, "job", "jobs");
    return `Re-scored ${what}${v ? ` for preferences version ${v}` : ""}`;
  },

  // Paul's "Keep" on a job in his queue (NS-405): starred ones are prepared first.
  "queue.kept": () => "You starred a job in your queue, so Northstar works on it first",
  "queue.unkept": () => "You took the star off a job in your queue",

  // Paul's choices for one job's resume (NS-413 slice 2): counts only, never a line or skill.
  "resume.choices_set": (p) => {
    const lines = (count(p, "keepCount") ?? 0) + (count(p, "leaveOutCount") ?? 0);
    const skills = count(p, "dropCount") ?? 0;
    if (lines === 0 && skills === 0) return "You cleared your choices for a job's resume";
    const parts = [
      ...(lines > 0 ? [plural(lines, "line", "lines")] : []),
      ...(skills > 0 ? [plural(skills, "skill", "skills")] : []),
    ];
    return `You chose what goes on a job's resume: ${parts.join(" and ")}`;
  },

  "application.*": (p, e) => {
    const from = name(p, "from");
    const to = name(p, "to");
    // Paul's own "Queue it" on Jobs (NS-293): the application starts by his choice.
    if (e.type === "application.created" && e.actor === "user" && to === "queued") {
      return "You chose a job to apply to: Northstar will prepare the application";
    }
    // A fixed reason code (NS-218), never free text from the payload.
    if (to === "withdrawn" && p.reasonCode === "posting_closed") {
      return "Application withdrawn: the job's posting closed";
    }
    // A site asked for a CAPTCHA, so Northstar skipped the application cleanly.
    if (to === "withdrawn" && p.reasonCode === "captcha_skipped") {
      return "Application skipped: the job site asked for a CAPTCHA";
    }
    // Paul's "Remove from queue" (NS-405): he took it out before it went out.
    if (to === "withdrawn" && p.reasonCode === "removed_by_you") {
      return "You removed a job from your queue";
    }
    // Paul's "Put it back" on a job he removed (NS-417).
    if (to === "queued" && p.reasonCode === "put_back") {
      return "You put a job back in your queue";
    }
    // Paul's "Prepare it again" on a turned-down application (NS-293).
    if (to === "queued" && p.reasonCode === "prepare_again") {
      return "You asked Northstar to prepare an application again";
    }
    // Paul finished an account step's handoff (NS-322, ADR-0039 item 7).
    if (to === "queued" && p.reasonCode === "account_ready") {
      return "You finished the job site's account step: Northstar will prepare the application again";
    }
    // Paul sent a form's stop back to be prepared again (NS-420).
    if (to === "queued" && p.reasonCode === "handoff_retry") {
      return "You asked Northstar to prepare an application again after it stopped";
    }
    // A round that never reached the Queue, whose details changed meanwhile (NS-374 finding 4).
    if (to === "queued" && p.reasonCode === "inputs_changed") {
      return "Your details changed while Northstar worked: it will prepare the application again";
    }
    // A stop a verified confirmation email cleared (NS-427).
    if (to === "submitted" && p.reasonCode === "mail_confirmed_handoff") {
      return "Application sent (the email shows it went through)";
    }
    // An email moved it (NS-321): by itself from a verified sender, or after Paul confirmed.
    const moved = to !== undefined && Object.hasOwn(MOVE_WORDS, to) ? MOVE_WORDS[to] : undefined;
    if (to === "confirmed" && p.reasonCode === "mail_verified")
      return "Application received (verified by email)";
    if (moved && p.reasonCode === "mail_verified") return `${moved} (from the company's email)`;
    if (moved && p.reasonCode === "mail_confirmed") return `${moved} (you confirmed an email)`;
    // Sent back after a turn-down, with no reason code of Paul's (NS-310).
    if (to === "queued" && from === "awaiting_approval") return "Sent back to be prepared again";
    // Paul finished a handoff himself ("I submitted it", NS-121: `submittedVia: "handoff"`).
    if (to === "submitted" && p.submittedVia === "handoff")
      return "You sent the application yourself";
    return (
      (to !== undefined && Object.hasOwn(MOVE_WORDS, to) ? MOVE_WORDS[to] : undefined) ??
      "The application's status changed"
    );
  },
  "approval.requested": (p) => {
    const kind = name(p, "kind");
    // A reveal (NS-246, ADR-0024) is approved at once by Paul's passkey check; it never waits,
    // so "waiting for your approval" would be wrong. Never names the tenant.
    if (kind === "vault_reveal") return "You asked to see a saved password";
    return kind ? `Waiting for your approval: ${words(kind)}` : "Waiting for your approval";
  },
  "approval.decided": (p) => {
    const decision = name(p, "decision");
    if (p.decidedBy === "policy" && decision === "approved") {
      // ADR-0050 item 7: the built-in rule says why no tap was needed.
      if (p.ruleName === PROFILE_RULE_NAME) {
        return "Approved automatically: every answer came from your profile";
      }
      // ADR-0053: a fixed-text kind's built-in rule, which Paul never saved.
      const kind = BUILT_IN_FEED[String(p.ruleName)];
      if (kind !== undefined) return `Approved automatically: ${kind}`;
      return "Auto-approved by one of your rules";
    }
    return decision ? `You ${decision} a request` : "A request was decided";
  },
  "approval.undone": () => "You undid a decision; it is waiting again",
  // NS-140: Paul took a request back, or a gateway closed an approval whose content changed.
  // NS-239: the system closed a request whose job's posting closed.
  "approval.withdrawn": (p) => {
    const by = name(p, "withdrawnBy");
    if (by === "gateway") {
      return "An approval was withdrawn because its content changed; it can be asked for again";
    }
    if (by === "system") {
      // The closure's own reason (NS-538 slice 4c-3); an older event without one was a posting.
      const reason = name(p, "reason");
      if (reason === "company_replied")
        return "A follow-up was closed because the company wrote back";
      if (reason === "interview_cancelled")
        return "A request was closed because the interview was cancelled";
      return "An approval request was closed because the job's posting closed";
    }
    // NS-203: Paul edited a waiting request, which withdraws it and files the edited version.
    if (p.edited === true)
      return "You edited a request; the edited version is waiting for your approval";
    return "You withdrew a request; it can be asked for again";
  },
  // The Apply Gateway (NS-120): the ATS and the reason code only, never a field value or URL.
  "apply_submission.claimed": (p) => `Sending an application through ${form(p)}`,
  "apply_submission.submitted": (p) => `Submitted an application through ${form(p)}`,
  // The one line about a stop (NS-432), in the card's words, with no site named. A stop that opens
  // a card says "Finish it yourself"; status_conflict opens none.
  "apply_submission.needs_human": (p) => {
    const reason = name(p, "reason");
    if (reason === "captcha" && p.skipped === true) {
      return "The job site asked for a CAPTCHA";
    }
    // Own keys only: "constructor" or "toString" must not reach Object's prototype.
    const why =
      reason !== undefined && Object.hasOwn(HANDOFF_STOP_WORDS, reason)
        ? HANDOFF_STOP_WORDS[reason]
        : "a step only you can finish";
    return reason === "status_conflict"
      ? `An application stopped: ${why}`
      : `Finish it yourself: ${why}`;
  },
  "approval.policies_set": (p, e) => {
    const rules = count(p, "rules");
    const v = count(p, "version");
    const what =
      rules === undefined
        ? "auto-approve rules"
        : plural(rules, "auto-approve rule", "auto-approve rules");
    return `${who(e.actor)} set ${what}${v ? ` (version ${v})` : ""}`;
  },

  // A LinkedIn export (NS-133) or the personal site (NS-209) says so; a resume event carries no
  // kind.
  "profile.imported": (p) => {
    const kind = name(p, "kind");
    if (kind === "linkedin") return "Added your LinkedIn export to your profile";
    if (kind === "site") return "Added your personal site to your profile";
    return "Added your resume to your profile";
  },
  // NS-311: types whose stored reason was written for the log ("Paul updated his growth
  // tracks", a dead letter's codes) get a line in the second person, in the app's own words.
  "growth.tracks_set": () => "You updated your growth tracks",
  "growth.touched": () => "You worked on a growth track",
  "growth.checked_in": (p) => {
    const n = count(p, "minutes");
    return n === undefined || n === 0
      ? "You logged time on a growth track"
      : `You logged ${plural(n, "minute", "minutes")} on a growth track`;
  },
  "growth.reviewed": () => "You reviewed a week of growth time",
  "independent_work.set": () => "You updated your own projects",
  "story.approved": () => "You approved a story for your story bank",
  "story.interview_abandoned": () => "You skipped a resume line in the story interview",
  "thesis.approved": () => "You approved your one-line pitch",
  "package.needs_human": (p) => {
    const reasons = p.reasons;
    if (!reasons || typeof reasons !== "object") return "Open the application to see what stopped";
    const codes = Object.keys(reasons);
    const details = [
      codes.includes("no_contact") && "contact details",
      codes.includes("no_phone") && "phone number",
      (codes.includes("no_resume_file") || codes.includes("invalid_resume")) && "resume",
      codes.includes("no_bank_answer") && "answers for this job",
      codes.some((code) => ["no_setting", "no_qualifier", "form_mismatch"].includes(code)) &&
        "saved answers for job forms",
      codes.includes("cover_letter") && "cover letter",
      codes.includes("file_upload") && "a file the job asks for",
    ].filter(Boolean);
    return details.length > 0
      ? `Check this application for ${details.join(", ")}`
      : "Open the application to see what stopped";
  },
  "answer.approved": (p) =>
    p.scope === "application"
      ? "You saved an answer for this job"
      : "You approved an answer to reuse on applications",
  "profile.setting_set": () => "You updated your answers for application forms",
  "answer.factual_used": () =>
    "Answered an application question from your saved answers, for you to check",
  // The Status page's "Needs your attention" card is where Paul retries, skips or hands it off.
  "dead_letter.recorded": (p) => {
    const n = count(p, "attempts");
    const tries = n === undefined || n === 0 ? "several tries" : plural(n, "try", "tries");
    return `Northstar stopped after ${tries} at something it couldn't finish. It waits for you under Needs your attention on Status`;
  },
  "profile.locked_fact_edited": (p, e) => {
    const table = name(p, "table");
    return `${who(e.actor)} edited a locked fact${table ? ` (${words(table)})` : ""}`;
  },
  "profile.facts_set": (_p, e) => `${who(e.actor)} set your official employment record`,
  "profile.facts_checked": (p) => {
    const n = count(p, "mismatches");
    const result =
      n === undefined ? "" : `: ${n === 0 ? "no mismatches" : plural(n, "mismatch", "mismatches")}`;
    return `Checked your resume against your employment record${result}`;
  },
};

// The event types with a template ("application.*" covers every status move).
export const FEED_TYPES: readonly string[] = Object.keys(TEMPLATES);

export function feedLine(event: FeedEvent): string {
  if (event.type === "job.duplicate_suggested")
    return "Northstar spotted a possible repeat posting";
  const template =
    TEMPLATES[event.type] ??
    (event.type.startsWith("application.") ? TEMPLATES["application.*"] : undefined);
  const payload = event.payload !== null && typeof event.payload === "object" ? event.payload : {};
  if (template) return template(payload, event);
  const reason = event.reason.trim();
  if (reason !== "") return reason;
  // `widget.spun_up` → "Widget spun up".
  return capitalize(words(event.type.replace(".", " ")));
}
