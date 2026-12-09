import { createServer, type Server } from "node:http";
import type { CompanyDomainRefusal, CompanyDomains } from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CompanyDomainPorts, companyDomainEndpoints } from "./company-domains.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Company web and mail addresses on Settings (NS-369) over a real http server, with the store
// faked. Synthetic companies and example.com addresses only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const ACME = "9c4e1d22-7b5a-4e8c-9d73-2f0a5b8c4d31";

let server: Server;
let cookie: string;
let calls: unknown[];
let failing: boolean;
let companies: CompanyDomains[];
let answer:
  | { ok: true; value: { saved: boolean; domains: string[] } }
  | { ok: false; error: CompanyDomainRefusal };

beforeEach(async () => {
  calls = [];
  failing = false;
  companies = [
    { companyId: ACME, name: "Acme‮ Corp", domains: ["acme.example.com"] },
    { companyId: "9c4e1d22-7b5a-4e8c-9d73-2f0a5b8c4d32", name: "Initech", domains: [] },
  ];
  answer = { ok: true, value: { saved: true, domains: ["acme.example.com", "mail.example.com"] } };
  const ports: CompanyDomainPorts = {
    list: async () => {
      calls.push("list");
      if (failing) throw new Error("database down");
      return companies;
    },
    set: async (input) => {
      calls.push(input);
      if (failing) throw new Error("database down");
      return answer;
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extensionTokenSha256: EXT_HASH,
      extra: companyDomainEndpoints(ports),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const list = (headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path: "/settings/domains", headers });

const change = (body: unknown, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/domains",
    headers: { ...headers, origin: WEB, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const add = { companyId: ACME, domain: "Mail.Example.com", action: "add" };

describe("company web and mail addresses", () => {
  it("refuses no session with 401 and reads or writes nothing", async () => {
    expect([(await list({})).status, (await change(add, {})).status, calls]).toEqual([
      401,
      401,
      [],
    ]);
  });

  it("lists every company with its addresses, the name shown without hidden characters", async () => {
    const res = await list();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        companies: [
          { companyId: ACME, name: "Acme Corp", domains: ["acme.example.com"] },
          { companyId: "9c4e1d22-7b5a-4e8c-9d73-2f0a5b8c4d32", name: "Initech", domains: [] },
        ],
      },
    ]);
  });

  it("passes an add to the write path as typed and answers the company's addresses", async () => {
    const res = await change(add);
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { saved: true, domains: ["acme.example.com", "mail.example.com"] },
      [add],
    ]);
  });

  it("answers each refusal as a fixed code, never the address back", async () => {
    const codes: [CompanyDomainRefusal, number, string][] = [
      [{ kind: "InvalidDomain" }, 400, "invalid_domain"],
      [{ kind: "SharedDomain" }, 400, "shared_domain"],
      [{ kind: "UnknownCompany" }, 404, "not_found"],
      [
        { kind: "ClaimedByOther", companyId: "9c4e1d22-7b5a-4e8c-9d73-2f0a5b8c4d32" },
        409,
        "held_by_other",
      ],
    ];
    for (const [error, status, code] of codes) {
      answer = { ok: false, error };
      const res = await change(add);
      expect([res.status, res.body]).toEqual([status, JSON.stringify({ error: code })]);
    }
  });

  it("refuses a company id that isn't one and an unknown action before the store", async () => {
    const bad = [
      await change({ ...add, companyId: "acme" }),
      await change({ ...add, action: "replace" }),
      await change({ ...add, domain: "" }),
    ];
    expect([bad.map((r) => r.status), calls]).toEqual([[400, 400, 400], []]);
  });

  it("says the store is unavailable rather than answering an empty list", async () => {
    failing = true;
    const res = await list();
    const changed = await change(add);
    expect([res.status, changed.status]).toEqual([503, 503]);
  });
});
