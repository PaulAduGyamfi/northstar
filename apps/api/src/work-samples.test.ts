import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";
import { workSampleEndpoints } from "./work-samples.js";

it("requires a session, checks milestone links and distinguishes a delayed report from a failed write", async () => {
  const sessions = createSessions(() => 0);
  const cookie = `ns_session=${sessions.open().token}`;
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://northstar.localhost:3100";
  const path = "/growth/work-samples";
  const change = vi.fn().mockResolvedValue("changed");
  const refresh = vi.fn().mockRejectedValue(Error("offline"));
  server.on(
    "request",
    createApi({
      sessions,
      config: { port: portOf(server), webOrigin: origin, signinKeySha256: "test" },
      extra: workSampleEndpoints({ list: async () => [], change, refresh }),
    }),
  );
  try {
    const requestId = randomUUID();
    const sample = {
      kind: "pull",
      url: "https://github.com/example/clinic/pull/25",
      title: "Patient intake",
      contribution: "Designed a shorter form",
      skills: ["Accessibility"],
    };
    const post = (body: unknown, auth = true) =>
      send(server, {
        path,
        method: "POST",
        headers: { origin, "content-type": "application/json", ...(auth ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
    const input = { action: "add", requestId, sample };
    expect((await send(server, { path, method: "GET", headers: {} })).status).toBe(401);
    expect((await post(input, false)).status).toBe(401);
    expect(
      (await post({ ...input, sample: { ...sample, url: "https://github.com/example/clinic" } }))
        .status,
    ).toBe(400);
    expect(change).not.toHaveBeenCalled();
    expect(JSON.parse((await post(input)).body)).toEqual({ changed: true, careerDnaLater: true });
    expect(change).toHaveBeenCalledWith(input);
    change.mockResolvedValueOnce("duplicate");
    expect((await post(input)).status).toBe(409);
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
