import { createServer, type Server } from "node:http";
import type { ProfileImportInput } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { CallRecord, LlmGateway, LlmOutcome } from "@northstar/llm";
import { HeldBack } from "@northstar/llm";
import { importResume, profileExtractRoute } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import {
  MAX_RESUME_BYTES,
  type ResumeUploadPorts,
  resumeManagementEndpoints,
  resumeReadinessEndpoints,
  resumeUploadEndpoints,
} from "./resume-upload.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Add your resume" (NS-299) over a real http server: the real importResume (its unchanged check
// included) with a fake model and an in-memory store, and the reader faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
// The real SHA-256 of "test-extension-token": a 401 below proves the session route ignores it.
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const candidateId = CandidateId.parse("11111111-1111-4111-8111-111111111111");
const RESUME = "Alex Example\nSenior Software Engineer, Example Payments\n";

const record: CallRecord = {
  route: "profile-extract",
  promptId: "profile-extract",
  promptVersion: 1,
  modelRequested: "claude-opus-5-5",
  modelServed: "claude-opus-5-5",
  effort: "medium",
  inputTokens: 10,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 1,
  costUsd: 0,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
};
// Empty extraction is invalid. The default successful result has a role from the fixture.
const EMPTY = { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] };
const VERIFIED = {
  ...EMPTY,
  roles: [
    {
      key: "r1",
      title: "Senior Software Engineer",
      employer: "Example Payments",
      startMonth: null,
      endMonth: null,
      current: false,
    },
  ],
};

let removalResult: "removed" | "already" | "changed" | "not_found" = "removed";
let removals = 0;
let server: Server;
let cookie: string;
let otherCookie: string;
let clock: number;
let reads: string[];
let modelCalls: number;
let firstReply: LlmOutcome<unknown> | undefined;
let failAfterStore: boolean;
let outcome: LlmOutcome<unknown> | Error;
let readText: ResumeUploadPorts["readText"];
let stored: ProfileImportInput[];
// The Career DNA refresh (NS-306): how it answers, and how many times it ran.
let refresh: () => Promise<boolean>;
let refreshes: number;
// Whether a Claude key is set (the first-run pass): undefined is a caller that doesn't say.
let hasKey: boolean | undefined;

