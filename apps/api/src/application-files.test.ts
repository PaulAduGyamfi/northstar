import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApplicationFilePorts, applicationFileEndpoints } from "./application-files.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The files a job asks for beside the resume and cover letter (#794 item 11, slice B) over a real
// http server, with the database faked. Synthetic PDF bytes and labels only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const APP = "11111111-1111-4111-8111-111111111111";
const PDF = Buffer.from("%PDF-1.7\nsynthetic transcript\n%%EOF\n");
const ADDED_AT = new Date("2026-12-10T02:00:00Z");

let server: Server;
let cookie: string;
let saves: { applicationId: string; fieldName: string; bytes: Uint8Array }[];
let ports: ApplicationFilePorts;

beforeEach(async () => {
  saves = [];
  ports = {
    read: async (id) =>
      id !== APP
        ? null
        : {
            open: true,
            fields: [
              {
                fieldName: "question_7",
                label: "Transcript‮",
                required: true,
                added: { byteSize: 120, addedAt: ADDED_AT },
              },
              { fieldName: "question_8", label: "​", required: false, added: null },
            ],
          },
    save: async (input) => {
      saves.push(input);
      return { ok: true, saved: true };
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
      extra: applicationFileEndpoints({
        read: (id) => ports.read(id),
        save: (input) => ports.save(input),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (id: string, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: `/applications/files?id=${id}`,
    headers: withCookie ? { cookie } : {},
  });

const upload = (fileName: string, bytes: Buffer, fieldName = "question_7", withCookie = true) =>
  send(server, {
    method: "POST",
    path: "/applications/files",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify({
      applicationId: APP,
      fieldName,
      fileName,
      contentBase64: bytes.toString("base64"),
    }),
  });

describe("GET /applications/files", () => {
  it("lists the job's uploads with Paul's file for each, labels cleaned of hidden characters", async () => {
    const res = await get(APP);
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        open: true,
        fields: [
          {
            fieldName: "question_7",
            label: "Transcript",
            required: true,
            added: { byteSize: 120, addedAt: ADDED_AT.toISOString() },
          },
          {
            fieldName: "question_8",
            label: "A file the job asks for",
            required: false,
            added: null,
          },
        ],
      },
    ]);
  });

  it("says not found for an application the candidate doesn't have", async () => {
    const res = await get("22222222-2222-4222-8222-222222222222");
    expect([res.status, JSON.parse(res.body).error]).toEqual([404, "not_found"]);
  });

  it("answers nothing without a session", async () => {
    expect((await get(APP, false)).status).toBe(401);
  });
});

describe("POST /applications/files", () => {
  it("stores a PDF for the field and says it was added", async () => {
    const res = await upload("transcript.pdf", PDF);
    expect([
      res.status,
      JSON.parse(res.body),
      saves.map((s) => [s.applicationId, s.fieldName]),
    ]).toEqual([200, { outcome: "added" }, [[APP, "question_7"]]]);
  });

  it("refuses a file that isn't a PDF, by its name or its first bytes, storing nothing", async () => {
    const named = await upload("transcript.docx", PDF);
    const renamed = await upload("transcript.pdf", Buffer.from("PK\u0003\u0004 not a pdf"));
    expect([
      [named.status, JSON.parse(named.body).error],
      [renamed.status, JSON.parse(renamed.body).error],
      saves.length,
    ]).toEqual([[400, "file_type"], [400, "file_type"], 0]);
  });

  it("refuses a file over 5 MB and a name with control characters, never echoing the name", async () => {
    // One byte over 5 MiB: still fits the body's base64 cap, so the file's own limit decides.
    const big = await upload(
      "transcript.pdf",
      Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024 + 1 - PDF.length)]),
    );
    const badName = await upload("trans\u0007cript.pdf", PDF);
    expect([
      [big.status, JSON.parse(big.body).error],
      [badName.status, JSON.parse(badName.body).error],
      big.body.includes("transcript") || badName.body.includes("cript"),
      saves.length,
    ]).toEqual([[400, "too_large"], [400, "file_name"], false, 0]);
  });

  it("refuses an empty file", async () => {
    const res = await upload("transcript.pdf", Buffer.alloc(0));
    expect([res.status, JSON.parse(res.body).error]).toEqual([400, "empty"]);
  });

  it("passes on the store's refusals as their own codes", async () => {
    const answers: Array<"not_found" | "not_open" | "no_such_field"> = [
      "not_found",
      "not_open",
      "no_such_field",
    ];
    const seen: [number, string][] = [];
    for (const reason of answers) {
      ports.save = async () => ({ ok: false, reason });
      const res = await upload("transcript.pdf", PDF);
      seen.push([res.status, JSON.parse(res.body).error]);
    }
    expect(seen).toEqual([
      [404, "not_found"],
      [409, "not_open"],
      [409, "no_such_field"],
    ]);
  });

  it("says the store is unavailable when it throws, never the error's words", async () => {
    ports.save = async () => {
      throw new Error("secret bytes in a message");
    };
    const res = await upload("transcript.pdf", PDF);
    expect([res.status, res.body.includes("secret")]).toEqual([503, false]);
  });

  it("takes nothing without a session", async () => {
    const res = await upload("transcript.pdf", PDF, "question_7", false);
    expect([res.status, saves.length]).toEqual([401, 0]);
  });
});
