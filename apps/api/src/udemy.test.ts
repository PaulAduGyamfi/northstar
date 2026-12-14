import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { LlmGateway } from "@northstar/llm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";
import { type UdemyPorts, udemyEndpoints } from "./udemy.js";
import { extractSectionSkills } from "./udemy-skills.js";

const TOKEN = "e".repeat(32);
const TOKEN_SHA = createHash("sha256").update(TOKEN).digest("hex");
const SIGNIN_HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const WEB = "http://northstar.localhost:3100";
const EXT_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

describe("extractSectionSkills", () => {
  it("merges deterministic rules with Claude output and falls back silently on LLM error", async () => {
    const llm: LlmGateway = {
      call: vi.fn().mockResolvedValue({
        kind: "Ok",
        output: { skills: ["AWS IAM", "Zero Trust", "Docker"] },
        record: {},
      }),
    };
    const merged = await extractSectionSkills({
      courseTitle: "Cloud Security",
      sectionTitle: "Section 3: Docker Security & IAM",
      lectureTitles: ["Securing containers", "Least privilege policies"],
      llm,
    });
    expect(merged.map((s) => s.name)).toContain("Docker");
    expect(merged.map((s) => s.name)).toContain("AWS IAM");
    expect(merged.map((s) => s.name)).toContain("Zero Trust");
    expect(merged.find((s) => s.name === "Zero Trust")?.source).toBe("rules_model");

    const brokenLlm: LlmGateway = {
      call: vi.fn().mockRejectedValue(new Error("no key")),
    };
    const fallback = await extractSectionSkills({
      courseTitle: "Backend",
      sectionTitle: "PostgreSQL Indexing",
      lectureTitles: [],
      llm: brokenLlm,
    });
    expect(fallback).toEqual([{ name: "PostgreSQL", source: "rules" }]);
  });
});

describe("udemyEndpoints", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((done) => server?.close(() => done()));
      server = undefined;
    }
  });

  const sampleSnapshot = {
    courseUrl: "https://www.udemy.com/course/kubernetes-bootcamp/learn/lecture/42",
    courseSlug: "kubernetes-bootcamp",
    title: "Kubernetes Bootcamp",
    completedLectures: 4,
    totalLectures: 8,
    watchedMinutes: 40,
    totalMinutes: 80,
    sections: [
      {
        position: 0,
        title: "Section 1: Kubernetes Pods & Services",
        completedLectures: 4,
        totalLectures: 4,
        durationMinutes: 40,
        lectures: [{ title: "Deploying Pods", completed: true }],
      },
      {
        position: 1,
        title: "Section 2: Helm Charts",
        completedLectures: 0,
        totalLectures: 4,
        durationMinutes: 40,
        lectures: [],
      },
    ],
  };

  it("syncs with extension auth, reads courses and decides skills with session auth", async () => {
    const syncCourse = vi.fn().mockResolvedValue({
      courseId: "11111111-1111-4111-8111-111111111111",
      trackKey: "kubernetes-bootcamp",
      percent: 50,
      completedLectures: 4,
      totalLectures: 8,
      completedSections: 1,
      totalSections: 2,
      newSkills: 1,
    });
    const decideSkill = vi.fn().mockResolvedValue({ ok: true as const, status: "added" as const });
    const refreshCareerDna = vi.fn().mockResolvedValue(true);
    const ports: UdemyPorts = {
      readExtractionState: vi.fn().mockResolvedValue({
        courseId: null,
        extractedPositions: new Set<number>(),
      }),
      syncCourse,
      readCourses: vi.fn().mockResolvedValue({
        courses: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            provider: "udemy",
            courseSlug: "kubernetes-bootcamp",
            courseUrl: sampleSnapshot.courseUrl,
            title: sampleSnapshot.title,
            trackKey: "kubernetes-bootcamp",
            completedLectures: 4,
            totalLectures: 8,
            watchedMinutes: 40,
            totalMinutes: 80,
            percent: 50,
            lastSyncedAt: new Date("2026-12-10T10:00:00Z"),
            sections: [
              {
                position: 0,
                title: "Section 1: Kubernetes Pods & Services",
                completedLectures: 4,
                totalLectures: 4,
                durationMinutes: 40,
                completedAt: new Date("2026-12-10T10:00:00Z"),
              },
            ],
          },
        ],
        skills: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            courseId: "11111111-1111-4111-8111-111111111111",
            courseTitle: "Kubernetes Bootcamp",
            sectionTitle: "Section 1: Kubernetes Pods & Services",
            name: "Kubernetes",
            source: "rules",
            status: "pending",
            createdAt: new Date("2026-12-10T10:00:00Z"),
            decidedAt: null,
          },
        ],
      }),
      decideSkill,
      refreshCareerDna,
    };

    const sessions = createSessions(() => 0);
    const cookie = `ns_session=${sessions.open().token}`;
    server = createServer();
    await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
    const config: ApiConfig = {
      signinKeySha256: SIGNIN_HASH,
      port: portOf(server),
      webOrigin: WEB,
    };
    server.on(
      "request",
      createApi({
        config,
        sessions,
        extensionTokenSha256: TOKEN_SHA,
        extra: udemyEndpoints(ports),
      }),
    );

    const unauth = await send(server, {
      method: "POST",
      path: "/growth/udemy-sync",
      headers: { "content-type": "application/json", origin: EXT_ORIGIN },
      body: JSON.stringify(sampleSnapshot),
    });
    expect(unauth.status).toBe(401);

    const synced = await send(server, {
      method: "POST",
      path: "/growth/udemy-sync",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        origin: EXT_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify(sampleSnapshot),
    });
    expect(synced.status).toBe(200);
    expect(JSON.parse(synced.body)).toMatchObject({ synced: true, percent: 50, newSkills: 1 });
    const passedSkills = syncCourse.mock.calls[0]?.[0]?.sectionSkills as Map<
      number,
      { name: string }[]
    >;
    expect(passedSkills.has(0)).toBe(true);
    expect(passedSkills.has(1)).toBe(false);
    expect(passedSkills.get(0)?.map((s) => s.name)).toContain("Kubernetes");

    const coursesRes = await send(server, {
      method: "GET",
      path: "/growth/courses",
      headers: { cookie },
    });
    expect(coursesRes.status).toBe(200);
    const coursesJson = JSON.parse(coursesRes.body) as {
      courses: unknown[];
      skills: { name: string }[];
    };
    expect(coursesJson.courses).toHaveLength(1);
    expect(coursesJson.skills[0]?.name).toBe("Kubernetes");

    const decideRes = await send(server, {
      method: "POST",
      path: "/growth/skills/decide",
      headers: { cookie, origin: WEB, "content-type": "application/json" },
      body: JSON.stringify({
        skillId: "22222222-2222-4222-8222-222222222222",
        decision: "add",
      }),
    });
    expect(decideRes.status).toBe(200);
    expect(JSON.parse(decideRes.body)).toEqual({ status: "added" });
    expect(refreshCareerDna).toHaveBeenCalledTimes(2);
  });
});
