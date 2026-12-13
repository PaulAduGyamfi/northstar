import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { profileAnswerEndpoints } from "./profile-answers.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const WEB = "http://northstar.localhost:3100";
let server: Server;
let cookie: string;
let saved: Map<string, string>;

beforeEach(async () => {
  saved = new Map();
  const sessions = createSessions(() => 0);
  server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const config: ApiConfig = {
    signinKeySha256: "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef",
    port: portOf(server),
    webOrigin: WEB,
  };
  const handler = createApi({
    config,
    sessions,
    extra: profileAnswerEndpoints({
      read: async (id) => saved.get(id) ?? null,
      save: async (id, text) => {
        saved.set(id, text);
        return { saved: true };
      },
    }),
  });
  server.on("request", handler);
  cookie = `ns_session=${sessions.open().token}`;
});
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const call = (method: "GET" | "POST", body?: unknown, auth = true) =>
  send(server, {
    method,
    path: "/profile/answers",
    headers: {
      ...(method === "POST" ? { origin: WEB, "content-type": "application/json" } : {}),
      ...(auth ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe("profile narrative answers", () => {
  it("lists common reusable questions and saves a user's answer for later forms", async () => {
    const before = await call("GET");
    const items = JSON.parse(before.body).items as { canonicalId: string; text: string | null }[];
    expect(items.find((item) => item.canonicalId === "about-yourself")?.text).toBe(null);
    expect(
      (await call("POST", { canonicalId: "about-yourself", text: "I build web apps." })).status,
    ).toBe(200);
    expect(
      JSON.parse((await call("GET")).body).items.find(
        (item: { canonicalId: string }) => item.canonicalId === "about-yourself",
      ).text,
    ).toBe("I build web apps.");
  });

  it("requires a session and rejects non-reusable or empty answers", async () => {
    expect((await call("GET", undefined, false)).status).toBe(401);
    expect((await call("POST", { canonicalId: "why-this-company", text: "X" })).status).toBe(400);
    expect((await call("POST", { canonicalId: "about-yourself", text: " " })).status).toBe(400);
    expect(saved.size).toBe(0);
  });
});
