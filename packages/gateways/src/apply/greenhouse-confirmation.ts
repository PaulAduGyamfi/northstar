import { usesGreenhouseEmbed } from "@northstar/domain";
import { shownText } from "./adapters/adapter.js";
import { greenhouse } from "./adapters/greenhouse.js";
import type { PageState } from "./driver.js";

// Greenhouse's strict confirmation (NS-596), built like Ashby's (`isAshbyConfirmation`): the one
// `dom` signal the NS-549 verdict takes for a Greenhouse send. A marker needs more than words
// (NS-387): a job description or a form shown again can carry them. So all of these must hold
// together, or the run hands off to Paul:
// - both addresses are https on Greenhouse's own hosts, with no port or credentials;
// - the page after the click is the approved posting's own confirmation: its board and posting id,
//   in the hosted shape (`/<board>/jobs/<id>/confirmation`) or, for a board Greenhouse embeds on
//   the employer's site (`usesGreenhouseEmbed`), the embed's own confirmation address for it;
// - the application form and its submit button are gone after the click;
// - the browser shows the words (`innerText`, NS-395; never the HTML), and didn't before the click.
// The path shapes and words are hand-written (#794 item 8): Greenhouse's real page is unrecorded.
// Going live waits for Paul's recording (the go-live steps in this ticket's ADR); a real page that
// misses ends as a handoff, never a false "submitted".

export const GREENHOUSE_CONFIRMATION_WORDS = "thank you for applying";

// The embed's application host (`greenhouse-embed.ts` builds the same address).
const EMBED_HOST = "job-boards.greenhouse.io";

export function isGreenhouseConfirmation(applyUrl: string, after: PageState): boolean {
  if (after.kind !== "page" || after.shown === undefined) return false;
  const approved = greenhouseUrl(applyUrl);
  const now = greenhouseUrl(after.url);
  if (approved === null || now === null) return false;
  const job = /^\/([a-z0-9_-]+)\/jobs\/(\d{1,20})\/?$/.exec(approved.pathname);
  const board = job?.[1];
  const postingId = job?.[2];
  if (board === undefined || postingId === undefined) return false;
  return (
    isOwnConfirmation(now, board, postingId) &&
    after.shown.formGone &&
    shownText(after.visibleText).includes(GREENHOUSE_CONFIRMATION_WORDS) &&
    !shownText(after.shown.wordsBefore).includes(GREENHOUSE_CONFIRMATION_WORDS)
  );
}

// This posting's confirmation and no other: another board's, another posting's, or any page that
// only ends in `/confirmation` is not it.
function isOwnConfirmation(now: URL, board: string, postingId: string): boolean {
  if (usesGreenhouseEmbed(board)) {
    const params = new URLSearchParams({ for: board, token: postingId });
    return (
      now.hostname === EMBED_HOST &&
      now.pathname === "/embed/job_app/confirmation" &&
      now.search === `?${params}`
    );
  }
  return now.pathname === `/${board}/jobs/${postingId}/confirmation` && now.search === "";
}

// An https address on one of Greenhouse's own hosts, with no port or credentials; else null.
function greenhouseUrl(text: string): URL | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const ok =
    url.protocol === "https:" &&
    greenhouse.hosts.includes(url.hostname) &&
    url.port === "" &&
    url.username === "" &&
    url.password === "";
  return ok ? url : null;
}
