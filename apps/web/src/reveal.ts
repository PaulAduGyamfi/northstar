import { z } from "zod";
import { apiFetch, isTimeout } from "./client-fetch";
import { authenticationJson, type Credentials, type RequestJson, requestOptions } from "./passkey";
import { REACH_FAILED } from "./plain-words";

// Revealing one of Paul's vault passwords on Settings → Accounts (NS-246 slice 1, CRD-002,
// ADR-0024). The API does the checking: a session, a fresh passkey assertion bound to this tenant,
// the `vault` switch and a rate limit (NS-230, NS-245). This side only asks for the challenge,
// runs the browser's passkey prompt and posts the answer. It takes the credentials container and
// fetch as arguments so tests need no browser. The password comes back to the caller and nowhere
// else: never storage, a cookie, the URL or a log.

// How long a revealed password stays on screen.
export const MASK_AFTER_MS = 30_000;

export type RevealOutcome = { ok: true; password: string } | { ok: false; message: string };

// Names no setting (NS-304): the page is open at an address other than Northstar's own.
const WRONG_ADDRESS =
  "Open Northstar from its usual link, http://northstar.localhost:3100, and try again.";
const TOO_MANY = "Too many tries. Wait a minute, then try again.";
// The options step needs only the session.
const OPTIONS_MESSAGES: Record<number, string> = {
  401: "You've been signed out. Sign in again, then reveal.",
  403: WRONG_ADDRESS,
  429: TOO_MANY,
};
// The reveal step checks the passkey, the vault switch and that a password is saved.
const REVEAL_MESSAGES: Record<number, string> = {
  // The session check answers 401 first, so a session that expired between the two calls looks
  // the same as a refused passkey.
  401: "That passkey wasn't accepted, or you've been signed out. Try again.",
  403: WRONG_ADDRESS,
  404: "No password is saved for this account.",
  429: TOO_MANY,
  503: "Saved passwords are paused. Resume them on the Status page, then try again.",
};
const UNREADABLE = "The answer couldn't be read. Try again.";
// Like TIMED_OUT_MESSAGE (web.md): it may have gone through, and been logged.
export const TIMED_OUT_REVEAL =
  "No answer in time. It may have been revealed and logged anyway; try again.";

// The options body, checked before the browser sees it (the challenge as base64url).
const OptionsBody = z.object({
  options: z.looseObject({ challenge: z.string().regex(/^[A-Za-z0-9_-]+$/) }),
});
const RevealedBody = z.object({ password: z.string().min(1) });

const post = (path: string, body: unknown, fetchFn: typeof fetch) =>
  apiFetch(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    fetchFn,
  );

// The browser's own errors in plain words. A timed-out reveal may still have been recorded (the
// API logs each vault access and uses its one-time approval), so its message says so.
function errorMessage(error: unknown): string {
  if (isTimeout(error)) return TIMED_OUT_REVEAL;
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return "No passkey was used: the request was cancelled or timed out.";
    }
    if (error.name === "SecurityError") return WRONG_ADDRESS;
    return "Something went wrong with the passkey. Try again.";
  }
  return REACH_FAILED;
}

export async function revealPassword(
  tenantKey: string,
  credentials: Credentials,
  fetchFn: typeof fetch = fetch,
): Promise<RevealOutcome> {
  try {
    const optionsRes = await post("/api/vault/reveal/options", { tenantKey }, fetchFn);
    if (!optionsRes.ok) {
      return {
        ok: false,
        message: OPTIONS_MESSAGES[optionsRes.status] ?? "Couldn't start the reveal.",
      };
    }
    const body = OptionsBody.safeParse(await optionsRes.json());
    if (!body.success) return { ok: false, message: "Couldn't start the reveal." };
    // Checked above for the challenge; the rest is the browser's to judge.
    const options = body.data.options as unknown as RequestJson;
    const credential = await credentials.get({ publicKey: requestOptions(options) });
    if (!credential) return { ok: false, message: "No passkey was used." };
    const response = authenticationJson(credential as PublicKeyCredential);
    const revealed = await post("/api/vault/reveal", { tenantKey, response }, fetchFn);
    if (!revealed.ok) {
      return { ok: false, message: REVEAL_MESSAGES[revealed.status] ?? "Couldn't reveal it." };
    }
    const parsed = RevealedBody.safeParse(await revealed.json());
    return parsed.success
      ? { ok: true, password: parsed.data.password }
      : { ok: false, message: UNREADABLE };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

// Clears a shown password after MASK_AFTER_MS. The returned stop clears it at once and cancels
// the timer (Hide, or leaving the page), and `clear` runs at most once either way.
export function startMaskTimer(clear: () => void, ms: number = MASK_AFTER_MS): () => void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    clear();
  };
  const timer = setTimeout(once, ms);
  return () => {
    clearTimeout(timer);
    once();
  };
}
