import { createServer } from "node:http";
import { expect, it } from "vitest";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";
import { verificationEndpoints } from "./verification.js";

it("requires a session and refuses invalid coordinates, codes and targets", async () => {
  const sessions = createSessions(() => 0);
  const cookie = `ns_session=${sessions.open().token}`;
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://northstar.localhost:3100";
  const path = "/verification";
  const id = "00000000-0000-4000-8000-000000000001";
  let pending: unknown[] = [];
  server.on(
    "request",
    createApi({
      sessions,
      config: { port: portOf(server), webOrigin: origin, signinKeySha256: "test" },
      extra: verificationEndpoints({
        list: async () => pending,
        act: async (_, input) =>
          input.action === "click" && input.refresh
            ? { clicked: true, next: { ticket: id, image: "YWJj" } }
            : null,
      }),
    }),
  );
  try {
    expect((await send(server, { method: "GET", path, headers: {} })).status).toBe(401);
    const response = await send(server, { method: "GET", path, headers: { cookie } });
    expect(JSON.parse(response.body)).toEqual({ pending: [] });
    // The site that asked reaches the app; any other name is refused.
    const waiting = { id, kind: "captcha", applicationId: id, expiresAt: 1 };
    const read = () => send(server, { method: "GET", path, headers: { cookie } });
    pending = [{ ...waiting, site: "Lever" }];
    expect(JSON.parse((await read()).body)).toEqual({ pending });
    pending = [{ ...waiting, site: "example.com" }];
    expect((await read()).status).toBe(503);
    const post = (body: unknown, auth = true) =>
      send(server, {
        method: "POST",
        path,
        headers: { origin, "content-type": "application/json", ...(auth ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
    expect((await post({ id, action: "view" }, false)).status).toBe(401);
    expect((await post({ id, action: "view" })).status).toBe(409);
    const pick = { id, action: "click", x: 0.1, y: 0.2, ticket: id, refresh: true };
    expect(JSON.parse((await post(pick)).body)).toEqual({
      clicked: true,
      next: { ticket: id, image: "YWJj" },
    });
    for (const value of [
      { ...pick, refresh: "true" },
      { id: "../", action: "view" },
      { id, action: "click", x: 1, y: 0, ticket: id },
      { id, action: "code", ticket: id, code: "bad" },
      { id, action: "view", url: "https://example.com" },
    ]) {
      expect((await post(value)).status).toBe(400);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
