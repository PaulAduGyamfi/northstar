import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addAiProject } from "./ai-project-write.js";
import type { Db } from "./db.js";
import { readGrowthEvidence } from "./growth-evidence.js";
import { setGrowthTracks } from "./growth-write.js";
import { createTestDb, seedApplication } from "./test/pglite.js";
import { decideLearnedSkill, readUdemyCourses, syncUdemyCourse } from "./udemy-write.js";

const T1 = new Date("2026-12-10T10:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "discovered");
  candidateId = CandidateId.parse(seeded.candidateId);
});

afterEach(async () => {
  await close();
});

describe("readGrowthEvidence", () => {
  it("returns empty when nothing has progressed in Grow", async () => {
    expect(await readGrowthEvidence(db, candidateId)).toEqual([]);
  });

  it("collects confirmed skills, completed course sections, progressed projects, done milestones and done tracks", async () => {
    await syncUdemyCourse(db, {
      candidateId,
      snapshot: {
        courseUrl: "https://www.udemy.com/course/aws-saa-hands-on/",
        courseSlug: "aws-saa-hands-on",
        title: "AWS Solutions Architect",
        completedLectures: 5,
        totalLectures: 10,
        watchedMinutes: 50,
        totalMinutes: 100,
        sections: [
          {
            position: 0,
            title: "IAM & Security",
            completedLectures: 5,
            totalLectures: 5,
            durationMinutes: 50,
          },
          {
            position: 1,
            title: "VPC Networking",
            completedLectures: 0,
            totalLectures: 5,
            durationMinutes: 50,
          },
        ],
      },
      sectionSkills: new Map([
        [
          0,
          [
            { name: "AWS IAM", source: "rules" },
            { name: "Docker", source: "rules" },
          ],
        ],
      ]),
      now: T1,
    });

    const courses = await readUdemyCourses(db, candidateId);
    const iam = courses.skills.find((s) => s.name === "AWS IAM");
    const docker = courses.skills.find((s) => s.name === "Docker");
    expect(iam && docker).toBeTruthy();
    if (!iam || !docker) return;

    // Only added skills count; pending and dismissed stay out.
    await decideLearnedSkill(db, { candidateId, skillId: iam.id, decision: "add", now: T1 });
    await decideLearnedSkill(db, { candidateId, skillId: docker.id, decision: "dismiss", now: T1 });

    // Progressed AI project counts; 0% project stays out.
    await addAiProject(db, {
      candidateId,
      projectUrl: "https://claude.ai/public/artifacts/terraform-lab",
      title: "Terraform VPC Lab",
      notes: "Built reusable AWS network modules",
      percent: 50,
      now: T1,
    });
    await addAiProject(db, {
      candidateId,
      projectUrl: "https://claude.ai/public/artifacts/unstarted-idea",
      title: "Unstarted Idea",
      percent: 0,
      now: T1,
    });

    // Completed milestones and finished tracks without milestones count.
    await setGrowthTracks(db, {
      candidateId,
      tracks: [
        {
          key: "k8s-labs",
          name: "Kubernetes Production Labs",
          type: "project",
          status: "active",
          priority: 4,
          target: null,
          untouchedDays: 7,
          next: null,
          goal: "Deploy resilient services",
          milestones: [
            { title: "Deployed cluster monitoring", doneOn: "2026-12-12" },
            { title: "Run chaos test", doneOn: null },
          ],
        },
        {
          key: "terraform-skill",
          name: "Terraform",
          type: "skill",
          status: "done",
          priority: 3,
          target: null,
          untouchedDays: 7,
          next: null,
          goal: "Infrastructure as code",
        },
      ],
    });

    const evidence = await readGrowthEvidence(db, candidateId);
    expect(evidence.map((e) => [e.kind, e.what, e.how])).toEqual([
      ["skill", "AWS IAM", ["AWS IAM"]],
      ["course_section", "AWS Solutions Architect: IAM & Security", []],
      ["project", "Terraform VPC Lab", []],
      ["milestone", "Kubernetes Production Labs: Deployed cluster monitoring", []],
      ["track", "Terraform", ["Terraform"]],
    ]);
    expect(evidence.every((e) => /^[0-9a-f-]{36}$/.test(e.id))).toBe(true);
  });
});
