import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { HandoffFill } from "@northstar/db";
import { ARM_TTL_MS, type ContactDetails } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ByHandTarget, byHandFillEndpoints, createByHandGrants } from "./by-hand-fill.js";
import type { ApiConfig } from "./config.js";
import { createFillArms, createMatchLimiter, fillMatchEndpoints } from "./fill-match.js";
import { createPrefillGrants, prefillEndpoints } from "./prefill.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The one-click fill (NS-522, ADR-0080 option 1) over a real http server, with the database faked.
// Synthetic data only.
const SIGNIN = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_TOKEN = "test-extension-token";
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4"; // sha256(EXT_TOKEN)
const WEB = "http://northstar.localhost:3100";
const EXT_ORIGIN = `chrome-extension://${"a".repeat(32)}`;
const APP = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";
const HANDOFF_APP = "1c7a4f9e-7b66-4d8f-8a63-6e7c3a9b2d02";
const HANDOFF = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const GOOGLE_PAGE = "https://www.google.com/about/careers/applications/apply/1";
const GH_PAGE = "https://boards.greenhouse.io/globex/jobs/123";

const CONTACT: ContactDetails = {
  firstName: "Jo",
  lastName: "Example",
  email: "jo@example.com",
  phone: null,
};

// Synthetic file bytes, PDF-shaped, named by their own hashes as stored files are.
const RESUME_BYTES = new TextEncoder().encode("%PDF-1.7 synthetic resume");
const LETTER_BYTES = new TextEncoder().encode("%PDF-1.7 synthetic letter");
const BY_HAND_BYTES = new TextEncoder().encode("%PDF-1.7 synthetic tailored resume");
const hashOf = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const RESUME = { fileName: "Jo-Example-resume.pdf", sha256: hashOf(RESUME_BYTES) };
const LETTER = { fileName: "Jo-Example-cover-letter.pdf", sha256: hashOf(LETTER_BYTES) };
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

const PACKAGE: HandoffFill = {
  kind: "package",
  package: {
    handoffId: HANDOFF,
    applicationId: HANDOFF_APP,
    ats: "greenhouse",
    applyUrl: GH_PAGE,
    contact: CONTACT,
    fields: { question_1: "Yes" },
    files: { resume: RESUME, coverLetter: LETTER },
  },
};

let server: Server;
let cookie: string;
let clock: number;
let switchOn: boolean;
let recordWorks: boolean;
let target: ByHandTarget | null;
let prefills: { via?: string; grantKey: string; files?: unknown }[];
// The stored files by hash (NS-523); a test may swap a file's bytes.
let stored: Map<string, Uint8Array>;
let events: string[];
// The application a handoff's package names now (normally the one that was armed).
let packageApp: string;
// The files the handoff's package names now.
let packageFiles: { resume: typeof RESUME; coverLetter: typeof LETTER | null };
// The bytes the by-hand reader returns now; a test may swap them for others.
let byHandBytes: Uint8Array;
// Whether reading a stored file throws.
let readThrows: boolean;
// Whether the by-hand application has no usable resume.
let byHandNone: boolean;

