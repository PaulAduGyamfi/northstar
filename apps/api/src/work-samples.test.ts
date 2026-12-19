import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resumeBytesToText } from "@northstar/profile";
import { expect, it, onTestFinished, vi } from "vitest";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";
import { workSampleEndpoints } from "./work-samples.js";

async function sampleApi(suffix = "") {
  const sessions = createSessions(() => 0);
  const cookie = `ns_session=${sessions.open().token}`;
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://northstar.localhost:3100";
  const path = `/growth/work-samples${suffix}`;
  const readText = vi.fn(resumeBytesToText);
  const change = vi.fn().mockResolvedValue("changed");
  const refresh = vi.fn().mockRejectedValue(Error("offline"));
  server.on(
    "request",
    createApi({
      sessions,
      config: { port: portOf(server), webOrigin: origin, signinKeySha256: "test" },
      extra: workSampleEndpoints({ list: async () => [], change, refresh, readText }),
    }),
  );
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const post = (body: unknown, auth = true) =>
    send(server, {
      path,
      method: "POST",
      headers: { origin, "content-type": "application/json", ...(auth ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  return { server, path, post, readText, change, refresh };
}

it("requires a session, checks milestone links and distinguishes a delayed report from a failed write", async () => {
  const { server, path, post, change, refresh } = await sampleApi();
  const requestId = randomUUID();
  const sample = {
    kind: "pull",
    url: "https://github.com/example/clinic/pull/25",
    title: "Patient intake",
    contribution: "Designed a shorter form",
    skills: ["Accessibility"],
  };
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
});

it("previews only skill names from documents and notes without saving a sample", async () => {
  const { post, readText, change, refresh } = await sampleApi("/skills");
  for (const ext of ["pdf", "docx"]) {
    const fixture = new URL(
      `../../../packages/profile/src/test/fixtures/sample.${ext}`,
      import.meta.url,
    );
    const contentBase64 = await readFile(fixture, "base64");
    const result = await post({ fileName: `private.${ext}`, contentBase64 });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ skills: ["Go", "PostgreSQL"] });
    expect(readText).toHaveBeenLastCalledWith(`sample.${ext}`, expect.any(Uint8Array));
  }
  const text = "Built a Python tool with Docker. No SQL.";
  const contentBase64 = Buffer.from("Private details. ".repeat(2000) + text).toString("base64");
  for (const input of [{ fileName: "private.MD", contentBase64 }, { text }]) {
    expect(JSON.parse((await post(input)).body)).toEqual({ skills: ["Python", "Docker"] });
  }
  expect(readText).toHaveBeenCalledTimes(3);
  expect(change).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it("checks session and format before reading and keeps rejected file contents private", async () => {
  const { post, readText, change } = await sampleApi("/skills");
  const input = { fileName: "sample.txt", contentBase64: Buffer.from("Python").toString("base64") };
  expect((await post(input, false)).status).toBe(401);
  for (const invalid of [
    { ...input, fileName: "sample.pdf" },
    { ...input, fileName: "sample.zip" },
    { ...input, contentBase64: "????" },
    { ...input, text: "extra" },
    { text: "x".repeat(301) },
  ])
    expect((await post(invalid)).status).toBe(400);
  expect(readText).not.toHaveBeenCalled();
  readText.mockRejectedValueOnce(Error("private details"));
  const failure = await post(input);
  expect(failure.status).toBe(400);
  expect(JSON.parse(failure.body)).toEqual({ error: "unreadable" });
  readText.mockResolvedValueOnce("x".repeat(200001));
  expect(JSON.parse((await post(input)).body)).toEqual({ error: "too_large" });
  expect(change).not.toHaveBeenCalled();
});