beforeEach(async () => {
  let originalOnly = false;
  hasKey = undefined;
  reads = [];
  modelCalls = 0;
  firstReply = undefined;
  failAfterStore = false;
  stored = [];
  refreshes = 0;
  refresh = async () => true;
  outcome = { kind: "Ok", output: VERIFIED, record };
  readText = async (_name, bytes) => new TextDecoder().decode(bytes);
  const gateway: LlmGateway = {
    async call<_I, O>(): Promise<LlmOutcome<O>> {
      modelCalls++;
      if (modelCalls === 1 && firstReply) return firstReply as LlmOutcome<O>;
      if (outcome instanceof Error) throw outcome;
      return outcome as LlmOutcome<O>;
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  otherCookie = `ns_session=${sessions.open().token}`;
  clock = 0;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extensionTokenSha256: EXT_HASH,
      extra: [
        ...resumeReadinessEndpoints(),
        ...resumeManagementEndpoints({
          readMode: async () => originalOnly,
          saveMode: async (value) => {
            originalOnly = value;
          },
          current: async () => ({ sourceId: candidateId, fileName: "example.docx" }),
          track: async (input) => input.current === candidateId,
          remove: async () => {
            removals++;
            return removalResult;
          },
        }),
        ...resumeUploadEndpoints(
          {
            // Read per request, so a test can set it after the server starts.
            get hasClaudeKey() {
              return hasKey;
            },
            readText: (name, bytes) => {
              reads.push(name);
              return readText(name, bytes);
            },
            runImport: (fileName, text, original, recoverVerified) =>
              importResume(
                {
                  gateway,
                  recoverVerified,
                  route: profileExtractRoute(),
                  currentHash: async () => stored.at(-1)?.textSha256 ?? null,
                  store: async (input) => {
                    stored.push(input);
                    if (failAfterStore) throw new Error("private store failure");
                    return {
                      status: "imported",
                      sourceId: "22222222-2222-4222-8222-222222222222",
                      counts: {
                        roles: 4,
                        education: 1,
                        atoms: 37,
                        skills: 9,
                        certifications: 0,
                        links: 1,
                      },
                    };
                  },
                },
                { candidateId, fileName, text, ...(original ? { original } : {}) },
              ),
            refreshCareerDna: () => {
              refreshes++;
              return refresh();
            },
          },
          () => clock,
        ),
      ],
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const b64 = (bytes: Uint8Array | string) =>
  Buffer.from(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes).toString(
    "base64",
  );

const upload = (body: unknown, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/profile/resume",
    headers: { "content-type": "application/json", origin: WEB, ...headers },
    body: JSON.stringify(body),
  });

const parsed = async (p: Promise<Sent>) => {
  const res = await p;
  return [res.status, JSON.parse(res.body)];
};

describe("POST /profile/resume (NS-299)", () => {
  it("refuses no session and the extension token with 401, reading nothing", async () => {
    const body = { fileName: "resume.txt", contentBase64: b64(RESUME) };
    expect([
      (await upload(body, {})).status,
      (await upload(body, { authorization: "Bearer test-extension-token" })).status,
      reads.length,
      modelCalls,
    ]).toEqual([401, 401, 0, 0]);
  });

  it("adds a resume and answers how many jobs and lines it found, and nothing else", async () => {
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))).toEqual([
      200,
      { outcome: "added", jobs: 4, lines: 37 },
    ]);
    expect([reads, modelCalls, stored.length]).toEqual([["resume.txt"], 1, 1]);
  });

  it("stores nothing new and calls no model when the same file comes again", async () => {
    const body = { fileName: "resume.txt", contentBase64: b64(RESUME) };
    await upload(body);
    expect(await parsed(upload(body))).toEqual([200, { outcome: "unchanged" }]);
    expect([modelCalls, stored.length]).toEqual([1, 1]);
  });

  it("refuses a file type it doesn't read before anything reads it", async () => {
    for (const fileName of ["resume.pages", "resume", "resume.exe"]) {
      expect(await parsed(upload({ fileName, contentBase64: b64(RESUME) }))).toEqual([
        400,
        { error: "file_type" },
      ]);
    }
    expect([reads.length, modelCalls]).toEqual([0, 0]);
  });

  it("refuses a file whose first bytes don't match its name before anything reads it", async () => {
    const cases = [
      { fileName: "resume.pdf", contentBase64: b64(RESUME) },
      { fileName: "resume.docx", contentBase64: b64("%PDF-1.7 not a zip") },
      { fileName: "resume.txt", contentBase64: b64(new Uint8Array([0x41, 0x00, 0x42])) },
      { fileName: "resume.md", contentBase64: b64(new Uint8Array([0xff, 0xfe, 0x41])) },
    ];
    for (const body of cases) {
      expect(await parsed(upload(body))).toEqual([400, { error: "file_type" }]);
    }
    expect([reads.length, modelCalls]).toEqual([0, 0]);
  });

  it("refuses content that isn't base64", async () => {
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: "not base64!" }))).toEqual([
      400,
      { error: "file_type" },
    ]);
    expect(reads.length).toBe(0);
  });

  it("refuses an empty file", async () => {
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: "" }))).toEqual([
      400,
      { error: "empty" },
    ]);
    expect(reads.length).toBe(0);
  });

  it("refuses a file over 5 MiB before anything reads it", async () => {
    const big = new Uint8Array(MAX_RESUME_BYTES + 1).fill(0x41);
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(big) }))).toEqual([
      400,
      { error: "too_large" },
    ]);
    expect(reads.length).toBe(0);
  });

  it("takes a file of exactly 5 MiB", async () => {
    const most = new Uint8Array(MAX_RESUME_BYTES).fill(0x41);
    most.set(new TextEncoder().encode(RESUME));
    expect((await upload({ fileName: "resume.txt", contentBase64: b64(most) })).status).toBe(200);
  });

  it("refuses a name with a control character, and keeps only the last part of a path", async () => {
    expect(
      await parsed(upload({ fileName: "re\u0000sume.txt", contentBase64: b64(RESUME) })),
    ).toEqual([400, { error: "file_name" }]);
    await upload({ fileName: "../../etc/resume.txt", contentBase64: b64(RESUME) });
    expect([reads, stored.map((s) => s.fileName)]).toEqual([["resume.txt"], ["resume.txt"]]);
  });

  it("says the file couldn't be read when the reader fails, without the reader's message", async () => {
    readText = async () => {
      throw new Error("resume.txt: no text found in Alex Example's resume");
    };
    const res = await upload({ fileName: "resume.txt", contentBase64: b64(RESUME) });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { outcome: "unreadable" }]);
    expect(res.body).not.toContain("Alex");
    expect(modelCalls).toBe(0);
  });

  it("answers paused with 503 when the switch, breaker or spend cap holds the model back", async () => {
    outcome = new HeldBack("kill_switch", "agent:profile-extract");
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))).toEqual([
      503,
      { error: "paused" },
    ]);
    expect(stored.length).toBe(0);
  });

  it("answers no_key with 503 before reading anything when no Claude key is set", async () => {
    hasKey = false;
    expect([
      ...(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))),
      reads.length,
      modelCalls,
    ]).toEqual([503, { error: "no_key" }, 0, 0]);
  });

  it("adds a resume as usual when a Claude key is set", async () => {
    hasKey = true;
    expect((await upload({ fileName: "resume.txt", contentBase64: b64(RESUME) })).status).toBe(200);
  });

  it("answers unavailable with 503 and no detail when the import fails another way", async () => {
    outcome = new Error("connection refused: Alex Example's resume text");
    const res = await upload({ fileName: "resume.txt", contentBase64: b64(RESUME) });
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
    expect(res.body).not.toContain("Alex");
  });

  it("says it couldn't match what it read when the model's answer isn't usable, storing nothing", async () => {
    outcome = { kind: "InvalidOutput", reason: "schema", fields: ["roles"], record };
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))).toEqual([
      200,
      { outcome: "not_matched" },
    ]);
    expect([stored.length, modelCalls]).toEqual([0, 1]);
  });

  it("says it couldn't match what it read when the extraction claims a line the resume doesn't have", async () => {
    outcome = { kind: "Ok", output: { ...EMPTY, skills: ["Fortran"] }, record };
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))).toEqual([
      200,
      { outcome: "not_matched" },
    ]);
    expect([stored.length, modelCalls]).toEqual([0, 1]);
  });

  it("rebuilds the Career DNA report once after a resume is added, as the command line does", async () => {
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))).toEqual([
      200,
      { outcome: "added", jobs: 4, lines: 37 },
    ]);
    expect(refreshes).toBe(1);
  });

  it("still adds the resume when the Career DNA rebuild throws, and says it will update later", async () => {
    refresh = async () => {
      throw new Error("save failed for Alex Example's report");
    };
    const res = await upload({ fileName: "resume.txt", contentBase64: b64(RESUME) });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcome: "added", jobs: 4, lines: 37, careerDnaLater: true },
    ]);
    expect(res.body).not.toContain("Alex");
    expect(stored.length).toBe(1);
  });

  it("still adds the resume when the Career DNA rebuild is refused", async () => {
    refresh = async () => false;
    expect(await parsed(upload({ fileName: "resume.txt", contentBase64: b64(RESUME) }))).toEqual([
      200,
      { outcome: "added", jobs: 4, lines: 37, careerDnaLater: true },
    ]);
  });

  it("rebuilds Career DNA again when the same resume is added again, so a missed rebuild can catch up", async () => {
    const body = { fileName: "resume.txt", contentBase64: b64(RESUME) };
    refresh = async () => false;
    await upload(body);
    refresh = async () => true;
    expect(await parsed(upload(body))).toEqual([200, { outcome: "unchanged" }]);
    expect([refreshes, stored.length, modelCalls]).toEqual([2, 1, 1]);
  });

  it("says Career DNA will update later when the same resume's rebuild fails again", async () => {
    const body = { fileName: "resume.txt", contentBase64: b64(RESUME) };
    await upload(body);
    refresh = async () => false;
    expect(await parsed(upload(body))).toEqual([
      200,
      { outcome: "unchanged", careerDnaLater: true },
    ]);
  });

  it("doesn't rebuild Career DNA for a file it couldn't read or match", async () => {
    outcome = { kind: "InvalidOutput", reason: "schema", fields: ["roles"], record };
    await upload({ fileName: "other.txt", contentBase64: b64("Another resume entirely\n") });
    readText = async () => {
      throw new Error("no text");
    };
    await upload({ fileName: "third.txt", contentBase64: b64("A third\n") });
    expect(refreshes).toBe(0);
  });
});

