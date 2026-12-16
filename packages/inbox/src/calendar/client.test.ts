import { type CallGuard, type GuardDecision, type GuardOutcome, HeldBack } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { detectInterview } from "../interview/detect.js";
import { GmailLabelAccess } from "../labels/access.js";
import { GmailAccess } from "../oauth.js";
import { CalendarAccess } from "./access.js";
import {
  CALENDAR_DEPENDENCY,
  CalendarError,
  createCalendarClient,
  EVENT_FIELDS,
  MAX_WINDOW_DAYS,
  requestAllowed,
} from "./client.js";

// The read-only Calendar client (NS-240, ADR-0026) on a fake fetch. Synthetic events only.

const TOKEN = "test-calendar-token";
const FROM = new Date("2026-12-01T00:00:00Z");
const TO = new Date("2026-12-15T00:00:00Z");

type Item = Record<string, unknown>;
const timed = (id: string, summary: string, over: Item = {}): Item => ({
  id,
  summary,
  status: "confirmed",
  start: { dateTime: "2026-12-03T15:00:00Z" },
  end: { dateTime: "2026-12-03T16:00:00Z" },
  organizer: { email: "recruiter@globex.example" },
  attendees: [{ email: "recruiter@globex.example" }, { email: "candidate@example.com" }],
  ...over,
});

// A fake Calendar API: pages of items, then scripted failures before them.
type Failure = { status: number; body?: string; headers?: Record<string, string> } | "drop";
function fakeCalendar(pages: Item[][], failures: Failure[] = []) {
  const requests: { url: URL; method: string; authorization: string | null }[] = [];
  const queue = [...failures];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({
      url,
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
    });
    const failure = queue.shift();
    if (failure === "drop") throw new TypeError("fetch failed");
    if (failure) {
      return new Response(failure.body ?? "{}", {
        status: failure.status,
        ...(failure.headers ? { headers: failure.headers } : {}),
      });
    }
    const page = Number(url.searchParams.get("pageToken") ?? "0");
    const next = page + 1 < pages.length ? String(page + 1) : undefined;
    return Response.json({ items: pages[page] ?? [], ...(next ? { nextPageToken: next } : {}) });
  }) as typeof fetch;
  return { fetch: fetchFn, requests };
}

function guardWith(decision: GuardDecision = { allowed: true, probe: false }) {
  const reports: GuardOutcome[] = [];
  const acquired: string[] = [];
  const guard: CallGuard = {
    isOn: async () => true,
    acquire: async (dependency) => {
      acquired.push(dependency);
      return decision;
    },
    report: async (_dependency, outcome) => {
      reports.push(outcome);
    },
  };
  return { guard, reports, acquired };
}

const sleeps: number[] = [];
const client = (cal: ReturnType<typeof fakeCalendar>, guard?: CallGuard) =>
  createCalendarClient({
    access: new CalendarAccess(TOKEN),
    fetch: cal.fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0,
    ...(guard ? { guard } : {}),
  });

