import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { ContactDetails } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BankedAnswer,
  type ByHandTarget,
  byHandAnswers,
  byHandFillEndpoints,
  createByHandGrants,
  oneValuePerLabel,
  type Setting,
} from "./by-hand-fill.js";
import type { ApiConfig } from "./config.js";
import { createPrefillGrants, GRANT_TTL_MS, prefillEndpoints } from "./prefill.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The by-hand fill's grant and read (NS-402, ADR-0048) over a real http server, with the database
// faked, beside today's handoff pre-fill so each refuses the other's codes. Synthetic data only.
const SIGNIN = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_TOKEN = "test-extension-token";
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4"; // sha256(EXT_TOKEN)
const WEB = "http://northstar.localhost:3100";
const EXT_ORIGIN = `chrome-extension://${"a".repeat(32)}`;
const APP = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";
const OTHER = "1c7a4f9e-7b66-4d8f-8a63-6e7c3a9b2d02";
const HANDOFF = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";

const CONTACT: ContactDetails = {
  firstName: "Jo",
  lastName: "Example",
  email: "jo@example.com",
  phone: null,
};

let server: Server;
let cookie: string;
let clock: number;
let target: ByHandTarget | null;
let grants: ReturnType<typeof createByHandGrants>;
let handoffGrants: ReturnType<typeof createPrefillGrants>;
let recorded: { applicationId: string; answerCount: number; contact: boolean }[];
let recordWorks: boolean;
let valueReads: number;
let positions: { employer: string; startDate: string; endDate: string | null }[] | undefined;

beforeEach(async () => {
  clock = 1_000_000;
  target = { stopped: true, site: "google", fillAt: null, company: "Acme" };
  recorded = [];
  recordWorks = true;
  valueReads = 0;
  positions = undefined;
  grants = createByHandGrants(() => clock);
  handoffGrants = createPrefillGrants(() => clock);
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: SIGNIN, port: portOf(server), webOrigin: WEB };
  const extra = [
    ...byHandFillEndpoints({
      target: async (id) => (id === APP ? target : null),
      values: async () => {
        valueReads++;
        return {
          contact: CONTACT,
          settings: [{ field: "needs_sponsorship", qualifier: "", value: "no" }],
          bank: [],
          ...(positions === undefined ? {} : { positions }),
        };
      },
      recordPrefill: async (input) => {
        if (!recordWorks) return false;
        recorded.push({
          applicationId: input.applicationId,
          answerCount: input.answerCount,
          contact: input.contact,
        });
        return true;
      },
      grants,
      allowsVisit: (host) => host !== "blocked.example.com",
    }),
    ...prefillEndpoints({
      readPackage: async () => ({ ok: false, error: { kind: "NotFound" } }),
      recordPrefill: async () => true,
      grants: handoffGrants,
    }),
  ];
  server.on("request", createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const askGrant = (applicationId: string, headers: Record<string, string> = {}): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/applications/by-hand-grant",
    headers: { "content-type": "application/json", origin: WEB, cookie, ...headers },
    body: JSON.stringify({ applicationId }),
  });

const extensionPost = (path: string, body: unknown): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      "content-type": "application/json",
      origin: EXT_ORIGIN,
      authorization: `Bearer ${EXT_TOKEN}`,
    },
    body: JSON.stringify(body),
  });

const readValues = (body: unknown) => extensionPost("/applications/by-hand-values", body);

async function issued(): Promise<string> {
  const res = await askGrant(APP);
  expect(res.status).toBe(200);
  return (JSON.parse(res.body) as { grant: string }).grant;
}

