import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { linkedInJobs } from "./linkedin-jobs.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

it("serves job fields only to the session owner and refuses malformed pages", async () => {
  const sessions = createSessions(() => 0);
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const config = {
    signinKeySha256: "a".repeat(64),
    webOrigin: "http://northstar.localhost:3100",
    port: portOf(server),
  };
  const read = vi.fn(async (_page: number) => ({
    state: "connected" as const,
    more: false,
    jobs: [
      {
        postingId: "1234",
        title: "  Account   manager ",
        company: "Globex",
        location: "Boston",
        seen: new Date("2026-12-15T12:00:00Z"),
        jobId: null,
        closed: false,
        digest: "private",
      },
    ],
  }));
  server.on("request", createApi({ config, sessions, extra: [linkedInJobs(read)] }));
  try {
    const get = (page: string, cookie = "") =>
      send(server, { method: "GET", path: `/jobs/linkedin?page=${page}`, headers: { cookie } });
    const cookie = `ns_session=${sessions.open().token}`;
    expect((await get("1")).status).toBe(401);
    expect((await get("0", cookie)).status).toBe(400);
    expect((await get("1.2", cookie)).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
    const response = await get("2", cookie);
    expect(read).toHaveBeenCalledWith(2);
    expect(response.status).toBe(200);
    expect(response.body).toContain("Account manager");
    expect(response.body).not.toContain("private");
    read.mockRejectedValueOnce(new Error("private"));
    const failed = await get("1", cookie);
    expect(failed.status).toBe(503);
    expect(failed.body).not.toContain("private");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
