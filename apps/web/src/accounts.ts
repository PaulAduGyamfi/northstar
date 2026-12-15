import { z } from "zod";
import { calendarDay } from "./day-words";
import { safeHref } from "./handoffs";

// Settings → Accounts (NS-198, ACC-001, ACC-008): the API's answers and the plain decisions made
// from them. Nothing here takes an email, a password or a notice's text from the list reads.

// The account statuses: a copy of ACCOUNT_STATUSES in packages/domain/src/tenant-account.ts (the
// web app doesn't depend on the domain package). A new status needs a word below in the same PR,
// or the list refuses to parse.
export const ACCOUNT_STATUSES = [
  "none",
  "creating",
  "verifying",
  "active",
  "locked",
  "needs_human",
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

// Each status in words, never colour alone (UX-020).
export const ACCOUNT_WORDS: Record<AccountStatus, string> = {
  none: "No account yet",
  creating: "Being set up",
  verifying: "Waiting for the email to confirm it",
  active: "Ready",
  locked: "Locked: sign in yourself to unlock it",
  needs_human: "Needs you",
};

export const CONSENT_POLICIES = ["auto", "ask_per_tenant"] as const;
export type ConsentPolicy = (typeof CONSENT_POLICIES)[number];

// The two choices as Paul reads them (ACC-008; everyday words since NS-303).
export const POLICY_WORDS: Record<ConsentPolicy, string> = {
  auto: "Agree to a job site's standard terms and privacy notice for me",
  ask_per_tenant: "Ask me before agreeing to a site's terms",
};
export const MARKETING_NOTE = "Marketing emails are always turned down, whichever you choose.";

const NOTICE_WORDS: Record<string, string> = {
  terms: "Terms",
  privacy: "Privacy notice",
};

const Account = z.object({
  tenantKey: z.string(),
  ats: z.string(),
  status: z.enum(ACCOUNT_STATUSES),
  createdAt: z.string(),
  changedAt: z.string().nullable(),
  // Paul said he already has an account there (NS-322 slice 5).
  paulOwned: z.boolean(),
  // Whether Northstar saved a password here (#794). An older API leaves it out: then Reveal shows.
  hasPassword: z.boolean().default(true),
});
export const AccountsBody = z.object({ items: z.array(Account) });
export type AccountView = z.infer<typeof Account>;

const Consent = z.object({
  recordId: z.string(),
  tenantKey: z.string(),
  kind: z.string(),
  noticeUrl: z.string(),
  acceptedAt: z.string(),
});
export const ConsentsBody = z.object({ items: z.array(Consent) });
export type ConsentView = z.infer<typeof Consent>;

export const PolicyBody = z.object({ policy: z.enum(CONSENT_POLICIES) });

const day = calendarDay;

// One row per tenant, built field by field: whatever else a read hands back (an email, a URL)
// never reaches the page.
export type AccountRow = {
  key: string;
  ats: string;
  status: string;
  created: string;
  changed: string;
  // When it was saved, in words: "Made" for Northstar's own, "Saved" for one Paul told it about.
  added: string;
  // Paul's own account: Northstar holds no password for it, so there is nothing to reveal.
  mine: boolean;
  // "Reveal password" shows only where Northstar saved one (#794): never a passkey prompt that
  // ends in "No password is saved".
  reveal: boolean;
};
export function accountRows(items: AccountView[]): AccountRow[] {
  return items.map((a) => ({
    key: a.tenantKey,
    ats: a.ats,
    // His own account reads as his, never "Needs you", whatever its stored status.
    status: a.paulOwned ? YOUR_OWN_WORDS : ACCOUNT_WORDS[a.status],
    created: day(a.createdAt),
    changed: a.changedAt === null ? "not changed since" : `changed ${day(a.changedAt)}`,
    added: a.paulOwned ? `You told Northstar on ${day(a.createdAt)}` : `Made ${day(a.createdAt)}`,
    mine: a.paulOwned,
    reveal: !a.paulOwned && a.hasPassword,
  }));
}

// "I already have an account here" (NS-322 slice 5, ADR-0039 item 3): Paul pastes a link to a job
// site where he made his own account, and Northstar never makes a second one there. The browser
// only sends the link to the API's session endpoint; it never opens it.
export const YOUR_OWN_WORDS = "Your own account. Northstar won't make one here.";
export const MARK_INTRO =
  "Already have an account? Paste a Workday or Oracle job link, or a link to an employer site listed above. Northstar will leave that account to you.";
export const MARK_LIMIT = 2000;

// Each answer of POST /accounts/mine in words. The API's codes never show; an unknown one reads
// as not saved.
const MARK_WORDS: Record<string, string> = {
  marked: "Saved. Northstar won't make an account on that site.",
  already_marked: "Saved already. Northstar won't make an account on that site.",
  not_an_account_site:
    "That link isn't a Workday job site. For now, Northstar only makes accounts on Workday sites.",
  no_contact: "Add your contact details first, then try again.",
  already_started: "Northstar already started an account on that site. It is in the list above.",
};
export const NOT_SAVED = "Not saved. Try again in a moment.";

export function markWords(code: string): string {
  return MARK_WORDS[code] ?? NOT_SAVED;
}

// What to fix before sending, or null: the API checks the link again.
export function markProblem(link: string): string | null {
  const trimmed = link.trim();
  if (trimmed === "") return "Paste a link to the job site first.";
  if (trimmed.length > MARK_LIMIT) return "That link is too long. Copy the site's address again.";
  return null;
}

// One row per accepted notice: its tenant, kind in words, link and day. The link goes through
// safeHref (https only), so the page never links anything else (the API checks it too).
export type NoticeRow = {
  recordId: string;
  tenant: string;
  kind: string;
  link: string | null;
  accepted: string;
};
export function noticeRows(items: ConsentView[]): NoticeRow[] {
  return items.map((n) => ({
    recordId: n.recordId,
    tenant: n.tenantKey,
    kind: NOTICE_WORDS[n.kind] ?? "Notice",
    link: safeHref(n.noticeUrl),
    accepted: day(n.acceptedAt),
  }));
}
