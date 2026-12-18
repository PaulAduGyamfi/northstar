import { ProfileFinding } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { parseLinkedinProfile } from "../linkedin.js";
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
