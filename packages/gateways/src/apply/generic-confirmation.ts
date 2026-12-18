import {
  ASHBY_HOST,
  genericHost,
  hostedFormHost,
  hostedReceiptPath,
  sameWorkdayJob,
  workdayApplication,
} from "@northstar/domain";
import { shownText } from "./adapters/adapter.js";
import type { GenericPageState } from "./generic-driver.js";

// A generic site's receipt is trusted only when it appears after the press, on a new path on
// the approved host, after the application form disappears. Ashby has its own in-place rule.
const RECEIPT =
  /\b(?:thank you for applying|thanks for applying|we (?:have )?received your application|your application (?:was|has been) (?:successfully )?(?:received|submitted))\b/;

// Lever's receipt page says only "Application submitted!" (NS-521, read from its public receipt
// pages on 2026-12-18). Anyone can open that page, so the words count only on Lever's host, where
// the driver shows a page to this check only after the form's one POST went out. The POST going
// out doesn't prove Lever took it; landing on this posting's receipt page after it does that part.
const LEVER_HOST = "jobs.lever.co";
const LEVER_RECEIPT = /\bapplication submitted!/;

export function hasApplicationReceipt(text: string): boolean {
  return RECEIPT.test(shownText(text));
}

// The receipt's own words on `host`, and nothing else the page says; null when it has none.
export function receiptWords(host: string, text: string): string | null {
  const words = shownText(text);
  const found = RECEIPT.exec(words) ?? (host === LEVER_HOST ? LEVER_RECEIPT.exec(words) : null);
  return found?.[0] ?? null;
}

export function isGenericConfirmation(applyUrl: string, after: GenericPageState): boolean {
  if (after.kind !== "page" || after.shown === undefined || !after.shown.formGone) return false;
  const host = genericHost(applyUrl);
  if (host === null || host === ASHBY_HOST || genericHost(after.url) !== host) return false;
  let before: URL;
  let now: URL;
  try {
    before = new URL(applyUrl);
    now = new URL(after.url);
  } catch {
    return false;
  }
  if (hostedFormHost(host)) {
    if (!hostedReceiptPath(applyUrl, after.url)) return false;
    if (
      /\b(?:failed|error|incomplete|not submitted|not received|could not|please (?:finish|complete|retry|try again))\b/.test(
        shownText(after.shown.visibleText),
      )
    )
      return false;
  }
  if (workdayApplication(applyUrl)) {
    if (!after.shown.workdaySubmitted || !sameWorkdayJob(applyUrl, after.url)) return false;
  } else if (before.pathname === now.pathname) return false;
  const receipt = (text: string): boolean => receiptWords(host, text) !== null;
  return receipt(after.shown.visibleText) && !receipt(after.shown.wordsBefore);
}
