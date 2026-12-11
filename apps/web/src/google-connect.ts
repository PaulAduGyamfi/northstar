import { z } from "zod";
import { dayLabel } from "./feed-cards";

// Settings → "Gmail and Calendar" (NS-320 slice 2, ADR-0040): the API's answer and every line the
// page shows, in plain words. The API and packages/gateways decide everything; nothing here does.

export const GoogleBody = z.object({
  canConnect: z.boolean(),
  status: z.enum(["not_connected", "connected", "broken"]),
  connectedAt: z.string().nullable(),
  // The write card only (NS-428): approved replies and prep plans waiting to be written; null
  // when the API couldn't count them, absent for the read card.
  waiting: z
    .object({ replies: z.number().int().min(0), plans: z.number().int().min(0) })
    .nullable()
    .optional(),
});
export type GoogleState = z.infer<typeof GoogleBody>;

// What the page says about where things stand, and its one main button.
export function googleView(
  s: GoogleState,
  now: Date,
): { lines: string[]; button: string | null; canDisconnect: boolean } {
  if (s.status === "connected") {
    const day = s.connectedAt === null ? null : dayLabel(s.connectedAt, now);
    return {
      lines: [
        day === null ? "Gmail and Calendar are connected." : `Connected ${connectedOn(day)}.`,
        "Northstar can only read them. It can't send, delete or change anything.",
      ],
      button: null,
      canDisconnect: true,
    };
  }
  if (s.status === "broken") {
    return {
      lines: [
        "Google stopped letting Northstar read Gmail and Calendar.",
        "Connect them again to keep your inbox up to date.",
      ],
      button: s.canConnect ? "Reconnect Gmail and Calendar" : null,
      canDisconnect: true,
    };
  }
  return {
    lines: [
      "Connect once, and Northstar can read job email and interview invites by itself.",
      "It can only read. It can't send, delete or change anything.",
    ],
    button: s.canConnect ? "Connect Gmail and Calendar" : null,
    canDisconnect: false,
  };
}

// "Today" and "Yesterday" read on their own; any other day reads after "on".
function connectedOn(day: string): string {
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : `on ${day}`;
}

// While the reads client or the vault key isn't set up: what to do, for Paul's own machine.
export const NOT_SET_UP_LINES = [
  "This isn't set up yet.",
  "Add a second Google sign-in app to your settings file, then restart Northstar.",
];

// What Google's answer means, from the result code the API sends back with the browser. An
// unknown code shows nothing.
const RESULTS: Record<string, { line: string; ok: boolean }> = {
  connected: { line: "Connected. Northstar can now read Gmail and Calendar.", ok: true },
  declined: { line: "You didn't allow it at Google, so nothing changed.", ok: false },
  expired: { line: "That sign-in ran out. Press Connect to start again.", ok: false },
  wrong_scopes: {
    line: "Google gave more or less access than asked. Nothing was kept. Try again.",
    ok: false,
  },
  try_again: { line: "Google didn't finish the sign-in. Nothing was kept. Try again.", ok: false },
  unavailable: { line: "Google didn't answer. Nothing was kept. Try again soon.", ok: false },
  not_set_up: { line: "This isn't set up yet, so nothing was kept.", ok: false },
  check_setup: {
    line: "Google turned down Northstar's sign-in app. Check its settings, then try again.",
    ok: false,
  },
  failed: { line: "Northstar couldn't save it. Nothing was kept. Try again.", ok: false },
};

export function resultLine(code: string | undefined): { line: string; ok: boolean } | null {
  return code !== undefined && Object.hasOwn(RESULTS, code) ? (RESULTS[code] ?? null) : null;
}

