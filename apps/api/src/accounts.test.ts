import { createServer, type Server } from "node:http";
import type { TenantView } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AccountsPorts, accountsEndpoints, type MarkResult } from "./accounts.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// GET /accounts (NS-124, ACC-001) and POST /accounts/mine (NS-322 slice 5) over a real http
// server, with the database faked. Synthetic tenants only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const T = new Date("2026-11-25T12:00:00Z");

const TENANTS: TenantView[] = [
  {
    tenantKey: "workday:globex",
    ats: "workday",
    status: "active",
    createdAt: T,
    changedAt: T,
    paulOwned: false,
  },
  {
    tenantKey: "workday:initech",
    ats: "workday",
    status: "needs_human",
    createdAt: T,
    changedAt: null,
    paulOwned: true,
  },
];

let server: Server;
let cookie: string;
let list: () => Promise<TenantView[]>;
let saved: (tenantKey: string) => Promise<boolean>;
let mark: AccountsPorts["markPaulOwned"];
let marked: { tenantKey: string; tenantUrl: string }[];

beforeEach(async () => {
  list = async () => TENANTS;
  saved = async (tenantKey) => tenantKey === "workday:globex";
  marked = [];
  mark = async (tenant) => {
    marked.push(tenant);
    return { kind: "marked" };
  };
  const ports: AccountsPorts = {
    listTenants: () => list(),
    hasPassword: (k) => saved(k),
    markPaulOwned: (t) => mark(t),
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on("request", createApi({ config, sessions, extra: accountsEndpoints(ports) }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/accounts", headers: withCookie ? { cookie } : {} });

describe("GET /accounts", () => {
  it("refuses a request without a session with 401", async () => {
    expect((await get(false)).status).toBe(401);
  });

  it("lists each tenant's key, ATS, status and Paul's mark, with times as ISO text", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        items: [
          {
            tenantKey: "workday:globex",
            ats: "workday",
            status: "active",
            createdAt: "2026-11-25T12:00:00.000Z",
            changedAt: "2026-11-25T12:00:00.000Z",
            paulOwned: false,
            hasPassword: true,
          },
          {
            tenantKey: "workday:initech",
            ats: "workday",
            status: "needs_human",
            createdAt: "2026-11-25T12:00:00.000Z",
            changedAt: null,
            paulOwned: true,
            hasPassword: false,
          },
        ],
      },
    ]);
  });

  it("never returns an email or URL, even if the read hands it one", async () => {
    list = async () =>
      TENANTS.map((t) => ({
        ...t,
        accountEmail: "applicant@example.com",
        tenantUrl: "https://globex.example.com",
      }));
    expect((await get()).body).not.toMatch(/example\.com/);
  });

  it("says a password is saved when it can't check, so Reveal stays offered (#794)", async () => {
    saved = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect(JSON.parse(res.body).items.map((i: { hasPassword: boolean }) => i.hasPassword)).toEqual([
      true,
      true,
    ]);
  });

  it("answers 503 when the registry can't be read", async () => {
    list = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

const LINK = "https://acme.wd5.myworkdayjobs.com/en-US/External/login?redirect=%2Fjob%2F1";
const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/accounts/mine",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("POST /accounts/mine", () => {
  it("refuses a request without a session with 401 and marks nothing", async () => {
    const res = await post({ link: LINK }, false);
    expect([res.status, marked]).toEqual([401, []]);
  });

  it("marks the link's tenant by its key and the site's root only", async () => {
    const res = await post({ link: LINK });
    expect([res.status, JSON.parse(res.body), marked]).toEqual([
      200,
      { result: "marked" },
      [{ tenantKey: "workday:acme", tenantUrl: "https://acme.wd5.myworkdayjobs.com/" }],
    ]);
  });

  it("answers already_marked when Paul marked it before", async () => {
    mark = async () => ({ kind: "already_marked" });
    const res = await post({ link: LINK });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { result: "already_marked" }]);
  });

  it("refuses a link to a site with no known accounts with 400 and marks nothing", async () => {
    const res = await post({ link: "https://careers.example.com/login" });
    expect([res.status, JSON.parse(res.body), marked]).toEqual([
      400,
      { error: "not_an_account_site" },
      [],
    ]);
  });

  it("refuses a link over 2,000 characters before reading it", async () => {
    const res = await post({ link: `${LINK}${"a".repeat(2000)}` });
    expect([res.status, marked]).toEqual([400, []]);
  });

  it.each<MarkResult["kind"]>(["no_contact", "already_started"])(
    "answers 409 %s when storing the mark says so",
    async (kind) => {
      mark = async () => ({ kind }) as MarkResult;
      const res = await post({ link: LINK });
      expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: kind }]);
    },
  );

  it("answers 503 when the mark can't be stored", async () => {
    mark = async () => {
      throw new Error("database down");
    };
    const res = await post({ link: LINK });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
