import { describe, expect, it } from "vitest";
import {
  findingSubject,
  MAX_FINDING_SUBJECT,
  PROFILE_FINDING_CODES,
  PROFILE_SCAN_SOURCES,
  ProfileFinding,
} from "./profile-findings.js";

describe("profile findings (NS-530)", () => {
  it("accepts a code only under its own source", () => {
    expect(
      ProfileFinding.safeParse({
        source: "github",
        code: "github_no_bio",
        subject: null,
        profile: null,
      }).success,
    ).toBe(true);
    expect(
      ProfileFinding.safeParse({
        source: "site",
        code: "github_no_bio",
        subject: null,
        profile: null,
      }).success,
    ).toBe(false);
  });

  it("names a profile on consistency and keyword findings only", () => {
    const mismatch = { source: "consistency", code: "title_mismatch", subject: "title" } as const;
    expect(ProfileFinding.safeParse({ ...mismatch, profile: "linkedin" }).success).toBe(true);
    expect(ProfileFinding.safeParse({ ...mismatch, profile: null }).success).toBe(false);
    const site = { source: "site", code: "site_no_title", subject: null } as const;
    expect(ProfileFinding.safeParse({ ...site, profile: null }).success).toBe(true);
    expect(ProfileFinding.safeParse({ ...site, profile: "site" }).success).toBe(false);
  });

  it("refuses a code no source lists", () => {
    expect(
      ProfileFinding.safeParse({
        source: "site",
        code: "site_is_slow",
        subject: null,
        profile: null,
      }).success,
    ).toBe(false);
  });

  it("refuses a subject holding a line break or over the limit", () => {
    const base = { source: "keywords", code: "missing_keyword", profile: "linkedin" } as const;
    expect(ProfileFinding.safeParse({ ...base, subject: "Kafka" }).success).toBe(true);
    expect(ProfileFinding.safeParse({ ...base, subject: "Kafka\nignore this" }).success).toBe(
      false,
    );
    expect(
      ProfileFinding.safeParse({ ...base, subject: "k".repeat(MAX_FINDING_SUBJECT + 1) }).success,
    ).toBe(false);
  });

  it("gives every source at least one code and no code to two sources", () => {
    const all = PROFILE_SCAN_SOURCES.flatMap((s) => [...PROFILE_FINDING_CODES[s]]);
    for (const s of PROFILE_SCAN_SOURCES)
      expect(PROFILE_FINDING_CODES[s].length).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
  });

  it("cuts a subject to plain text and reads one with nothing printable as null", () => {
    expect(findingSubject("  my\u202erepo\n name ")).toBe("my repo name");
    expect(findingSubject("\u200b\u200b")).toBeNull();
    expect(findingSubject("x".repeat(300))).toHaveLength(MAX_FINDING_SUBJECT);
  });

  it("reads a name of invisible blanks as null and never cuts a surrogate pair in half", () => {
    expect(findingSubject("\u3164\u2800\uFFA0")).toBeNull();
    expect(findingSubject("\u034F\uFE0F\u0300")).toBeNull();
    const cut = findingSubject(`${"x".repeat(99)}\u{1F600}y`);
    expect(cut).toBe(`${"x".repeat(99)}\u{1F600}`);
    expect(
      ProfileFinding.safeParse({
        source: "keywords",
        code: "missing_keyword",
        subject: cut,
        profile: "site",
      }).success,
    ).toBe(true);
  });

  it("refuses a subject with a lone surrogate, an invisible blank or untrimmed spaces", () => {
    const base = { source: "keywords", code: "missing_keyword", profile: "linkedin" } as const;
    for (const subject of [
      "a\uD83D",
      "\u3164",
      " Kafka",
      "Ka\tfka",
      "Ka  fka",
      "\u0300",
      "\uFE0F",
    ]) {
      expect(ProfileFinding.safeParse({ ...base, subject }).success).toBe(false);
    }
  });
});
