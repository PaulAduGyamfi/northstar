import { describe, expect, it, vi } from "vitest";
import { avatureId, readEmployerPosting } from "./employer-posting.js";
import { fakeWeb, type Page } from "./test/fake-web.js";

const now = () => new Date("2026-12-15T12:00:00Z");
const careers = "https://jobs.example.com/careers/platform-engineer";
const avature = "https://example.avature.net/en_US/careers/JobDetail?jobId=115&source=SN_LinkedIn";
const gh = "https://job-boards.greenhouse.io/example/jobs/115";
const ghApi = "https://boards-api.greenhouse.io/v1/boards/example/jobs/115?pay_transparency=true";
const uuid = "ba213ccc-1bce-4f6d-afcb-549209cccb09";
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const posting = {
  "@type": "JobPosting",
  title: "Platform Engineer",
  hiringOrganization: { name: "Example" },
  description: "<p>Build APIs.</p><ul><li>TypeScript</li></ul>",
  validThrough: "2026-12-15",
};

function fixture(pages: Record<string, Page>) {
  const { deps, asked, sent } = fakeWeb(pages, ["intranet.example.com"]);
  return {
    asked,
    sent,
    read: (url: string) => readEmployerPosting({ ...deps, now }, url),
  };
}

describe("recover the description of an older employer link (SRC-005)", () => {
  it.each([
    "/en_US/careers/JobDetail?jobId=115",
    "/en_US/careers/JobDetail/Platform-Engineer/115",
    undefined,
  ])("keeps the exact Avature employer link and checks its structured job ID (%s)", async (url) => {
    const page = ld({ "@graph": [{ "@type": "Organization" }, { ...posting, url }] });
    const f = fixture({ [avature]: { body: page } });
    expect(await f.read(avature)).toMatchObject({
      method: "jsonld",
      fields: {
        title: "Platform Engineer",
        company: "Example",
        description: "Build APIs.\n- TypeScript",
        applyUrl: avature,
      },
    });
    expect(f.sent).toEqual([{ url: avature, method: "GET", body: null }]);
  });

  it("refuses ambiguous Avature IDs and lookalikes", () => {
    for (const raw of [
      `${avature}&jobId=116`,
      avature.replace("example.avature.net", "example.avature.net.example.org"),
      avature.replace("JobDetail?", "JobDetail/Engineer/116?"),
      avature.replace("115", "about"),
    ])
      expect(avatureId(new URL(raw))).toBeNull();
  });

  it("does not use scripts, the entire page or tracking data as job details", async () => {
    const html = `<script>window.job={};</script><p>Read more.</p>${ld({
      ...posting,
      title: "Platform \u200bEngineer",
      url: careers,
      description: `${"X".repeat(15_999)}🎉 followed by the rest`,
    })}`;
    const f = fixture({ [careers]: { body: html } });
    const result = await f.read(`${careers}?utm_source=newsletter`);
    expect(result?.fields.description).toBe("X".repeat(15_999));
    expect(result?.fields.title).toBe("Platform Engineer");
    expect(f.asked).toEqual([careers]);
  });

  it.each([
    ld({ ...posting, url: "https://other.example.com/en_US/careers/JobDetail?jobId=115" }),
    ld({ ...posting, url: "/en_US/careers/JobDetail?jobId=116" }),
    ld({ ...posting, "@id": "https://example.avature.net/jobs/116" }),
    ld({ ...posting, validThrough: "2026-12-14" }),
    ld({ ...posting, validThrough: "2026-12-15T10:01:00Z" }),
    ld({ ...posting, validThrough: "bad date" }),
    ld({ ...posting, description: "<style>nothing</style>" }),
    ld({ ...posting, title: undefined }),
    ld([posting, posting]),
    ld(posting) + ld({ "@graph": [posting] }),
    ld({ "@type": "ItemList", itemListElement: [posting] }),
    '<script type="application/ld+json">{</script><body>Job description</body>',
  ])("rejects unverified or ambiguous structured data (fixture %$)", async (body) => {
    const f = fixture({ [avature]: { body } });
    expect(await f.read(avature)).toBeNull();
    expect(f.asked).toEqual([avature]);
  });

  it.each([
    "https://www.linkedin.com/jobs/view/115/",
    "https://www.linkedin.com/safety/go/?url=https%3A%2F%2Fjobs.example.com%2Fjobs%2F115",
    "https://www.indeed.com/jobs/115",
    "https://www.glassdoor.com/jobs/115",
    "http://jobs.example.com/jobs/115",
    "https://intranet.example.com/jobs/115",
    "https://127.0.0.1/jobs/115",
    "https://user@example.com/jobs/115",
    "https://example.com/",
    "https://example.com/profile/115",
    "https://example.com/jobs",
    "https://example.com/careers/?page=1",
    "https://example.com/jobs/search?jobId=115",
    "https://example.com/jobs/account?jobId=115",
    "https://jobs.example.com/profile/115",
    "https://example.com/#/jobs/115",
    "https://example.com/unsubscribe?jobId=115",
    "https://example.com/jobs/115?action=unsubscribe",
    "https://example.com/jobs/%75nsubscribe",
    "https://example.com/careers/sign-in?jobId=115",
    "https://example.com/oauth2/authorize?jobId=115",
    "https://example.com/authentication/jobs/115",
    "https://example.com/job?jobId=115&jobId=116",
  ])("never visits %s", async (url) => {
    const f = fixture({});
    expect(await f.read(url)).toBeNull();
    expect(f.asked).toEqual([]);
  });

  it("does not follow a redirect to another posting, even on the same site", async () => {
    const other = `${careers}-2`;
    const f = fixture({
      [careers]: { status: 302, location: other },
      [other]: { body: ld(posting) },
    });
    expect(await f.read(careers)).toBeNull();
    expect(f.asked).toEqual([careers]);
  });

  it("does not keep a result after cancellation or surface an untrusted failure", async () => {
    const controller = new AbortController();
    const deps = {
      now,
      signal: controller.signal,
      resolve: vi.fn(async () => ["93.184.216.34"]),
      fetch: vi.fn(async (_input: unknown, _init?: RequestInit) => {
        controller.abort();
        return new Response(ld(posting), { headers: { "content-type": "text/html" } });
      }),
    };
    expect(await readEmployerPosting(deps, careers)).toBeNull();
    expect(await readEmployerPosting(deps, careers)).toBeNull();
    expect(deps.resolve).toHaveBeenCalledOnce();
    expect(deps.fetch).toHaveBeenCalledOnce();
    expect(deps.fetch.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      signal: { aborted: true },
    });
    deps.fetch.mockRejectedValueOnce(new Error("site unavailable"));
    expect(await readEmployerPosting({ ...deps, signal: undefined }, careers)).toBeNull();
  });
});

