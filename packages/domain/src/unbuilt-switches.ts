// Switches for features Northstar doesn't have (NS-312, NS-313): nothing labels email yet (ADR-0027
// was rejected, so the label writer has no caller), so pausing one changes nothing, so the Status
// page and `pnpm beta:check` leave them out, except one still paused from before, which shows until
// it is resumed. Whoever builds one of these features takes it out of this list (NS-538 took out
// `outreach_send`, which holds outreach notes back from Gmail drafts). apps/web keeps a copy
// (`NOT_BUILT` in `src/system.ts`), checked by a test.
export const NOT_BUILT_SWITCHES: readonly string[] = [
  "inbox_auto_label",
  "gmail_labels",
  // NS-525: the Career DNA card's publish switch, until its page is wired and has a public origin.
  "publish",
];

// Whether a switch belongs on a list of what can be paused: its feature is built, or it is still
// paused from before (`on` false), so it can be resumed once.
export const showsSwitch = (subsystem: string, on: boolean): boolean =>
  !NOT_BUILT_SWITCHES.includes(subsystem) || !on;
