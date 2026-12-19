import { ProfileFinding } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { MAX_CSV_COLUMNS, MAX_CSV_ROWS, parseLinkedinProfile } from "../linkedin.js";
import { auditLinkedin, LINKEDIN_MIN_SKILLS } from "./linkedin.js";

// A synthetic LinkedIn export's profile files (invented person, as LinkedIn writes the columns).
const PROFILE_CSV = [
  "First Name,Last Name,Maiden Name,Address,Birth Date,Headline,Summary,Industry,Zip Code,Geo Location",
  'Alex,Example,,,,"Backend engineer, payments","I build payment systems.\nAnd ledgers.",Software,,',
].join("\n");
const SKILLS_CSV = ["Name", "PostgreSQL", "TypeScript", "Kafka", "Go", "Terraform"].join("\n");

const FULL = {
  headline: "Backend engineer",
  about: "I build payment systems.",
  skillCount: LINKEDIN_MIN_SKILLS,
  hasFeatured: true,
};
const codes = (facts: Parameters<typeof auditLinkedin>[0]) =>
  auditLinkedin(facts).map((f) => f.code);

describe("parseLinkedinProfile (NS-530, PRF-002)", () => {
  it("reads the headline, the summary across lines and the skills count", () => {
    expect(parseLinkedinProfile({ profile: PROFILE_CSV, skills: SKILLS_CSV })).toEqual({
      ok: true,
      value: {
        headline: "Backend engineer, payments",
        summary: "I build payment systems.\nAnd ledgers.",
        skillCount: 5,
      },
    });
  });

  it("reads the skills count as unknown when the export has no Skills.csv", () => {
    expect(parseLinkedinProfile({ profile: PROFILE_CSV })).toEqual({
      ok: true,
      value: {
        headline: "Backend engineer, payments",
        summary: "I build payment systems.\nAnd ledgers.",
        skillCount: null,
      },
    });
  });

  it("refuses a Profile.csv with its header but no profile row", () => {
    expect(parseLinkedinProfile({ profile: "Headline,Summary\n" })).toEqual({
      ok: false,
      error: { kind: "no_profile_row" },
    });
  });

  it("refuses a Profile.csv with more columns than an export has, before reading its rows", () => {
    const header = ["Headline", "Summary", ...Array.from({ length: MAX_CSV_COLUMNS }, () => "a")];
    expect(parseLinkedinProfile({ profile: `${header.join(",")}\nBackend engineer,Hi` })).toEqual({
      ok: false,
      error: { kind: "bad_csv", file: "Profile.csv" },
    });
  });

  it("refuses a Skills.csv with more rows than an export has", () => {
    const skills = ["Name", ...Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => `Skill ${i}`)];
    expect(parseLinkedinProfile({ profile: PROFILE_CSV, skills: skills.join("\n") })).toEqual({
      ok: false,
      error: { kind: "bad_csv", file: "Skills.csv" },
    });
  });

  it("refuses a wide, long crafted file without building its rows", () => {
    // About 64K columns and 64K rows within the API's 256K-character cap: billions of cells if
    // every row were built. Refused on its header, so it costs a single parse.
    const wide = `Headline,Summary,${"a,".repeat(64_000)}a\n${"x\n".repeat(64_000)}`;
    const started = performance.now();
    const read = parseLinkedinProfile({ profile: wide });
    expect(read).toEqual({ ok: false, error: { kind: "bad_csv", file: "Profile.csv" } });
    // A generous bound on a loaded runner; building the rows took minutes or ran out of memory.
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("reads a Skills.csv at the row cap", () => {
    const skills = ["Name", ...Array.from({ length: MAX_CSV_ROWS }, (_, i) => `Skill ${i}`)];
    const read = parseLinkedinProfile({ profile: PROFILE_CSV, skills: skills.join("\n") });
    expect(read.ok && read.value.skillCount).toBe(MAX_CSV_ROWS);
  });

  it("refuses a Profile.csv without a Headline column, naming the file and header", () => {
    expect(parseLinkedinProfile({ profile: "First Name,Summary\nAlex,Hi" })).toEqual({
      ok: false,
      error: { kind: "missing_header", file: "Profile.csv", header: "Headline" },
    });
  });
});

describe("auditLinkedin (NS-530, PRF-002)", () => {
  it("finds nothing on a profile with every part", () => {
    expect(codes(FULL)).toEqual([]);
  });

  it("finds a missing headline and About, reading dashes and spaces as missing", () => {
    expect(codes({ ...FULL, headline: " -- ", about: "" })).toEqual([
      "linkedin_no_headline",
      "linkedin_no_about",
    ]);
  });

  it("finds no Featured only when the source could tell", () => {
    expect(codes({ ...FULL, hasFeatured: false })).toEqual(["linkedin_no_featured"]);
    expect(codes({ ...FULL, hasFeatured: null })).toEqual([]);
  });

  it("finds no thin skills list when the source couldn't count them", () => {
    expect(codes({ ...FULL, skillCount: null })).toEqual([]);
  });

  it("finds a thin skills list below five, and not at five", () => {
    expect(codes({ ...FULL, skillCount: LINKEDIN_MIN_SKILLS - 1 })).toEqual([
      "linkedin_few_skills",
    ]);
    expect(codes({ ...FULL, skillCount: LINKEDIN_MIN_SKILLS })).toEqual([]);
  });

  it("answers only valid linkedin findings with no subject, never the profile's words", () => {
    const all = auditLinkedin({ headline: "", about: "", skillCount: 0, hasFeatured: false });
    expect(all).toHaveLength(4);
    for (const f of all) {
      expect(ProfileFinding.safeParse(f).success).toBe(true);
      expect(f.subject).toBeNull();
    }
  });
});
