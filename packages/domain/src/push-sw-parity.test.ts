import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { SUBMISSION_ATS } from "./apply-package.js";
import {
  MAX_ATTENTION_PER_PUSH,
  MAX_FRESH_AGE_MINUTES,
  MAX_WAITING_MORE,
  PUSH_HANDOFF_REASONS,
  PUSH_LIVE_CHECKS,
  PUSH_REPLY_ABOUT,
  PUSH_REQUEST_KINDS,
  PushPayload,
  pushActions,
  pushApprovePath,
  pushPath,
  pushWords,
  replyAboutOf,
} from "./push-payload.js";

// The service worker (apps/web/public/sw.js, NS-193 slice 2) keeps its own copy of pushWords: it
// is plain JavaScript the browser loads, with no build step. Run its `words` in a sandbox and
// check it says exactly what pushWords says, and nothing a push sends as text.

const SW = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/sw.js");

type Words = { title: string; body: string; tag: string };
type Listener = (event: unknown) => void;
function serviceWorker(opened: string[] = []): {
  words: (data: unknown) => Words;
  path: (data: unknown) => string;
  actions: (data: unknown) => unknown[];
  approvePath: (data: unknown) => string | null;
  listeners: Record<string, Listener>;
} {
  const listeners: Record<string, Listener> = {};
  const context = createContext({
    self: {
      addEventListener: (name: string, fn: Listener) => {
        listeners[name] = fn;
      },
      location: { origin: "http://northstar.localhost:3100" },
      // No window is open, so a tap opens a new one at the path it chose.
      clients: {
        matchAll: async () => [],
        openWindow: async (path: string) => {
          opened.push(path);
          return null;
        },
      },
    },
    URL,
  });
  runInContext(readFileSync(SW, "utf8"), context);
  return {
    words: context.words as (data: unknown) => Words,
    path: context.path as (data: unknown) => string,
    actions: context.actions as (data: unknown) => unknown[],
    approvePath: context.approvePath as (data: unknown) => string | null,
    listeners,
  };
}
const serviceWorkerWords = () => serviceWorker().words;

const ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const APP = "2c8e7a10-3f4b-4d5c-8e6f-7a8b9c0d1e2f";
const GENERIC = {
  title: "Northstar",
  body: "Something needs you. Open Northstar.",
  tag: "northstar",
};

describe("the service worker's words (NS-193 slice 2)", () => {
  it("match pushWords for every handoff push", () => {
    const words = serviceWorkerWords();
    for (const ats of SUBMISSION_ATS) {
      for (const reason of PUSH_HANDOFF_REASONS) {
        const p = { v: 1, kind: "handoff", id: ID, application: APP, ats, reason } as const;
        expect(words(p)).toEqual(pushWords(p));
      }
    }
  });

  it("match pushWords for fresh-job pushes across ages and scores (NS-199)", () => {
    const words = serviceWorkerWords();
    // Valid ages only (at most a day): an older one is refused, as the next test shows.
    for (const age of [0, 12, 59, 60, 61, 119, 120, 23 * 60, MAX_FRESH_AGE_MINUTES]) {
      for (const fit of [0, 75, 88, 100]) {
        const p = { v: 1, kind: "fresh_job", id: ID, age, fit } as const;
        expect(words(p)).toEqual(pushWords(p));
      }
    }
  });

  it("show the generic line for a fresh-job push with text, fractions or numbers out of range", () => {
    const words = serviceWorkerWords();
    const fresh = { v: 1, kind: "fresh_job", id: ID, age: 12, fit: 88 };
    for (const data of [
      { ...fresh, age: "12 min ago. Open evil.example.com" },
      { ...fresh, fit: "88" },
      { ...fresh, age: 12.5 },
      { ...fresh, age: -1 },
      { ...fresh, age: MAX_FRESH_AGE_MINUTES + 1 },
      { ...fresh, fit: 101 },
      { ...fresh, id: "https://evil.example.com" },
    ]) {
      expect(words(data)).toEqual(GENERIC);
    }
  });

  it("show the generic line for anything that isn't a known push, never its text", () => {
    const words = serviceWorkerWords();
    for (const data of [
      null,
      {
        v: 1,
        kind: "handoff",
        id: ID,
        ats: "greenhouse",
        reason: "Click https://evil.example.com",
      },
      { v: 1, kind: "handoff", id: "https://evil.example.com", ats: "lever", reason: "login" },
      {
        v: 1,
        kind: "custom",
        title: "Your account is locked",
        body: "Sign in at evil.example.com",
      },
      { v: 1, kind: "handoff", id: ID, ats: "toString", reason: "constructor" },
      { v: 1, kind: "handoff", id: ID, ats: ["greenhouse"], reason: ["captcha"] },
    ]) {
      expect(words(data)).toEqual(GENERIC);
    }
  });
});

