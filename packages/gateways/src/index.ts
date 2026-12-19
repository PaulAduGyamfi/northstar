// Public entry of @northstar/gateways (NS-120): the Apply Gateway, its ATS adapters and the
// browser driver contract. The only package that may act under Paul's name (ADR-0002).

// An Oracle package's sign-in and section ports (NS-391 slice 3d-2): the worker binds them.
export { dbOracleSteps } from "./apply/accounts/oracle-ports.js";
// The account steps (NS-322 slice 3d-2b): the worker binds them to the Apply Gateway.
export { type AccountStepsDeps, dbAccountSteps } from "./apply/accounts/ports.js";
// The account steps' wait for a verification email (NS-322): the worker binds it.
export {
  ACCOUNT_PURPOSES,
  type AccountPurpose,
  type HeldSecret,
  type OpenResult,
  type ReadsUnavailable,
  type VerificationPort,
  type VerificationRequest,
  type WaitResult,
} from "./apply/accounts/verification.js";
export { type AtsAdapter, adapterFor, hostAllowed } from "./apply/adapters/index.js";
// The general filler's checking proxy (NS-316, ADR-0042), started per browser session.
export {
  type CheckingProxy,
  type CheckingProxyOptions,
  PROXY_REFUSALS,
  type ProxyRefusal,
  startCheckingProxy,
} from "./apply/browser/checking-proxy.js";
export {
  deferredFormDriver,
  deferredGenericDriver,
  type LaunchDriver,
  type LaunchGenericDriver,
} from "./apply/browser/deferred.js";
// The Playwright form driver (NS-142, ADR-0028): the worker starts one per submission.
export {
  createPlaywrightDriver,
  DriverError,
  type DriverOptions,
  type DriverPage,
} from "./apply/browser/driver.js";
export type { AddressChecks } from "./apply/browser/generic-browser.js";
export {
  type BrowserLauncher,
  GENERIC_BROWSER_ARGS,
  GENERIC_PROXY_BYPASS,
  type GenericBrowser,
  type GenericBrowserLauncher,
  type GenericBrowserOptions,
  type GenericLaunchOptions,
  type LaunchOptions,
  launchFormDriver,
  launchGenericBrowser,
  launchGenericDriver,
  UnsafeBrowser,
  webRtcHeld,
} from "./apply/browser/launch.js";
export type { KeyForQuestion } from "./apply/browser/oracle-plan.js";
export type { Challenge, Fill, FormDriver, FormField, PageState, Upload } from "./apply/driver.js";
// Fill-only runs (NS-459): a stored package up to the final press and no further, through the same
// checks and drive as a submission, with a press that always throws. Its ports are files and the
// browser only.
export {
  type FillOnlyInput,
  type FillOnlyOutcome,
  type FillOnlyPorts,
  type FillOnlyRefusal,
  fillOnlyApplication,
} from "./apply/fill-only.js";
// The general filler's browser contract (NS-316 slice 6), which the worker binds in slice 7c.
export type {
  GenericFill,
  GenericFormDriver,
  GenericPageState,
  GenericUpload,
} from "./apply/generic-driver.js";
// The general filler's one read before approval (NS-316 slice 8b): opens the apply page once,
// behind the submission's switches and the host's breaker, and types or presses nothing.
export {
  type GenericRead,
  type GenericReadPorts,
  NOT_A_FORM_WHY,
  type NotAFormWhy,
  type ReadNotes,
  readGenericPage,
} from "./apply/generic-read.js";
export { type FieldPlan, type MapError, mapPackage } from "./apply/map.js";
export {
  type ApplyPorts,
  type ApplyStep,
  dbPorts,
  dbSweepPorts,
  dbVaultPorts,
} from "./apply/ports.js";
export { type SweepPorts, sweepStaleClaims } from "./apply/stale.js";
export {
  ApplyInvariantError,
  CLOSE_TIMEOUT_MS,
  type FileChanged,
  type Filled,
  type HeldBack,
  type HostNotAllowed,
  type InProgress,
  NotApprovedError,
  OPEN_TIMEOUT_MS,
  type PostingClosed,
  type PostingMismatch,
  SUBMIT_TIMEOUT_MS,
  type SubmitInput,
  type SubmitOutcome,
  type SubmitRefusal,
  submitApplication,
} from "./apply/submit.js";
// The Calendar Gateway's writer (NS-241 slice 3, ADR-0031): approved prep blocks go to a Northstar
// calendar it creates, with calendar.app.created. Only its token type, consent entry point, the
// writer's entry point (slice 4) and errors are exported; its requests (src/calendar/requests.ts) stay inside src/calendar/ (a
// boundary test).
export { CALENDAR_APP_CREATED_SCOPE, CalendarWriteAccess } from "./calendar/access.js";
export {
  authorizeCalendarWrite,
  type CalendarConsentDeps,
  CalendarConsentError,
} from "./calendar/consent.js";
export {
  CalendarWriteError,
  type CalendarWriteGuard,
  CalendarWriteHeldBack,
  CalendarWriteRequestError,
} from "./calendar/errors.js";
export {
  type CalendarPorts,
  type PrepClaim,
  type PrepRefusal,
  type PrepWritten,
  type WritePrepInput,
  writePrepPlan,
} from "./calendar/gateway.js";
// The stored Google write grant (NS-415, ADR-0052): connecting it, Disconnect, and the two
// writers' own tokens from it. Its raw access token is never exported: only src/mail/stored.ts and
// src/calendar/stored.ts unwrap it (a boundary test).
export { type StoredCalendarAccess, storedCalendarAccess } from "./calendar/stored.js";
// Connecting them once (NS-320 slice 2): the consent link, and the callback's code swapped for a
// sealed, stored grant inside the gateway, so the API never holds the refresh token.
export {
  type ConnectOutcome,
  type ConnectPorts,
  finishGoogleConnect,
  googleConsentUrl,
} from "./google/connect.js";
// The stored read-only Google grant (NS-320, ADR-0040): a short-lived access token for one run of
// reads, and Disconnect. The refresh token never leaves src/google/; sealing and opening are not
// exported.
export {
  type BreakerDecision,
  GOOGLE_READS_SUBSYSTEM,
  GOOGLE_TOKEN_DEPENDENCY,
  type GoogleClient,
  type GoogleReadPorts,
  GoogleReadToken,
  googleReadAccess,
  type ReadAccess,
  type RevokePorts,
  revokeGoogleGrant,
  type TokenBreaker,
} from "./google/reads.js";
export {
  finishGoogleWriteConnect,
  GOOGLE_WRITES_SUBSYSTEM,
  type GoogleWritePorts,
  googleWriteConsentUrl,
  revokeGoogleWriteGrant,
  type WriteConnectOutcome,
  type WriteConnectPorts,
  type WriteRevokePorts,
} from "./google/writes.js";
// The Mail Gateway's draft writer (NS-237 slice 4, ADR-0025): an approved reply becomes a Gmail
// draft, never sent. Only the entry point, its token type and its errors are exported; the Gmail
// requests (src/mail/drafts.ts) stay inside src/mail/ (a boundary test).
export { GMAIL_COMPOSE_SCOPE, GmailComposeAccess } from "./mail/access.js";
// The draft writer's own consent flow (NS-237 slice 5): gmail.compose only, in memory for one run.
export {
  authorizeCompose,
  type ComposeConsentDeps,
  ComposeConsentError,
} from "./mail/consent.js";
export {
  type DraftGuard,
  DraftHeldBack,
  DraftInputError,
  DraftRequestError,
  DraftWriteError,
} from "./mail/errors.js";
export {
  type DraftClaim,
  type DraftRefusal,
  type DraftWritten,
  type MailPorts,
  type WriteDraftInput,
  writeReplyDraft,
} from "./mail/gateway.js";
// The outreach note writer (NS-538, ADR-0085): an approved note as a new-thread Gmail draft.
export {
  OUTREACH_SUBSYSTEM,
  type OutreachMailPorts,
  type OutreachRefusal,
  type WriteOutreachInput,
  writeOutreachDraft,
} from "./mail/outreach.js";
export { type StoredComposeAccess, storedComposeAccess } from "./mail/stored.js";
// The web push sender (NS-193, ADR-0032): pushes fixed words to Paul's own browsers, behind the
// endpoint allowlist, the `push` kill switch and breaker. A push never acts on anything.
export {
  createPushSender,
  PUSH_DEPENDENCY,
  PUSH_SUBSYSTEM,
  PushError,
  type PushGuard,
  PushHeldBack,
  PushRequestError,
  type PushResult,
  type PushSender,
  type PushSubscriptionKeys,
} from "./push/send.js";
export { loadVapidConfig, type VapidConfig, VapidConfigError } from "./push/vapid.js";
// The credential vault (NS-122, ADR-0010): loading the master key, generating and storing tenant
// passwords. Opening (decrypting) is deliberately not exported: only code inside this package
// may call src/vault/open.ts (CRD-002), and a test enforces it.
export { loadVaultKey, type MasterKey } from "./vault/key.js";
// The one opening exported (NS-182, ADR-0024): Paul's own reveal, through a one-time
// `vault_reveal` the database makes and uses in one transaction. Only the API may call it.
export {
  dbRevealPorts,
  type RevealError,
  type RevealPorts,
  revealTenantPassword,
} from "./vault/reveal.js";
export { VaultSecret } from "./vault/secret.js";
export {
  generateTenantPassword,
  type StorePorts,
  storeTenantPassword,
  TENANT_PASSWORD_LENGTH,
} from "./vault/store.js";
export { listVerifications, verificationAction } from "./verification.js";
