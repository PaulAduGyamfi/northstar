// What the Apply Gateway needs from a browser (NS-120). The real driver is Playwright's
// (`browser/driver.ts`, NS-142, ADR-0028), run in its own worker pool (ADR-0007); tests use a
// fake. A driver only reports what it sees:
// it never solves a CAPTCHA, signs in or creates an account (ADR-0003).

// One form field as the page shows it. `name` is the form's own field name.
export type FormField = {
  name: string;
  type:
    | "text"
    | "email"
    | "tel"
    | "textarea"
    | "select"
    | "radio"
    | "checkbox"
    | "file"
    | "hidden"
    // A react-select style dropdown (NS-316): typed into, then one exact option picked. Its
    // options show only once it is opened, so the form reports none.
    | "combobox";
  required: boolean;
  // Found by its id, for a control with no name (NS-316: Greenhouse's current board). `name` then
  // holds the id. Absent means found by name.
  by?: "id";
  // The allowed values of a select, radio or checkbox group.
  options?: readonly string[];
};

export type Challenge = "captcha" | "login" | "mfa" | "account";

export type PageState =
  // An application form, and the URL it is on after any redirects.
  | { kind: "form"; url: string; fields: readonly FormField[] }
  // Something only Paul's hands may get past.
  | { kind: "challenge"; challenge: Challenge }
  // Any other page, captured as proof material. `visibleText` is what the browser showed
  // (`innerText`, NS-395): the confirmation markers read it, never the HTML.
  | {
      kind: "page";
      url: string;
      html: string;
      visibleText: string;
      screenshotPng: Uint8Array;
      // After a press only (NS-596): the words the browser showed right before the click, and
      // whether the application form and its submit button are gone now. Greenhouse's strict
      // confirmation needs both; a page with no reading around a click is never one.
      shown?: { wordsBefore: string; formGone: boolean };
    };

export type Fill = { field: string; value: string | readonly string[]; selectionId?: string };
export type Upload = { field: string; fileName: string; bytes: Uint8Array };

// Waits for the code a site emailed after the press and hands it over held: only the step that
// types it calls `reveal`. Null when no usable code came.
export type EmailCode = () => Promise<{ reveal(): string } | null>;

// One browser session for one submission. The gateway puts its own time limits around open and
// fillAndSubmit; a real driver should also refuse to navigate off the adapter's hosts.
export interface FormDriver {
  open(url: string): Promise<PageState>;
  // Types the values, attaches the files, runs beforeClick if supplied, then presses submit.
  // `emailCode` (Greenhouse's emailed security code, `browser/greenhouse-code.ts`): asked only when
  // the page answers the press with that step; its code is typed and the same submit pressed once
  // more. Null, or no port, leaves the page as it is.
  fillAndSubmit(
    fills: readonly Fill[],
    uploads: readonly Upload[],
    beforeClick?: () => Promise<void>,
    emailCode?: EmailCode,
  ): Promise<PageState>;
  // Ends the session and aborts any step still running: after a time limit the gateway calls
  // close, and a timed-out submit must not press the button later.
  close(): Promise<void>;
  // The page as it looks now, a viewport PNG, for the record of a submission that stopped
  // (NS-358). Null once closed, before anything opened, or when the browser can't take one: it
  // never acts on the page, and it stops the driver first: no new action starts after it, as
  // after close. An action already under way runs on, so the gateway takes none after a timeout.
  // Call it only when the submission is ending. Optional, so a driver without it records the steps only.
  screenshot?(): Promise<Uint8Array | null>;
}
