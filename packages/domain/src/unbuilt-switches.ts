// Switches for features Northstar doesn't have (NS-312, NS-313): nothing sends messages to people
// or labels email yet (ADR-0027 was rejected, so the label writer has no caller), and nothing
// creates accounts on job sites yet (NS-322). Pausing one
// changes nothing, so the Status page and `pnpm beta:check` leave them out, except one still
// paused from before, which shows until it is resumed. Whoever builds one of these features takes
// it out of this list. apps/web keeps a copy (`NOT_BUILT` in `src/system.ts`), checked by a test.
export const NOT_BUILT_SWITCHES: readonly string[] = [
  "outreach_send",
  "inbox_auto_label",
  "gmail_labels",
  // NS-322: nothing creates an account yet; the Workday flow takes it off this list.
  "account_create",
];

// Whether a switch belongs on a list of what can be paused: its feature is built, or it is still
// paused from before (`on` false), so it can be resumed once.
export const showsSwitch = (subsystem: string, on: boolean): boolean =>
  !NOT_BUILT_SWITCHES.includes(subsystem) || !on;
