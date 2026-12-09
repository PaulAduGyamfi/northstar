import { err, ok, type Result } from "./result.js";

// The state of Paul's account on one employer tenant (NS-124, ACC-001). packages/db copies this
// list into a CHECK constraint, so the database refuses anything else.
export const ACCOUNT_STATUSES = [
  "none",
  "creating",
  "verifying",
  "active",
  "locked",
  "needs_human",
] as const;

export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export type IllegalAccountMove = {
  kind: "IllegalAccountMove";
  from: AccountStatus;
  to: AccountStatus;
};

// Which status may follow which (specs/NS-124/spec.md). `none` → `creating` is the only way to
// start an account, so the one-account guard (ACC-006) only has to watch that move.
const ALLOWED: Readonly<Record<AccountStatus, readonly AccountStatus[]>> = {
  // `needs_human` straight from `none` is only Paul's "I already have an account here" mark
  // (ADR-0039 item 3, NS-322): packages/db allows it by `user` with reason PAUL_OWNED only.
  none: ["creating", "needs_human"],
  // An account may need an email check, be ready at once, or stop at a challenge (ACC-007).
  creating: ["verifying", "active", "needs_human"],
  verifying: ["active", "needs_human"],
  // Locked: the tenant refused the password; a reset (ACC-005) brings it back.
  active: ["locked", "needs_human"],
  locked: ["active", "needs_human"],
  // Paul finished it by hand, or says there is no account after all.
  needs_human: ["active", "none"],
};

// The reason on Paul's "I already have an account here" mark. A tenant that ever carried it never
// goes back to `none`, so Northstar can't start a second account beside his own (ACC-006).
export const PAUL_OWNED_REASON = "paul_owned";

// New employer accounts an agent may start in one UTC day (ADR-0039 item 9), on top of
// APPLY-007's caps. Enforced by packages/db's beginAccountCreation under a lock (NS-322 slice 3c);
// the account-step engine reads it too, as a fast path.
export const MAX_NEW_TENANTS_PER_DAY = 3;

export function nextAccountStatus(
  from: AccountStatus,
  to: AccountStatus,
): Result<AccountStatus, IllegalAccountMove> {
  return ALLOWED[from].includes(to) ? ok(to) : err({ kind: "IllegalAccountMove", from, to });
}
