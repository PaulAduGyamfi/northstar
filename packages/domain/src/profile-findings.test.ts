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
      ProfileFinding.safeParse({ source: "github", code: "github_no_bio", subject: null }).success,
    ).toBe(true);
    expect(
      ProfileFinding.safeParse({ source: "site", code: "github_no_bio", subject: null }).success,
    ).toBe(false);
  });

  it("refuses a code no source lists", () => {
    expect(
      ProfileFinding.safeParse({ source: "site", code: "site_is_slow", subject: null }).success,
    ).toBe(false);
  });

  it("refuses a subject holding a line break or over the limit", () => {
    const base = { source: "keywords", code: "missing_keyword" } as const;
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
    expect(findingSubject("  my‮repo\n name ")).toBe("my repo name");
    expect(findingSubject("\u200b\u200b")).toBeNull();
    expect(findingSubject("x".repeat(300))).toHaveLength(MAX_FINDING_SUBJECT);
  });
});