describe("listEvents", () => {
  it("reads only the primary calendar's events in the window, with the limited fields", async () => {
    const cal = fakeCalendar([[timed("e1", "Interview with Globex")]]);
    await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    const [request] = cal.requests;
    expect([
      request?.method,
      request?.url.origin + (request?.url.pathname ?? ""),
      Object.fromEntries(request?.url.searchParams ?? []),
      request?.authorization,
    ]).toEqual([
      "GET",
      "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      {
        timeMin: "2026-12-01T00:00:00.000Z",
        timeMax: "2026-12-15T00:00:00.000Z",
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "250",
        fields: EVENT_FIELDS,
      },
      `Bearer ${TOKEN}`,
    ]);
    expect(EVENT_FIELDS).toBe(
      "nextPageToken,items(id,summary,status,start(dateTime,date),end(dateTime,date),organizer(email),attendees(email))",
    );
  });

  it("maps each timed event for detectInterview, with no description", async () => {
    const cal = fakeCalendar([[timed("e1", "Interview with Globex")]]);
    const events = await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect(events).toEqual([
      {
        id: "e1",
        title: "Interview with Globex",
        description: null,
        start: new Date("2026-12-03T15:00:00Z"),
        end: new Date("2026-12-03T16:00:00Z"),
        status: "confirmed",
        organizer: "recruiter@globex.example",
        attendees: ["recruiter@globex.example", "candidate@example.com"],
      },
    ]);
    const detection = detectInterview(events[0] as (typeof events)[number], [
      {
        applicationId: "app-1",
        companyDomains: ["globex.example"],
        activeFrom: new Date("2026-11-01T00:00:00Z"),
        activeUntil: null,
      },
    ]);
    expect(detection.kind).toBe("interview");
  });

  it("follows every page", async () => {
    const cal = fakeCalendar([[timed("e1", "Interview")], [timed("e2", "Phone screen")]]);
    const events = await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect([events.map((e) => e.id), cal.requests.length]).toEqual([["e1", "e2"], 2]);
  });

  it("skips all-day events and items missing an id, a time or a known status", async () => {
    const cal = fakeCalendar([
      [
        timed("allday", "Offsite", { start: { date: "2026-12-04" }, end: { date: "2026-12-05" } }),
        timed("", "No id"),
        timed("nostart", "No start", { start: {} }),
        timed("odd", "Odd status", { status: "something-else" }),
        timed("bad-date", "Bad date", { start: { dateTime: "not a date" } }),
        timed("ok", "Interview"),
      ],
    ]);
    const events = await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect(events.map((e) => e.id)).toEqual(["ok"]);
  });

  it("gives busy time for timed and all-day events, never a title, and leaves cancelled ones out (NS-359)", async () => {
    const cal = fakeCalendar([
      [
        timed("e1", "Interview with Globex"),
        timed("off", "Day off", { start: { date: "2026-12-04" }, end: { date: "2026-12-06" } }),
        timed("gone", "Cancelled", { status: "cancelled" }),
        timed("backwards", "Ends first", {
          start: { date: "2026-12-05" },
          end: { date: "2026-12-05" },
        }),
        timed("badday", "Not a date", { start: { date: "4 Dec" }, end: { date: "2026-12-05" } }),
        timed("mixed", "Half and half", { start: { date: "2026-12-04" } }),
        timed("odd", "Odd status", { status: "something-else" }),
      ],
    ]);
    const busy = await client(cal).listBusy({ timeMin: FROM, timeMax: TO });
    expect([busy, cal.requests[0]?.url.searchParams.get("fields")]).toEqual([
      [
        { start: new Date("2026-12-03T15:00:00Z"), end: new Date("2026-12-03T16:00:00Z") },
        { allDay: { startDate: "2026-12-04", endDate: "2026-12-06" } },
      ],
      EVENT_FIELDS,
    ]);
  });

  it("keeps only plain string addresses for the organizer and attendees", async () => {
    const cal = fakeCalendar([
      [
        timed("e1", "Interview", {
          organizer: {},
          attendees: [{ email: "a@globex.example" }, { name: "no email" }, { email: 42 }],
        }),
      ],
    ]);
    const [event] = await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect([event?.organizer, event?.attendees]).toEqual([null, ["a@globex.example"]]);
  });

  it.each([
    ["an end before the start", TO, FROM],
    ["an empty window", FROM, FROM],
    ["a window over 60 days", FROM, new Date(FROM.getTime() + (MAX_WINDOW_DAYS + 1) * 86_400_000)],
  ])("refuses %s before sending anything", async (_name, timeMin, timeMax) => {
    const cal = fakeCalendar([[]]);
    await expect(client(cal).listEvents({ timeMin, timeMax })).rejects.toThrow(
      "the window must run forward and span at most 60 days",
    );
    expect(cal.requests).toEqual([]);
  });

  it("allows a window of exactly 60 days", async () => {
    const cal = fakeCalendar([[]]);
    const timeMax = new Date(FROM.getTime() + MAX_WINDOW_DAYS * 86_400_000);
    await expect(client(cal).listEvents({ timeMin: FROM, timeMax })).resolves.toEqual([]);
  });

  it("throws rather than return a partial list when there are more than 20 pages", async () => {
    const cal = fakeCalendar(Array.from({ length: 21 }, () => []));
    await expect(client(cal).listEvents({ timeMin: FROM, timeMax: TO })).rejects.toThrow(
      "Calendar had more than 20 pages",
    );
  });

  it("waits for Google's Retry-After, capped at 60 seconds", async () => {
    sleeps.length = 0;
    const cal = fakeCalendar(
      [[]],
      [
        { status: 429, headers: { "retry-after": "7" } },
        { status: 503, headers: { "retry-after": "600" } },
      ],
    );
    await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect(sleeps).toEqual([7000, 60_000]);
  });

  it("retries a 403 rate limit with the longer backoff", async () => {
    sleeps.length = 0;
    const body = JSON.stringify({
      error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] },
    });
    const cal = fakeCalendar([[]], [{ status: 403, body }]);
    await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect(sleeps).toEqual([2000]);
  });

  it("retries a dropped connection and then reads the events", async () => {
    sleeps.length = 0;
    const cal = fakeCalendar([[timed("e1", "Interview")]], ["drop"]);
    const events = await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect([events.length, sleeps]).toEqual([1, [500]]);
  });

  it("names a 200 that isn't JSON without quoting the body", async () => {
    const fetchFn = (async () =>
      new Response("Interview with Globex: secret-title", { status: 200 })) as typeof fetch;
    const error = await client({ fetch: fetchFn, requests: [] })
      .listEvents({ timeMin: FROM, timeMax: TO })
      .catch((e: unknown) => e);
    expect([error instanceof CalendarError, (error as Error).message]).toEqual([
      true,
      "Calendar answered 200 with a body that isn't JSON",
    ]);
  });

  it("retries a 503 with backoff and then reads the events", async () => {
    sleeps.length = 0;
    const cal = fakeCalendar([[timed("e1", "Interview")]], [{ status: 503 }]);
    const events = await client(cal).listEvents({ timeMin: FROM, timeMax: TO });
    expect([events.length, sleeps]).toEqual([1, [500]]);
  });

  it("names Google's reason code, never its message, for a 403", async () => {
    const body = JSON.stringify({
      error: {
        code: 403,
        message: "Calendar API has not been used in project 123",
        errors: [{ reason: "accessNotConfigured" }],
      },
    });
    const cal = fakeCalendar([[]], [{ status: 403, body }]);
    const error = await client(cal)
      .listEvents({ timeMin: FROM, timeMax: TO })
      .catch((e: unknown) => e);
    expect([error instanceof CalendarError, (error as Error).message]).toEqual([
      true,
      "Calendar answered 403 (accessNotConfigured)",
    ]);
  });
});

