import type { OfficialPosition } from "@northstar/db";
import { describe, expect, it } from "vitest";
import { KIT_LIMITS, longBio, profileKit } from "./profile-kit.js";
import { HEADLINE_MAX_CHARS } from "./thesis-headline.js";

// The profile kit (NS-559). Invented roles and companies only.
const SUMMARY = "Backend engineer who builds reliable payment systems.";
const NOW: OfficialPosition = {
  employer: "Example Pay",
  title: "Senior Software Engineer",
  startDate: "2023-02",
  endDate: null,
  current: true,
};
const BEFORE: OfficialPosition = {
  employer: "Sample Corp",
  title: "Software Engineer",
  startDate: "2019-06",
  endDate: "2023-01",
  current: false,
};
const EARLIER: OfficialPosition = {
  employer: "Test Labs",
  title: "Intern",
  startDate: "2018-06",
  endDate: "2018-09",
  current: false,
};

describe("profileKit", () => {
  it("gives no headline or bios before a summary is saved", () => {
    expect(profileKit(null, [NOW])).toEqual({ ready: false, reason: "none" });
  });

  it("gives no bios while the resume no longer backs the summary", () => {
    expect(profileKit({ status: "stale" }, [NOW])).toEqual({ ready: false, reason: "stale" });
  });

  it("uses the approved summary word for word as the headline and short bio", () => {
    const kit = profileKit({ status: "ready", text: SUMMARY }, []);
    expect(kit.ready ? [kit.headline, kit.shortBio] : null).toEqual([
      {
        text: SUMMARY,
        fits: [
          { site: "linkedin", limit: 220, fits: true },
          { site: "github", limit: 160, fits: true },
          { site: "x", limit: 160, fits: true },
          { site: "bluesky", limit: 256, fits: true },
        ],
      },
      SUMMARY,
    ]);
  });

  it("says a headline doesn't fit a site's limit, never cutting it", () => {
    const long = `${"a".repeat(170)}.`;
    const kit = profileKit({ status: "ready", text: long }, []);
    expect(kit.ready ? kit.headline.fits.map((f) => [f.site, f.fits]) : null).toEqual([
      ["linkedin", true],
      ["github", false],
      ["x", false],
      ["bluesky", true],
    ]);
    expect(kit.ready ? kit.shortBio : null).toBe(long);
  });
});

describe("longBio", () => {
  it("adds the current role and the one before it, newest first", () => {
    expect(longBio(SUMMARY, [EARLIER, BEFORE, NOW])).toBe(
      `${SUMMARY} Currently Senior Software Engineer at Example Pay. Before that, Software Engineer at Sample Corp.`,
    );
  });

  it("says most recently when no role is current", () => {
    expect(longBio(SUMMARY, [EARLIER, BEFORE])).toBe(
      `${SUMMARY} Most recently Software Engineer at Sample Corp. Before that, Intern at Test Labs.`,
    );
  });

  it("is the summary alone with no work history", () => {
    expect(longBio(SUMMARY, [])).toBe(SUMMARY);
  });

  it("stops at a current role it can't use, never calling an older one the most recent", () => {
    const hidden = { ...NOW, employer: "Example\u0007Pay" };
    expect(longBio(SUMMARY, [hidden, BEFORE, EARLIER])).toBe(SUMMARY);
  });

  it("stops before a previous role it can't use, never skipping to an older one", () => {
    const long = { ...BEFORE, title: "t".repeat(121) };
    expect(longBio(SUMMARY, [NOW, long, EARLIER])).toBe(
      `${SUMMARY} Currently Senior Software Engineer at Example Pay.`,
    );
  });

  it("says also, never before that, for a second current role", () => {
    const other = { ...BEFORE, endDate: null, current: true };
    expect(longBio(SUMMARY, [NOW, other])).toBe(
      `${SUMMARY} Currently Senior Software Engineer at Example Pay. Also Software Engineer at Sample Corp.`,
    );
  });
});

describe("KIT_LIMITS", () => {
  it("uses the headline's own limit for LinkedIn", () => {
    expect(KIT_LIMITS.find((l) => l.site === "linkedin")?.limit).toBe(HEADLINE_MAX_CHARS);
  });
});
