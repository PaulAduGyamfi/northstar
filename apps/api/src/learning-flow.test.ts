import { createServer } from "node:http";
import { changeLearning, learningHistory, readCareerGrowth } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { expect, it, onTestFinished } from "vitest";
import { learningEndpoints } from "./learning-api.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

it("carries one confirmed skill from a private import to the rubric and withdraws it on removal", async () => {
  const { db, close } = await createTestDb();
  onTestFinished(close);
  const owner = CandidateId.parse((await seedApplication(db, "discovered")).candidateId);
  const sessions = createSessions(() => 0),
    server = createServer(),
    origin = "http://northstar.localhost:3100";
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const reports: string[][] = [];
  server.on(
    "request",
    createApi({
      sessions,
      config: { webOrigin: origin, signinKeySha256: "test", port: portOf(server) },
      extra: learningEndpoints({
        list: () => learningHistory(db, owner),
        change: (action) => changeLearning(db, owner, action),
        badges: async () => [],
        refresh: async () => {
          reports.push((await readCareerGrowth(db, owner)).flatMap((a) => a.how));
          return true;
        },
      }),
    }),
  );
  const headers = {
    cookie: "ns_session=" + sessions.open().token,
    origin,
    "content-type": "application/json",
  };
  const path = "/growth/evidence";
  const post = (input: unknown) =>
    send(server, { headers, path, method: "POST", body: JSON.stringify(input) });
  async function view() {
    const r = await send(server, { headers, path, method: "GET" });
    expect(r.status).toBe(200);
    return JSON.parse(r.body);
  }
  const entry = {
    action: "academic",
    course: { institution: "Example College", title: "Patient safety and care planning" },
    skills: [],
  };
  expect((await post(entry)).status).toBe(200);
  const pending = await view();
  expect(pending.support).toEqual([]);
  const review = { action: "review", id: pending.items[0].id, skills: ["Patient safety"] };
  expect((await post(review)).status).toBe(200);
  expect((await post(review)).status).toBe(409);
  expect((await post(entry)).status).toBe(200);
  const confirmed = await view();
  expect(confirmed.support).toEqual([
    expect.objectContaining({ skill: "Patient safety", weight: 35, tier: "coursework" }),
  ]);
  expect(confirmed.coverage).toContainEqual(
    expect.objectContaining({ family: "healthcare", matched: 1 }),
  );
  expect((await post({ action: "remove", id: confirmed.items[0].id })).status).toBe(200);
  expect((await view()).items).toEqual([]);
  expect(reports).toEqual([[], ["Patient safety"], []]);
}, 30000);