describe("single posting by ATS ID", () => {
  it.each([
    {
      url: gh,
      endpoint: ghApi,
      body: {
        id: 115,
        title: "Engineer",
        absolute_url: "https://other.example.com",
        content: "&lt;p&gt;Build APIs.&lt;/p&gt;",
      },
      ats: "greenhouse",
      id: "115",
    },
    {
      url: `https://jobs.lever.co/example/${uuid}/apply`,
      endpoint: `https://api.lever.co/v0/postings/example/${uuid}`,
      body: { id: uuid, text: "Engineer", descriptionPlain: "Build APIs." },
      ats: "lever",
      id: uuid,
    },
    {
      url: `https://jobs.ashbyhq.com/example/${uuid}`,
      endpoint: "https://api.ashbyhq.com/posting-api/job-board/example?includeCompensation=true",
      body: {
        jobs: [
          { id: "other", title: "Other" },
          { id: uuid, title: "Engineer", descriptionPlain: "Build APIs." },
        ],
      },
      ats: "ashby",
      id: uuid,
    },
    {
      url: "https://example.wd5.myworkdayjobs.com/en-US/Careers/job/Austin/Engineer_R-115/apply",
      endpoint:
        "https://example.wd5.myworkdayjobs.com/wday/cxs/example/Careers/job/Austin/Engineer_R-115",
      body: {
        jobPostingInfo: {
          jobReqId: "R-115",
          title: "Engineer",
          jobDescription: "<p>Build APIs.</p>",
        },
      },
      ats: "workday",
      id: "example/R-115",
    },
    {
      url: "https://jobs.smartrecruiters.com/Example/115-engineer",
      endpoint: "https://api.smartrecruiters.com/v1/companies/Example/postings/115",
      body: { id: "115", jobAd: { sections: { jobDescription: { text: "<p>Build APIs.</p>" } } } },
      ats: "smartrecruiters",
      id: "115",
    },
    {
      url: "https://apply.workable.com/example/j/ABC123",
      endpoint: "https://apply.workable.com/example/j/ABC123",
      body: ld({ ...posting, description: "<p>Build APIs.</p>" }),
      ats: "workable",
      id: "example/ABC123",
    },
  ])("reads $ats with no model and no other visit", async ({ url, endpoint, body, ats, id }) => {
    const f = fixture({ [endpoint]: { body } });
    expect(await f.read(url)).toMatchObject({
      ats,
      atsPostingId: id,
      fields: { description: "Build APIs.", applyUrl: url, ats },
    });
    expect(f.asked).toEqual([endpoint]);
  });

  it.each([
    { status: 404 },
    { status: 429 },
    { status: 200, body: { id: 116, title: "Wrong", content: "Not our job." } },
    { status: 200, body: { id: 115, title: "Empty" } },
  ])("skips an unavailable or mismatched ATS job (fixture %$)", async (page) => {
    const f = fixture({ [ghApi]: page, [gh]: { body: ld(posting) } });
    expect(await f.read(gh)).toBeNull();
    expect(f.asked).toEqual([ghApi]);
  });
});