describe("POST /applications/by-hand-grant", () => {
  it("issues a grant good for 2 minutes for an application stopped to apply by hand", async () => {
    const res = await askGrant(APP);
    const body = JSON.parse(res.body) as { grant: string; expiresAt: string };
    expect([res.status, body.expiresAt]).toEqual([
      200,
      new Date(clock + GRANT_TTL_MS).toISOString(),
    ]);
  });

  it("issues nothing for an application whose newest stop isn't apply_by_hand", async () => {
    target = { stopped: false, site: "google", fillAt: null, company: "Acme" };
    const res = await askGrant(APP);
    expect([res.status, JSON.parse(res.body), grants.keys()]).toEqual([
      409,
      { error: "not_by_hand" },
      [],
    ]);
  });

  it("issues nothing for an application whose job has no by-hand posting", async () => {
    target = { stopped: true, site: null, fillAt: null, company: "Acme" };
    expect((await askGrant(APP)).status).toBe(409);
  });

  it("answers not_found for an unknown application", async () => {
    const res = await askGrant(OTHER);
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("refuses the extension token without Paul's session", async () => {
    const res = await askGrant(APP, { cookie: "", authorization: `Bearer ${EXT_TOKEN}` });
    expect(res.status).toBe(401);
  });

  it("keeps only a hash of each grant", async () => {
    const grant = await issued();
    expect(grants.keys()).toEqual([createHash("sha256").update(grant).digest("hex")]);
  });
});

describe("a Copilot page (NS-477)", () => {
  const careers = { host: "careers.example.com", pathPrefix: "" };

  it("serves where the extension may fill a Copilot page", async () => {
    target = { stopped: true, site: "employer", fillAt: careers, company: "Acme" };
    const res = await readValues({ applicationId: APP, grant: await issued() });
    const body = JSON.parse(res.body) as { site: string; fillAt: unknown };
    expect([res.status, body.site, body.fillAt]).toEqual([200, "employer", careers]);
  });

  it("issues nothing for a Copilot page whose site's terms forbid automated use", async () => {
    target = {
      stopped: true,
      site: "employer",
      fillAt: { host: "blocked.example.com", pathPrefix: "" },
      company: "Acme",
    };
    expect([(await askGrant(APP)).status, grants.keys()]).toEqual([409, []]);
  });

  it("issues nothing for a Copilot page with no place to fill", async () => {
    target = { stopped: true, site: "employer", fillAt: null, company: "Acme" };
    expect((await askGrant(APP)).status).toBe(409);
  });
});

describe("POST /applications/by-hand-values", () => {
  it("serves the employment record's employers and dates only, dropping a position with a bad date", async () => {
    positions = [
      { employer: "Example Corp", startDate: "2021-03", endDate: null },
      { employer: "Sample Labs", startDate: "2018-01-15", endDate: "2021-02-28" },
      { employer: "Odd Dates Inc", startDate: "March 2017", endDate: null },
    ];
    const res = await readValues({ applicationId: APP, grant: await issued() });
    expect([res.status, (JSON.parse(res.body) as { positions: unknown }).positions]).toEqual([
      200,
      [
        { employer: "Example Corp", start: "2021-03", end: null },
        { employer: "Sample Labs", start: "2018-01-15", end: "2021-02-28" },
      ],
    ]);
  });

  it("serves the site, contact and answers once a live grant is given, after recording the fill", async () => {
    const grant = await issued();
    const res = await readValues({ applicationId: APP, grant });
    expect([res.status, JSON.parse(res.body), recorded]).toEqual([
      200,
      {
        applicationId: APP,
        site: "google",
        fillAt: null,
        contact: CONTACT,
        answers: [
          { label: "Will you now or in the future require visa sponsorship?", value: "No" },
          { label: "Do you need sponsorship?", value: "No" },
        ],
      },
      [{ applicationId: APP, answerCount: 2, contact: true }],
    ]);
  });

  it("refuses without a grant and reads nothing", async () => {
    const res = await readValues({ applicationId: APP });
    expect([res.status, JSON.parse(res.body), valueReads]).toEqual([
      403,
      { error: "grant_invalid" },
      0,
    ]);
  });

  it("serves a grant only once", async () => {
    const grant = await issued();
    await readValues({ applicationId: APP, grant });
    expect((await readValues({ applicationId: APP, grant })).status).toBe(403);
  });

  it("refuses a grant after its 2 minutes", async () => {
    const grant = await issued();
    clock += GRANT_TTL_MS;
    expect((await readValues({ applicationId: APP, grant })).status).toBe(403);
  });

  it("refuses a grant issued for another application", async () => {
    const grant = await issued();
    expect((await readValues({ applicationId: OTHER, grant })).status).toBe(403);
  });

  it("refuses a handoff pre-fill grant", async () => {
    const { grant } = handoffGrants.issue(APP);
    expect((await readValues({ applicationId: APP, grant })).status).toBe(403);
  });

  it("serves nothing when the stop cleared since the grant", async () => {
    const grant = await issued();
    target = { stopped: false, site: "google", fillAt: null, company: "Acme" };
    const res = await readValues({ applicationId: APP, grant });
    expect([res.status, recorded]).toEqual([409, []]);
  });

  it("serves nothing when the fill can't be recorded", async () => {
    recordWorks = false;
    const grant = await issued();
    const res = await readValues({ applicationId: APP, grant });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "prefill_unrecorded" }]);
  });
});

