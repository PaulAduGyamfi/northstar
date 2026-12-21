import { createHash } from "node:crypto";
import { PREFERENCE_DEFAULTS } from "@northstar/db";
import { describe, expect, it } from "vitest";
import { matchRequirements, namesTerm } from "./match.js";
import { jobFingerprint, REQUIREMENT_BULLET, scoreJob } from "./score.js";
import { JOB, PREFS, PROFILE } from "./test/sample.js";

describe("namesTerm", () => {
  it("finds a technology as a whole name ignoring case", () => {
    expect(namesTerm("5+ years with typescript", "TypeScript")).toBe(true);
  });

  it("doesn't find Go inside Google", () => {
    expect(namesTerm("Experience at Google", "Go")).toBe(false);
  });

  it("doesn't find C inside C# or C++", () => {
    expect([namesTerm("C# and .NET", "C"), namesTerm("Modern C++", "C")]).toEqual([false, false]);
  });

  it("finds a name with symbols such as C# or Node.js", () => {
    expect([namesTerm("C# and .NET", "C#"), namesTerm("Node.js services", "Node.js")]).toEqual([
      true,
      true,
    ]);
  });
});

describe("matchRequirements (MAT-002)", () => {
  it("cites the first atom whose terms the requirement names, with the term", () => {
    const r = matchRequirements([{ text: "PostgreSQL at scale", kind: "must" }], PROFILE);
    expect(r.matched).toEqual([
      { requirement: "PostgreSQL at scale", kind: "must", atomId: "a1", term: "PostgreSQL" },
    ]);
  });

  it("matches a listed skill only through an atom whose text names it", () => {
    const r = matchRequirements(
      [
        { text: "Go services", kind: "must" },
        { text: "Terraform", kind: "nice" },
      ],
      PROFILE,
    );
    expect([r.matched.map((m) => [m.atomId, m.term]), r.unmatched]).toEqual([
      [["a1", "Go"]],
      [{ requirement: "Terraform", kind: "nice" }],
    ]);
  });

  it("leaves a requirement that names no atom's term unmatched", () => {
    const r = matchRequirements([{ text: "Experience at Google", kind: "must" }], PROFILE);
    expect(r).toEqual({
      matched: [],
      unmatched: [{ requirement: "Experience at Google", kind: "must" }],
    });
  });
});