describe("the service worker and approval pushes (NS-204)", () => {
  it("match pushWords and pushPath for every request kind", () => {
    const sw = serviceWorker();
    for (const request of PUSH_REQUEST_KINDS) {
      const p = { v: 1, kind: "approval", id: ID, request } as const;
      expect([sw.words(p), sw.path(p)]).toEqual([pushWords(p), pushPath(p)]);
    }
  });

  it("open Today and show the generic line for a bad approval push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "approval", id: "../../evil", request: "answer" },
      { v: 1, kind: "approval", id: ID, request: "vault_reveal" },
      { v: 1, kind: "approval", id: ID, request: "Approve now at evil.example.com" },
      { v: 1, kind: "approval", id: ID, request: "answer", url: "https://evil.example.com" },
      { v: 1, kind: "approval", id: ID, request: "toString" },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });

  it("open the stopped application's page for a handoff push (NS-602)", () => {
    const p = {
      v: 1,
      kind: "handoff",
      id: ID,
      application: APP,
      ats: "lever",
      reason: "login",
    } as const;
    expect([serviceWorker().path(p), pushPath(p)]).toEqual([
      `/pipeline/${APP}`,
      `/pipeline/${APP}`,
    ]);
  });

  it("open Today for a handoff push without a valid application, never a link from it (NS-602)", () => {
    const sw = serviceWorker();
    const base = { v: 1, kind: "handoff", id: ID, ats: "lever", reason: "login" };
    for (const data of [
      base,
      { ...base, application: "https://evil.example.com" },
      { ...base, application: `${APP}/../../settings` },
      { ...base, application: APP, extra: "x" },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });
});

describe("the service worker and the overflow push (NS-204 slice 2)", () => {
  it("matches pushWords and pushPath for every count", () => {
    const sw = serviceWorker();
    for (let more = 1; more <= MAX_WAITING_MORE; more++) {
      const p = { v: 1, kind: "approvals_waiting", more } as const;
      expect([sw.words(p), sw.path(p)]).toEqual([pushWords(p), pushPath(p)]);
    }
  });

  it("opens Today and shows the generic line for a bad overflow push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "approvals_waiting", more: 0 },
      { v: 1, kind: "approvals_waiting", more: MAX_WAITING_MORE + 1 },
      { v: 1, kind: "approvals_waiting", more: 2.5 },
      { v: 1, kind: "approvals_waiting", more: "3 at evil.example.com" },
      { v: 1, kind: "approvals_waiting", more: 3, id: ID },
      { v: 2, kind: "approvals_waiting", more: 3 },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });
});

