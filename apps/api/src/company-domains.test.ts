import { createServer, type Server } from "node:http";
import type {
  AnswerRefusal,
  CompanyDomainRefusal,
  CompanyDomains,
  DomainSuggestion,
} from "@northstar/db";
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
let suggestions: DomainSuggestion[];
let suggestionsFail: boolean;
let answered: { ok: true } | { ok: false; error: AnswerRefusal };

beforeEach(async () => {
  calls = [];
  failing = false;
  companies = [
    { companyId: ACME, name: "Acme‮ Corp", domains: ["acme.example.com"] },
    { companyId: "9c4e1d22-7b5a-4e8c-9d73-2f0a5b8c4d32", name: "Initech", domains: [] },
  ];
  answer = { ok: true, value: { saved: true, domains: ["acme.example.com", "mail.example.com"] } };
  suggestions = [];
  suggestionsFail = false;
  answered = { ok: true };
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
    suggestions: async () => {
      calls.push("suggestions");
      if (suggestionsFail) throw new Error("database down");
      return suggestions;
    },
    answer: async (input) => {
      calls.push(input);
      if (failing) throw new Error("database down");
      return answered;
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

const reply = (body: unknown, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/domains/answer",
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
        suggestions: [],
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

describe("suggested company addresses (NS-404)", () => {
  const yes = { companyId: ACME, domain: "acme.example", answer: "yes" };

  it("lists each suggestion with the company's name cleaned and where it came from", async () => {
    suggestions = [
      {
        companyId: ACME,
        company: "Acme\u202e Corp",
        domain: "acme.example",
        source: "mail",
        jobTitle: null,
      },
      {
        companyId: ACME,
        company: "Acme Corp",
        domain: "acmecorp.example",
        source: "site",
        jobTitle: "Backend\u200b Engineer",
      },
    ];
    const res = await list();
    expect(JSON.parse(res.body).suggestions).toEqual([
      {
        companyId: ACME,
        company: "Acme Corp",
        domain: "acme.example",
        source: "mail",
        jobTitle: null,
      },
      {
        companyId: ACME,
        company: "Acme Corp",
        domain: "acmecorp.example",
        source: "site",
        jobTitle: "Backend Engineer",
      },
    ]);
  });

  it("answers a name or job title made only of hidden characters as empty and null", async () => {
    suggestions = [
      {
        companyId: ACME,
        company: "\u202e",
        domain: "acme.example",
        source: "site",
        jobTitle: "\u200b",
      },
    ];
    const res = await list();
    expect(JSON.parse(res.body).suggestions).toEqual([
      { companyId: ACME, company: "", domain: "acme.example", source: "site", jobTitle: null },
    ]);
  });

  it("never shows a suggested address with anything but plain address characters", async () => {
    suggestions = [
      { companyId: ACME, company: "Acme", domain: "acmé.example", source: "mail", jobTitle: null },
      { companyId: ACME, company: "Acme", domain: "acme.example", source: "mail", jobTitle: null },
    ];
    const res = await list();
    expect(JSON.parse(res.body).suggestions.map((s: { domain: string }) => s.domain)).toEqual([
      "acme.example",
    ]);
  });

  it("still lists the companies when the suggestions can't be read, saying so with null", async () => {
    suggestionsFail = true;
    const res = await list();
    expect([
      res.status,
      JSON.parse(res.body).suggestions,
      JSON.parse(res.body).companies.length,
    ]).toEqual([200, null, 2]);
  });

  it("passes Paul's answer to the write path and says it was answered", async () => {
    const res = await reply(yes);
    expect([res.status, JSON.parse(res.body), calls]).toEqual([200, { answered: true }, [yes]]);
  });

  it("answers a refusal as a fixed code, never the address back", async () => {
    const codes: [AnswerRefusal, string][] = [
      [{ kind: "NotSuggested" }, "not_suggested"],
      [{ kind: "NotAdded", reason: "ClaimedByOther" }, "held_by_other"],
      [{ kind: "NotAdded", reason: "UnknownCompany" }, "not_added"],
    ];
    const seen = [];
    for (const [error] of codes) {
      answered = { ok: false, error };
      const res = await reply(yes);
      seen.push([res.status, res.body]);
    }
    expect(seen).toEqual(codes.map(([, code]) => [409, JSON.stringify({ error: code })]));
  });

  it("refuses no session, a bad company id and an unknown answer before the store", async () => {
    const res = [
      await reply(yes, {}),
      await reply({ ...yes, companyId: "acme" }),
      await reply({ ...yes, answer: "maybe" }),
    ];
    expect([res.map((r) => r.status), calls]).toEqual([[401, 400, 400], []]);
  });

  it("says the store is unavailable when the answer can't be stored", async () => {
    failing = true;
    expect((await reply(yes)).status).toBe(503);
  });
});
