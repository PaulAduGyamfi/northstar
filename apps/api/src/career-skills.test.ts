import { createServer } from "node:http";
import { CandidateId } from "@northstar/domain";
import { expect, it, vi } from "vitest";
import { careerSkillEndpoints, careerSkills, concurrentSkillReads } from "./career-skills.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, send } from "./test/http.js";

const data = (): Parameters<typeof careerSkills>[0] => ({
  base: {
    sourceId: "resume",
    skills: ["Rust"],
    atoms: [{ id: "r", what: "Built a service", how: ["TypeScript"] }],
  },
  resume: {
    skills: ["Rust"],
    atoms: [{ id: "r", quote: "Built a service using TypeScript and Postgres." }],
  },
  linkedin: {
    skills: ["POSTGRESQL", "Docker"],
    atoms: [{ id: "l", quote: "Built NodeJS apps", what: "Built NodeJS apps", how: [] }],
  },
  site: {
    skills: [],
    atoms: [
      { id: "s", quote: "No experience with Rust.", what: "No experience with Rust.", how: [] },
    ],
  },
  stories: [{ action: "Introduced technical writing and mentoring." }],
  growth: {
    atoms: [{ id: "c", what: "Redis", how: ["Redis"], quote: "Redis course", kind: "skill" }],
    projects: [{ id: "m", title: "Ansible", notes: "Implemented Kafka streams" }],
    samples: [
      {
        id: "w",
        sample: {
          kind: "case_study",
          title: "PHP",
          contribution: "Use SQLite",
          skills: ["Docker"],
          url: null,
        },
      },
    ],
    finishedSkills: ["Custom skill"],
    github: [
      {
        repositoryUrl: "https://github.com/example/python",
        username: "coder",
        fork: false,
        stars: 10,
        forks: 2,
        pushedAt: null,
        languages: [{ name: "Python", bytes: 1234 }],
        repositorySkills: [{ name: "Python", sources: ["languages", "files", "topics"] }],
        commits: [{ sha: "a".repeat(40), languages: ["TypeScript"], tools: ["Docker"] }],
        attribution: "matched",
        projectId: "g",
        snapshotId: "gh",
        savedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  },
});

it("combines only current, attributed or selected evidence, with source labels and stable role citations", () => {
  const input = data();
  const { skills, profile } = careerSkills(input);
  const byName = Object.fromEntries(skills.map((s) => [s.name, s.sources]));
  expect(byName).toEqual({
    Docker: ["linkedin", "github", "sample"],
    TypeScript: ["resume", "github"],
    Rust: ["resume"],
    PostgreSQL: ["resume", "linkedin"],
    "Node.js": ["linkedin"],
    "technical writing": ["story"],
    mentoring: ["story"],
    Redis: ["course"],
    "Apache Kafka": ["project"],
    "Custom skill": ["track"],
  });
  expect(skills[0]?.name).toBe("Docker");
  expect(profile?.atoms).toContainEqual({ id: "g", what: "", how: ["TypeScript", "Docker"] });
  expect(profile?.atoms).toContainEqual({ id: "l", what: "", how: ["Node.js"] });
  expect(profile?.atoms).toContainEqual({ id: "s", what: "", how: [] });
  expect(input.base?.atoms[0]?.how).toEqual(["TypeScript"]);
});
it("shows tools from attributed additions before a resume exists and drops retired or unattributed evidence", () => {
  const input = data();
  input.base = null;
  input.resume = null;
  const p = input.growth.github[0];
  if (!p) throw Error("Missing fixture");
  p.commits = [{ sha: "a".repeat(40), languages: [], tools: ["Terraform"] }];
  const found = careerSkills(input);
  expect(found.profile).toBeNull();
  expect(found.skills).toContainEqual({ name: "Terraform", sources: ["github"] });
  for (const changed of [{ fork: true }, { attribution: "none" as const }, { username: null }]) {
    const next = careerSkills({
      ...input,
      growth: { ...input.growth, github: [{ ...p, ...changed }], samples: [] },
    });
    expect(next.skills.flatMap((s) => s.sources)).not.toContain("github");
    expect(next.skills.flatMap((s) => s.sources)).not.toContain("sample");
  }
});
it("coalesces only concurrent reads per owner and retries after failure", async () => {
  const id = CandidateId.parse("11111111-1111-4111-8111-111111111111");
  const other = CandidateId.parse("22222222-2222-4222-8222-222222222222");
  const read = vi.fn(async () => careerSkills(data())).mockRejectedValueOnce(new Error("retry"));
  const load = concurrentSkillReads(read);
  const first = load(id);
  expect(load(id)).toBe(first);
  expect(load(other)).not.toBe(first);
  await expect(first).rejects.toThrow("retry");
  await load(id);
  await load(id);
  expect(read).toHaveBeenCalledTimes(4);
});
it("restricts the inventory to the owner's session and never returns source text, internal IDs or links", async () => {
  const server = createServer();
  const sessions = createSessions(() => 0);
  const cookie = `ns_session=${sessions.open().token}`;
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const read = vi.fn(async () => careerSkills(data()));
    server.on(
      "request",
      createApi({
        config: {
          signinKeySha256: "a".repeat(64),
          port: portOf(server),
          webOrigin: "http://northstar.localhost:3100",
        },
        sessions,
        extra: careerSkillEndpoints(read),
      }),
    );
    const req = { method: "GET", path: "/career-dna/skills" };
    expect((await send(server, req)).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    const result = await send(server, { ...req, headers: { cookie } });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ skills: careerSkills(data()).skills });
    expect(result.body).not.toMatch(/github.com|coder|Built a service|sourceId|projectId|atomId/);
  } finally {
    server.close();
  }
});
