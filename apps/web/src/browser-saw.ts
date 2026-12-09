import { z } from "zod";

// "What the browser saw" on an application's page (NS-358, APPLY-006): when Northstar's try at
// sending stopped, the steps it got through and a picture of the last page, from the API's
// GET /applications/diagnostic. Codes come back as codes and are put in words here; an unknown
// one is left out, never shown raw.

export const BrowserSawBody = z.object({
  reason: z.string(),
  steps: z.array(z.object({ step: z.string(), outcome: z.string() })),
  capturedAt: z.string(),
  screenshotBase64: z.string().nullable(),
});
export type BrowserSawBody = z.infer<typeof BrowserSawBody>;

const STEPS: Record<string, string> = {
  open: "Opened the form",
  fill: "Filled in your answers",
  submit: "Pressed send",
  close: "Closed the browser",
};

const OUTCOMES: Record<string, string> = {
  done: "",
  challenge: ", but the site asked for a check only you can pass",
  changed: ", but the form was not the one you said yes to",
  timed_out: ", but the site took too long",
  failed: ", but the browser stopped",
};

// One sentence per step, in order. A step or outcome this page doesn't know is left out.
export function stepLines(steps: BrowserSawBody["steps"]): string[] {
  return steps.flatMap((s) => {
    const step = Object.hasOwn(STEPS, s.step) ? STEPS[s.step] : undefined;
    const outcome = Object.hasOwn(OUTCOMES, s.outcome) ? OUTCOMES[s.outcome] : undefined;
    return step === undefined || outcome === undefined ? [] : [`${step}${outcome}.`];
  });
}

export const BROWSER_SAW_WORDS = {
  title: "What the browser saw",
  show: "See what the browser saw",
  hide: "Hide it",
  lead: "Northstar stopped before this went out. Here is how far it got.",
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
