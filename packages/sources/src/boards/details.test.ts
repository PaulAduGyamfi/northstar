import { describe, expect, it } from "vitest";
import { fakeWeb } from "../test/fake-web.js";
import { DetailUnavailable, readPostingDetail } from "./details.js";

// Synthetic posting details shaped like each ATS's public JSON (invented companies and ids).
const NOW = new Date("2026-11-27T12:00:00Z");
const SR = "https://api.smartrecruiters.com/v1/companies/Acme/postings/744000012345678";
const SR_REF = { kind: "smartrecruiters", company: "Acme", id: "744000012345678" } as const;
const WD =
  "https://initech.wd5.myworkdayjobs.com/wday/cxs/initech/Careers/job/Remote/Engineer_R-1001";
const WD_REF = {
  kind: "workday",
  host: "initech.wd5.myworkdayjobs.com",
  tenant: "initech",
  site: "Careers",
  path: "job/Remote/Engineer_R-1001",
} as const;

describe("readPostingDetail (NS-374 item 30)", () => {
  it("reads a SmartRecruiters posting's description, qualifications and more, without the company blurb", async () => {
    const { deps, asked } = fakeWeb({
      [SR]: {
        body: {
          jobAd: {
            sections: {
              companyDescription: { text: "<p>Acme makes anvils.</p>" },
              jobDescription: { text: "<p>Run our services.</p>" },
              qualifications: { text: "<ul><li>5 years of Go</li></ul>" },
              additionalInformation: { text: "<p>Remote in the US.</p>" },
            },
          },
        },
      },
    });
    const text = await readPostingDetail(deps, SR_REF, NOW);
    expect([asked, text.includes("Run our services."), text.includes("5 years of Go")]).toEqual([
      [SR],
      true,
      true,
    ]);
    expect(text.includes("anvils")).toBe(false);
  });

  it("refuses a SmartRecruiters answer that isn't 200, or has no text", async () => {
    const gone = fakeWeb({ [SR]: { status: 404, body: "gone" } });
    await expect(readPostingDetail(gone.deps, SR_REF, NOW)).rejects.toThrow(
      new DetailUnavailable("the posting answered 404", 404),
    );
    const empty = fakeWeb({ [SR]: { body: { jobAd: { sections: {} } } } });
    await expect(readPostingDetail(empty.deps, SR_REF, NOW)).rejects.toThrow(
      new DetailUnavailable("the posting had no description"),
    );
    const odd = fakeWeb({ [SR]: { body: { content: [] } } });
    await expect(readPostingDetail(odd.deps, SR_REF, NOW)).rejects.toThrow(
      new DetailUnavailable("the posting's response didn't have the expected shape"),
    );
  });

  it("reads a Workday posting's description from its job JSON on the same site", async () => {
    const { deps, asked } = fakeWeb({
      [WD]: {
        body: {
          jobPostingInfo: { title: "Engineer", jobDescription: "<p>Build the platform.</p>" },
        },
      },
    });
    expect([await readPostingDetail(deps, WD_REF, NOW), asked]).toEqual([
      "Build the platform.",
      [WD],
    ]);
  });

  it("refuses a Workday answer with no description", async () => {
    const { deps } = fakeWeb({ [WD]: { body: { jobPostingInfo: { title: "Engineer" } } } });
    await expect(readPostingDetail(deps, WD_REF, NOW)).rejects.toThrow(
      new DetailUnavailable("the Workday posting had no description"),
    );
  });
});
