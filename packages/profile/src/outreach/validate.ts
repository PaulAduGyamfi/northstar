import type { EvidenceItem } from "../answer/evidence.js";
import { type AnswerFailure, validateAnswerDraft } from "../answer/validate.js";
import {
  claimWordFailures,
  greetingName,
  hasHiddenSpace,
  isCommitmentWord,
  isTimeWord,
} from "../reply/validate.js";
import { normalize } from "../validate.js";
import type { OutreachDraft } from "./schema.js";

// The deterministic check for outreach drafts (OUT-004, ADR-0004, NS-538): plain code, no model.
// A claim (a sentence that cites) passes the answer-draft rules and adds no commitment word,
// time, link or symbol its quotes don't hold, as a reply's claims do. Framing (a sentence that
// cites nothing) must be one of the whole sentences `outreachFraming` builds from this person and
// job: so framing can't invent a fact about Paul or the person. The note has exactly one ask
// (OUT-004: one clear, low-friction ask) and one or two proof points (one grounded proof point;
// two at most keeps it short). A failure names the sentence and the problem, never the text.
export type OutreachFailure = AnswerFailure;
export type OutreachValidation = { ok: true } | { ok: false; failures: OutreachFailure[] };

// Who the person is to the job (OUT-001), and how Paul knows them (NS-531's lists, or neither).
export const OUTREACH_ROLES = [
  "hiring_manager",
  "recruiter",
  "team_engineer",
  "connection",
] as const;
export type OutreachRole = (typeof OUTREACH_ROLES)[number];
export const KNOWN_FROM = ["linkedin", "contacts", "none"] as const;
export type KnownFrom = (typeof KNOWN_FROM)[number];

export type OutreachTarget = {
  // The person's first name as Paul's list or Paul wrote it; used only when it is a plain name.
  firstName: string | null;
  role: OutreachRole;
  knownFrom: KnownFrom;
};

export type OutreachJob = {
  // From the posting: untrusted, so used only when plain (`plainPart`).
  title: string;
  company: string;
};

export const MAX_CLAIMS = 2;
// A short note (OUT-004): every sentence together stays under this.
export const MAX_WORDS = 130;

// The asks, one of which the note makes. Each is small, and none commits Paul to anything.
export const ASKS = [
  "Would you be open to a short call about the team?",
  "Would you be willing to refer me for the role?",
  "Could you point me to the right person to talk to?",
  "Would you be open to passing my name along?",
] as const;

// Why this person, by their role.
const WHY_ROLE: Record<OutreachRole, string> = {
  hiring_manager: "I understand you lead the team this role is on.",
  recruiter: "I understand you recruit for this team.",
  team_engineer: "I understand you work on the team this role is on.",
  connection: "I saw that you work there now.",
};

// How Paul knows them, only when he does.
const WHY_KNOWN: Record<KnownFrom, string | null> = {
  linkedin: "We're connected on LinkedIn.",
  contacts: "We've been in touch before.",
  none: null,
};

const SIGN_OFFS = ["Thanks for your time.", "Best regards,"] as const;