describe("background resume import (NS-452)", () => {
  const id = "12345678-0000-4000-8000-000000000001";
  const second = "12345678-0000-4000-8000-000000000002";
  const file = { fileName: "resume.txt", contentBase64: b64(RESUME) };
  const start = (uploadId = id, data = file, headers: Record<string, string> = { cookie }) =>
    send(server, {
      method: "POST",
      path: "/profile/resume-start",
      headers: { origin: WEB, "content-type": "application/json", ...headers },
      body: JSON.stringify({ ...data, uploadId }),
    });
  const status = (uploadId = id, headers: Record<string, string> = { cookie }) =>
    send(server, { method: "GET", path: `/profile/resume-status?uploadId=${uploadId}`, headers });
  const working = [200, { state: "working" }];
  const done = [200, { state: "done", result: { outcome: "added", jobs: 4, lines: 37 } }];

  it("acknowledges a blocked reader, reports progress and finishes even without the original page", async () => {
    let release!: (text: string) => void;
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    readText = () => pending;
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual(working);
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(start(second))).toEqual([409, { error: "busy" }]);
    expect(await parsed(upload(file))).toEqual([409, { error: "busy" }]);
    expect([reads, modelCalls, stored.length]).toEqual([["resume.txt"], 0, 0]);

    release(RESUME);
    expect(await parsed(status())).toEqual(done);
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(start(id, { ...file, contentBase64: b64("Different") }))).toEqual([
      409,
      { error: "conflict" },
    ]);
    expect(await parsed(status())).toEqual(done);
    expect([reads, modelCalls, stored.length, refreshes]).toEqual([["resume.txt"], 1, 1, 1]);
    expect(await parsed(start(second))).toEqual(working);
    expect(await parsed(status(second))).toEqual([
      200,
      { state: "done", result: { outcome: "unchanged" } },
    ]);
    expect([modelCalls, stored.length]).toEqual([1, 1]);
  });

  it("refuses an invented scan review ticket before reading, extracting or saving", async () => {
    const forged = {
      fileName: "scan.pdf",
      contentBase64: b64("%PDF-1.7 synthetic"),
      review: { ticket: second, text: RESUME, confirmed: true },
    };
    expect((await start(id, forged)).status).toBe(400);
    expect([reads.length, modelCalls, stored.length]).toEqual([0, 0, 0]);
  });
  it("keeps starts and uncached status private to the signed-in session and expires results", async () => {
    const untrusted: Record<string, string>[] = [
      {},
      { authorization: "Bearer test-extension-token" },
    ];
    for (const headers of untrusted) {
      expect((await start(id, file, headers)).status).toBe(401);
      expect((await status(id, headers)).status).toBe(401);
    }
    expect(await parsed(start())).toEqual(working);
    const mine = await status();
    expect(mine.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(mine.body)).toEqual(done[1]);
    expect((await status(id, { cookie: otherCookie })).status).toBe(404);
    expect((await status(second)).status).toBe(404);
    clock += 30 * 60_000;
    expect((await status()).status).toBe(404);
  });

  it("bounds the result history and keeps the newer results", async () => {
    for (let i = 1; i <= 33; i++) {
      const uploadId = `12345678-0000-4000-8000-${String(i).padStart(12, "0")}`;
      expect(await parsed(start(uploadId))).toEqual(working);
    }
    expect((await status(id)).status).toBe(404);
    expect(await parsed(status(second))).toEqual([
      200,
      { state: "done", result: { outcome: "unchanged" } },
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([1, 1, 33]);
  });

  it("refuses bad input and a missing key before accepting work", async () => {
    expect((await start("bad")).status).toBe(400);
    expect((await status("bad")).status).toBe(400);
    expect(await parsed(start(id, { ...file, fileName: "fake.pdf" }))).toEqual([
      400,
      { error: "file_type" },
    ]);
    hasKey = false;
    expect(await parsed(start())).toEqual([503, { error: "no_key" }]);
    expect((await status()).status).toBe(404);
    expect([reads.length, modelCalls]).toEqual([0, 0]);
  });

  it("reports paused and failed imports without error text and releases the slot after each", async () => {
    outcome = new HeldBack("kill_switch", "agent:profile-extract");
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "failed", status: 503, error: "paused" },
    ]);
    outcome = new Error("private resume text");
    expect(await parsed(start(second))).toEqual(working);
    expect(await parsed(status(second))).toEqual([
      200,
      { state: "failed", status: 503, error: "unavailable" },
    ]);
    expect([stored.length, modelCalls]).toEqual([0, 2]);
  });

  const invalid: LlmOutcome<unknown> = {
    kind: "InvalidOutput",
    reason: "schema",
    fields: ["private field"],
    record,
  };
  const badSkill = {
    kind: "Ok",
    output: { ...EMPTY, skills: ["Senior", "Invented", "Another"] },
    record,
  } as const;
  for (const first of [invalid, badSkill]) {
    it(`makes one fresh import after ${first.kind === "Ok" ? "a failed check" : "malformed output"} and writes once`, async () => {
      firstReply = first;
      expect(await parsed(start())).toEqual(working);
      expect(await parsed(status())).toEqual(done);
      expect(await parsed(start())).toEqual(working);
      expect(await parsed(status())).toEqual(done);
      expect([reads.length, modelCalls, stored.length, refreshes]).toEqual([1, 2, 1, 1]);
    });
  }

  it("keeps refusal and truncation final and shares only a fixed reason", async () => {
    outcome = { kind: "Refused", category: "private category", record };
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "done", result: { outcome: "not_matched", reason: "refused" } },
    ]);
    expect(modelCalls).toBe(1);
    outcome = { kind: "Truncated", record };
    expect(await parsed(start(second))).toEqual(working);
    expect(await parsed(status(second))).toEqual([
      200,
      { state: "done", result: { outcome: "not_matched", reason: "truncated" } },
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([2, 0, 0]);
  });

  it("returns only the last failure after one retry even when the first attempt had several mismatches", async () => {
    firstReply = badSkill;
    outcome = invalid;
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "done", result: { outcome: "not_matched", reason: "invalid_output" } },
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([2, 0, 0]);
  });

  it("never stores an empty second extraction after a failed verification", async () => {
    firstReply = badSkill;
    outcome = { kind: "Ok", output: EMPTY, record };
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "done", result: { outcome: "not_matched", reason: "invalid_output" } },
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([2, 0, 0]);
  });

  it("does not retry after an ambiguous store failure", async () => {
    failAfterStore = true;
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "failed", status: 503, error: "unavailable" },
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([1, 1, 0]);
  });

  const atom = {
    roleKey: null,
    what: "Senior Software Engineer",
    how: [],
    impact: null,
    scope: null,
    startMonth: null,
    endMonth: null,
    sourceQuote: "Senior Software Engineer",
    evidenceLink: null,
  };
  const url = "https://portfolio.example.com";
  it("retains the verified quote but never a missing evidence link", async () => {
    outcome = { kind: "Ok", output: { ...EMPTY, atoms: [{ ...atom, evidenceLink: url }] }, record };
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "done", result: { outcome: "added", jobs: 4, lines: 37, skippedDetails: 1 } },
    ]);
    expect([modelCalls, stored.length]).toEqual([1, 1]);
    expect(stored[0]?.extract.atoms).toEqual([atom]);
  });

  it("imports a PDF once with a verified subset and reports omissions alongside a pending report", async () => {
    const content = `%PDF-1.7\n${RESUME}`;
    refresh = async () => false;
    outcome = {
      kind: "Ok",
      output: { ...VERIFIED, atoms: [atom, { ...atom, sourceQuote: "private unmatched quote" }] },
      record,
    };
    expect(
      await parsed(start(id, { fileName: "resume.pdf", contentBase64: b64(content) })),
    ).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      {
        state: "done",
        result: { outcome: "added", jobs: 4, lines: 37, skippedDetails: 1, careerDnaLater: true },
      },
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([1, 1, 1]);
    expect(stored[0]?.original).toEqual(new TextEncoder().encode(content));
    expect(stored[0]?.extract.atoms).toEqual([atom]);
  });

  it("reports omitted links through both paths after full verification without retrying the model", async () => {
    outcome = {
      kind: "Ok",
      output: { ...EMPTY, atoms: [atom], links: [{ label: "Profile", url }] },
      record,
    };
    const content = `${RESUME}portfolio.example.com`;
    const added = { outcome: "added", jobs: 4, lines: 37, skippedLinks: 1 };
    expect(await parsed(start(id, { ...file, contentBase64: b64(content) }))).toEqual(working);
    expect(await parsed(status())).toEqual([200, { state: "done", result: added }]);
    expect(await parsed(upload({ ...file, contentBase64: b64(`${content}\n`) }))).toEqual([
      200,
      added,
    ]);
    expect([modelCalls, stored.length, refreshes]).toEqual([2, 2, 2]);
    expect(stored.map((s) => s.extract.links)).toEqual([[], []]);
  });

  it("does not report a successful save when reading or provenance checks fail", async () => {
    outcome = badSkill;
    expect(await parsed(start())).toEqual(working);
    expect(await parsed(status())).toEqual([
      200,
      { state: "done", result: { outcome: "not_matched", reason: "skill", itemNumber: 2 } },
    ]);
    readText = async () => {
      throw new Error("private text");
    };
    expect(await parsed(start(second))).toEqual(working);
    expect(await parsed(status(second))).toEqual([
      200,
      { state: "done", result: { outcome: "unreadable" } },
    ]);
    expect([stored.length, refreshes, modelCalls]).toEqual([0, 0, 2]);
  });
});