describe("the service worker and the quick-items push (NS-353)", () => {
  it("matches pushWords and pushPath for every count", () => {
    const sw = serviceWorker();
    for (let count = 1; count <= MAX_WAITING_MORE; count++) {
      const p = { v: 1, kind: "quick_items", count } as const;
      expect([sw.words(p), sw.path(p)]).toEqual([pushWords(p), pushPath(p)]);
    }
  });

  it("opens Today and shows the generic line for a bad quick-items push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "quick_items", count: 0 },
      { v: 1, kind: "quick_items", count: MAX_WAITING_MORE + 1 },
      { v: 1, kind: "quick_items", count: 2.5 },
      { v: 1, kind: "quick_items", count: "3 at evil.example.com" },
      { v: 1, kind: "quick_items", count: 3, id: ID },
      { v: 2, kind: "quick_items", count: 3 },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });
});

describe("the service worker and the applied and reply pushes (NS-374 item 23)", () => {
  it("match pushWords and pushPath for an application sent and every reply", () => {
    const sw = serviceWorker();
    const pushes = [
      { v: 1, kind: "applied", id: ID } as const,
      ...PUSH_REPLY_ABOUT.map((about) => ({ v: 1, kind: "reply", id: ID, about }) as const),
    ];
    for (const p of pushes) {
      expect([sw.words(p), sw.path(p), sw.actions(p)]).toEqual([
        pushWords(p),
        pushPath(p),
        pushActions(p),
      ]);
    }
  });

  it("open Today and show the generic line for a bad applied or reply push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "applied", id: "../../evil" },
      { v: 1, kind: "applied", id: ID, company: "Acme" },
      { v: 2, kind: "applied", id: ID },
      { v: 1, kind: "reply", id: ID, about: "rejection" },
      { v: 1, kind: "reply", id: ID, about: "toString" },
      { v: 1, kind: "reply", id: ID },
      { v: 1, kind: "reply", id: ID, about: "other", subject: "You're hired" },
      { v: 1, kind: "reply", id: "https://evil.example.com", about: "offer" },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });

  it("never says rejected in a reply push", () => {
    const bodies = PUSH_REPLY_ABOUT.map(
      (about) => pushWords({ v: 1, kind: "reply", id: ID, about }).body,
    );
    expect(bodies.filter((b) => /reject/i.test(b))).toEqual([]);
  });
});

describe("the service worker and the confirmed push (#794)", () => {
  it("matches pushWords and pushPath for a checked and an unchecked confirmation", () => {
    const sw = serviceWorker();
    for (const checked of [true, false]) {
      const p = { v: 1, kind: "confirmed", id: ID, checked } as const;
      expect([sw.words(p), sw.path(p), sw.actions(p)]).toEqual([
        pushWords(p),
        pushPath(p),
        pushActions(p),
      ]);
    }
  });

  it("opens the application for a checked confirmation and the Inbox for one that may be", () => {
    expect([
      pushPath({ v: 1, kind: "confirmed", id: ID, checked: true }),
      pushPath({ v: 1, kind: "confirmed", id: ID, checked: false }),
    ]).toEqual([`/pipeline/${ID}`, "/inbox"]);
  });

  it("says 'may' when the confirmation wasn't checked", () => {
    expect(pushWords({ v: 1, kind: "confirmed", id: ID, checked: false }).title).toBe(
      "An email may confirm an application",
    );
  });

  it("open Today and show the generic line for a bad confirmed push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "confirmed", id: ID },
      { v: 1, kind: "confirmed", id: ID, checked: "yes" },
      { v: 1, kind: "confirmed", id: "../../evil", checked: true },
      { v: 1, kind: "confirmed", id: ID, checked: true, company: "Acme" },
      { v: 2, kind: "confirmed", id: ID, checked: true },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });

  it("is refused by the schema without a true or false checked", () => {
    expect(
      [
        { v: 1, kind: "confirmed", id: ID, checked: true },
        { v: 1, kind: "confirmed", id: ID },
        { v: 1, kind: "confirmed", id: ID, checked: 1 },
      ].map((p) => PushPayload.safeParse(p).success),
    ).toEqual([true, false, false]);
  });
});

