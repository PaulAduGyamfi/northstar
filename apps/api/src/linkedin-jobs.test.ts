import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { alertCompanyLink, linkedInJobs } from "./linkedin-jobs.js";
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

it("saves only the employer URL for an explicitly selected alert behind the session", async () => {
  const sessions = createSessions(() => 0);
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const config = {
    signinKeySha256: "a".repeat(64),
    webOrigin: "http://northstar.localhost:3100",
    port: portOf(server),
  };
  const save = vi.fn(async (_postingId: string, _url: string) => true);
  server.on("request", createApi({ config, sessions, extra: [alertCompanyLink(save)] }));
  try {
    const cookie = `ns_session=${sessions.open().token}`;
    const post = (url: string, signedIn = true, postingId = "123") =>
      send(server, {
        method: "POST",
        path: "/jobs/linkedin/company-link",
        headers: {
          origin: config.webOrigin,
          "content-type": "application/json",
          ...(signedIn ? { cookie } : {}),
        },
        body: JSON.stringify({ postingId, url }),
      });
    const url = "https://jobs.example.com/en_US/careers/JobDetail?jobId=123&source=SN_LinkedIn";
    expect((await post(url, false)).status).toBe(401);
    expect((await post(url, true, "123?tracking")).status).toBe(400);
    expect((await post("https://www.linkedin.com/jobs/view/123")).status).toBe(400);
    expect(
      (await post("https://www.linkedin.com/safety/go/?url=https%3A%2F%2Flocalhost%2Ftest")).status,
    ).toBe(400);
    expect(save).not.toHaveBeenCalled();
    const response = await post(
      `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(url)}&amp;mt=hidden`,
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ url });
    expect(save).toHaveBeenCalledWith("123", url);
    save.mockResolvedValueOnce(false);
    expect((await post(url)).status).toBe(404);
    save.mockRejectedValueOnce(new Error("private"));
    expect((await post(url)).body).not.toContain("private");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
