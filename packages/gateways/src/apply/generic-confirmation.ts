import { ASHBY_HOST, genericHost } from "@northstar/domain";
import { shownText } from "./adapters/adapter.js";
import type { GenericPageState } from "./generic-driver.js";

// A generic site's receipt is trusted only when it appears after the press, on a new path on
// the approved host, after the application form disappears. Ashby has its own in-place rule.
const RECEIPT =
  /\b(?:thank you for applying|thanks for applying|we (?:have )?received your application|your application (?:was|has been) (?:successfully )?(?:received|submitted))\b/;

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
  if (before.pathname === now.pathname) return false;
  const visible = shownText(after.shown.visibleText);
  return RECEIPT.test(visible) && !RECEIPT.test(shownText(after.shown.wordsBefore));
}