describe("scoreJob (MAT-001, MAT-003)", () => {
  it("scores the sample job 80, queued, with every component", () => {
    const r = scoreJob(JOB, PREFS, PROFILE);
    // 25×1 (title) + 40×3/4 (must-haves) + 10×0 (nice-to-haves) + 25×1 (pay and place) = 80.
    expect([r.score, r.band, r.reason, r.stretch, r.components]).toEqual([
      80,
      "queue",
      "ok",
      false,
      { title: 1, mustHave: 0.75, niceToHave: 0, preference: 1 },
    ]);
  });

  it("lists matched and unmatched requirements as evidence", () => {
    const { evidence } = scoreJob(JOB, PREFS, PROFILE);
    expect([evidence.matched.map((m) => m.atomId), evidence.unmatched]).toEqual([
      ["a1", "a1", "a2"],
      [
        { requirement: "Experience with Rust", kind: "must" },
        { requirement: "Terraform", kind: "nice" },
        { requirement: "Payments experience", kind: "nice" },
      ],
    ]);
  });

  it("skips a job paying below the comp floor", () => {
    const r = scoreJob(JOB, { ...PREFS, compFloor: 200_000 }, PROFILE);
    // Preference fit drops to 1/2 (pay 0, place 1): 25 + 30 + 0 + 12.5 = 67.5, rounded 68.
    expect([r.score, r.band, r.reason, r.evidence.pay]).toEqual([
      68,
      "skip",
      "below_comp_floor",
      { status: "below", yearly: 180_000 },
    ]);
  });

  it("doesn't skip a job whose pay is unknown", () => {
    const job = { ...JOB, salaryMin: null, salaryMax: null };
    const r = scoreJob(job, { ...PREFS, compFloor: 200_000 }, PROFILE);
    expect([r.band, r.evidence.pay.status]).toEqual(["queue", "unknown"]);
  });

  it("converts hourly pay to a year before comparing it with the floor", () => {
    const job = { ...JOB, salaryMin: 70, salaryMax: 80, salaryPeriod: "hour" as const };
    expect(scoreJob(job, PREFS, PROFILE).evidence.pay).toEqual({ status: "ok", yearly: 166_400 });
  });

  it("converts monthly pay to a year", () => {
    const job = { ...JOB, salaryMin: null, salaryMax: 12_500, salaryPeriod: "month" as const };
    expect(scoreJob(job, PREFS, PROFILE).evidence.pay).toEqual({ status: "ok", yearly: 150_000 });
  });

  it("matches the place through one of Paul's locations", () => {
    const job = { ...JOB, remote: "onsite" as const, location: "Austin, TX" };
    const prefs = { ...PREFS, locations: ["Austin"] };
    expect(scoreJob(job, prefs, PROFILE).evidence.place).toEqual({ status: "ok" });
  });

  it("keeps a selected city and region together without matching its namesake", () => {
    const prefs = { ...PREFS, remote: [], locations: ["Portland, OR"] };
    expect(
      scoreJob({ ...JOB, location: "Portland, OR", remote: "onsite" }, prefs, PROFILE).evidence
        .place.status,
    ).toBe("ok");
    expect(
      scoreJob({ ...JOB, location: "Portland, ME", remote: "onsite" }, prefs, PROFILE).evidence
        .place.status,
    ).toBe("mismatch");
  });

  it("finds a place mismatch when neither the remote policy nor the location fits", () => {
    const job = { ...JOB, remote: "onsite" as const, location: "Denver, CO" };
    const prefs = { ...PREFS, locations: ["Austin"] };
    expect(scoreJob(job, prefs, PROFILE).evidence.place).toEqual({ status: "mismatch" });
  });

  it("leaves the title fit unknown when Paul has no target titles", () => {
    const r = scoreJob(JOB, { ...PREFS, titles: [] }, PROFILE);
    expect([r.components.title, r.evidence.title]).toEqual([
      null,
      { status: "unknown", levelMismatch: false },
    ]);
  });

  it("doesn't halve the title fit when Paul's seniority list is empty", () => {
    const r = scoreJob(JOB, { ...PREFS, seniority: [] }, PROFILE);
    expect([r.components.title, r.evidence.title.levelMismatch]).toEqual([1, false]);
  });

  it("treats pay in another currency as unknown", () => {
    const job = { ...JOB, salaryCurrency: "EUR" };
    expect(scoreJob(job, PREFS, PROFILE).evidence.pay.status).toBe("unknown");
  });

  it("skips a job that names a dealbreaker", () => {
    const r = scoreJob(JOB, { ...PREFS, dealbreakers: ["kubernetes"] }, PROFILE);
    expect([r.band, r.reason, r.evidence.dealbreaker]).toEqual([
      "skip",
      "dealbreaker",
      "kubernetes",
    ]);
  });

  it("halves the title fit when the job's level isn't one Paul wants", () => {
    const r = scoreJob(JOB, { ...PREFS, seniority: ["Staff"] }, PROFILE);
    // 12.5 + 30 + 0 + 25 = 67.5, rounded 68: suggested.
    expect([r.components.title, r.score, r.band, r.evidence.title]).toEqual([
      0.5,
      68,
      "suggest",
      { status: "exact", levelMismatch: true },
    ]);
  });

  it("gives half title fit for a shared word", () => {
    const r = scoreJob({ ...JOB, title: "Backend Developer" }, PREFS, PROFILE);
    expect([r.components.title, r.evidence.title.status]).toEqual([0.5, "partial"]);
  });

  it("explains when the title falls outside the target roles", () => {
    const r = scoreJob({ ...JOB, title: "Data Analyst" }, PREFS, PROFILE);
    expect([r.score, r.band, r.reason]).toEqual([35, "skip", "off_target_title"]);
  });

  it("keeps electrical engineering off target even with full skill, pay, and location credit", () => {
    const job = {
      ...JOB,
      title: "Senior Electrical Engineer",
      requirements: ["TypeScript"],
      niceToHaves: ["PostgreSQL"],
    };
    const prefs = { ...PREFS, titles: ["Senior Software Engineer", "Back-End Engineering"] };
    const r = scoreJob(job, prefs, PROFILE);
    expect(r.components).toEqual({ title: 0, mustHave: 1, niceToHave: 1, preference: 1 });
    expect([r.score, r.band, r.reason]).toEqual([35, "skip", "off_target_title"]);
  });

  it("recognizes software and backend title variants from search preferences", () => {
    const prefs = { ...PREFS, titles: ["Software Engineering", "Back-End Engineering"] };
    for (const title of ["Senior Software Developer", "Senior Backend Engineer"]) {
      const r = scoreJob({ ...JOB, title }, prefs, PROFILE);
      expect([r.evidence.title.status, r.score, r.band]).toEqual(["exact", 80, "queue"]);
    }
  });

  it("leaves unknown components out of the mean", () => {
    const job = { ...JOB, niceToHaves: [], salaryMin: null, salaryMax: null, remote: null };
    const r = scoreJob({ ...job, location: null }, PREFS, PROFILE);
    // Known: title 1 (25) and must-haves 3/4 (40): (25 + 30) / 65 = 84.6, rounded 85.
    expect([r.components, r.score]).toEqual([
      { title: 1, mustHave: 0.75, niceToHave: null, preference: null },
      85,
    ]);
  });

  it("suggests a job there is nothing to judge by", () => {
    const job = { ...JOB, requirements: [], niceToHaves: [] };
    const r = scoreJob(job, PREFERENCE_DEFAULTS, PROFILE);
    expect([r.score, r.band, r.reason]).toEqual([50, "suggest", "no_evidence"]);
  });

  it("does not recommend a job based only on its title, pay and place", () => {
    const job = { ...JOB, requirements: [], niceToHaves: [] };
    const fit = scoreJob(job, PREFS, PROFILE);
    expect([fit.score, fit.band, fit.reason, fit.evidence.matched]).toEqual([
      60,
      "suggest",
      "no_resume_match",
      [],
    ]);
  });

  it("uses clearly labeled requirement bullets when a board has no structured requirements", () => {
    const fit = scoreJob(
      {
        ...JOB,
        requirements: [],
        niceToHaves: [],
        description:
          "About us: we use Rust.\nRequirements:\n- Experience with TypeScript\n- PostgreSQL at scale",
      },
      PREFS,
      PROFILE,
    );
    expect([fit.band, fit.evidence.matched.map((m) => m.term)]).toEqual([
      "queue",
      ["TypeScript", "PostgreSQL"],
    ]);
  });

  // NS-590: the bullets a plain description holds, scored like structured requirements.
  const fromDescription = (description: string) =>
    scoreJob({ ...JOB, requirements: [], niceToHaves: [], description }, PREFS, PROFILE);

  it("reads bullets right under a qualifier heading", () => {
    const fit = fromDescription(
      "Minimum Qualifications:\n- Experience with TypeScript\n- PostgreSQL at scale",
    );
    expect([fit.band, fit.evidence.matched.map((m) => m.term)]).toEqual([
      "queue",
      ["TypeScript", "PostgreSQL"],
    ]);
  });

  it("reads basic and required headings, and a preferred one as nice to have", () => {
    const matches = [
      "Basic requirements\n- Experience with TypeScript",
      "Required qualifications:\n- Experience with TypeScript",
      "Minimum qualifications:\n- Mainframe COBOL\nPreferred qualifications:\n- Experience with TypeScript",
    ].map((d) => fromDescription(d).evidence.matched.map((m) => [m.term, m.kind]));
    expect(matches).toEqual([
      [["TypeScript", "must"]],
      [["TypeScript", "must"]],
      [["TypeScript", "nice"]],
    ]);
  });

  it("never reads the bullets of a later section when a heading has no list of its own", () => {
    const fit = fromDescription(
      "Qualifications:\nWe value curiosity.\nBenefits:\n- TypeScript training budget\n- PostgreSQL meetups",
    );
    expect([fit.band, fit.reason]).toEqual(["suggest", "no_resume_match"]);
  });

  it("never reads past an intro sentence before the bullets, however it is worded", () => {
    const reasons = [
      "Requirements:\nWe are looking for someone who has:\n- Experience with TypeScript",
      "Minimum Qualifications:\nThe ideal candidate will have the following:\n- Experience with TypeScript",
      "Requirements:\nIn this position, you will have the opportunity to:\n- Build TypeScript services",
      "Qualifications\nIn return, you will have the following:\n- TypeScript training budget",
      "Requirements:\nYou will have access to the following tools:\n- TypeScript and PostgreSQL",
      "Qualifications:\nOur tech stack includes the following:\n- TypeScript and PostgreSQL",
      "Requirements:\nOnce hired, candidates will bring these to work:\n- TypeScript",
      "Requirements:\nYou will have plenty of chances to grow here:\n- TypeScript budget",
      "Qualifications:\nWhat you'll be working on, the following projects:\n- TypeScript services",
    ].map((d) => fromDescription(d).reason);
    expect(reasons).toEqual(Array(9).fill("no_resume_match"));
  });

  it("never reads another section's bullets, however its heading is written", () => {
    const reasons = [
      "Qualifications:\nWe value curiosity.\nBenefits\n- TypeScript training budget",
      "Qualifications:\nWe value curiosity.\nWhy you'll love working here:\n- TypeScript budget",
      "Qualifications:\nWe value curiosity.\n## Benefits\n- TypeScript budget",
      "Qualifications:\nWe value curiosity.\n**Benefits:**\n- TypeScript budget",
      "Qualifications:\nWe value curiosity.\nBenefits\uFF1A\n- TypeScript budget",
      "Requirements\nTBD\nAbout Example Corp\n- We use TypeScript and PostgreSQL",
      "Qualifications\nSee below.\nResponsibilities\n- Build TypeScript services",
    ].map((d) => fromDescription(d).reason);
    expect(reasons).toEqual(Array(7).fill("no_resume_match"));
  });

  it("never takes another section's long heading for a lead-in under an empty requirements heading", () => {
    const reasons = [
      "Requirements:\nWhat you will do in this role:\n- Build TypeScript services",
      "Qualifications\nA little bit about Example Corp:\n- We use TypeScript and PostgreSQL",
      "Requirements\nHere are the perks and benefits:\n- TypeScript training budget",
      "Qualifications:\nWhy you'll love working here:\n- TypeScript budget",
      "Requirements:\nThe team you will join is small:\n- TypeScript and PostgreSQL",
    ].map((d) => fromDescription(d).reason);
    expect(reasons).toEqual(Array(5).fill("no_resume_match"));
  });

  it("never lets a preferred list stand in for must-haves it could not read", () => {
    const reasons = [
      "Preferred qualifications:\n- Experience with TypeScript",
      "Minimum Qualifications:\nYou have:\n- 10 years Rust\n\nPreferred qualifications:\n- Experience with TypeScript",
    ].map((d) => fromDescription(d).reason);
    expect(reasons).toEqual(["no_resume_match", "no_resume_match"]);
  });

  it("never lets an earlier qualifier section hide a later requirements list", () => {
    const fits = [
      "Preferred qualifications:\n- Experience with TypeScript\nAbout us\nQualifications:\n- 10 years Rust",
      "Minimum qualifications:\n- Experience with TypeScript\nAbout us\nQualifications:\n- 10 years Rust",
    ].map((description) =>
      scoreJob(
        { ...JOB, requirements: [], niceToHaves: ["Kubernetes"], description },
        PREFS,
        PROFILE,
      ),
    );
    expect(
      fits.map((f) => [f.components.mustHave, f.evidence.unmatched.map((u) => u.requirement)]),
    ).toEqual([
      [0, ["10 years Rust"]],
      [0.5, ["10 years Rust"]],
    ]);
  });

  it("counts a preferred list as nice to have, never as must-haves", () => {
    const fit = fromDescription(
      "Minimum Qualifications:\n- 10 years Rust\n- Mainframe COBOL\n\nPreferred qualifications:\n- Experience with TypeScript",
    );
    expect([fit.components.mustHave, fit.evidence.matched.map((m) => [m.term, m.kind])]).toEqual([
      0,
      [["TypeScript", "nice"]],
    ]);
  });

  it("never treats a sentence that mentions qualifications as a heading", () => {
    const fit = fromDescription(
      "Our minimum qualifications are flexible for great people.\n- Experience with TypeScript",
    );
    expect([fit.band, fit.reason]).toEqual(["suggest", "no_resume_match"]);
  });

  it("ignores skill words outside a labeled requirement list", () => {
    const fit = scoreJob(
      { ...JOB, requirements: [], niceToHaves: [], description: "We build TypeScript services." },
      PREFS,
      PROFILE,
    );
    expect([fit.band, fit.reason]).toEqual(["suggest", "no_resume_match"]);
  });

  it("keeps an off target role skipped even when a low queue threshold is set", () => {
    const fit = scoreJob(
      { ...JOB, title: "Data Analyst" },
      { ...PREFS, queueAt: 30, suggestAt: 20 },
      PROFILE,
    );
    expect([fit.band, fit.reason]).toEqual(["skip", "off_target_title"]);
  });

  it("does not treat a shared broad field as the same occupation", () => {
    const software = scoreJob(
      { ...JOB, title: "Software Sales Engineer" },
      { ...PREFS, titles: ["Software Engineer"] },
      PROFILE,
    );
    const data = scoreJob(
      { ...JOB, title: "Data Analyst" },
      { ...PREFS, titles: ["Data Engineer"] },
      PROFILE,
    );
    expect([
      software.evidence.title.status,
      software.band,
      data.evidence.title.status,
      data.band,
    ]).toEqual(["none", "skip", "none", "skip"]);
  });

  it("flags a stretch when half to under three quarters of the must-haves are met", () => {
    const job = { ...JOB, requirements: ["TypeScript", "Rust", "Elixir", "Kubernetes"] };
    expect(scoreJob(job, PREFS, PROFILE).stretch).toBe(true);
  });

  it("uses the queue and suggest thresholds Paul set", () => {
    expect(scoreJob(JOB, { ...PREFS, queueAt: 90 }, PROFILE).band).toBe("suggest");
  });
});

