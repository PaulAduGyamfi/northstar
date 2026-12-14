import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CareerDnaGrowthPorts, careerDnaGrowthEndpoints } from "./career-dna-growth.js";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef";
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

function defaultPorts(): CareerDnaGrowthPorts {
  return {
    courses: async () => ({
      courses: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          provider: "udemy",
          courseSlug: "aws-saa",
          courseUrl: "https://www.udemy.com/course/aws-saa/",
          title: "AWS Solutions Architect",
          trackKey: "aws-saa",
          completedLectures: 12,
          totalLectures: 20,
          watchedMinutes: 90,
          totalMinutes: 150,
          percent: 60,
          lastSyncedAt: new Date("2026-12-14T12:00:00Z"),
          sections: [
            {
              position: 0,
              title: "IAM & Security",
              completedLectures: 10,
              totalLectures: 10,
              durationMinutes: 60,
              completedAt: new Date("2026-12-13T12:00:00Z"),
            },
            {
              position: 1,
              title: "VPC Networking",
              completedLectures: 2,
              totalLectures: 10,
              durationMinutes: 90,
              completedAt: null,
            },
          ],
        },
      ],
      skills: [
        {
          id: "00000000-0000-4000-8000-000000000011",
          courseId: "00000000-0000-4000-8000-000000000001",
          courseTitle: "AWS Solutions Architect",
          sectionTitle: "IAM & Security",
          name: "AWS IAM",
          source: "rules",
          status: "added",
          createdAt: new Date("2026-12-13T12:00:00Z"),
          decidedAt: new Date("2026-12-14T08:00:00Z"),
        },
        {
          id: "00000000-0000-4000-8000-000000000012",
          courseId: "00000000-0000-4000-8000-000000000001",
          courseTitle: "AWS Solutions Architect",
          sectionTitle: "IAM & Security",
          name: "Amazon S3",
          source: "rules",
          status: "pending",
          createdAt: new Date("2026-12-13T12:00:00Z"),
          decidedAt: null,
        },
        {
          id: "00000000-0000-4000-8000-000000000013",
          courseId: "00000000-0000-4000-8000-000000000001",
          courseTitle: "AWS Solutions Architect",
          sectionTitle: "IAM & Security",
          name: "Dismissed Skill",
          source: "rules",
          status: "dismissed",
          createdAt: new Date("2026-12-13T12:00:00Z"),
          decidedAt: new Date("2026-12-14T09:00:00Z"),
        },
      ],
    }),
    projects: async () => [
      {
        id: "00000000-0000-4000-8000-000000000021",
        provider: "claude",
        projectUrl: "https://claude.ai/public/artifacts/example",
        title: "Terraform Lab Runner",
        trackKey: "terraform-lab",
        status: "done",
        percent: 100,
        completedItems: 4,
        totalItems: 4,
        notes: "Built automated AWS VPC modules",
        createdAt: new Date("2026-12-10T10:00:00Z"),
        updatedAt: new Date("2026-12-14T10:00:00Z"),
      },
    ],
    tracks: async () => ({
      version: 2,
      tracks: [
        {
          key: "aws-saa",
          name: "AWS Solutions Architect",
          type: "cert",
          status: "active",
          priority: 5,
          target: "2027-02-01",
          untouchedDays: 7,
          next: null,
          lastTouchedAt: new Date("2026-12-14T10:00:00Z"),
          milestones: [
            { title: "Finish IAM labs", doneOn: "2026-12-12" },
            { title: "Take practice exam", doneOn: null },
          ],
        },
        {
          key: "terraform-lab",
          name: "Terraform Lab Runner",
          type: "project",
          status: "done",
          priority: 4,
          target: null,
          untouchedDays: 7,
          next: null,
          lastTouchedAt: new Date("2026-12-14T10:00:00Z"),
          milestones: [{ title: "Deploy staging cluster", doneOn: "2026-12-14" }],
        },
      ],
    }),
  };
}

let server: Server;
let cookie: string;
let failRead: boolean;

beforeEach(async () => {
  failRead = false;
  const base = defaultPorts();
  const ports: CareerDnaGrowthPorts = {
    courses: async () => {
      if (failRead) throw new Error("db down");
      return base.courses();
    },
    projects: base.projects,
    tracks: base.tracks,
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extensionTokenSha256: EXT_HASH,
      extra: careerDnaGrowthEndpoints(ports),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

describe("GET /career-dna/growth", () => {
  it("requires Paul's session", async () => {
    const res = await send(server, { method: "GET", path: "/career-dna/growth", headers: {} });
    expect(res.status).toBe(401);
  });

  it("returns confirmed skills, pending count, courses, projects and completed milestones", async () => {
    const res = await send(server, {
      method: "GET",
      path: "/career-dna/growth",
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      skills: [
        {
          id: "00000000-0000-4000-8000-000000000011",
          name: "AWS IAM",
          courseTitle: "AWS Solutions Architect",
          sectionTitle: "IAM & Security",
          addedAt: "2026-12-14T08:00:00.000Z",
        },
      ],
      pendingSkillsCount: 1,
      courses: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          title: "AWS Solutions Architect",
          percent: 60,
          completedSections: 1,
          totalSections: 2,
        },
      ],
      projects: [
        {
          id: "00000000-0000-4000-8000-000000000021",
          title: "Terraform Lab Runner",
          status: "done",
          percent: 100,
        },
      ],
      milestones: [
        {
          trackName: "Terraform Lab Runner",
          title: "Deploy staging cluster",
          doneOn: "2026-12-14",
        },
        {
          trackName: "AWS Solutions Architect",
          title: "Finish IAM labs",
          doneOn: "2026-12-12",
        },
      ],
      tracksActive: 1,
      tracksDone: 1,
    });
  });

  it("returns 503 when storage fails", async () => {
    failRead = true;
    const res = await send(server, {
      method: "GET",
      path: "/career-dna/growth",
      headers: { cookie },
    });
    expect(res.status).toBe(503);
  });
});
