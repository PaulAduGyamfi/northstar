import { z } from "zod";
import { CHECK_AFTER_SEND, MAY_HAVE_GONE } from "./handoffs";

// "What the browser saw" on an application's page (NS-358, APPLY-006): when Northstar's try at
// sending stopped, the steps it got through and a picture of the last page, from the API's
// GET /applications/diagnostic. Codes come back as codes and are put in words here; an unknown
// one is left out, never shown raw.

export const BrowserSawBody = z.object({
  reason: z.string(),
  steps: z.array(z.object({ step: z.string(), outcome: z.string() })),
  capturedAt: z.string(),
  screenshotBase64: z.string().nullable(),
  // Whether submit was pressed, or may have been. Missing (an older server) reads as pressed.
  pressed: z.boolean().optional(),
});
export type BrowserSawBody = z.infer<typeof BrowserSawBody>;

// Each step's words when it finished, and when it ended any other way. `fill` only matches the
// answers to the form; the typing and the press happen in `submit`, so a stop there never
// claims send was pressed.
const STEPS: Record<string, { done: string; stopped: string }> = {
  open: { done: "Opened the form", stopped: "Tried to open the form" },
  fill: { done: "Matched your answers to the form", stopped: "Tried to match your answers" },
  submit: { done: "Typed your answers and pressed send", stopped: "Was typing or sending" },
  close: { done: "Closed the browser", stopped: "Tried to close the browser" },
};

const OUTCOMES: Record<string, string> = {
  done: "",
  challenge: ", but the site asked for a check only you can pass",
  changed: ", but the form was not the one you said yes to",
  timed_out: ", but the site took too long",
  failed: ", but the browser stopped",
};

// One sentence per step, in order. A step or outcome this page doesn't know is left out. A stop
// for unanswered questions is said as that, never as a changed form.
export function stepLines(reason: string, steps: BrowserSawBody["steps"]): string[] {
  return steps.flatMap((s) => {
    if (s.step === "submit" && reason === "no_confirmation") {
      if (s.outcome === "validation_failed")
        return [
          "The site marked an answer invalid after send. If you see a picture, look for the marked field. Check the site or your email before sending again.",
        ];
      if (s.outcome === "unconfirmed")
        return [
          "Northstar pressed send, but the site showed no clear receipt. Check the site or your email before sending again.",
        ];
    }
    const words = Object.hasOwn(STEPS, s.step) ? STEPS[s.step] : undefined;
    if (words === undefined || !Object.hasOwn(OUTCOMES, s.outcome)) return [];
    if (s.outcome === "done") return [`${words.done}.`];
    const why =
      reason === "unmapped_required" && s.outcome === "changed"
        ? ", but the form asked questions you haven't answered yet"
        : OUTCOMES[s.outcome];
    return [`${words.stopped}${why}.`];
  });
}

// The first line: whether it may have gone out. Never say it didn't when it might have, or Paul
// could send it twice: only a stop with no press recorded (`pressed: false`, NS-389's row, written
// before the click) says it never pressed send, the same rule as the "Finish it yourself" card.
export function leadLine(reason: string, pressed?: boolean): string {
  if (pressed === true && (reason === "captcha" || reason === "mfa")) return CHECK_AFTER_SEND;
  if (!MAY_HAVE_GONE.includes(reason)) {
    return "Northstar stopped before this went out. Here is how far it got.";
  }
  return pressed === false
    ? "Northstar never pressed send, so this did not go out. Here is how far it got."
    : "It may have gone out. Check the site or your email before you send it again.";
}

export const BROWSER_SAW_WORDS = {
  title: "What the browser saw",
  show: "See what the browser saw",
  picture: "The last page the browser showed",
  noPicture: "Northstar couldn't keep a picture of the page this time.",
  private: "The picture may show your details. It stays on this computer.",
  nothing: "Northstar kept nothing from this try.",
  unreadable: "This couldn't be read. Try again.",
} as const;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

// The picture's bytes when they decode and start like a PNG, else null: the page shows nothing
// it can't be sure is a picture.
export function pngBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  let text: string;
  try {
    text = atob(base64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b) ? bytes : null;
}