beforeEach(async () => {
  clock = 1_000_000;
  switchOn = true;
  recordWorks = true;
  target = { stopped: true, site: "google", fillAt: null, company: "Acme" };
  prefills = [];
  events = [];
  packageApp = HANDOFF_APP;
  packageFiles = { resume: RESUME, coverLetter: LETTER };
  byHandBytes = BY_HAND_BYTES;
  readThrows = false;
  byHandNone = false;
  stored = new Map([
    [RESUME.sha256, RESUME_BYTES],
    [LETTER.sha256, LETTER_BYTES],
  ]);
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  const arms = createFillArms(() => clock);
  const byHandPorts = {
    target: async (id: string) => (id === APP ? target : null),
    values: async () => ({
      contact: CONTACT,
      settings: [{ field: "needs_sponsorship", qualifier: "", value: "no" }],
      bank: [],
    }),
    recordPrefill: async (input: { grantKey: string; via?: "match"; files?: unknown }) => {
      if (!recordWorks) return false;
      prefills.push({
        grantKey: input.grantKey,
        ...(input.via ? { via: input.via } : {}),
        ...(input.files ? { files: input.files } : {}),
      });
      return true;
    },
    grants: createByHandGrants(() => clock),
    allowsVisit: () => true,
    onGrant: (id: string) => arms.disarm(id),
  };
  const handoffPorts = {
    readPackage: async (id: string) =>
      id === HANDOFF
        ? ({
            ok: true,
            value: {
              ...PACKAGE,
              package: {
                ...(PACKAGE.kind === "package" ? PACKAGE.package : ({} as never)),
                applicationId: packageApp,
                files: packageFiles,
              },
            } as HandoffFill,
          } as const)
        : ({ ok: false, error: { kind: "NotFound" } } as const),
    recordPrefill: async (input: { grantKey: string; via?: "match"; files?: unknown }) => {
      if (!recordWorks) return false;
      prefills.push({
        grantKey: input.grantKey,
        ...(input.via ? { via: input.via } : {}),
        ...(input.files ? { files: input.files } : {}),
      });
      return true;
    },
    grants: createPrefillGrants(() => clock),
    onGrant: (id: string) => arms.disarm(id),
  };
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: SIGNIN, port: portOf(server), webOrigin: WEB };
  const extra = [
    ...byHandFillEndpoints(byHandPorts),
    ...prefillEndpoints(handoffPorts),
    ...fillMatchEndpoints({
      arms,
      limiter: createMatchLimiter(() => clock),
      handoff: handoffPorts,
      byHand: byHandPorts,
      switchOn: async () => switchOn,
      files: {
        read: async (sha) => {
          if (readThrows) throw new Error("store down");
          return stored.get(sha) ?? null;
        },
        byHandResume: async (id) =>
          id === APP && !byHandNone
            ? {
                bytes: byHandBytes,
                sha256: hashOf(BY_HAND_BYTES),
                fileName: "Jo-Example-resume.pdf",
              }
            : null,
      },
      recordArmed: async () => {
        if (!recordWorks) return false;
        events.push("armed");
        return true;
      },
      recordReused: async () => {
        events.push("reused");
      },
      webOrigin: WEB,
      about: async (id) =>
        id === APP
          ? { jobTitle: "Platform Engineer", company: "Acme" }
          : { jobTitle: null, company: null },
      recordThrottled: async (_key, misses) => {
        events.push(`throttled:${misses}`);
      },
    }),
  ];
  server.on("request", createApi({ config, sessions, extensionTokenSha256: EXT_HASH, extra }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const sessionPost = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

const arm = (body: unknown, withCookie = true) =>
  sessionPost("/applications/fill-arm", body, withCookie);

const state = async (applicationId: string) =>
  JSON.parse(
    (
      await send(server, {
        method: "GET",
        path: `/applications/fill-arm?applicationId=${applicationId}`,
        headers: { cookie },
      })
    ).body,
  );

const match = (url: string, token = EXT_TOKEN): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/extension/handoff-match",
    headers: {
      "content-type": "application/json",
      origin: EXT_ORIGIN,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ url }),
  });

const status = async (p: Promise<Sent>) => (await p).status;

describe("arming an application (NS-522)", () => {
  it("needs Paul's session", async () => {
    expect(await status(arm({ applicationId: APP }, false))).toBe(401);
  });

  it("is refused while one-click filling is off, arming nothing", async () => {
    switchOn = false;
    const res = await arm({ applicationId: APP });
    expect([res.status, JSON.parse(res.body).error, await state(APP), events]).toEqual([
      409,
      "one_click_off",
      { state: "none" },
      [],
    ]);
  });

  it("is refused for an application not waiting for Paul on its site", async () => {
    target = { stopped: false, site: "google", fillAt: null, company: "Acme" };
    const res = await arm({ applicationId: APP });
    expect([res.status, JSON.parse(res.body).error]).toEqual([409, "not_by_hand"]);
  });

  it("arms for 10 minutes and records the arm first", async () => {
    const res = await arm({ applicationId: APP });
    expect([res.status, JSON.parse(res.body), await state(APP), events]).toEqual([
      200,
      { applicationId: APP, expiresAt: new Date(clock + ARM_TTL_MS).toISOString() },
      { state: "armed", at: new Date(clock + ARM_TTL_MS).toISOString() },
      ["armed"],
    ]);
  });

  it("arms nothing when the arm can't be recorded", async () => {
    recordWorks = false;
    expect([await status(arm({ applicationId: APP })), await state(APP)]).toEqual([
      503,
      { state: "none" },
    ]);
  });
});