// A job title or company name fit to sit inside a framing sentence. A framing sentence skips the
// claim checks, so text from a posting must be held to them here: short; letters, digits, spaces
// and a few marks only (no link, path, address, symbol or hidden character); at most one comma; no
// number of three or more digits (a salary, a phone); and no word that answers, commits or sets a
// time ("yes", "accept", "start", "Monday"), checked on every part of a joined word. Anything else
// is left out of the framing, which then says "a role at …" or "a role on your team".
export function plainPart(text: string): string | null {
  const t = normalize(text);
  if (t === "" || t.length > 60 || hasHiddenSpace(text)) return null;
  if (!/^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ ,&()'-]*$/.test(t)) return null;
  if ((t.match(/,/g) ?? []).length > 1 || /\d{3,}/.test(t)) return null;
  const parts = t.split(/[^\p{L}\p{N}]+/u).filter((p) => p !== "");
  return parts.some((p) => isCommitmentWord(p) || isTimeWord(p)) ? null : t;
}

// Every framing sentence allowed for this person and job.
export function outreachFraming(target: OutreachTarget, job: OutreachJob): Set<string> {
  const name = greetingName(target.firstName);
  const greetings = name === null ? ["Hi,", "Hello,"] : [`Hi ${name},`, `Hello ${name},`];
  const title = plainPart(job.title);
  const company = plainPart(job.company);
  const applying =
    title !== null && company !== null
      ? `I'm applying for the ${title} role at ${company}.`
      : company !== null
        ? `I'm applying for a role at ${company}.`
        : "I'm applying for a role on your team.";
  const known = WHY_KNOWN[target.knownFrom];
  return new Set([
    ...greetings,
    applying,
    WHY_ROLE[target.role],
    ...(known === null ? [] : [known]),
    ...ASKS,
    ...SIGN_OFFS,
  ]);
}

const wordCount = (text: string) => normalize(text).split(" ").filter(Boolean).length;

export function validateOutreachDraft(
  draft: OutreachDraft,
  evidence: readonly EvidenceItem[],
  target: OutreachTarget,
  job: OutreachJob,
): OutreachValidation {
  return checkOutreach(draft, evidence, outreachFraming(target, job));
}

// The same check with the allowed framing given directly (the eval reads it from the route's own
// input). Exactly one of the allowed sentences must be an ask.
export function checkOutreach(
  draft: OutreachDraft,
  evidence: readonly EvidenceItem[],
  allowed: ReadonlySet<string>,
): OutreachValidation {
  const failures: OutreachFailure[] = [];

  // Claims: the answer-draft rules, with failures mapped back to the note's own sentence numbers.
  const claimIndex = draft.sentences.flatMap((s, i) => (s.cites.length > 0 ? [i] : []));
  if (claimIndex.length === 0) failures.push({ sentence: null, problem: "no proof point" });
  if (claimIndex.length > MAX_CLAIMS) {
    failures.push({ sentence: null, problem: `more than ${MAX_CLAIMS} proof points` });
  }
  if (claimIndex.length > 0) {
    const claims = claimIndex.map((i) => draft.sentences[i] as OutreachDraft["sentences"][number]);
    const check = validateAnswerDraft({ sentences: claims, followUps: [] }, evidence, null);
    if (!check.ok) {
      for (const f of check.failures) {
        failures.push({
          sentence: f.sentence === null ? null : (claimIndex[f.sentence] ?? null),
          problem: f.problem,
        });
      }
    }
    for (const index of claimIndex) {
      claimWordFailures(draft.sentences[index] as OutreachDraft["sentences"][number], (problem) =>
        failures.push({ sentence: index, problem }),
      );
    }
  }

  draft.sentences.forEach((sentence, index) => {
    if (hasHiddenSpace(sentence.text)) {
      failures.push({ sentence: index, problem: "the sentence has a hidden or unusual space" });
    }
  });

  const asks = new Set<string>(ASKS);
  let askCount = 0;
  draft.sentences.forEach((sentence, index) => {
    if (sentence.cites.length > 0) return;
    const text = normalize(sentence.text);
    if (!allowed.has(text)) {
      failures.push({ sentence: index, problem: "framing is not one of the allowed sentences" });
    } else if (asks.has(text)) {
      askCount += 1;
    }
  });
  if (askCount !== 1) failures.push({ sentence: null, problem: "the note needs exactly one ask" });

  const words = draft.sentences.reduce((n, s) => n + wordCount(s.text), 0);
  // "Under 130 words", as the prompt says.
  if (words >= MAX_WORDS) failures.push({ sentence: null, problem: `${MAX_WORDS} words or more` });

  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}

// The note as Paul would send it: sentences joined with spaces.
export function outreachText(draft: OutreachDraft): string {
  return draft.sentences.map((s) => s.text.trim()).join(" ");
}