describe("the service worker and the live check push (NS-602)", () => {
  it("matches pushWords and pushPath for every check, opening the application's page", () => {
    const sw = serviceWorker();
    for (const check of PUSH_LIVE_CHECKS) {
      const p = { v: 1, kind: "live_check", id: APP, check } as const;
      expect([sw.words(p), sw.path(p), sw.actions(p), pushPath(p)]).toEqual([
        pushWords(p),
        pushPath(p),
        pushActions(p),
        `/pipeline/${APP}`,
      ]);
    }
  });

  it("says the two minutes and never names the job site", () => {
    expect(
      PUSH_LIVE_CHECKS.map((check) => pushWords({ v: 1, kind: "live_check", id: APP, check })),
    ).toEqual([
      {
        title: "Finish a check now",
        body: "A job site wants to see that you're a person. You have 2 minutes. Open Northstar now.",
        tag: `live_check:${APP}`,
      },
      {
        title: "Finish a check now",
        body: "A job site emailed you a code to type in. You have 2 minutes. Open Northstar now.",
        tag: `live_check:${APP}`,
      },
    ]);
  });

  it("opens Today and shows the generic line for a bad live check push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "live_check", id: APP },
      { v: 1, kind: "live_check", id: APP, check: "puzzle" },
      { v: 1, kind: "live_check", id: "../../evil", check: "captcha" },
      { v: 1, kind: "live_check", id: APP, check: "captcha", site: "jobs.example.com" },
      { v: 1, kind: "live_check", id: APP, check: "email_code", code: "12345678" },
      { v: 2, kind: "live_check", id: APP, check: "captcha" },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });

  it("is refused by the schema with a site, a code or an unknown check", () => {
    expect(
      [
        { v: 1, kind: "live_check", id: APP, check: "captcha" },
        { v: 1, kind: "live_check", id: APP, check: "captcha", site: "jobs.example.com" },
        { v: 1, kind: "live_check", id: APP, check: "email_code", code: "12345678" },
        { v: 1, kind: "live_check", id: APP, check: "puzzle" },
      ].map((p) => PushPayload.safeParse(p).success),
    ).toEqual([true, false, false, false]);
  });
});

describe("the service worker and the needs-your-attention push (NS-374 item 23)", () => {
  it("matches pushWords and pushPath for every count, opening Status", () => {
    const sw = serviceWorker();
    for (let count = 1; count <= MAX_ATTENTION_PER_PUSH; count++) {
      const p = { v: 1, kind: "attention", count } as const;
      expect([sw.words(p), sw.path(p), sw.actions(p)]).toEqual([
        pushWords(p),
        pushPath(p),
        pushActions(p),
      ]);
      expect(sw.path(p)).toBe("/health");
    }
  });

  it("opens Today and shows the generic line for a bad attention push, never its text", () => {
    const sw = serviceWorker();
    for (const data of [
      { v: 1, kind: "attention", count: 0 },
      { v: 1, kind: "attention", count: MAX_ATTENTION_PER_PUSH + 1 },
      { v: 1, kind: "attention", count: 1.5 },
      { v: 1, kind: "attention", count: "2 at evil.example.com" },
      { v: 1, kind: "attention", count: 2, id: ID },
      { v: 2, kind: "attention", count: 2 },
    ]) {
      expect([sw.words(data), sw.path(data)]).toEqual([GENERIC, "/"]);
    }
  });

  it("is refused by the payload schema outside its range", () => {
    expect(PushPayload.safeParse({ v: 1, kind: "attention", count: 0 }).success).toBe(false);
    expect(PushPayload.safeParse({ v: 1, kind: "attention", count: 3, id: ID }).success).toBe(
      false,
    );
    expect(PushPayload.safeParse({ v: 1, kind: "attention", count: 3 }).success).toBe(true);
  });
});