describe("the extension's one-click match (NS-522)", () => {
  it("serves the armed by-hand application once, as the extension's, on its own site", async () => {
    await arm({ applicationId: APP });
    const res = await match(GOOGLE_PAGE);
    const body = JSON.parse(res.body);
    expect([res.status, body.fill, body.applicationId, body.contact, prefills.length]).toEqual([
      200,
      "by_hand",
      APP,
      CONTACT,
      1,
    ]);
    expect(prefills[0]?.via).toBe("match");
  });

  it("names the job it filled, so the popup can say so (NS-522 slice 2)", async () => {
    await arm({ applicationId: APP });
    const body = JSON.parse((await match(GOOGLE_PAGE)).body);
    expect(body.about).toEqual({ jobTitle: "Platform Engineer", company: "Acme" });
  });

  it("answers the application's Northstar page with a served fill, for the popup's next steps (NS-524)", async () => {
    await arm({ applicationId: APP });
    const byHand = JSON.parse((await match(GOOGLE_PAGE)).body);
    await arm({ handoffId: HANDOFF });
    const handoff = JSON.parse((await match(GH_PAGE)).body);
    expect([byHand.page, handoff.page]).toEqual([
      `${WEB}/pipeline/${APP}`,
      `${WEB}/pipeline/${HANDOFF_APP}`,
    ]);
  });

  it("answers no page with a refused match", async () => {
    const res = await match(GOOGLE_PAGE);
    expect([res.status, JSON.parse(res.body).page]).toEqual([404, undefined]);
  });

  it("serves an armed handoff's package only on exactly its apply page", async () => {
    await arm({ handoffId: HANDOFF });
    const elsewhere = await match("https://boards.greenhouse.io/globex/jobs/124");
    const res = await match(GH_PAGE);
    const body = JSON.parse(res.body);
    expect([elsewhere.status, res.status, body.fill, body.applyUrl, body.fields]).toEqual([
      404,
      200,
      "package",
      GH_PAGE,
      { question_1: "Yes" },
    ]);
  });

  it("never serves a handoff whose package now names another application", async () => {
    await arm({ handoffId: HANDOFF });
    packageApp = APP;
    expect([await status(match(GH_PAGE)), prefills]).toEqual([404, []]);
  });

  it("answers no_match with nothing armed", async () => {
    const res = await match(GOOGLE_PAGE);
    expect([res.status, JSON.parse(res.body).error, prefills]).toEqual([404, "no_match", []]);
  });

  it("answers no_match on another page and keeps the arm for the right one", async () => {
    await arm({ applicationId: APP });
    const wrong = await match("https://apply.deloitte.com/careers/1");
    const stateAfterMiss = await state(APP);
    const right = await match(GOOGLE_PAGE);
    expect([wrong.status, stateAfterMiss.state, right.status]).toEqual([404, "armed", 200]);
  });

  it("never serves an arm twice, and records the second ask once as a warning", async () => {
    await arm({ applicationId: APP });
    await match(GOOGLE_PAGE);
    const again = await match(GOOGLE_PAGE);
    const third = await match(GOOGLE_PAGE);
    expect([again.status, third.status, prefills.length, events, (await state(APP)).state]).toEqual(
      [404, 404, 1, ["armed", "reused"], "used"],
    );
  });

  it("serves nothing once the arm expired", async () => {
    await arm({ applicationId: APP });
    clock += ARM_TTL_MS;
    expect([await status(match(GOOGLE_PAGE)), (await state(APP)).state]).toEqual([404, "expired"]);
  });

  it("keeps one arm at a time: a new arm replaces the old one", async () => {
    await arm({ applicationId: APP });
    await arm({ handoffId: HANDOFF });
    expect([await status(match(GOOGLE_PAGE)), (await state(APP)).state]).toEqual([404, "none"]);
  });

  it("serves nothing while one-click filling is paused", async () => {
    await arm({ applicationId: APP });
    switchOn = false;
    expect([await status(match(GOOGLE_PAGE)), prefills]).toEqual([404, []]);
  });

  it("serves nothing when the fill can't be recorded, and the arm is used up", async () => {
    await arm({ applicationId: APP });
    recordWorks = false;
    const first = await match(GOOGLE_PAGE);
    recordWorks = true;
    const second = await match(GOOGLE_PAGE);
    expect([first.status, second.status, prefills]).toEqual([404, 404, []]);
  });

  it("serves nothing once the application no longer waits for Paul", async () => {
    await arm({ applicationId: APP });
    target = { stopped: false, site: "google", fillAt: null, company: "Acme" };
    expect(await status(match(GOOGLE_PAGE))).toBe(404);
  });

  it("ends a handoff's arm when Paul asks for its pasted code instead", async () => {
    await arm({ handoffId: HANDOFF });
    await sessionPost("/handoffs/prefill-grant", { handoffId: HANDOFF });
    expect([await status(match(GH_PAGE)), (await state(HANDOFF_APP)).state]).toEqual([404, "none"]);
  });

  it("ends the arm when Paul asks for a pasted code instead", async () => {
    await arm({ applicationId: APP });
    await sessionPost("/applications/by-hand-grant", { applicationId: APP });
    expect([await status(match(GOOGLE_PAGE)), (await state(APP)).state]).toEqual([404, "none"]);
  });

  it("refuses a wrong extension key before anything else", async () => {
    await arm({ applicationId: APP });
    expect([await status(match(GOOGLE_PAGE, "wrong-token")), (await state(APP)).state]).toEqual([
      401,
      "armed",
    ]);
  });
});

