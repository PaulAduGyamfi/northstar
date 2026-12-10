import type { ThesisProfile } from "@northstar/db";
import { describe, expect, it } from "vitest";
import { LINKEDIN_HEADLINE_MAX, linkedinHeadline } from "./thesis-headline.js";

// Synthetic profile (invented employers, public repo).
const profile: ThesisProfile = {
  roles: [
    {
      employer: "Example Payments",
      title: "Software Engineer",
      startMonth: "2021-02",
      endMonth: "2025-04",
      current: false,
    },
  ],
  atoms: [
    {
      id: "atom-1",
      roleId: "role-1",
      quote: "Built card-authorization services handling 3,000 requests per second in Java.",
    },
  ],
  skills: ["Java"],
};
const asOf = "2026-11";
const ATOM = {
  id: "atom-1",
  roleId: "role-1",
  quote: "Built card-authorization services handling 3,000 requests per second in Java.",
};
const thesis = {
  text: "Software engineer who built Java services handling 3,000 requests per second.",
  atomIds: ["atom-1"],
};

describe("linkedinHeadline", () => {
  it("gives the approved thesis word for word when the current resume backs it", () => {
    expect(linkedinHeadline(thesis, profile, asOf)).toEqual({ ok: true, text: thesis.text });
  });

  it("gives none once a cited line has left the resume", () => {
    const reimported = { ...profile, atoms: [{ ...ATOM, id: "atom-2" }] };
    expect(linkedinHeadline(thesis, reimported, asOf)).toEqual({ ok: false, reason: "unbacked" });
  });

  it("gives none once a number has lost its backing", () => {
    const changed = {
      ...profile,
      atoms: [{ ...ATOM, quote: "Built card-authorization services in Java." }],
    };
    expect(linkedinHeadline(thesis, changed, asOf)).toEqual({ ok: false, reason: "unbacked" });
  });

  it("gives none for a thesis holding a hidden or control character", () => {
    const zeroWidth = { ...thesis, text: thesis.text.replace("Java", "Ja​va") };
    const control = { ...thesis, text: thesis.text.replace("Java", "Java\u0007") };
    expect(linkedinHeadline(zeroWidth, profile, asOf)).toEqual({ ok: false, reason: "hidden" });
    expect(linkedinHeadline(control, profile, asOf)).toEqual({ ok: false, reason: "hidden" });
  });

  it("gives none for a sentence over LinkedIn's headline limit, never a cut one", () => {
    const long = { ...thesis, text: `${"Java ".repeat(45)}engineer.` };
    expect(long.text.length).toBeGreaterThan(LINKEDIN_HEADLINE_MAX);
    expect(linkedinHeadline(long, profile, asOf)).toEqual({ ok: false, reason: "too_long" });
  });
});
