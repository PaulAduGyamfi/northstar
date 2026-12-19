import { createServer } from "node:http";
import { expect, it, onTestFinished, vi } from "vitest";
import { coursePreview } from "./course-preview.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

it("keeps transcript reads session-only and returns editable academic lines only", async () => {
  const server = createServer(),
    sessions = createSessions(() => 0),
    origin = "http://northstar.localhost:3100";
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const scan = vi
    .fn()
    .mockResolvedValueOnce({
      kind: "mixed",
      text: "Student ID 99112233\nGPA 3.9\nLAW 101 Legal research A",
      sha256: "private",
    })
    .mockResolvedValueOnce({ kind: "digital" })
    .mockResolvedValue({ kind: "protected" });
  const read = vi.fn().mockResolvedValue("Course: Patient safety");
  server.on(
    "request",
    createApi({
      sessions,
      config: { port: portOf(server), webOrigin: origin, signinKeySha256: "test" },
      extra: [coursePreview(scan, read)],
    }),
  );
  const cookie = "ns_session=" + sessions.open().token;
  const post = (auth = true) =>
    send(server, {
      path: "/growth/course-preview",
      method: "POST",
      headers: { origin, "content-type": "application/json", ...(auth ? { cookie } : {}) },
      body: JSON.stringify({ contentBase64: Buffer.from("%PDF-1.4 synthetic").toString("base64") }),
    });
  expect((await post(false)).status).toBe(401);
  expect(scan).not.toHaveBeenCalled();
  expect(JSON.parse((await post()).body)).toEqual({
    scanned: true,
    courses: [{ code: "LAW 101", title: "Legal research" }],
  });
  expect(JSON.parse((await post()).body)).toEqual({
    scanned: false,
    courses: [{ title: "Patient safety" }],
  });
  expect((await post()).status).toBe(400);
  expect(read).toHaveBeenCalledTimes(1);
});