describe("resume inspection", () => {
  it("requires session and checks upload envelope without importing", async () => {
    const anonymous = await send(server, { method: "GET", path: "/profile/resume-readiness" });
    expect(anonymous.status).toBe(401);
    const inspect = async (contentBase64: string) =>
      send(server, {
        method: "POST",
        path: "/profile/resume-inspect",
        headers: { cookie, origin: WEB, "content-type": "application/json" },
        body: JSON.stringify({ fileName: "resume.docx", contentBase64 }),
      });
    expect((await inspect("%%%=")).status).toBe(400);
    expect((await inspect(Buffer.from("PK\x03\x04broken").toString("base64"))).body).toContain(
      '"checked":false',
    );
    expect(modelCalls).toBe(0);
  });
});

describe("saved resume management", () => {
  it("requires the session and a current, valid profile for track changes", async () => {
    const update = (body: object, auth = true) =>
      send(server, {
        method: "POST",
        path: "/profile/resume/track",
        headers: { origin: WEB, "content-type": "application/json", ...(auth ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
    const change = { action: "name", current: candidateId, id: candidateId, name: "Operations" };
    expect((await update(change, false)).status).toBe(401);
    expect((await update({ ...change, name: "   " })).status).toBe(400);
    expect(
      (await update({ ...change, action: "activate", name: undefined, current: null })).status,
    ).toBe(409);
    expect((await update(change)).status).toBe(200);
  });
  const remove = (headers: Record<string, string> = { cookie }) =>
    send(server, {
      method: "POST",
      path: "/profile/resume/remove",
      headers: { origin: WEB, "content-type": "application/json", ...headers },
      body: JSON.stringify({ sourceId: candidateId }),
    });
  it("requires a session for read and removal, rejecting extension tokens", async () => {
    removals = 0;
    expect((await send(server, { method: "GET", path: "/profile/resume" })).status).toBe(401);
    expect((await remove({})).status).toBe(401);
    expect((await remove({ authorization: "Bearer test-extension-token" })).status).toBe(401);
    expect(removals).toBe(0);
    const current = await send(server, {
      method: "GET",
      path: "/profile/resume",
      headers: { cookie },
    });
    expect(JSON.parse(current.body)).toEqual({
      resume: { sourceId: candidateId, fileName: "example.docx" },
    });
  });
  it("distinguishes removed, already, changed and missing without leaking storage errors", async () => {
    for (const [result, status] of [
      ["removed", 200],
      ["already", 200],
      ["changed", 409],
      ["not_found", 404],
    ] as const) {
      removalResult = result;
      const response = await remove();
      expect(response.status).toBe(status);
      expect(JSON.parse(response.body)).toEqual(status === 200 ? { result } : { error: result });
    }
  });
});

describe("application resume preference", () => {
  const path = "/profile/resume/mode";
  const read = () => send(server, { method: "GET", path, headers: { cookie } });
  const set = (originalOnly: unknown, headers: Record<string, string> = { cookie }) =>
    send(server, {
      method: "POST",
      path,
      headers: { origin: WEB, "content-type": "application/json", ...headers },
      body: JSON.stringify({ originalOnly }),
    });
  it("requires a session and an explicit boolean, and persists both choices", async () => {
    expect((await send(server, { method: "GET", path })).status).toBe(401);
    expect((await set(true, { authorization: "Bearer test-extension-token" })).status).toBe(401);
    expect((await set("false")).status).toBe(400);
    expect(await parsed(read())).toEqual([200, { originalOnly: false }]);
    for (const originalOnly of [true, false]) {
      expect(await parsed(set(originalOnly))).toEqual([200, { originalOnly }]);
      expect(await parsed(read())).toEqual([200, { originalOnly }]);
    }
    expect(modelCalls).toBe(0);
  });
});