describe("the match's limits (NS-522, ADR-0080)", () => {
  it("locks for 10 minutes after 5 misses, recording the lockout once", async () => {
    await arm({ applicationId: APP });
    for (let i = 0; i < 5; i++) {
      clock += 61_000;
      await match("https://apply.deloitte.com/careers/1");
    }
    // The arm was refreshed so it is still live, then the right page is refused while locked.
    await arm({ applicationId: APP });
    clock += 61_000;
    const locked = await match(GOOGLE_PAGE);
    clock += 10 * 60_000;
    await arm({ applicationId: APP });
    const after = await match(GOOGLE_PAGE);
    expect([locked.status, after.status, events.filter((e) => e.startsWith("throttled"))]).toEqual([
      404,
      200,
      ["throttled:5"],
    ]);
  });

  it("answers at most 6 requests a minute, served or not, with no misses needed", async () => {
    const served: number[] = [];
    for (let i = 0; i < 6; i++) {
      await arm({ applicationId: APP });
      served.push(await status(match(GOOGLE_PAGE)));
    }
    await arm({ applicationId: APP });
    const seventh = await status(match(GOOGLE_PAGE));
    clock += 61_000;
    await arm({ applicationId: APP });
    const nextMinute = await status(match(GOOGLE_PAGE));
    expect([served, seventh, nextMinute]).toEqual([[200, 200, 200, 200, 200, 200], 404, 200]);
  });

  it("locks after 5 misses within 10 minutes even with fills served in between", async () => {
    for (let i = 0; i < 5; i++) {
      clock += 61_000;
      await arm({ applicationId: APP });
      await match("https://apply.deloitte.com/careers/1");
      await match(GOOGLE_PAGE);
    }
    clock += 61_000;
    await arm({ applicationId: APP });
    expect([
      await status(match(GOOGLE_PAGE)),
      events.filter((e) => e.startsWith("throttled")),
    ]).toEqual([404, ["throttled:5"]]);
  });

  it("answers at most 30 requests an hour", async () => {
    const served: number[] = [];
    for (let i = 0; i < 30; i++) {
      clock += 61_000;
      await arm({ applicationId: APP });
      served.push(await status(match(GOOGLE_PAGE)));
    }
    await arm({ applicationId: APP });
    clock += 61_000;
    expect([served.every((s) => s === 200), await status(match(GOOGLE_PAGE))]).toEqual([true, 404]);
  });
});
describe("the approved files on an armed fill (NS-523, ADR-0083)", () => {
  it("serves an armed handoff's approved resume and cover letter, recording role, hash and size only", async () => {
    await arm({ handoffId: HANDOFF });
    const body = JSON.parse((await match(GH_PAGE)).body);
    expect([body.files, prefills.map((p) => p.files)]).toEqual([
      [
        {
          role: "resume",
          fileName: RESUME.fileName,
          sha256: RESUME.sha256,
          byteSize: RESUME_BYTES.length,
          contentType: "application/pdf",
          base64: b64(RESUME_BYTES),
        },
        {
          role: "cover_letter",
          fileName: LETTER.fileName,
          sha256: LETTER.sha256,
          byteSize: LETTER_BYTES.length,
          contentType: "application/pdf",
          base64: b64(LETTER_BYTES),
        },
      ],
      [
        [
          { role: "resume", sha256: RESUME.sha256, byteSize: RESUME_BYTES.length },
          { role: "cover_letter", sha256: LETTER.sha256, byteSize: LETTER_BYTES.length },
        ],
      ],
    ]);
  });

  it("serves no file when a stored file no longer hashes to the package's, and still fills the fields", async () => {
    stored.set(LETTER.sha256, new TextEncoder().encode("%PDF-1.7 something else"));
    await arm({ handoffId: HANDOFF });
    const res = await match(GH_PAGE);
    const body = JSON.parse(res.body);
    expect([
      res.status,
      body.fields,
      body.files,
      body.filesUnavailable,
      prefills.map((p) => p.files),
    ]).toEqual([200, { question_1: "Yes" }, undefined, true, [undefined]]);
  });

  it("serves no file when a stored file is missing", async () => {
    stored.delete(RESUME.sha256);
    await arm({ handoffId: HANDOFF });
    const body = JSON.parse((await match(GH_PAGE)).body);
    expect([body.files, body.filesUnavailable]).toEqual([undefined, true]);
  });

  it("serves a by-hand application's usable tailored resume, and no cover letter", async () => {
    await arm({ applicationId: APP });
    const body = JSON.parse((await match(GOOGLE_PAGE)).body);
    expect(prefills.map((p) => p.files)).toEqual([
      [{ role: "resume", sha256: hashOf(BY_HAND_BYTES), byteSize: BY_HAND_BYTES.length }],
    ]);
    expect(body.files).toEqual([
      {
        role: "resume",
        fileName: "Jo-Example-resume.pdf",
        sha256: hashOf(BY_HAND_BYTES),
        byteSize: BY_HAND_BYTES.length,
        contentType: "application/pdf",
        base64: b64(BY_HAND_BYTES),
      },
    ]);
  });

  it("never serves a file to the pasted code's read", async () => {
    const grant = JSON.parse(
      (await sessionPost("/handoffs/prefill-grant", { handoffId: HANDOFF })).body,
    ).grant;
    const res = await send(server, {
      method: "POST",
      path: "/handoffs/package",
      headers: {
        "content-type": "application/json",
        origin: EXT_ORIGIN,
        authorization: `Bearer ${EXT_TOKEN}`,
      },
      body: JSON.stringify({ handoffId: HANDOFF, grant }),
    });
    const body = JSON.parse(res.body);
    expect([res.status, "files" in body, prefills.map((p) => p.files)]).toEqual([
      200,
      false,
      [undefined],
    ]);
  });

  it("serves no by-hand file whose bytes don't hash to its tailored version's", async () => {
    byHandBytes = new TextEncoder().encode("%PDF-1.7 another resume");
    await arm({ applicationId: APP });
    const body = JSON.parse((await match(GOOGLE_PAGE)).body);
    expect([body.fill, body.files, body.filesUnavailable, prefills.map((p) => p.files)]).toEqual([
      "by_hand",
      undefined,
      true,
      [undefined],
    ]);
  });

  it("serves no file that isn't a PDF or DOCX, even when its hash matches", async () => {
    const text = new TextEncoder().encode("plain text, not a document");
    stored.set(hashOf(text), text);
    // The package names the text file's own hash, so only its type is wrong.
    packageFiles = {
      resume: { fileName: RESUME.fileName, sha256: hashOf(text) },
      coverLetter: null,
    };
    await arm({ handoffId: HANDOFF });
    expect(JSON.parse((await match(GH_PAGE)).body).files).toBeUndefined();
  });

  it("serves no file when the store can't be read, and still fills the fields", async () => {
    readThrows = true;
    await arm({ handoffId: HANDOFF });
    const res = await match(GH_PAGE);
    const body = JSON.parse(res.body);
    expect([res.status, body.fields, body.files, body.filesUnavailable]).toEqual([
      200,
      { question_1: "Yes" },
      undefined,
      true,
    ]);
  });

  it("says nothing about files for a by-hand application with no usable resume yet", async () => {
    byHandNone = true;
    await arm({ applicationId: APP });
    const body = JSON.parse((await match(GOOGLE_PAGE)).body);
    expect([body.fill, "files" in body, "filesUnavailable" in body]).toEqual([
      "by_hand",
      false,
      false,
    ]);
  });
});
