// NS-569: after the press on a hosted Lever form, whether Lever's invisible check answered.
// Lever's page script puts the check's answer in one hidden field before it clicks the hidden
// submit (read from its public page script, 2026-12-19). Only whether that field holds anything
// leaves the page: never the answer itself.

// Runs in the page, self-contained. True when the field holds an answer, false when it is empty,
// null when the page has no such field. `doc` is the tests' stand-in document; the page passes none.
export function leverCheckAnswered(_arg: null, doc?: unknown): boolean | null {
  type Doc = { getElementById?: (id: string) => { value?: unknown } | null };
  const d = (doc ?? (globalThis as unknown as { document: Doc }).document) as Doc;
  if (typeof d.getElementById !== "function") return null;
  const field = d.getElementById("hcaptchaResponseInput");
  if (!field || typeof field.value !== "string") return null;
  return field.value !== "";
}

// The page's answer checked by plain code: anything but a boolean is "unread".
export function checkAnswered(read: unknown): boolean | "unread" {
  return typeof read === "boolean" ? read : "unread";
}

// NS-575: which document the page shows, to tell after a send whether the site answered with a new
// page. Runs in the page, self-contained: when the document's load began (the browser's own clock)
// and the HTTP status it was served with. Null where the browser can't say (and in the tests'
// stand-in document, which has no such clock). A page script can forge both, so they are only
// ever fixed values for a person to read, never trusted.
export function leverDocument(_arg: null, doc?: unknown): { began: number; status: number } | null {
  if (doc !== undefined) return null;
  type Perf = {
    timeOrigin?: unknown;
    getEntriesByType?: (type: string) => { responseStatus?: unknown }[];
  };
  const perf = (globalThis as unknown as { performance?: Perf }).performance;
  if (!perf || typeof perf.timeOrigin !== "number") return null;
  const entry = perf.getEntriesByType?.("navigation")[0];
  const status = typeof entry?.responseStatus === "number" ? entry.responseStatus : 0;
  return { began: perf.timeOrigin, status };
}

// The page's answer checked by plain code: a finite time and a status from 100 to 599, else null.
export function documentOf(read: unknown): { began: number; status: number | null } | null {
  if (typeof read !== "object" || read === null) return null;
  const { began, status } = read as { began?: unknown; status?: unknown };
  if (typeof began !== "number" || !Number.isFinite(began)) return null;
  const known =
    typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599;
  return { began, status: known ? (status as number) : null };
}

// How the site answered a form that was sent, from where the page ended and which document it
// shows: fixed words only.
export type SendAnswer = {
  endedOn: "form" | "receipt" | "other";
  answer: "new_page" | "same_page" | "waiting" | "unread";
  status: number | null;
};
export function sendAnswer(
  endedOn: SendAnswer["endedOn"],
  before: ReturnType<typeof documentOf>,
  // "waiting": the page didn't answer the read in time, as one still loading the site's answer.
  now: ReturnType<typeof documentOf> | "waiting",
): SendAnswer {
  if (now === "waiting") return { endedOn, answer: "waiting", status: null };
  if (before === null || now === null) return { endedOn, answer: "unread", status: null };
  const fresh = now.began !== before.began;
  return { endedOn, answer: fresh ? "new_page" : "same_page", status: fresh ? now.status : null };
}
