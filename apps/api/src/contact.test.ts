import { createServer, type Server } from "node:http";
import type { ContactRefusal } from "@northstar/db";
import type { ContactDetails } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type ContactPorts, contactEndpoints } from "./contact.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Your contact details" on Settings (NS-298 slice 1) over a real http server, with the database
// faked. Synthetic people and example.com addresses only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const ADA: ContactDetails = {
  firstName: "Ada",
  lastName: "Example",
  email: "ada@example.com",
  phone: null,
};

let server: Server;
let cookie: string;
let saves: ContactDetails[];
let ports: ContactPorts;

beforeEach(async () => {
  saves = [];
  let stored: ContactDetails | null = null;
  ports = {
    read: async () => stored,
    save: async (contact) => {
      saves.push(contact);
      // A stand-in for setContact's own check: an address needs an @, and a phone at most 40
      // characters; it names the failing fields in order, as setContact does.
      const fields: ContactRefusal["fields"] = [];
      if (!contact.email.includes("@")) fields.push("email");
      if (contact.phone !== null && contact.phone.length > 40) fields.push("phone");
      if (fields.length > 0) return { ok: false, error: { kind: "InvalidContact", fields } };
      const saved = JSON.stringify(contact) !== JSON.stringify(stored);
      stored = contact;
      return { ok: true, value: { saved } };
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
      // Through `ports` at call time, so a test can swap a port after the server starts.
      extra: contactEndpoints({
        suggest: async () => ports.suggest?.(),
        read: () => ports.read(),
        save: (c) => ports.save(c),
      }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/settings/contact", headers: withCookie ? { cookie } : {} });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/contact",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("who may call them (NS-298)", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await post(ADA, false);
    expect([read.status, write.status, saves]).toEqual([401, 401, []]);
  });
});

describe("reading the contact details (NS-298)", () => {
  it("answers none before any are saved", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { contact: null }]);
  });

  it("suggests only before saving and keeps failed suggestions optional", async () => {
    ports.suggest = async () => ({ firstName: ADA.firstName });
    expect(JSON.parse((await get()).body)).toEqual({
      contact: null,
      suggestion: { firstName: ADA.firstName },
    });
    expect(saves).toEqual([]);
    ports.suggest = async () => {
      throw new Error("unreadable");
    };
    expect(JSON.parse((await get()).body)).toEqual({ contact: null });
    await post(ADA);
    ports.suggest = async () => ({ firstName: "Other" });
    expect(JSON.parse((await get()).body)).toEqual({ contact: ADA });
  });

  it("answers the saved details", async () => {
    await post(ADA);
    expect(JSON.parse((await get()).body)).toEqual({ contact: ADA });
  });

  it("answers 503 when they can't be read", async () => {
    ports.read = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("saving the contact details (NS-298)", () => {
  it("stores them through the write path and says they were saved", async () => {
    const res = await post({ ...ADA, phone: "+1 555 0100" });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      200,
      { saved: true },
      [{ ...ADA, phone: "+1 555 0100" }],
    ]);
  });

  it("says nothing changed when the details are already saved", async () => {
    await post(ADA);
    expect(JSON.parse((await post(ADA)).body)).toEqual({ saved: false });
  });

  it("names the refused fields only, never their values", async () => {
    const res = await post({ ...ADA, email: "not-an-address" });
    expect([res.status, res.body]).toEqual([400, JSON.stringify({ error: "invalid:email" })]);
  });

  it("names every refused field, in order, joined by commas", async () => {
    const res = await post({ ...ADA, email: "not-an-address", phone: "9".repeat(41) });
    expect([res.status, res.body]).toEqual([400, JSON.stringify({ error: "invalid:email,phone" })]);
  });

  it("refuses a body missing a field before the write path sees it", async () => {
    const res = await post({ firstName: "Ada", lastName: "Example", email: "ada@example.com" });
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("answers 503 when the details can't be stored", async () => {
    ports.save = async () => {
      throw new Error("database down");
    };
    const res = await post(ADA);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
