import { ASHBY_HOST } from "@northstar/domain";
import { shownText } from "./adapters/adapter.js";
import type { GenericPageState } from "./generic-driver.js";

// Ashby's confirmation (NS-401 slice 3, from the page Paul sent on 2026-12-10): after the press,
// the posting's own Application tab shows a green "Success" box saying "Your application was
// successfully submitted. We'll contact you if there are next steps." The page stays on Ashby's
// host. A marker needs more than words (NS-387): a job description can quote them. So all of
// these must hold together, or the run hands off to Paul as before:
// - the page is still the approved application page (its exact path on Ashby's host, https);
// - the application's form and its submit button are gone, so this is no form still waiting;
// - the browser shows the words (`innerText`, NS-395; never the HTML), and didn't before the
//   click: an employer's own text on the Application tab (a question quoting them) never counts.
// A page that ends anywhere else (another path, a redirect) is a handoff, never a guess.

export const ASHBY_CONFIRMATION_WORDS = "your application was successfully submitted";

export function isAshbyConfirmation(applyUrl: string, after: GenericPageState): boolean {
  if (after.kind !== "page" || after.shown === undefined) return false;
  const approved = urlOf(applyUrl);
  const now = urlOf(after.url);
  if (approved === null || now === null) return false;
  const onAshby = (u: URL) =>
    u.protocol === "https:" &&
    u.hostname === ASHBY_HOST &&
    u.port === "" &&
    u.username === "" &&
    u.password === "";
  return (
    onAshby(approved) &&
    onAshby(now) &&
    now.pathname === approved.pathname &&
    after.shown.formGone &&
    shownText(after.shown.visibleText).includes(ASHBY_CONFIRMATION_WORDS) &&
    !shownText(after.shown.wordsBefore).includes(ASHBY_CONFIRMATION_WORDS)
  );
}

const urlOf = (text: string): URL | null => {
  try {
    return new URL(text);
  } catch {
    return null;
  }
};
