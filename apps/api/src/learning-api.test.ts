import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { expect, it, onTestFinished, vi } from "vitest";
import { learningEndpoints } from "./learning-api.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

it("keeps public proof, extension imports and review permissions separate", async () => {
  const server = createServer(),
    sessions = createSessions(() => 0),
    origin = "http://northstar.localhost:3100";
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const change = vi.fn().mockResolvedValue("changed"),
    refresh = vi.fn().mockResolvedValue(true),
    badges = vi.fn().mockResolvedValue([]);
  const key = "e".repeat(32);
  server.on(
    "request",
    createApi({
      sessions,
      config: {
        port: portOf(server),
        webOrigin: origin,
        signinKeySha256: "test",
      },
      extensionTokenSha256: createHash("sha256").update(key).digest("hex"),
      extra: learningEndpoints({ list: async () => [], change, refresh, badges }),
    }),
  );
  const cookie = "ns_session=" + sessions.open().token;
  const post = (input: unknown, auth = "session", path = "/growth/evidence") =>
    send(server, {
      path,
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(auth === "session"
          ? { origin, cookie }
          : auth === "ext"
            ? {
                origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
                authorization: "Bearer " + key,
              }
            : { origin }),
      },
      body: JSON.stringify(input),
    });
  const data = {
    action: "academic",
    course: { institution: "Example School", title: "Lesson planning" },
    skills: [],
  };
  expect((await post(data, "none")).status).toBe(401);
  expect((await post({ ...data, attributionMode: "verified" })).status).toBe(400);
  expect((await post(data, "ext")).status).not.toBe(200);
  expect(change).not.toHaveBeenCalled();
  expect((await post(data)).status).toBe(200);
  expect(change).toHaveBeenCalledWith({
    action: "propose",
    items: [
      { item: expect.objectContaining({ skills: ["Lesson planning"] }), mode: "self_reported" },
    ],
  });
  expect(
    (await post({ action: "badge", url: "https://www.credential.net/abc", verifyMailbox: false }))
      .status,
  ).toBe(422);
  expect(badges).toHaveBeenCalledWith("https://www.credential.net/abc", false);
  expect(
    (await post({ action: "export", file: "Courses.csv", csv: "Name,Url\nSQL,private" })).status,
  ).toBe(200);
  expect(JSON.stringify(change.mock.calls)).not.toContain("private");
  expect(
    (
      await post(
        {
          provider: "edx",
          courseId: "sql",
          title: "SQL",
          completedModules: ["SQL"],
          completed: true,
        },
        "ext",
        "/growth/course-sync",
      )
    ).status,
  ).toBe(200);
  expect(change).toHaveBeenLastCalledWith({
    action: "propose",
    items: [{ item: expect.objectContaining({ skills: ["SQL"] }), mode: "active_tab" }],
  });
});
