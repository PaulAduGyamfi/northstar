import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type CoverLetterPorts, coverLetterEndpoints, MAX_LETTER_BYTES } from "./cover-letter.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Your cover letter" on Settings (NS-390 slice 2a) over a real http server, with the database
// faked. Synthetic PDF bytes only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const PDF = Buffer.from("%PDF-1.7\nsynthetic letter\n%%EOF\n");
const SET_AT = new Date("2026-12-10T02:00:00Z");

let server: Server;
let cookie: string;
let saves: Uint8Array[];
let removes: number;
let ports: CoverLetterPorts;

beforeEach(async () => {
  saves = [];
  removes = 0;
  let stored: Uint8Array | null = null;
  ports = {
    read: async () => (stored === null ? null : { byteSize: stored.byteLength, setAt: SET_AT }),
    save: async (bytes) => {
      saves.push(bytes);
      const saved = stored === null || Buffer.compare(stored, bytes) !== 0;
      stored = bytes;
      return { saved };
    },
    remove: async () => {
      removes += 1;
      const removed = stored !== null;
      stored = null;
      return { removed };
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
      extra: coverLetterEndpoints({
        offer: async () => ports.offer?.() ?? false,
        dismiss: async () => ports.dismiss?.(),
        read: () => ports.read(),
        save: (b) => ports.save(b),
        remove: () => ports.remove(),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/profile/cover-letter",
    headers: withCookie ? { cookie } : {},
  });

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

const upload = (fileName: string, bytes: Buffer, withCookie = true) =>
  post("/profile/cover-letter", { fileName, contentBase64: bytes.toString("base64") }, withCookie);

describe("who may call them (NS-390)", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await upload("letter.pdf", PDF, false);
    const remove = await post("/profile/cover-letter/remove", {}, false);
    expect([read.status, write.status, remove.status, saves, removes]).toEqual([
      401,
      401,
      401,
      [],
      0,
    ]);
  });
});

describe("adding the cover letter (NS-390)", () => {
  it("stores a PDF and says it was added", async () => {
    const res = await upload("letter.pdf", PDF);
    expect([res.status, JSON.parse(res.body), saves.map((b) => Buffer.from(b))]).toEqual([
      200,
      { outcome: "added" },
      [PDF],
    ]);
  });

  it("says nothing changed when the same letter is added again", async () => {
    await upload("letter.pdf", PDF);
    expect(JSON.parse((await upload("letter.pdf", PDF)).body)).toEqual({ outcome: "unchanged" });
  });

  it("refuses a file that isn't named a PDF, before storing anything", async () => {
    const res = await upload("letter.docx", PDF);
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "file_type" }, []]);
  });

  it("refuses a renamed file whose first bytes aren't a PDF's", async () => {
    const res = await upload("letter.pdf", Buffer.from("plain text, not a PDF"));
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "file_type" }, []]);
  });

  it("refuses an empty file", async () => {
    const res = await upload("letter.pdf", Buffer.alloc(0));
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "empty" }, []]);
  });

  it("refuses a file over 5 MiB", async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(MAX_LETTER_BYTES + 1 - PDF.byteLength)]);
    const res = await upload("letter.pdf", big);
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "too_large" }, []]);
  });

  it("refuses a name with a control character", async () => {
    const res = await upload("let\u0007ter.pdf", PDF);
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "file_name" }, []]);
  });

  it("answers 503 when it can't be stored, with nothing from the error", async () => {
    ports.save = async () => {
      throw new Error("insert failed: %PDF-1.7 synthetic letter");
    };
    const res = await upload("letter.pdf", PDF);
    expect([res.status, res.body]).toEqual([503, JSON.stringify({ error: "unavailable" })]);
  });
});

describe("reading and removing it (NS-390)", () => {
  it("answers none before a letter is added", async () => {
    expect(JSON.parse((await get()).body)).toEqual({ letter: null });
  });

  it("answers the letter's size and when it was added, never its bytes", async () => {
    await upload("letter.pdf", PDF);
    expect(JSON.parse((await get()).body)).toEqual({
      letter: { byteSize: PDF.byteLength, setAt: SET_AT.toISOString() },
    });
  });

  it("removes the letter, and says so only when there was one", async () => {
    await upload("letter.pdf", PDF);
    const first = await post("/profile/cover-letter/remove", {});
    const second = await post("/profile/cover-letter/remove", {});
    expect([
      JSON.parse(first.body),
      JSON.parse(second.body),
      JSON.parse((await get()).body),
    ]).toEqual([{ removed: true }, { removed: false }, { letter: null }]);
  });
});

it("keeps Activity's offer and dismissal private to the session", async () => {
  const path = "/profile/cover-letter/offer";
  let show = true;
  ports.offer = async () => show;
  ports.dismiss = async () => {
    show = false;
  };
  const read = async () =>
    JSON.parse((await send(server, { method: "GET", path, headers: { cookie } })).body);
  expect((await send(server, { method: "GET", path, headers: {} })).status).toBe(401);
  expect((await post(path + "/dismiss", {}, false)).status).toBe(401);
  expect(await read()).toEqual({ show: true });
  expect((await post(path + "/dismiss", {})).status).toBe(200);
  expect(await read()).toEqual({ show: false });
});
