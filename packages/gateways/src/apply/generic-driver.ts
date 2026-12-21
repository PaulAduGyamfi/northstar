import type { GENERIC_FIELD_KINDS, GenericFormPage, SiteAnswer } from "@northstar/domain";
import type { OracleSignInSite } from "./accounts/oracle-run.js";
import type { OracleSectionSite } from "./accounts/oracle-sections.js";
import type { AccountSite } from "./accounts/run.js";
import type { Challenge } from "./driver.js";

// What the Apply Gateway needs from a browser for a general filler package (NS-316 slice 6,
// ADR-0034). The real driver (its in-page reader) comes in a later slice; tests use a fake. Like
// FormDriver, it only reports what it sees and never solves a challenge (ADR-0003).

export type GenericPageState =
  // A form, read as the general filler's page shape, and the URL it is on after any redirects.
  | { kind: "form"; url: string; page: GenericFormPage }
  // Something only Paul's hands may get past.
  | { kind: "challenge"; portal?: "create" | "login"; challenge: Challenge }
  // Any other page. `shown` is what an Ashby page showed after its press (NS-401 slice 3), for
  // isAshbyConfirmation; no other site's page carries it.
  | { kind: "page"; url: string; shown?: ShownPage };

// What a page showed after a press: its HTML (proof only, never read for a marker), the words the
// browser showed (`innerText`, NS-395), the words it showed right before the click, and whether
// the application's form and submit button are both gone.
export type ShownPage = {
  html: string;
  visibleText: string;
  wordsBefore: string;
  formGone: boolean;
  // Ashby only: a visible invalid control remained after the press. No employer text is kept.
  visibleInvalid?: boolean;
  workdaySubmitted?: boolean;
};

// One approved value for one field, found by its locator. A choice field's value is picked by the
// option index Paul approved, never by matching text.
export type GenericFill = {
  locator: string;
  kind: (typeof GENERIC_FIELD_KINDS)[number];
  value: string;
  optionIndex: number | null;
  // Every box to tick in a group of several (NS-498); optionIndex is then null.
  optionIndexes?: readonly number[];
};
// The resume, uploaded to the file field the approved map names.
export type GenericUpload = { locator: string; fileName: string; bytes: Uint8Array };

// One browser session for one submission, bound to the apply URL's host alone.
export interface GenericFormDriver {
  open(url: string): Promise<GenericPageState>;
  // Types the values, attaches the files, presses the one submit button, and returns the page
  // that follows. It reads the form again first and refuses if it changed (NS-256's rule).
  fillAndSubmit(
    fills: readonly GenericFill[],
    uploads: readonly GenericUpload[],
    beforeClick?: () => Promise<void>,
  ): Promise<GenericPageState>;
  // Ends the session and aborts any step still running.
  close(): Promise<void>;
  // The page as it looks now, a viewport PNG, for the record of a submission that stopped
  // (NS-358). Null once closed, before anything opened, or when the browser can't take one: it
  // never acts on the page, and it stops the driver first: no new action starts after it, as
  // after close. An action already under way runs on, so the gateway takes none after a timeout.
  // Call it only when the submission is ending. Optional, so a driver without it records the steps only.
  screenshot?(): Promise<Uint8Array | null>;
  // Why the last `open` answered another page, when its reader named a reason (NS-461): one of
  // the readers' fixed problem codes, else null. Only ever a code, never the page's text or URL,
  // and kept apart from the page state so the states the gateway compares stay as they were.
  // Optional, so a driver without it just gives no reason.
  pageProblem?(): Promise<string | null>;
  // What the job site answered the last press, as one fixed code (NS-562, ADR-0094), else null.
  // Kept apart from the page state and the verdict (ADR-0088): only the page shows it, and nothing
  // decides on it. Optional, so a driver without it gives no answer.
  siteAnswer?(): Promise<SiteAnswer | null>;
  // The account steps' view of the same session (NS-322 slice 3d-2b): loads the apply URL through
  // the same checks as `open` and answers the site's account pages. Only for a Workday apply URL
  // whose tenant is `tenantKey` (the Gate already holds the tenant to the apply host); anything
  // else is a DriverError. Optional, so a driver without it can't run account steps (the gateway
  // then hands off as `account`).
  accountSite?(input: { applyUrl: string; tenantKey: string }): Promise<AccountSite>;
  // Oracle Recruiting Cloud's view of the same session (NS-391 slice 3d): loads the apply URL
  // through the same checks as `open` and answers the site's email, code and section views. Only
  // for an Oracle apply URL whose tenant is `tenantKey`; anything else is a DriverError. Optional,
  // so a driver without it can't drive an Oracle package (the gateway hands off).
  oracleSite?(input: {
    applyUrl: string;
    tenantKey: string;
  }): Promise<OracleSignInSite & OracleSectionSite>;
}