// What the page says after Disconnect, from the API's status and answer.
export function disconnectWords(status: number, result: unknown): string {
  if (status === 200 && result === "disconnected") {
    return "Disconnected. Google was told, and Northstar's copy is gone.";
  }
  if (status === 200 && result === "revoke_failed") {
    return "Northstar's copy is gone, but Google didn't confirm. Remove Northstar in your Google account.";
  }
  if (status === 200 && result === "not_connected") return "Nothing was connected.";
  if (status === 401) return "Sign in again, then try once more.";
  if (status === 503) return "This isn't set up yet, so nothing changed.";
  return "Nothing changed. Try again in a moment.";
}

// What the page says when Connect can't start.
export function connectWords(status: number): string {
  if (status === 401) return "Sign in again, then try once more.";
  if (status === 409) {
    return "Your old sign-in is gone here, but Google didn't confirm. Remove Northstar in your Google account, then connect again.";
  }
  if (status === 503) return "This isn't set up yet, so nothing changed.";
  return "Couldn't start. Try again in a moment.";
}

// The second card (NS-415 slice 2, ADR-0052): letting Northstar put replies Paul approved into his
// Gmail drafts and prep time he approved on its own calendar. Its own sign-in, apart from reading.
// It never sends: the words say so wherever they say what it does.
export const WRITE_CONNECT_BUTTON = "Let Northstar add approved drafts and prep time";

export function writeView(
  s: GoogleState,
  now: Date,
): { lines: string[]; button: string | null; canDisconnect: boolean } {
  if (s.status === "connected") {
    const day = s.connectedAt === null ? null : dayLabel(s.connectedAt, now);
    return {
      lines: [
        day === null ? "Drafts and prep time are allowed." : `Allowed ${connectedOn(day)}.`,
        "Replies you approve go to your Gmail drafts. You send each one yourself.",
        "Prep time you approve goes on Northstar's own calendar.",
      ],
      button: null,
      canDisconnect: true,
    };
  }
  if (s.status === "broken") {
    return {
      lines: [
        "Google stopped letting Northstar add drafts and prep time.",
        "Allow it again to keep them coming.",
        ...waitingLines(s.waiting),
      ],
      button: s.canConnect ? "Allow it again" : null,
      canDisconnect: true,
    };
  }
  return {
    lines: [
      "Allow it, and Northstar will put replies you approve in your Gmail drafts.",
      "Prep time you approve will go on its own calendar.",
      "It never sends an email. You send each draft yourself.",
      ...waitingLines(s.waiting),
    ],
    button: s.canConnect ? WRITE_CONNECT_BUTTON : null,
    canDisconnect: false,
  };
}

// What waits for this card while nothing can write it (NS-428): Paul approved these, and they go
// nowhere until he allows drafts and prep time. Nothing when none wait or the count failed.
export function waitingLines(
  waiting: { replies: number; plans: number } | null | undefined,
): string[] {
  if (!waiting) return [];
  const parts = [
    waiting.replies === 1 ? "1 reply" : waiting.replies > 1 ? `${waiting.replies} replies` : null,
    waiting.plans === 1 ? "1 prep plan" : waiting.plans > 1 ? `${waiting.plans} prep plans` : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return [];
  const wait = waiting.replies + waiting.plans === 1 ? "It waits" : "They wait";
  return [`You approved ${parts.join(" and ")}. ${wait} here until you allow this.`];
}

// While the writes client or the vault key isn't set up.
export const WRITE_NOT_SET_UP_LINES = [
  "This isn't set up yet.",
  "Add a third Google sign-in app to your settings file, then restart Northstar.",
];

// Google's answer for the second card: the same codes, with its own words where the first card's
// would name its own button.
export function writeResultLine(code: string | undefined): { line: string; ok: boolean } | null {
  if (code === "connected") {
    return { line: "Allowed. Northstar can now add approved drafts and prep time.", ok: true };
  }
  if (code === "expired") {
    return { line: "That sign-in ran out. Press the button to start again.", ok: false };
  }
  return resultLine(code);
}

// What the second card says after Disconnect.
export function writeDisconnectWords(status: number, result: unknown): string {
  if (status === 200 && result === "not_connected") return "Nothing was allowed.";
  return disconnectWords(status, result);
}