describe("POST /handoffs/package", () => {
  it("refuses a by-hand grant", async () => {
    const { grant } = grants.issue(HANDOFF);
    const res = await extensionPost("/handoffs/package", { handoffId: HANDOFF, grant });
    expect([res.status, JSON.parse(res.body)]).toEqual([403, { error: "grant_invalid" }]);
  });
});

describe("byHandAnswers", () => {
  const settings: Setting[] = [
    { field: "work_authorization", qualifier: "Canada", value: "yes" },
    { field: "needs_sponsorship", qualifier: "", value: "no" },
  ];

  it("answers each factual wording in its own form, filling a slot with the stored qualifier", () => {
    const labels = byHandAnswers(null, settings, []);
    expect(labels).toContainEqual({
      label: "Are you legally authorized to work in Canada?",
      value: "Yes",
    });
  });

  it("leaves out a wording whose slot no stored qualifier fills", () => {
    const labels = byHandAnswers(null, settings, []).map((l) => l.label);
    expect(labels.some((l) => l.includes("{"))).toBe(false);
  });

  it("fills a banked answer's company slot with a safe company name", () => {
    const bank: BankedAnswer[] = [
      {
        canonicalId: "why-this-company",
        shortText: "I admire {company}'s work.",
        longText: null,
      },
    ];
    expect(byHandAnswers("Acme", [], bank)).toEqual([
      { label: "Why do you want to work at Acme?", value: "I admire Acme's work." },
      { label: "Why us?", value: "I admire Acme's work." },
      { label: "Why Acme?", value: "I admire Acme's work." },
      { label: "Why do you want to work here?", value: "I admire Acme's work." },
      { label: "Why do you want to join Acme?", value: "I admire Acme's work." },
      { label: "What interests you about Acme?", value: "I admire Acme's work." },
    ]);
  });

  it("leaves out a banked answer needing a company when the name isn't a plain short one", () => {
    const bank: BankedAnswer[] = [
      { canonicalId: "why-this-company", shortText: "I admire {company}'s work.", longText: null },
    ];
    expect(byHandAnswers("Acme <script>", [], bank)).toEqual([]);
  });

  it("drops a label given two different values and keeps one given the same value twice", () => {
    expect(
      oneValuePerLabel([
        { label: "Do you need sponsorship?", value: "No" },
        { label: "do you need sponsorship? ", value: "Yes" },
        { label: "Where are you based?", value: "Toronto" },
        { label: "Where are you based?", value: "Toronto" },
      ]),
    ).toEqual([{ label: "Where are you based?", value: "Toronto" }]);
  });

  it("gives nothing when nothing is stored", () => {
    expect(byHandAnswers("Acme", [], [])).toEqual([]);
  });
});