describe("jobFingerprint", () => {
  it("is the same for the same fields", () => {
    expect(jobFingerprint({ ...JOB })).toBe(jobFingerprint(JOB));
  });

  it("changes when a scored field changes", () => {
    expect(jobFingerprint({ ...JOB, salaryMax: 190_000 })).not.toBe(jobFingerprint(JOB));
  });

  it("differs from the fingerprint of the scoring before NS-590, so old scores are refreshed", () => {
    const { id: _id, ...fields } = JOB;
    const ordered = Object.keys(fields)
      .sort()
      .map((k) => [k, fields[k as keyof typeof fields]]);
    const v3 = createHash("sha256")
      .update(JSON.stringify(["resume-evidence-v3", ordered]))
      .digest("hex");
    expect(jobFingerprint(JOB)).not.toBe(v3);
  });

  it("is 64 hex characters", () => {
    expect(jobFingerprint(JOB)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("scoreJob with model matches (NS-138)", () => {
  const assisted = [{ requirement: "Payments experience", atomId: "a1", quote: "billing service" }];

  it("moves a requirement the model matched from unmatched to matched, marked by model", () => {
    const fit = scoreJob(JOB, PREFS, PROFILE, assisted);
    expect([
      fit.evidence.matched.find((m) => m.requirement === "Payments experience"),
      fit.evidence.unmatched.some((u) => u.requirement === "Payments experience"),
    ]).toEqual([
      {
        requirement: "Payments experience",
        kind: "nice",
        atomId: "a1",
        term: "billing service",
        by: "model",
      },
      false,
    ]);
  });

  it("raises coverage for a model-matched requirement", () => {
    const rules = scoreJob(JOB, PREFS, PROFILE);
    const withModel = scoreJob(JOB, PREFS, PROFILE, assisted);
    expect([rules.components.niceToHave, withModel.components.niceToHave]).toEqual([0, 0.5]);
  });

  it("ignores a model match for a requirement the job doesn't have or the rules matched", () => {
    const fit = scoreJob(JOB, PREFS, PROFILE, [
      { requirement: "Not in this job", atomId: "a1", quote: "billing service" },
      { requirement: "PostgreSQL at scale", atomId: "a2", quote: "Kubernetes clusters" },
    ]);
    expect(fit).toEqual(scoreJob(JOB, PREFS, PROFILE));
  });

  it("ignores a model match whose atom or quote doesn't check out against the profile", () => {
    const fit = scoreJob(JOB, PREFS, PROFILE, [
      { requirement: "Payments experience", atomId: "a9", quote: "billing service" },
      { requirement: "Experience with Rust", atomId: "a1", quote: "written in Rust" },
    ]);
    expect(fit).toEqual(scoreJob(JOB, PREFS, PROFILE));
  });

  it("raises must-have coverage for a model-matched must-have, keeping the stamp", () => {
    const rust = {
      requirement: "Experience with Rust",
      atomId: "a1",
      quote: "billing service",
      stamp: "job-match/v1 claude-opus-5-5",
    };
    const rules = scoreJob(JOB, PREFS, PROFILE);
    const withModel = scoreJob(JOB, PREFS, PROFILE, [rust]);
    expect([
      rules.components.mustHave,
      withModel.components.mustHave,
      withModel.evidence.matched.find((m) => m.requirement === "Experience with Rust")?.stamp,
    ]).toEqual([0.75, 1, "job-match/v1 claude-opus-5-5"]);
  });
});

// NS-593: the requirement bullet pattern, read against untrusted description lines.
describe("the requirement bullet pattern (NS-593)", () => {
  // The pattern before NS-593, kept here only to show the new one answers the same.
  const OLD = /^[-*\u2022]\s+(.+)$/;
  const read = (re: RegExp, line: string) => re.exec(line)?.[1] ?? null;

  it("reads a crafted 100,000-character bullet line quickly, and reads nothing from it", () => {
    const line = `- ${" ".repeat(100_000)}a\rb`;
    const description = `Requirements:\n${line}`;
    const started = performance.now();
    const fit = scoreJob(
      { ...JOB, requirements: [], niceToHaves: [], description },
      PREFS,
      PROFILE,
    );
    // The old pattern took about 4 s here; the new one takes a few milliseconds.
    expect(performance.now() - started).toBeLessThan(1000);
    expect(fit.reason).toBe("no_resume_match");
  });

  it("answers exactly as the old pattern on every generated line, trimmed as the reader trims", () => {
    // A fixed-seed generator over the characters that matter: bullets, spaces of each kind, the
    // line-break characters the split leaves in a line, and plain text. Park-Miller: the product
    // stays below 2^47, so the arithmetic is exact and every piece is reachable.
    const pieces = [
      "-",
      "*",
      "\u2022",
      " ",
      "\t",
      "\u00a0",
      "\u1680",
      "\u3000",
      "\ufeff",
      "\r",
      "\u2028",
      "\u2029",
      "a",
      ".",
      "Go",
      "x y",
    ];
    let seed = 593;
    const next = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    const used = new Set<number>();
    const differ: string[] = [];
    let matched = 0;
    for (let i = 0; i < 20_000; i++) {
      let raw = "";
      const length = 1 + (next() % 12);
      for (let j = 0; j < length; j++) {
        const at = next() % pieces.length;
        used.add(at);
        raw += pieces[at];
      }
      const line = raw.trim();
      const old = read(OLD, line);
      if (old !== null) matched += 1;
      if (old !== read(REQUIREMENT_BULLET, line)) differ.push(JSON.stringify(line));
    }
    // The generator itself is checked, so a broken one can't pass quietly: every piece appears,
    // and lines both match and don't.
    expect([differ, used.size, matched > 0, matched < 20_000]).toEqual([
      [],
      pieces.length,
      true,
      true,
    ]);
  });
});
