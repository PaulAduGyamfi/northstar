import { createServer, type Server } from "node:http";
import type { AddressRefusal } from "@northstar/db";
import type { PostalAddress } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AddressPorts, addressEndpoints } from "./address.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Your postal address" on Settings (NS-391) over a real http server, with the database faked.
// An invented street and town only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const HOME: PostalAddress = {
  country: "United States",
  addressLine1: "1 Example Way",
  addressLine2: null,
  city: "Testville",
  region: "NY",
  postalCode: "00000",
  county: null,
};

let server: Server;
let cookie: string;
let saves: PostalAddress[];
let ports: AddressPorts;

beforeEach(async () => {
  saves = [];
  let stored: PostalAddress | null = null;
  ports = {
    read: async () => stored,
    save: async (address) => {
      saves.push(address);
      // A stand-in for setAddress's own check: a city and a postal code of at most 20.
      const fields: AddressRefusal["fields"] = [];
      if (address.city.trim() === "") fields.push("city");
      if (address.postalCode.length > 20) fields.push("postalCode");
      if (fields.length > 0) return { ok: false, error: { kind: "InvalidAddress", fields } };
      const saved = JSON.stringify(address) !== JSON.stringify(stored);
      stored = address;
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
      extra: addressEndpoints({ read: () => ports.read(), save: (a) => ports.save(a) }),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/settings/address", headers: withCookie ? { cookie } : {} });

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/settings/address",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("who may call them", () => {
  it("refuses a request without a session with 401, and stores nothing", async () => {
    const read = await get(false);
    const write = await post(HOME, false);
    expect([read.status, write.status, saves]).toEqual([401, 401, []]);
  });
});

describe("reading the postal address", () => {
  it("answers none before one is saved", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { address: null }]);
  });

  it("answers the saved address", async () => {
    await post(HOME);
    expect(JSON.parse((await get()).body)).toEqual({ address: HOME });
  });

  it("answers 503 when it can't be read", async () => {
    ports.read = async () => {
      throw new Error("database down");
    };
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("saving the postal address", () => {
  it("stores it through the write path and says it was saved", async () => {
    const res = await post({ ...HOME, county: "Test County" });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      200,
      { saved: true },
      [{ ...HOME, county: "Test County" }],
    ]);
  });

  it("says nothing changed when the address is already saved", async () => {
    await post(HOME);
    expect(JSON.parse((await post(HOME)).body)).toEqual({ saved: false });
  });

  it("names every refused field, never a value", async () => {
    const res = await post({ ...HOME, city: " ", postalCode: "9".repeat(21) });
    expect([res.status, res.body]).toEqual([
      400,
      JSON.stringify({ error: "invalid:city,postalCode" }),
    ]);
  });

  it("refuses a body missing a field before the write path sees it", async () => {
    const { county: _, ...partial } = HOME;
    const res = await post(partial);
    expect([res.status, saves]).toEqual([400, []]);
  });

  it("answers 503 when the address can't be stored", async () => {
    ports.save = async () => {
      throw new Error("database down");
    };
    const res = await post(HOME);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});