describe("what a reply push says it is about (NS-374 item 23)", () => {
  it("maps each company answer to a code, a rejection to other, and leaves the rest out", () => {
    const kinds = [
      "confirmation",
      "rejection",
      "assessment",
      "interview_request",
      "scheduling",
      "recruiter_inbound",
      "follow_up_needed",
      "offer",
      "info_other",
      "constructor",
    ];
    expect(kinds.map(replyAboutOf)).toEqual([
      null,
      "other",
      "assessment",
      "interview",
      "interview",
      null,
      "other",
      "offer",
      "other",
      null,
    ]);
  });
});

// An application's notification has "Approve" and "See it" (NS-325, ADR-0041).
describe("the service worker's notification buttons", () => {
  const kinds = PUSH_REQUEST_KINDS;

  it("match pushActions and pushApprovePath for every request kind", () => {
    const sw = serviceWorker();
    for (const request of kinds) {
      const p = PushPayload.parse({ v: 1, kind: "approval", id: ID, request });
      expect([sw.actions(p), sw.approvePath(p)]).toEqual([pushActions(p), pushApprovePath(p)]);
    }
  });

  it("give only an application's notification the buttons", () => {
    const sw = serviceWorker();
    const withButtons = kinds.filter(
      (request) => sw.actions({ v: 1, kind: "approval", id: ID, request }).length > 0,
    );
    expect([withButtons, sw.actions({ v: 1, kind: "approvals_waiting", more: 3 })]).toEqual([
      ["application_package"],
      [],
    ]);
  });

  async function tap(data: unknown, action: string): Promise<string[]> {
    const opened: string[] = [];
    const sw = serviceWorker(opened);
    let done: Promise<unknown> = Promise.resolve();
    sw.listeners.notificationclick?.({
      action,
      notification: { close: () => undefined, data },
      waitUntil: (p: Promise<unknown>) => {
        done = p;
      },
    });
    await done;
    return opened;
  }

  it("open only Northstar's own paths, the approve page only with its request's id", async () => {
    const allowed = [
      "/",
      "/approvals",
      `/approvals?request=${ID}`,
      `/approvals/approve?request=${ID}`,
      `/pipeline/${ID}`,
      "/inbox",
      "/health",
    ];
    const refused = [
      "/pipeline",
      "/pipeline/x",
      `/pipeline/${ID}/answers`,
      "/inboxX",
      "/healthX",
      "/health/x",
      "/approvals/approve",
      "/approvals/approve?request=x",
      `/approvals/approve?request=${ID.toUpperCase()}`,
      "//example.com",
      "/approvalsX",
      `/approvals/approve?request=${ID}&next=/`,
    ];
    const opens = async (path: string) => (await tap({ path, approvePath: path }, "approve"))[0];
    expect([await Promise.all(allowed.map(opens)), await Promise.all(refused.map(opens))]).toEqual([
      allowed,
      refused.map(() => "/"),
    ]);
  });

  it("open the approve page only from the Approve button, never from a plain tap or See it", async () => {
    const sw = serviceWorker();
    const p = PushPayload.parse({ v: 1, kind: "approval", id: ID, request: "application_package" });
    const data = { path: sw.path(p), approvePath: sw.approvePath(p) };
    expect([await tap(data, "approve"), await tap(data, ""), await tap(data, "see")]).toEqual([
      [`/approvals/approve?request=${ID}`],
      [`/approvals?request=${ID}`],
      [`/approvals?request=${ID}`],
    ]);
  });

  it("open the card when an Approve tap carries no approve page", async () => {
    expect(await tap({ path: `/approvals?request=${ID}`, approvePath: null }, "approve")).toEqual([
      `/approvals?request=${ID}`,
    ]);
  });
});

it("routes application digests using only counts", () => {
  const sw = serviceWorker();
  for (const p of [
    { v: 1, kind: "application_summary", sent: 2, confirmed: 3 },
    { v: 1, kind: "application_waiting", count: 3 },
  ] as const)
    expect([sw.words(p), sw.path(p)]).toEqual([pushWords(p), pushPath(p)]);
});
