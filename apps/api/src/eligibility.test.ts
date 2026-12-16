import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eligibilityEndpoint } from "./eligibility.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const origin = "http://northstar.localhost:3100";
const signinKeySha256 = createHash("sha256").update("test-key").digest("hex");
let server: Server;
let cookie: string;
const save = vi.fn(async () => true);
const pickup = vi.fn(async () => ({ matched: 3, started: 2 }));
const answers = {
  work_authorization: "yes",
  needs_sponsorship_now: "no",
  needs_sponsorship_future: "yes",
};
beforeEach(async () => {
  save.mockClear();
  pickup.mockClear();
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.on(
    "request",
    createApi({
      config: { signinKeySha256, port: portOf(server), webOrigin: origin },
      sessions,
      extra: [eligibilityEndpoint({ save, pickup })],
    }),
  );
});
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const post = (body: unknown, auth = true) =>
  send(server, {
    method: "POST",
    path: "/settings/eligibility",
    headers: { "content-type": "application/json", origin, ...(auth ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("POST /settings/eligibility", () => {
  it("requires a web session", async () => {
    const res = await post({ country: "Canada", answers }, false);
    expect([res.status, save.mock.calls, pickup.mock.calls]).toEqual([401, [], []]);
  });
  it("requests one queue scan after the whole batch has committed", async () => {
    const res = await post({ country: "  Canada ", answers });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { saved: true, matched: 3, started: 2 },
    ]);
    expect(save.mock.calls).toEqual([[{ country: "Canada", answers }]]);
    expect(pickup.mock.calls).toEqual([["Canada", Object.keys(answers)]]);
    expect(save).toHaveBeenCalledBefore(pickup);
  });
  it.each(["Toronto", "US or Canada", "CA", "Country of application", "United\nStates"])(
    "warns about an invalid country before any write",
    async (country) => {
      const res = await post({ country, answers });
      expect([res.status, JSON.parse(res.body), save.mock.calls, pickup.mock.calls]).toEqual([
        400,
        { error: "invalid_country" },
        [],
        [],
      ]);
    },
  );
  it("does not restart any worker on a repeated or failed save", async () => {
    save.mockResolvedValueOnce(false);
    save.mockRejectedValueOnce(new Error("sensitive text"));
    const first = await post({ country: "Canada", answers });
    const second = await post({ country: "Canada", answers });
    expect([
      JSON.parse(first.body),
      second.status,
      JSON.parse(second.body),
      pickup.mock.calls,
    ]).toEqual([{ saved: false }, 503, { error: "unavailable" }, []]);
  });
  it("keeps a committed partial profile even when the worker cannot start", async () => {
    pickup.mockRejectedValueOnce(new Error("unavailable"));
    const input = { country: "Canada", answers: { needs_sponsorship_future: "no" } };
    const res = await post(input);
    expect([res.status, JSON.parse(res.body), save.mock.calls]).toEqual([
      200,
      { saved: true },
      [[input]],
    ]);
  });
  it.each([
    { country: " ", answers },
    { country: "Canada", answers: {} },
    { country: "Canada", answers: { work_authorization: "maybe" } },
    { country: "Canada", answers: { ...answers, unknown: "yes" } },
    { country: "Canada", answers, applicationId: "anything" },
  ])("rejects an invalid batch before saving", async (input) => {
    const res = await post(input);
    expect([res.status, save.mock.calls, pickup.mock.calls]).toEqual([400, [], []]);
  });
});
