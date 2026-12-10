import { describe, expect, it } from "vitest";
import { genericApplyUrlOf, greenhouseSourceOf, preparableKind } from "./preparable.js";

const gh = { ats: "greenhouse", url: "https://boards.greenhouse.io/acme/jobs/1", postingId: "1" };
const lever = { ats: "lever", url: "https://jobs.lever.co/acme/abc", postingId: "abc" };
const page = { ats: null, url: "https://careers.example.com/jobs/7", postingId: null };

describe("preparableKind", () => {
  it("names a Greenhouse source with a posting id", () => {
    expect(preparableKind([gh])).toBe("greenhouse");
  });

  it("names nothing for a Greenhouse source without its posting id", () => {
    expect(preparableKind([{ ...gh, postingId: null }])).toBeNull();
  });

  it("names nothing for an ATS with no package step", () => {
    for (const ats of ["lever", "ashby", "smartrecruiters", "workable", "workday"]) {
      expect(preparableKind([{ ...lever, ats }])).toBeNull();
    }
  });

  it("names a job with no ATS whose page the filler may open", () => {
    expect(preparableKind([page])).toBe("generic");
  });

  it("names nothing for a no-ATS job whose only page is http or an address", () => {
    expect(preparableKind([{ ...page, url: "http://careers.example.com/jobs/7" }])).toBeNull();
    expect(preparableKind([{ ...page, url: "https://192.0.2.7/jobs/7" }])).toBeNull();
  });

  it("names Greenhouse when a job has both a Greenhouse and a Lever source", () => {
    expect(preparableKind([lever, gh])).toBe("greenhouse");
  });

  it("never sends a job with any ATS source to the filler", () => {
    expect(preparableKind([page, lever])).toBeNull();
    expect(genericApplyUrlOf([page, lever])).toBeNull();
  });

  it("names nothing for a page the caller may not open, as on a sign-in site", () => {
    const signIn = { ...page, url: "https://www.example.org/jobs/7" };
    const mayOpen = (url: string) => !url.startsWith("https://www.example.org/");
    expect([preparableKind([signIn], { mayOpen }), preparableKind([page], { mayOpen })]).toEqual([
      null,
      "generic",
    ]);
  });

  it("names nothing for a job with no sources", () => {
    expect(preparableKind([])).toBeNull();
  });
});

describe("greenhouseSourceOf", () => {
  it("picks the first Greenhouse source with a posting id", () => {
    const second = { ...gh, url: "https://boards.greenhouse.io/acme/jobs/2", postingId: "2" };
    expect(greenhouseSourceOf([lever, { ...gh, postingId: null }, second, gh])).toBe(second);
  });
});

describe("jobs Paul applies to himself (NS-393)", () => {
  const google = {
    ats: null,
    url: "https://www.google.com/about/careers/applications/jobs/results/1-engineer/",
    postingId: null,
  };
  const deloitte = {
    ats: null,
    url: "https://apply.deloitte.com/careers/JobDetail/x/1",
    postingId: null,
  };

  it("names a Google careers job by_hand", () => {
    expect(preparableKind([google])).toBe("by_hand");
  });

  it("names a Deloitte job by_hand even when its site may not be opened", () => {
    expect(preparableKind([deloitte], { mayOpen: () => false })).toBe("by_hand");
  });

  it("names it by_hand ahead of another careers page on the same job", () => {
    expect(preparableKind([page, google])).toBe("by_hand");
  });

  it("still names Greenhouse first when the job also has a Greenhouse source", () => {
    expect(preparableKind([google, gh])).toBe("greenhouse");
  });

  it("never gives a by-hand site to the general filler", () => {
    expect(genericApplyUrlOf([google])).toBeNull();
    expect(genericApplyUrlOf([page, deloitte])).toBeNull();
  });
});