describe("the calendar breaker", () => {
  it("asks the calendar breaker before a read and reports a success", async () => {
    const { guard, reports, acquired } = guardWith();
    await client(fakeCalendar([[]]), guard).listEvents({ timeMin: FROM, timeMax: TO });
    expect([CALENDAR_DEPENDENCY, acquired, reports]).toEqual([
      "calendar",
      ["calendar"],
      [{ ok: true }],
    ]);
  });

  it("sends nothing while the breaker is open and throws HeldBack", async () => {
    const retryAt = new Date("2026-12-01T01:00:00Z");
    const { guard, reports } = guardWith({ allowed: false, retryAt, lastError: null });
    const cal = fakeCalendar([[]]);
    const error = await client(cal, guard)
      .listEvents({ timeMin: FROM, timeMax: TO })
      .catch((e: unknown) => e);
    expect([error, cal.requests, reports]).toEqual([
      new HeldBack("breaker", "calendar", retryAt),
      [],
      [],
    ]);
  });

  it("counts a server error that outlasts the retries against the breaker", async () => {
    const { guard, reports } = guardWith();
    const cal = fakeCalendar(
      [[]],
      Array.from({ length: 6 }, () => ({ status: 503 })),
    );
    await expect(client(cal, guard).listEvents({ timeMin: FROM, timeMax: TO })).rejects.toThrow(
      "after 5 retries",
    );
    expect(reports).toEqual([{ ok: false, error: "CalendarError" }]);
  });

  it("doesn't count a 404 against the breaker: Calendar answered", async () => {
    const { guard, reports } = guardWith();
    const cal = fakeCalendar([[]], [{ status: 404 }]);
    await expect(client(cal, guard).listEvents({ timeMin: FROM, timeMax: TO })).rejects.toThrow(
      "Calendar answered 404",
    );
    expect(reports).toEqual([{ ok: true }]);
  });
});

describe("requestAllowed", () => {
  const base = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  const ok = `${base}?timeMin=a&fields=${encodeURIComponent(EVENT_FIELDS)}`;

  it("allows the primary events read with the limited fields", () => {
    expect(requestAllowed(ok)).toBe(true);
  });

  it.each([
    ["another calendar", ok.replace("primary", "other%40example.com")],
    ["another endpoint", ok.replace("/events", "/events/e1")],
    ["another host", ok.replace("www.googleapis.com", "evil.example")],
    ["wider fields", `${base}?fields=items`],
    ["no fields", `${base}?timeMin=a`],
    ["an extra parameter", `${ok}&q=interview`],
    ["a repeated fields parameter", `${ok}&fields=items`],
  ])("refuses %s", (_name, url) => {
    expect(requestAllowed(url)).toBe(false);
  });
});

describe("CalendarAccess", () => {
  it("prints a mask, never the token", () => {
    const access = new CalendarAccess(TOKEN);
    expect([String(access), JSON.stringify({ access })]).toEqual([
      "[CalendarAccess]",
      '{"access":"[CalendarAccess]"}',
    ]);
  });

  it("isn't interchangeable with the Gmail reader's token", () => {
    const takesCalendar = (_a: CalendarAccess) => true;
    const takesGmail = (_a: GmailAccess) => true;
    // @ts-expect-error a Gmail token can't read the calendar
    takesCalendar(new GmailAccess(TOKEN));
    // @ts-expect-error a Calendar token can't read mail
    takesGmail(new CalendarAccess(TOKEN));
    const takesLabels = (_a: GmailLabelAccess) => true;
    // @ts-expect-error a label-writer token can't read the calendar
    takesCalendar(new GmailLabelAccess(TOKEN));
    // @ts-expect-error a Calendar token can't write labels
    takesLabels(new CalendarAccess(TOKEN));
    expect(true).toBe(true);
  });
});
it("keeps an id-only cancellation when reading deleted events", async () => {
  const cal = fakeCalendar([[{ id: "abc123", status: "cancelled" }]]);
  const events = await client(cal).listEvents({ timeMin: FROM, timeMax: TO, showDeleted: true });
  expect(cal.requests[0]?.url.searchParams.get("showDeleted")).toBe("true");
  expect(events).toMatchObject([{ id: "abc123", status: "cancelled" }]);
});
