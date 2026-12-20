import { describe, expect, it } from "vitest";
import { CONTACT_ROLE_TIERS, contactRoleWeight } from "./contact-rank.js";

describe("contactRoleWeight", () => {
  it("ranks recruiting, hiring and leadership titles highest", () => {
    expect(
      [
        "Technical Recruiter",
        "Talent Acquisition Partner",
        "Hiring Manager, Platform",
        "Engineering Manager",
        "Head of Engineering",
        "Director of Product",
        "VP Engineering",
        "Co-Founder & CTO",
        "SVP, Engineering",
        "Chief Technology Officer",
        "CEO",
        "Recruitment Consultant",
        "Cofounder",
      ].map(contactRoleWeight),
    ).toEqual([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
  });

  it("ranks managers, leads, principals and staff next", () => {
    expect(
      ["Product Manager", "Tech Lead", "Principal Engineer", "Staff Engineer"].map(
        contactRoleWeight,
      ),
    ).toEqual([2, 2, 2, 2]);
  });

  it("ranks senior titles above generic ones", () => {
    expect(
      ["Senior Software Engineer", "Sr. Engineer", "Software Engineer"].map(contactRoleWeight),
    ).toEqual([1, 1, 0]);
  });

  it("matches whole words only", () => {
    expect(
      ["Staffing Coordinator", "Thought Leader", "Seniority Analyst"].map(contactRoleWeight),
    ).toEqual([0, 0, 0]);
  });

  it("ignores case and gives no title the lowest rank", () => {
    expect([
      contactRoleWeight("RECRUITER"),
      contactRoleWeight(null),
      contactRoleWeight(""),
    ]).toEqual([3, 0, 0]);
  });

  it("keeps every keyword to lower-case letters, spaces and hyphens", () => {
    const bad = CONTACT_ROLE_TIERS.flatMap((t) => t.words).filter(
      (w) => !/^[a-z][a-z -]*$/.test(w),
    );
    expect(bad).toEqual([]);
  });
});
